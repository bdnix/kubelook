package files_test

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/execs"
	"github.com/bdnix/kubelook/internal/files"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/store/storetest"
)

var (
	t0   = time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)
	sess = session.Session{Hash: "sess", UserID: "u"}
)

// frame is the outcome of a call, in the words of the browser's side.
type frame struct {
	Type string
	D    map[string]any
}

// reply is what a fake command does: write to stdout/stderr, return an exit code.
type reply struct {
	stdout, stderr string
	code           int
	err            error
	write          func(w io.Writer) error // streams stdout instead
}

type call struct {
	argv  []string
	stdin []byte
}

type fakeExec struct {
	mu    sync.Mutex
	rules []func(argv []string) *reply
	calls []call
}

func (f *fakeExec) on(prefix string, r reply) {
	f.rules = append(f.rules, func(argv []string) *reply {
		if strings.HasPrefix(strings.Join(argv, " "), prefix) {
			return &r
		}
		return nil
	})
}

func (f *fakeExec) Stream(ctx context.Context, _ session.Session, _ string, r execs.ExecRequest, sio execs.StreamIO) error {
	var in []byte
	if sio.Stdin != nil {
		in, _ = io.ReadAll(sio.Stdin)
	}
	f.mu.Lock()
	f.calls = append(f.calls, call{append([]string(nil), r.Command...), in})
	rules := f.rules
	f.mu.Unlock()
	for i := len(rules) - 1; i >= 0; i-- {
		rep := rules[i](r.Command)
		if rep == nil {
			continue
		}
		if rep.err != nil {
			return rep.err
		}
		if rep.write != nil {
			if err := rep.write(sio.Stdout); err != nil {
				if errors.Is(err, context.Canceled) {
					<-ctx.Done() // a command is cancelled by its context: it cannot report that before the context ends
				}
				return err
			}
		}
		_, _ = io.WriteString(sio.Stdout, rep.stdout)
		_, _ = io.WriteString(sio.Stderr, rep.stderr)
		if rep.code != 0 {
			return &execs.ExitError{Code: rep.code, Message: fmt.Sprintf("command terminated with exit code %d", rep.code)}
		}
		return ctx.Err()
	}
	return &execs.ExitError{Code: 127, Message: "command terminated with exit code 127"}
}

func (f *fakeExec) argvs() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []string
	for _, c := range f.calls {
		out = append(out, strings.Join(c.argv, "\x1f"))
	}
	return out
}

type env struct {
	t     *testing.T
	exec  *fakeExec
	out   *bytes.Buffer
	deps  files.Deps
	clock *clock.Fake
}

func newEnv(t *testing.T) *env {
	t.Helper()
	e := &env{t: t, exec: &fakeExec{}, out: &bytes.Buffer{}, clock: clock.NewFake(t0)}
	db := storetest.New(t)
	n := 0
	rec := audit.NewRecorder(db, e.clock, e.out, func() string { n++; return fmt.Sprintf("a%d", n) })
	e.deps = files.Deps{Executor: e.exec, Clock: e.clock, Audit: rec, Enabled: true, MaxTransferBytes: 1 << 20}
	return e
}

var target = files.Target{Cluster: "c", Namespace: "ns", Pod: "web-1", Container: "app"}

func asMap(v any) map[string]any {
	b, _ := json.Marshal(v)
	m := map[string]any{}
	_ = json.Unmarshal(b, &m)
	return m
}

// codeOf is the code and the message that the API answers an error with.
func codeOf(err error) (code, message string) {
	var api *apperr.APIError
	if errors.As(err, &api) {
		return api.Code, api.Message
	}
	for code, known := range map[string]error{"conflict": apperr.ErrConflict, "not_found": apperr.ErrNotFound,
		"bad_request": apperr.ErrInvalid, "too_large": apperr.ErrTooLarge, "forbidden": apperr.ErrForbidden} {
		if errors.Is(err, known) {
			return code, err.Error()
		}
	}
	return "internal", err.Error()
}

