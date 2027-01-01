package kubeconfig_test

import (
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/kubeconfig"
)

func localConfig(context, server, user string) string {
	return `apiVersion: v1
kind: Config
clusters:
- name: c
  cluster: {server: "` + server + `"}
users:
- name: u
  user: ` + user + `
contexts:
- name: ` + context + `
  context: {cluster: c, user: u}
- name: dangling
  context: {cluster: c, user: nobody}
`
}

func put(t *testing.T, dir, name, content string) string {
	t.Helper()
	p := filepath.Join(dir, name)
	require.NoError(t, os.WriteFile(p, []byte(content), 0o600))
	return p
}

func ids(files []*kubeconfig.File) []string {
	var out []string
	for _, f := range files {
		for _, c := range f.Contexts {
			out = append(out, c.ID)
		}
	}
	return out
}

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

func TestLocal_ADirectory_EveryKubeconfigInIt(t *testing.T) {
	dir := t.TempDir()
	token := localConfig("dev", "https://127.0.0.1:6443", "{token: t}")
	put(t, dir, "config", token)
	put(t, dir, "config.bak", token)
	put(t, dir, "aws.yaml", localConfig("prod", "https://eks", "{exec: {apiVersion: client.authentication.k8s.io/v1, command: aws, interactiveMode: IfAvailable}}"))
	put(t, dir, "notes.txt", "remember: [the milk")
	put(t, dir, ".hidden", localConfig("hidden", "https://h", "{token: t}"))
	require.NoError(t, os.Mkdir(filepath.Join(dir, "cache"), 0o700))
	l := kubeconfig.NewLocal(dir, nil, quiet)

	files := l.Files()

	assert.Equal(t, []string{"k:config/dev", "k:aws.yaml/prod"}, ids(files), "config first; copies, broken contexts and other files are left out")
	assert.Equal(t, kubeconfig.Plugin, files[1].Contexts[0].Auth)
	cfg, err := files[1].RESTConfig("prod")
	require.NoError(t, err)
	require.NotNil(t, cfg.ExecProvider)
	assert.True(t, cfg.ExecProvider.StdinUnavailable, "the terminal is Kubelook's")
}

func TestLocal_ChangesOnDiskAreSeen(t *testing.T) {
	dir := t.TempDir()
	l := kubeconfig.NewLocal(dir, nil, quiet)
	assert.Empty(t, l.Files())
	later := time.Date(2099, 1, 1, 0, 0, 0, 0, time.UTC)
	p := put(t, dir, "config", localConfig("a", "https://a", "{token: t}"))
	assert.Equal(t, []string{"k:config/a"}, ids(l.Files()))
	put(t, dir, "config", localConfig("b", "https://b", "{token: t}"))
	require.NoError(t, os.Chtimes(p, later, later))
	assert.Equal(t, []string{"k:config/b"}, ids(l.Files()))
	// a copy that differs is a cluster of its own
	put(t, dir, "old", localConfig("b", "https://old", "{token: t}"))
	assert.Equal(t, []string{"k:config/b", "k:old/b"}, ids(l.Files()))
}

func TestLocal_RelativePathsAreThoseOfTheFile(t *testing.T) {
	dir := t.TempDir()
	require.NoError(t, os.Mkdir(filepath.Join(dir, "certs"), 0o700))
	put(t, dir, "certs/token", "from-a-file")
	p := put(t, dir, "one", localConfig("a", "https://a", "{tokenFile: certs/token}"))
	files := kubeconfig.NewLocal(p, nil, quiet).Files()
	require.Len(t, files, 1, "a file in place of a directory")
	cfg, err := files[0].RESTConfig("a")
	require.NoError(t, err)
	assert.Equal(t, filepath.Join(dir, "certs", "token"), cfg.BearerTokenFile)
}

func TestLocal_SeveralFilesOfKUBECONFIG_AreOneConfiguration(t *testing.T) {
	dir := t.TempDir()
	a := put(t, dir, "contexts", "apiVersion: v1\nkind: Config\ncontexts:\n- {name: x, context: {cluster: c, user: u}}\n")
	b := put(t, dir, "rest", localConfig("yy", "https://yy", "{token: t}"))
	l := kubeconfig.NewLocal("/nowhere", []string{a, filepath.Join(dir, "missing"), b}, quiet)
	assert.Equal(t, []string{"k:KUBECONFIG/x", "k:KUBECONFIG/yy"}, ids(l.Files()))

	l = kubeconfig.NewLocal("/nowhere", []string{b}, quiet)
	assert.Equal(t, []string{"k:rest/yy"}, ids(l.Files()))
	put(t, dir, "rest", "{")
	put(t, dir, "contexts", "{")
	assert.Empty(t, kubeconfig.NewLocal("", []string{a, b}, quiet).Files())
}

func TestLocal_SaysHowEachContextSignsIn(t *testing.T) {
	for user, want := range map[string]kubeconfig.AuthKind{
		"{token: t}": kubeconfig.Token, "{tokenFile: /t}": kubeconfig.Token, "{client-certificate: /c, client-key: /k}": kubeconfig.Certificate,
		"{username: a, password: b}": kubeconfig.None,
	} {
		files := kubeconfig.NewLocal(put(t, t.TempDir(), "config", localConfig("a", "https://a", user)), nil, quiet).Files()
		require.Len(t, files, 1, user)
		assert.Equal(t, want, files[0].Contexts[0].Auth, user)
	}
	assert.Empty(t, kubeconfig.NewLocal("/does/not/exist", nil, quiet).Files())
}

func TestLocal_Revisions_ChangeWithTheConnectionOnly(t *testing.T) {
	dir := t.TempDir()
	l := kubeconfig.NewLocal(dir, nil, quiet)
	tick := time.Date(2099, 1, 1, 0, 0, 0, 0, time.UTC)
	write := func(name, content string) {
		p := put(t, dir, name, content)
		tick = tick.Add(time.Second)
		require.NoError(t, os.Chtimes(p, tick, tick))
	}
	look := func() (version int, revisions map[string]int) {
		files, version := l.Current()
		revisions = map[string]int{}
		for _, f := range files {
			for _, c := range f.Contexts {
				revisions[c.ID] = c.Revision
				_, err := f.RESTConfig(c.Context) // using a context is no change of it
				require.NoError(t, err)
			}
		}
		return version, revisions
	}
	plugin := "{exec: {apiVersion: client.authentication.k8s.io/v1, command: aws, interactiveMode: IfAvailable}}"
	write("config", localConfig("a", "https://a", plugin))
	write("other", localConfig("b", "https://b", "{token: t}"))
	v1, before := look()
	require.Len(t, before, 2)

	write("config", localConfig("a", "https://a", plugin)+"current-context: a\n")
	v, now := look()
	assert.Equal(t, v1, v, "the current context is not Kubelook's business")
	assert.Equal(t, before, now)

	write("other", localConfig("b", "https://b", "{token: new}"))
	v2, now := look()
	assert.NotEqual(t, v1, v2)
	assert.NotEqual(t, before["k:other/b"], now["k:other/b"])
	assert.Equal(t, before["k:config/a"], now["k:config/a"])

	require.NoError(t, os.Remove(filepath.Join(dir, "config")))
	v3, gone := look()
	assert.NotEqual(t, v2, v3)
	assert.NotContains(t, gone, "k:config/a")
	write("config", localConfig("a", "https://a", plugin))
	v4, back := look()
	assert.NotEqual(t, v3, v4)
	assert.Equal(t, now, back, "the same connection as before")
}
