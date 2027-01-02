package app_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/app"
)

// output collects what a running command prints.
type output struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (o *output) Write(p []byte) (int, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.b.Write(p)
}

func (o *output) String() string {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.b.String()
}

var linkRE = regexp.MustCompile(`http://127\.0\.0\.1:\d+/auth/local/open\?key=\S+`)

type localRun struct {
	out    *output
	stdin  *io.PipeWriter
	link   string
	base   string
	opened chan string
	stop   func() error
}

func startLocal(t *testing.T, dir string, change func(*app.LocalOptions)) *localRun {
	t.Helper()
	in, inW := io.Pipe()
	r := &localRun{out: &output{}, stdin: inW, opened: make(chan string, 1)}
	ready, done := make(chan app.Ready, 1), make(chan error, 1)
	o := app.LocalOptions{
		KubeDir: filepath.Join(dir, "kube"), DataDir: filepath.Join(dir, "data dir"), UserName: "Ada", Stdin: in, Stdout: r.out,
		OpenBrowser: func(link string) error { r.opened <- link; return nil }, OnReady: func(rd app.Ready) { ready <- rd },
	}
	if change != nil {
		change(&o)
	}
	ctx, cancel := context.WithCancel(t.Context())
	go func() { done <- app.Local(ctx, o) }()
	select {
	case rd := <-ready:
		r.base = "http://" + rd.Addr
	case err := <-done:
		cancel()
		t.Fatalf("local ended before it was ready: %v", err)
	}
	r.link = linkRE.FindString(r.out.String())
	var once sync.Once
	var err error
	r.stop = func() error {
		once.Do(func() { cancel(); _ = inW.Close(); err = <-done })
		return err
	}
	t.Cleanup(func() { _ = r.stop() })
	return r
}