// do runs an operation and returns its outcome.
func (e *env) do(op string, d map[string]any) frame {
	e.t.Helper()
	b, ctx := files.NewBrowser(e.deps), e.t.Context()
	p, _ := d["path"].(string)
	var typ string
	var v any
	var err error
	switch op {
	case "file.list":
		typ = "list"
		v, err = b.List(ctx, sess, target, p)
	case "file.read":
		typ = "content"
		v, err = b.Read(ctx, sess, target, p)
	case "file.save":
		typ = "saved"
		var expect *files.Stat
		if x, ok := d["expect"].(map[string]any); ok {
			expect = &files.Stat{Modified: x["modified"].(string)}
			_, _ = fmt.Sscan(fmt.Sprint(x["size"]), &expect.Size)
		}
		var st files.Stat
		st, err = b.Save(ctx, sess, target, p, mustDecode(e.t, d["data"].(string)), expect)
		v = map[string]any{"stat": st}
	case "file.delete":
		typ = "deleted"
		recursive, _ := d["recursive"].(bool)
		err = b.Delete(ctx, sess, target, p, recursive)
	case "file.download":
		typ = "done"
		_, _, err = e.download(p)
	default:
		e.t.Fatalf("unknown operation %s", op)
	}
	if err != nil {
		code, msg := codeOf(err)
		return frame{"error", map[string]any{"code": code, "message": msg}}
	}
	return frame{typ, asMap(v)}
}

func (e *env) download(p string) (data []byte, name string, err error) {
	var buf bytes.Buffer
	err = files.NewBrowser(e.deps).Download(e.t.Context(), sess, target, p, func(d files.Download) io.Writer {
		require.Empty(e.t, name, "it starts once")
		name = d.Name
		return &buf
	})
	return buf.Bytes(), name, err
}

func (e *env) upload(dir, name, data string) error {
	return files.NewBrowser(e.deps).Upload(e.t.Context(), sess, target, dir, name, []byte(data))
}

func (e *env) auditVerbs() []string {
	var out []string
	for _, l := range strings.Split(strings.TrimSpace(e.out.String()), "\n") {
		if l == "" {
			continue
		}
		var m map[string]any
		_ = json.Unmarshal([]byte(l), &m)
		out = append(out, m["verb"].(string)+":"+m["outcome"].(string))
	}
	return out
}

func b64(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) }

func testdata(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name)
	require.NoError(t, err)
	return string(b)
}

const statLine = "-rw-r--r-- 1 root root 11 Nov 14 10:00 hosts\n"

func TestEveryCall_NeedsTheFeatureAndAPod(t *testing.T) {
	e := newEnv(t)
	calls := func(target files.Target) map[string]error {
		b, ctx := files.NewBrowser(e.deps), t.Context()
		_, list := b.List(ctx, sess, target, "/")
		_, read := b.Read(ctx, sess, target, "/a")
		_, save := b.Save(ctx, sess, target, "/a", nil, nil)
		_, check := b.CheckDownload(ctx, sess, target, "/a")
		return map[string]error{
			"list": list, "read": read, "save": save, "check": check, "delete": b.Delete(ctx, sess, target, "/a", false),
			"download": b.Download(ctx, sess, target, "/a", nil), "upload": b.Upload(ctx, sess, target, "/", "a", nil),
		}
	}
	for name, err := range calls(files.Target{Cluster: "c"}) {
		assert.ErrorIs(t, err, apperr.ErrInvalid, name)
	}
	e.deps.Enabled = false
	for name, err := range calls(target) {
		assert.ErrorIs(t, err, apperr.ErrNotFound, name)
	}
	assert.Empty(t, e.exec.argvs())
}

func TestList_ParsesGNUAndBusyBoxOutputAndCountsWhatItCannotRead(t *testing.T) {
	for _, name := range []string{"ls_gnu.txt", "ls_busybox.txt"} {
		t.Run(name, func(t *testing.T) {
			e := newEnv(t)
			e.exec.on("ls -lA", reply{stdout: testdata(t, name)})
			f := e.do("file.list", map[string]any{"rid": "r1", "path": "/etc/"})
			require.Equal(t, "list", f.Type, f.D)
			entries := f.D["entries"].([]any)
			byName := map[string]map[string]any{}
			for _, x := range entries {
				m := x.(map[string]any)
				byName[m["name"].(string)] = m
			}
			assert.Equal(t, "file", byName["app.conf"]["type"])
			assert.EqualValues(t, 1234, byName["app.conf"]["size"])
			assert.Equal(t, "2026-01-02T15:04:00Z", byName["app.conf"]["modified"])
			assert.Equal(t, "-rw-r--r--", byName["app.conf"]["mode"])
			assert.Equal(t, "dir", byName["data dir"]["type"])
			assert.Equal(t, "2025-01-02T00:00:00Z", byName["data dir"]["modified"])
			assert.Equal(t, "link", byName["current"]["type"])
			assert.Equal(t, "releases/42", byName["current"]["target"])
			assert.Equal(t, "other", byName["null"]["type"])
			assert.EqualValues(t, 0, byName["null"]["size"])
			if name == "ls_gnu.txt" {
				assert.EqualValues(t, 1, f.D["skipped"], "the nonsense line is counted")
				assert.Equal(t, "2025-12-31T23:59:00Z", byName["future-looking"]["modified"], "a date in the future belongs to last year")
			} else {
				assert.EqualValues(t, 0, f.D["skipped"])
				assert.Equal(t, "other", byName["sock"]["type"])
			}
			assert.Equal(t, []string{"ls\x1f-lA\x1f--\x1f/etc"}, e.exec.argvs(), "cleaned and after --")
		})
	}
}

func TestPaths_AreValidatedAndAlwaysASeparateArgumentAfterDashes(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls", reply{stdout: ""})
	for _, bad := range []string{"relative/path", "", "/etc/\x00x"} {
		f := e.do("file.list", map[string]any{"rid": "r", "path": bad})
		assert.Equal(t, "error", f.Type)
		assert.Equal(t, "bad_request", f.D["code"], bad)
	}
	assert.Empty(t, e.exec.argvs())
	for _, name := range []string{"/tmp/-rf", "/tmp/; rm -rf /x", "/tmp/$(id)", "/tmp/with space", "/tmp/new\nline"} {
		f := e.do("file.list", map[string]any{"rid": "r", "path": name})
		assert.Equal(t, "list", f.Type)
	}
	for i, name := range []string{"/tmp/-rf", "/tmp/; rm -rf /x", "/tmp/$(id)", "/tmp/with space", "/tmp/new\nline"} {
		assert.Equal(t, []string{"ls", "-lA", "--", name}, strings.Split(e.exec.argvs()[i], "\x1f"))
	}
}

func TestRead_StatsThenReadsAndFlagsBinaryAndTruncated(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls -ld", reply{stdout: statLine})
	e.exec.on("head -c 1048577 -- /etc/hosts", reply{stdout: "127.0.0.1 x\n"})
	f := e.do("file.read", map[string]any{"rid": "r", "path": "/etc/hosts"})
	require.Equal(t, "content", f.Type, f.D)
	assert.Equal(t, b64("127.0.0.1 x\n"), f.D["data"])
	assert.Equal(t, false, f.D["binary"])
	assert.Equal(t, false, f.D["truncated"])
	assert.Equal(t, map[string]any{"size": float64(11), "modified": "2026-11-14T10:00:00Z"}, f.D["stat"])
	assert.Equal(t, []string{"file-view:requested", "file-view:success"}, e.auditVerbs())
	assert.Contains(t, e.out.String(), `"size":11`)
	assert.Contains(t, e.out.String(), `"path":"/etc/hosts"`)
	assert.NotContains(t, e.out.String(), "127.0.0.1")

	e2 := newEnv(t)
	e2.exec.on("ls -ld", reply{stdout: statLine})
	e2.exec.on("head", reply{stdout: "abc\x00def"})
	f = e2.do("file.read", map[string]any{"rid": "r", "path": "/bin/x"})
	assert.Equal(t, true, f.D["binary"])
	assert.Equal(t, "", f.D["data"])

	e3 := newEnv(t)
	e3.exec.on("ls -ld", reply{stdout: statLine})
	e3.exec.on("head", reply{stdout: strings.Repeat("a", files.ReadLimit+1)})
	f = e3.do("file.read", map[string]any{"rid": "r", "path": "/big"})
	assert.Equal(t, true, f.D["truncated"])
	assert.Len(t, mustDecode(t, f.D["data"].(string)), files.ReadLimit)
}

func mustDecode(t *testing.T, s string) []byte {
	t.Helper()
	b, err := base64.StdEncoding.DecodeString(s)
	require.NoError(t, err)
	return b
}