// browser is a client with cookies that does not follow redirects.
func browser(t *testing.T) *http.Client {
	t.Helper()
	jar, err := cookiejar.New(nil)
	require.NoError(t, err)
	return &http.Client{
		Jar: jar, Timeout: 10 * time.Second, Transport: &http.Transport{DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

func fetch(t *testing.T, c *http.Client, url string, into any) (status int, location string) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, url, nil)
	require.NoError(t, err)
	resp, err := c.Do(req)
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	if into != nil {
		require.NoError(t, json.NewDecoder(resp.Body).Decode(into))
	}
	return resp.StatusCode, resp.Header.Get("Location")
}

type clustersAnswer struct {
	Sources []struct {
		Label    string
		Clusters []struct{ ID string }
	}
}

const kube = `apiVersion: v1
kind: Config
clusters: [{name: c, cluster: {server: "SERVER", insecure-skip-tls-verify: true}}]
users: [{name: u, user: {exec: {apiVersion: client.authentication.k8s.io/v1, command: "PLUGIN", interactiveMode: IfAvailable}}}]
contexts: [{name: kind, context: {cluster: c, user: u}}]
`

func TestLocal_TheLinkSignsInOnce_AndTheUsersOwnKubeconfigWorksWithItsPlugin(t *testing.T) {
	dir := t.TempDir()
	// A cluster on this computer that wants the token of a credential plugin.
	var got string
	api := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"kind":"APIVersions","apiVersion":"v1","versions":["v1"],"major":"1","minor":"37","gitVersion":"v1.37.0"}`)
	}))
	t.Cleanup(api.Close)
	plugin := filepath.Join(dir, "plugin")
	require.NoError(t, os.WriteFile(plugin, []byte("#!/bin/sh\n"+
		`echo '{"kind":"ExecCredential","apiVersion":"client.authentication.k8s.io/v1","status":{"token":"from-the-plugin"}}'`+"\n"), 0o700)) //nolint:gosec // a program
	require.NoError(t, os.Mkdir(filepath.Join(dir, "kube"), 0o700))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "kube", "config"),
		[]byte(strings.NewReplacer("SERVER", api.URL, "PLUGIN", plugin).Replace(kube)), 0o600))

	r := startLocal(t, dir, func(o *app.LocalOptions) { o.VaultAddress = "http://127.0.0.1:1" })
	require.NotEmpty(t, r.link, r.out.String())
	assert.Equal(t, r.link, <-r.opened)
	b := browser(t)
	status, _ := fetch(t, b, r.base+"/api/v1/me", nil)
	assert.Equal(t, http.StatusUnauthorized, status, "nobody is signed in without the link")
	status, to := fetch(t, b, r.link, nil)
	assert.Equal(t, http.StatusFound, status)
	assert.Equal(t, "/", to)

	var me struct {
		User     struct{ Name, Provider string }
		CSRF     string `json:"csrfToken"`
		Features struct{ Kubeconfig, NodeShell bool }
		Vault    struct{ Address string }
		Local    struct{ Kubeconfigs string }
	}
	status, _ = fetch(t, b, r.base+"/api/v1/me", &me)
	require.Equal(t, http.StatusOK, status)
	assert.Equal(t, "Ada", me.User.Name)
	assert.Equal(t, "local", me.User.Provider)
	assert.False(t, me.Features.Kubeconfig, "nothing is uploaded: the files are here")
	assert.True(t, me.Features.NodeShell)
	assert.Equal(t, "http://127.0.0.1:1", me.Vault.Address)
	assert.Equal(t, filepath.Join(dir, "kube"), me.Local.Kubeconfigs)

	var list clustersAnswer
	fetch(t, b, r.base+"/api/v1/clusters", &list)
	require.Len(t, list.Sources, 1)
	assert.Equal(t, "k:config/kind", list.Sources[0].Clusters[0].ID)
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, r.base+"/api/v1/clusters/k%3Aconfig%2Fkind/open", strings.NewReader("{}"))
	require.NoError(t, err)
	req.Header.Set("X-CSRF-Token", me.CSRF)
	resp, err := b.Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	_, _ = fetch(t, b, r.base+"/api/v1/clusters/k%3Aconfig%2Fkind/discovery", nil)
	assert.Equal(t, "Bearer from-the-plugin", got)

	// The link is used up, except in the browser that used it.
	_, to = fetch(t, b, r.link, nil)
	assert.Equal(t, "/", to)
	other := browser(t)
	_, to = fetch(t, other, r.link, nil)
	assert.Equal(t, "/?signin_error=link", to)

	// Enter gives a new one.
	_, err = r.stdin.Write([]byte("\n"))
	require.NoError(t, err)
	require.Eventually(t, func() bool { return len(linkRE.FindAllString(r.out.String(), -1)) == 2 }, 5*time.Second, 5*time.Millisecond)
	_, to = fetch(t, other, linkRE.FindAllString(r.out.String(), -1)[1], nil)
	assert.Equal(t, "/", to)

	require.NoError(t, r.stop())
	log, err := os.ReadFile(filepath.Join(dir, "data dir", "kubelook.log"))
	require.NoError(t, err)
	assert.Contains(t, string(log), `"verb":"sign-in"`)
	assert.NotContains(t, string(log), "key=")
}

func TestLocal_AnotherStart_KeepsTheKeyAndEndsTheOldSessions(t *testing.T) {
	dir := t.TempDir()
	r := startLocal(t, dir, nil)
	b := browser(t)
	fetch(t, b, r.link, nil)
	var first struct{ KeyID string }
	status, _ := fetch(t, b, r.base+"/api/v1/me", &first)
	require.Equal(t, http.StatusOK, status)
	require.NoError(t, r.stop())
	for _, f := range []string{"key", "kubelook.db", "kubelook.log"} {
		st, err := os.Stat(filepath.Join(dir, "data dir", f))
		require.NoError(t, err)
		assert.Equal(t, os.FileMode(0o600), st.Mode().Perm(), f)
	}

	r = startLocal(t, dir, func(o *app.LocalOptions) { o.OpenBrowser = nil; o.Stdin = nil })
	status, _ = fetch(t, b, r.base+"/api/v1/me", nil)
	assert.Equal(t, http.StatusUnauthorized, status)
	fetch(t, b, r.link, nil)
	var second struct{ KeyID string }
	fetch(t, b, r.base+"/api/v1/me", &second)
	assert.Equal(t, first.KeyID, second.KeyID, "saved copies in the browser stay readable")
}

func TestLocal_AnswersOnlyToItsOwnAddress(t *testing.T) {
	r := startLocal(t, t.TempDir(), nil)
	_, port, err := net.SplitHostPort(strings.TrimPrefix(r.base, "http://"))
	require.NoError(t, err)
	ask := func(host string) (int, string) {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, r.base+"/healthz", nil)
		require.NoError(t, err)
		req.Host = host
		resp, err := browser(t).Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		return resp.StatusCode, resp.Header.Get("Location")
	}
	status, _ := ask("evil.example:" + port)
	assert.Equal(t, http.StatusMisdirectedRequest, status)
	status, to := ask("localhost:" + port)
	assert.Equal(t, http.StatusTemporaryRedirect, status)
	assert.Equal(t, r.base+"/healthz", to)
}

func TestLocal_WhatStopsIt(t *testing.T) {
	dir := t.TempDir()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = ln.Close() })
	o := app.LocalOptions{DataDir: dir, Stdout: io.Discard, Port: ln.Addr().(*net.TCPAddr).Port}
	require.ErrorContains(t, app.Local(t.Context(), o), "is in use. Is Kubelook running already?")

	o.Port, o.VaultAddress = 0, "ftp://vault"
	require.ErrorContains(t, app.Local(t.Context(), o), "vault.address: This is not an address of a Vault")

	require.NoError(t, os.WriteFile(filepath.Join(dir, "key"), []byte("short"), 0o600))
	require.ErrorContains(t, app.Local(t.Context(), o), "is not a key of Kubelook")

	file := filepath.Join(dir, "file")
	require.NoError(t, os.WriteFile(file, nil, 0o600))
	o.DataDir = file
	require.ErrorContains(t, app.Local(t.Context(), o), "creating the data directory")
}

func TestLocalCommand_Flags(t *testing.T) {
	run := func(env map[string]string, args ...string) (int, string) {
		var out, errOut bytes.Buffer
		ctx, cancel := context.WithCancel(t.Context())
		cancel() // it starts, and stops at once
		return app.LocalCommand(ctx, args, nil, &out, &errOut, envFn(env)), errOut.String()
	}
	code, msg := run(nil, "--help")
	assert.Equal(t, 0, code)
	for _, f := range []string{"-kube-dir", "-vault-url", "-port", "-data-dir", "-no-browser", "-hidden-tab-timeout"} {
		assert.Contains(t, msg, f)
	}
	code, _ = run(nil, "--nope")
	assert.Equal(t, 2, code)
	code, msg = run(nil, "extra")
	assert.Equal(t, 2, code)
	assert.Contains(t, msg, `unexpected argument "extra"`)
	code, msg = run(nil, "--kube-dir", "/does/not/exist")
	assert.Equal(t, 1, code)
	assert.Contains(t, msg, "--kube-dir")
	dir := t.TempDir()
	code, msg = run(map[string]string{"VAULT_ADDR": "ftp://x"}, "--no-browser", "--port", "0", "--data-dir", dir)
	assert.Equal(t, 1, code)
	assert.NotEmpty(t, msg)
}

func TestLocalCommand_RunsUntilItIsStopped(t *testing.T) {
	dir := t.TempDir()
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	out, done := &output{}, make(chan int, 1)
	go func() {
		done <- app.MainWithContext(ctx, []string{"local", "--no-browser", "--port", "0", "--kube-dir", dir, "--data-dir", filepath.Join(dir, "data")},
			out, out, envFn(nil))
	}()
	require.Eventually(t, func() bool { return linkRE.MatchString(out.String()) }, 10*time.Second, 5*time.Millisecond)
	cancel()
	assert.Equal(t, 0, <-done)
}

func TestLocal_WithoutABrowser_SaysToOpenTheLink(t *testing.T) {
	r := startLocal(t, t.TempDir(), func(o *app.LocalOptions) {
		o.OpenBrowser = func(string) error { return errors.New("no browser") }
	})
	assert.Contains(t, r.out.String(), "open the link yourself")
}

func TestLocalOptions_WhereTheKubeconfigsAre(t *testing.T) {
	t.Setenv("HOME", "/home/ada")
	t.Setenv("XDG_CONFIG_HOME", "/home/ada/.config")
	o := app.LocalOptions{}
	require.NoError(t, o.Complete(envFn(nil)))
	assert.Equal(t, "/home/ada/.kube", o.KubeDir)
	assert.Empty(t, o.KubeFiles)
	assert.Equal(t, "kubelook", filepath.Base(o.DataDir))
	o = app.LocalOptions{}
	require.NoError(t, o.Complete(envFn(map[string]string{"KUBECONFIG": "/a:/b"})))
	assert.Equal(t, []string{"/a", "/b"}, o.KubeFiles)
	dir := t.TempDir()
	o = app.LocalOptions{KubeDir: dir}
	require.NoError(t, o.Complete(envFn(map[string]string{"KUBECONFIG": "/a:/b"})))
	assert.Empty(t, o.KubeFiles, "the flag comes before the variable")
}

func TestLocal_ARelativeDataDirectoryIsInTheCurrentOne(t *testing.T) {
	t.Chdir(t.TempDir())
	require.NoError(t, os.Mkdir("kube", 0o700))
	ctx, cancel := context.WithCancel(t.Context())
	out, done := &output{}, make(chan int, 1)
	go func() {
		done <- app.MainWithContext(ctx, []string{"local", "--no-browser", "--port", "0", "--kube-dir", "kube", "--data-dir", "data"},
			out, out, envFn(nil))
	}()
	require.Eventually(t, func() bool { return linkRE.MatchString(out.String()) || len(done) > 0 }, 10*time.Second, 5*time.Millisecond)
	cancel()
	assert.Equal(t, 0, <-done, out.String())
	assert.FileExists(t, filepath.Join("data", "kubelook.db"))
}

func TestBrowserOpener(t *testing.T) {
	assert.Nil(t, app.BrowserOpener(t.Context(), "linux", envFn(nil)), "no desktop")
	assert.NotNil(t, app.BrowserOpener(t.Context(), "darwin", envFn(nil)))
	bin := t.TempDir()
	t.Setenv("PATH", bin+":/bin:/usr/bin")
	require.NoError(t, os.WriteFile(filepath.Join(bin, "xdg-open"), []byte("#!/bin/sh\necho \"$1\" > "+bin+"/opened\n"), 0o700)) //nolint:gosec // a program
	require.NoError(t, app.BrowserOpener(t.Context(), "linux", envFn(map[string]string{"DISPLAY": ":0"}))("http://link"))
	require.Eventually(t, func() bool {
		b, _ := os.ReadFile(filepath.Join(bin, "opened")) //nolint:gosec // in a temporary directory
		return string(b) == "http://link\n"
	}, 10*time.Second, 5*time.Millisecond)
	t.Setenv("PATH", t.TempDir())
	require.Error(t, app.BrowserOpener(t.Context(), "linux", envFn(map[string]string{"DISPLAY": ":0"}))("http://x"))
}

func TestServe_LocalConfigurationOnAnotherAddress_IsRefused(t *testing.T) {
	require.Error(t, app.CheckLoopback(&net.TCPAddr{IP: net.IPv4zero, Port: 1}))
	require.NoError(t, app.CheckLoopback(&net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 1}))
}

func TestLocal_AChangedKubeconfig_IsUsedWithoutARestart(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "kube", "config")
	require.NoError(t, os.Mkdir(filepath.Dir(path), 0o700))
	server := func(version string) string {
		s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"kind":"APIVersions","apiVersion":"v1","versions":["v1"],"major":"1","minor":"37","gitVersion":"`+version+`"}`)
		}))
		t.Cleanup(s.Close)
		return s.URL
	}
	tick := time.Date(2099, 1, 1, 0, 0, 0, 0, time.UTC)
	write := func(server string) {
		content := strings.NewReplacer("SERVER", server, `exec: {apiVersion: client.authentication.k8s.io/v1, command: "PLUGIN", interactiveMode: IfAvailable}`, "token: t").Replace(kube)
		require.NoError(t, os.WriteFile(path, []byte(content), 0o600))
		tick = tick.Add(time.Second)
		require.NoError(t, os.Chtimes(path, tick, tick))
	}
	write(server("v1.37.1"))
	r := startLocal(t, dir, nil)
	b := browser(t)
	fetch(t, b, r.link, nil)
	version := func() string {
		var d struct{ ServerVersion string }
		fetch(t, b, r.base+"/api/v1/clusters/k%3Aconfig%2Fkind/discovery", &d)
		return d.ServerVersion
	}
	revision := func() int {
		var list struct {
			Sources []struct{ Clusters []struct{ Revision int } }
		}
		fetch(t, b, r.base+"/api/v1/clusters", &list)
		return list.Sources[0].Clusters[0].Revision
	}
	assert.Equal(t, "v1.37.1", version())
	before := revision()

	write(server("v1.37.2"))
	assert.Equal(t, "v1.37.2", version(), "the next request goes to the new server")
	assert.NotEqual(t, before, revision())

	require.NoError(t, os.Remove(path))
	var list clustersAnswer
	fetch(t, b, r.base+"/api/v1/clusters", &list)
	assert.Empty(t, list.Sources)
	status, _ := fetch(t, b, r.base+"/api/v1/clusters/k%3Aconfig%2Fkind/discovery", nil)
	assert.Equal(t, http.StatusNotFound, status)
}