func TestRead_ErrorsMapToCodes(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls -ld -- /nope", reply{stderr: "ls: cannot access '/nope': No such file or directory", code: 2})
	e.exec.on("ls -ld -- /secret", reply{stderr: "ls: cannot access: Permission denied", code: 2})
	e.exec.on("ls -ld -- /etc", reply{stdout: "drwxr-xr-x 2 root root 4096 Nov 14 10:00 etc\n"})
	e.exec.on("ls -ld -- /odd", reply{stdout: "garbage\n"})
	assert.Equal(t, "not_found", e.do("file.read", map[string]any{"rid": "r", "path": "/nope"}).D["code"])
	assert.Equal(t, "forbidden", e.do("file.read", map[string]any{"rid": "r", "path": "/secret"}).D["code"])
	assert.Equal(t, "bad_request", e.do("file.read", map[string]any{"rid": "r", "path": "/etc"}).D["code"])
	assert.Equal(t, "bad_request", e.do("file.read", map[string]any{"rid": "r", "path": "/odd"}).D["code"])
}

func TestMissingUtilities_SaySo(t *testing.T) {
	e := newEnv(t)
	e.exec.rules = append(e.exec.rules, func([]string) *reply {
		return &reply{err: errors.New(`exec: "ls": executable file not found in $PATH`)}
	})
	f := e.do("file.list", map[string]any{"rid": "r", "path": "/"})
	assert.Equal(t, "no_utilities", f.D["code"])
	assert.Equal(t, "This container has no shell utilities; the file browser can't work here.", f.D["message"])

	e2 := newEnv(t)
	f = e2.do("file.list", map[string]any{"rid": "r", "path": "/"}) // no rule: exit code 127
	assert.Equal(t, "no_utilities", f.D["code"])
}

func TestCommandFailureShowsStderrAndUnknownTransportErrorsAreGeneric(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls", reply{stderr: "ls: weird failure\nsecond line", code: 1})
	f := e.do("file.list", map[string]any{"rid": "r", "path": "/"})
	assert.Equal(t, "command_failed", f.D["code"])
	assert.Equal(t, "ls: weird failure\nsecond line", f.D["message"])
	e.exec.on("ls", reply{code: 1})
	assert.Contains(t, e.do("file.list", map[string]any{"rid": "r", "path": "/"}).D["message"], "exit code 1")
	e.exec.on("ls", reply{err: errors.New("connection reset by peer")})
	f = e.do("file.list", map[string]any{"rid": "r", "path": "/"})
	assert.Equal(t, "internal", f.D["code"])
	assert.NotContains(t, fmt.Sprint(f.D), "connection reset")
}

func TestSave_ComparesWithExpectBeforeWritingAndWritesThroughTee(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls -ld -- /etc/hosts", reply{stdout: statLine})
	e.exec.on("tee", reply{})
	good := map[string]any{"size": 11, "modified": "2026-11-14T10:00:00Z"}
	f := e.do("file.save", map[string]any{"rid": "r", "path": "/etc/hosts", "data": b64("new"), "expect": good})
	require.Equal(t, "saved", f.Type, f.D)
	assert.Contains(t, f.D, "stat")
	e.exec.mu.Lock()
	var teeIn string
	for _, c := range e.exec.calls {
		if c.argv[0] == "tee" {
			teeIn = string(c.stdin)
			assert.Equal(t, []string{"tee", "--", "/etc/hosts"}, c.argv)
		}
	}
	e.exec.mu.Unlock()
	assert.Equal(t, "new", teeIn)
	assert.Equal(t, []string{"file-save:requested", "file-save:success"}, e.auditVerbs())
	assert.NotContains(t, e.out.String(), "new\"")
}

func TestSave_ConflictsDoNotRunTee(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls -ld -- /etc/hosts", reply{stdout: statLine})
	e.exec.on("ls -ld -- /gone", reply{stderr: "No such file or directory", code: 2})
	e.exec.on("tee", reply{})
	stale := map[string]any{"size": 5, "modified": "2026-11-14T10:00:00Z"}
	for _, r := range []map[string]any{
		{"rid": "r", "path": "/etc/hosts", "data": b64("x"), "expect": stale},
		{"rid": "r", "path": "/etc/hosts", "data": b64("x")},
		{"rid": "r", "path": "/gone", "data": b64("x"), "expect": stale},
	} {
		f := e.do("file.save", r)
		assert.Equal(t, "conflict", f.D["code"], r)
		assert.Equal(t, "The file changed in the container after you opened it.", f.D["message"])
	}
	for _, a := range e.exec.argvs() {
		assert.False(t, strings.HasPrefix(a, "tee"), a)
	}
}

func TestSave_CreatesANewFileWithoutExpectAndValidatesInput(t *testing.T) {
	e := newEnv(t)
	calls := 0
	e.exec.rules = append(e.exec.rules, func(argv []string) *reply {
		if argv[0] == "ls" {
			calls++
			if calls == 1 {
				return &reply{stderr: "No such file or directory", code: 2}
			}
			return &reply{stdout: statLine}
		}
		return &reply{}
	})
	assert.Equal(t, "saved", e.do("file.save", map[string]any{"rid": "r", "path": "/tmp/new", "data": b64("x")}).Type)
	e.deps.MaxTransferBytes = 2
	e2 := newEnv(t)
	e2.deps.MaxTransferBytes = 2
	assert.Equal(t, "too_large", e2.do("file.save", map[string]any{"rid": "r", "path": "/tmp/new", "data": b64("abc")}).D["code"])
}

func TestDelete_UsesRmWithDashesAndRefusesTheRoot(t *testing.T) {
	e := newEnv(t)
	e.exec.on("rm", reply{})
	assert.Equal(t, "deleted", e.do("file.delete", map[string]any{"rid": "r", "path": "/tmp/-rf"}).Type)
	assert.Equal(t, "deleted", e.do("file.delete", map[string]any{"rid": "r", "path": "/tmp/dir", "recursive": true}).Type)
	assert.Equal(t, []string{"rm\x1f-f\x1f--\x1f/tmp/-rf", "rm\x1f-rf\x1f--\x1f/tmp/dir"}, e.exec.argvs())
	assert.Equal(t, "bad_request", e.do("file.delete", map[string]any{"rid": "r", "path": "/", "recursive": true}).D["code"])
	assert.Equal(t, "bad_request", e.do("file.delete", map[string]any{"rid": "r", "path": "//", "recursive": true}).D["code"])
	assert.Len(t, e.exec.argvs(), 2)
	assert.Equal(t, []string{"file-delete:requested", "file-delete:success", "file-delete:requested", "file-delete:success"}, e.auditVerbs())
}

func TestDownload_SingleFile(t *testing.T) {
	e := newEnv(t)
	payload := strings.Repeat("0123456789", 12000)
	e.exec.on("ls -ld -- /var/log/app.log", reply{stdout: "-rw-r--r-- 1 root root 120000 Nov 14 10:00 app.log\n"})
	e.exec.on("cat -- /var/log/app.log", reply{stdout: payload})
	data, name, err := e.download("/var/log/app.log")
	require.NoError(t, err)
	assert.Equal(t, payload, string(data))
	assert.Equal(t, "app.log", name)
	assert.Equal(t, []string{"file-download:requested", "file-download:success"}, e.auditVerbs())
}

func TestDownload_AnEmptyFileIsAFile(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls -ld", reply{stdout: "-rw-r--r-- 1 root root 0 Nov 14 10:00 empty\n"})
	e.exec.on("cat", reply{})
	data, name, err := e.download("/empty")
	require.NoError(t, err)
	assert.Empty(t, data)
	assert.Equal(t, "empty", name)
}

func TestDownload_WhatCannotBeRead_DoesNotStart(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls -ld", reply{stdout: "-rw------- 1 root root 9 Nov 14 10:00 shadow\n"})
	e.exec.on("cat", reply{stderr: "cat: /etc/shadow: Permission denied", code: 1})
	_, name, err := e.download("/etc/shadow")
	require.ErrorIs(t, err, apperr.ErrForbidden)
	assert.Empty(t, name)
}

func TestCheckDownload(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls -ld -- /a.txt", reply{stdout: "-rw-r--r-- 1 root root 5 Nov 14 10:00 a.txt\n"})
	e.exec.on("ls -ld -- /big", reply{stdout: "-rw-r--r-- 1 root root 99999999 Nov 14 10:00 big\n"})
	e.exec.on("ls -ld -- /srv", reply{stdout: "drwxr-xr-x 2 root root 4096 Nov 14 10:00 srv\n"})
	e.exec.on("ls -ld -- /gone", reply{stderr: "ls: /gone: No such file or directory", code: 1})
	check := func(p string) (string, string) {
		d, err := files.NewBrowser(e.deps).CheckDownload(t.Context(), sess, target, p)
		if err != nil {
			code, _ := codeOf(err)
			return "", code
		}
		return d.Name, ""
	}
	e.exec.on("tar --version", reply{code: 127})
	_, code := check("/srv")
	assert.Equal(t, "no_tar", code)
	e.exec.on("tar --version", reply{})
	for p, want := range map[string][2]string{
		"/a.txt": {"a.txt", ""}, "/srv": {"srv.tar", ""}, "/big": {"", "too_large"}, "/gone": {"", "not_found"}, "rel": {"", "bad_request"},
	} {
		name, code := check(p)
		assert.Equal(t, want, [2]string{name, code}, p)
	}
	assert.Empty(t, e.auditVerbs(), "nothing was downloaded")
}

func tarOf(t *testing.T, entries ...tar.Header) string {
	t.Helper()
	var b bytes.Buffer
	w := tar.NewWriter(&b)
	for _, h := range entries {
		h := h
		if h.Typeflag == 0 {
			h.Typeflag = tar.TypeReg
		}
		require.NoError(t, w.WriteHeader(&h))
		if h.Typeflag == tar.TypeReg {
			_, err := w.Write(make([]byte, h.Size))
			require.NoError(t, err)
		}
	}
	require.NoError(t, w.Close())
	return b.String()
}

func TestDownload_DirectoryIsATarThatIsValidatedWhileItStreams(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls -ld -- /srv/site", reply{stdout: "drwxr-xr-x 2 root root 4096 Nov 14 10:00 site\n"})
	e.exec.on("tar --version", reply{})
	archive := tarOf(t, tar.Header{Name: "site/", Typeflag: tar.TypeDir, Mode: 0o755}, tar.Header{Name: "site/index.html", Size: 10, Mode: 0o644},
		tar.Header{Name: "site/current", Typeflag: tar.TypeSymlink, Linkname: "index.html"})
	e.exec.on("tar cf - -C /srv -- site", reply{stdout: archive})
	data, name, err := e.download("/srv/site")
	require.NoError(t, err)
	assert.Equal(t, "site.tar", name)
	assert.Equal(t, archive, string(data), "forwarded unchanged")
}

func TestDownload_UnsafeArchiveEntriesAbortTheTransfer(t *testing.T) {
	for name, h := range map[string]tar.Header{
		"absolute name":     {Name: "/etc/passwd", Size: 1, Mode: 0o644},
		"dot dot":           {Name: "site/../../etc/passwd", Size: 1, Mode: 0o644},
		"outside the root":  {Name: "other/file", Size: 1, Mode: 0o644},
		"absolute symlink":  {Name: "site/link", Typeflag: tar.TypeSymlink, Linkname: "/etc/passwd"},
		"escaping symlink":  {Name: "site/link", Typeflag: tar.TypeSymlink, Linkname: "../../etc/passwd"},
		"escaping hardlink": {Name: "site/hl", Typeflag: tar.TypeLink, Linkname: "../x"},
		"absolute hardlink": {Name: "site/hl", Typeflag: tar.TypeLink, Linkname: "/etc/shadow"},
	} {
		t.Run(name, func(t *testing.T) {
			e := newEnv(t)
			e.exec.on("ls -ld -- /srv/site", reply{stdout: "drwxr-xr-x 2 root root 4096 Nov 14 10:00 site\n"})
			e.exec.on("tar --version", reply{})
			e.exec.on("tar cf", reply{stdout: tarOf(t, h)})
			_, _, err := e.download("/srv/site")
			code, _ := codeOf(err)
			assert.Equal(t, "unsafe_archive", code)
			assert.Equal(t, []string{"file-download:requested", "file-download:failure"}, e.auditVerbs())
		})
	}
}

func TestDownload_NeedsTarForDirectories(t *testing.T) {
	e := newEnv(t)
	e.exec.on("ls -ld -- /srv/a", reply{stdout: "drwxr-xr-x 2 root root 4096 Nov 14 10:00 a\n"})
	e.exec.on("tar --version", reply{code: 127, err: nil})
	f := e.do("file.download", map[string]any{"path": "/srv/a"})
	assert.Equal(t, "no_tar", f.D["code"])
	assert.Equal(t, "This container has no tar; only single files can be transferred.", f.D["message"])
}

func TestDownload_TooLargeCountsActualBytes(t *testing.T) {
	e := newEnv(t)
	e.deps.MaxTransferBytes = 100_000
	e.exec.on("ls -ld -- /big", reply{stdout: "-rw-r--r-- 1 root root 5 Nov 14 10:00 big\n"}) // the reported size lies
	e.exec.on("cat", reply{stdout: strings.Repeat("x", 150_000)})
	_, _, err := e.download("/big")
	require.ErrorIs(t, err, apperr.ErrTooLarge)
}

func TestUpload_SingleFileThroughTarWhenAvailable(t *testing.T) {
	e := newEnv(t)
	e.exec.on("tar --version", reply{})
	e.exec.on("tar xf", reply{})
	require.NoError(t, e.upload("/tmp", "a.txt", "hello world"))
	e.exec.mu.Lock()
	defer e.exec.mu.Unlock()
	last := e.exec.calls[len(e.exec.calls)-1]
	assert.Equal(t, []string{"tar", "xf", "-", "-C", "/tmp"}, last.argv)
	tr := tar.NewReader(bytes.NewReader(last.stdin))
	h, err := tr.Next()
	require.NoError(t, err)
	assert.Equal(t, "a.txt", h.Name)
	assert.EqualValues(t, 11, h.Size)
	body, _ := io.ReadAll(tr)
	assert.Equal(t, "hello world", string(body))
	assert.Equal(t, []string{"file-upload:requested", "file-upload:success"}, e.auditVerbs())
}

func TestUpload_WithoutTarUsesTee(t *testing.T) {
	e := newEnv(t)
	e.exec.on("tar --version", reply{code: 127})
	e.exec.on("tee", reply{})
	require.NoError(t, e.upload("/tmp", "a b.txt", "x"))
	e.exec.mu.Lock()
	defer e.exec.mu.Unlock()
	last := e.exec.calls[len(e.exec.calls)-1]
	assert.Equal(t, []string{"tee", "--", "/tmp/a b.txt"}, last.argv)
	assert.Equal(t, "x", string(last.stdin))
}

func TestUpload_ClientBuiltTarIsValidatedBeforeAnythingRuns(t *testing.T) {
	e := newEnv(t)
	e.exec.on("tar --version", reply{})
	e.exec.on("tar xf", reply{})
	good := tarOf(t, tar.Header{Name: "dir/", Typeflag: tar.TypeDir, Mode: 0o755}, tar.Header{Name: "dir/a", Size: 3, Mode: 0o644})
	require.NoError(t, e.upload("/tmp", "", good))

	code, _ := codeOf(e.upload("/tmp", "", tarOf(t, tar.Header{Name: "../../etc/cron.d/x", Size: 3, Mode: 0o644})))
	assert.Equal(t, "unsafe_archive", code)
	require.ErrorIs(t, e.upload("/tmp", "", "not a tar archive at all, really not"), apperr.ErrInvalid)
	extracts := 0
	for _, a := range e.exec.argvs() {
		if strings.HasPrefix(a, "tar\x1fxf") {
			extracts++
		}
	}
	assert.Equal(t, 1, extracts, "what is not safe was never extracted")
}

func TestUpload_Limits_AndNames(t *testing.T) {
	e := newEnv(t)
	e.deps.MaxTransferBytes = 10
	require.ErrorIs(t, e.upload("tmp", "a", "x"), apperr.ErrInvalid)
	for _, bad := range []string{".", "..", "a/b", "a\x00b"} {
		require.ErrorIs(t, e.upload("/tmp", bad, "x"), apperr.ErrInvalid, bad)
	}
	require.ErrorIs(t, e.upload("/tmp", "a", "this is far too long"), apperr.ErrTooLarge)
	assert.Empty(t, e.exec.argvs())
	e.exec.on("tar --version", reply{code: 127})
	code, _ := codeOf(e.upload("/tmp", "", "x"))
	assert.Equal(t, "no_tar", code)
}

func TestAuditFailureRefusesEveryAuditedAction(t *testing.T) {
	e := newEnv(t)
	db := storetest.New(t)
	e.deps.Audit = audit.NewRecorder(db, e.clock, e.out, func() string { return "x" })
	require.NoError(t, db.Close())
	e.exec.on("ls", reply{stdout: statLine})
	for _, op := range []string{"file.read", "file.delete", "file.download", "file.save"} {
		f := e.do(op, map[string]any{"rid": "r", "path": "/etc/hosts", "data": b64("x"), "expect": map[string]any{"size": 1, "modified": "x"}})
		assert.Equal(t, "internal", f.D["code"], op)
		assert.Equal(t, "The action was refused because it could not be recorded.", f.D["message"])
	}
	assert.Empty(t, e.exec.argvs())
}
