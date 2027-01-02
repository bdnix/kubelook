package execs_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/execs"
	"github.com/bdnix/kubelook/internal/store/storetest"
	"github.com/bdnix/kubelook/internal/testutil"
	"github.com/bdnix/kubelook/internal/ws"
)

var t0 = time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)

type frame struct {
	Type string
	D    map[string]any
}

type fakeSink struct {
	frames chan frame
	closed chan string
}

func (f *fakeSink) Send(_ int, typ string, d any) error {
	b, _ := json.Marshal(d)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	f.frames <- frame{typ, m}
	return nil
}

func (f *fakeSink) CloseChannel(_ int, reason string) { f.closed <- reason }

// script is what a fake process does.
type script func(ctx context.Context, r execs.ExecRequest, sio execs.StreamIO) error

type fakeExec struct {
	mu       sync.Mutex
	scripts  map[string]script
	requests []execs.ExecRequest
}

func (f *fakeExec) Stream(ctx context.Context, _ sessionT, _ string, r execs.ExecRequest, sio execs.StreamIO) error {
	f.mu.Lock()
	f.requests = append(f.requests, r)
	s := f.scripts[r.Command[0]]
	f.mu.Unlock()
	if s == nil {
		return errors.New(`exec: "` + r.Command[0] + `": executable file not found in $PATH`)
	}
	return s(ctx, r, sio)
}

func (f *fakeExec) commands() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []string
	for _, r := range f.requests {
		out = append(out, r.Command[0])
	}
	return out
}

// echoUntilEOF writes a prompt and then everything it reads, until Ctrl+D, as a shell does, the end of stdin or the
// context's.
func echoUntilEOF(exit error) script {
	return func(ctx context.Context, _ execs.ExecRequest, sio execs.StreamIO) error {
		_, _ = sio.Stdout.Write([]byte("$ "))
		buf := make([]byte, 4096)
		for {
			n, err := sio.Stdin.Read(buf)
			if n > 0 {
				_, _ = sio.Stdout.Write(buf[:n])
				if bytes.Contains(buf[:n], []byte("exit")) || bytes.Contains(buf[:n], []byte(ctrlD)) {
					return exit
				}
			}
			if err != nil || ctx.Err() != nil {
				return ctx.Err()
			}
		}
	}
}

const ctrlC, ctrlD = "\x03", "\x04"

// tickClock says when a ticker starts. The only one is that of a shell being told to end.
type tickClock struct {
	*clock.Fake
	started chan struct{}
}

func (c *tickClock) NewTicker(d time.Duration) clock.Ticker {
	defer func() { c.started <- struct{}{} }()
	return c.Fake.NewTicker(d)
}

// closeShell closes a shell and returns when it is closed. The clock moves on once the shell has been told to end, and not
// before, so that the idle time cannot run out meanwhile.
func (e *env) closeShell(ch ws.Channel) {
	closed := make(chan struct{})
	go func() { defer close(closed); ch.Close() }()
	select {
	case <-closed:
		return
	case <-e.ticks.started:
	}
	for {
		select {
		case <-closed:
			return
		default:
			e.clock.Advance(200 * time.Millisecond)
			runtime.Gosched()
		}
	}
}

type env struct {
	t     *testing.T
	exec  *fakeExec
	sink  *fakeSink
	clock *clock.Fake
	ticks *tickClock
	out   *bytes.Buffer
	deps  execs.Deps
}

func newEnv(t *testing.T) *env {
	t.Helper()
	e := &env{t: t, exec: &fakeExec{scripts: map[string]script{"/bin/bash": echoUntilEOF(nil)}}, clock: clock.NewFake(t0), out: &bytes.Buffer{},
		sink: &fakeSink{frames: make(chan frame, 256), closed: make(chan string, 4)}}
	db := storetest.New(t)
	n := 0
	rec := audit.NewRecorder(db, e.clock, e.out, func() string { n++; return fmt.Sprintf("a%d", n) })
	e.ticks = &tickClock{Fake: e.clock, started: make(chan struct{}, 8)}
	e.deps = execs.Deps{Executor: e.exec, Clock: e.ticks, Audit: rec, IdleTimeout: 10 * time.Minute}
	return e
}

func (e *env) open(cols, rows int) (ws.Channel, error) {
	raw, _ := json.Marshal(map[string]any{"cluster": "c", "namespace": "ns", "pod": "web-1", "container": "app", "cols": cols, "rows": rows})
	ch, err := execs.Open(e.t.Context(), e.deps, e.sink, sess, 1, raw)
	if ch != nil {
		e.t.Cleanup(func() { e.closeShell(ch) })
	}
	return ch, err
}

func (e *env) next() frame { return testutil.Recv(e.t, e.sink.frames) }

func stdin(s string) json.RawMessage {
	b, _ := json.Marshal(map[string]string{"data": base64.StdEncoding.EncodeToString([]byte(s))})
	return b
}

func decode(t *testing.T, f frame) string {
	t.Helper()
	require.Equal(t, "out", f.Type)
	b, err := base64.StdEncoding.DecodeString(f.D["data"].(string))
	require.NoError(t, err)
	return string(b)
}

func (e *env) auditVerbs() []string {
	var out []string
	for _, l := range strings.Split(strings.TrimSpace(e.out.String()), "\n") {
		if l == "" {
			continue
		}
		var m map[string]any
		_ = json.Unmarshal([]byte(l), &m)
		out = append(out, m["verb"].(string))
	}
	return out
}

func TestShell_BashStartsOpenedThenOutput_StdinReachesTheProcess_ExitEndsTheChannel(t *testing.T) {
	e := newEnv(t)
	e.exec.scripts["/bin/bash"] = echoUntilEOF(&execs.ExitError{Code: 3, Message: "command terminated with exit code 3"})
	ch, err := e.open(100, 30)
	require.NoError(t, err)
	f := e.next()
	assert.Equal(t, "opened", f.Type)
	assert.Equal(t, "/bin/bash", f.D["shell"])
	assert.Equal(t, "$ ", decode(t, e.next()))
	require.NoError(t, ch.Handle(t.Context(), "exec.stdin", stdin("ls\n")))
	assert.Equal(t, "ls\n", decode(t, e.next()))
	require.NoError(t, ch.Handle(t.Context(), "exec.stdin", stdin("exit\n")))
	assert.Equal(t, "exit\n", decode(t, e.next()))
	exit := e.next()
	assert.Equal(t, "exit", exit.Type)
	assert.EqualValues(t, 3, exit.D["code"])
	assert.Equal(t, "exited", testutil.Recv(t, e.sink.closed))
	e.closeShell(ch)
	assert.Equal(t, []string{"exec-start", "exec-stop"}, e.auditVerbs())
	assert.Contains(t, e.out.String(), `"exitCode":3`)
	assert.Contains(t, e.out.String(), `"durationSeconds":0`)
	assert.Contains(t, e.out.String(), `"shell":"/bin/bash"`)
}

func TestShell_OutputComesInFramesOfAtMost32KiB(t *testing.T) {
	e := newEnv(t)
	e.exec.scripts["/bin/bash"] = func(_ context.Context, _ execs.ExecRequest, sio execs.StreamIO) error {
		_, _ = sio.Stdout.Write(bytes.Repeat([]byte("x"), 70000))
		return nil
	}
	_, err := e.open(80, 24)
	require.NoError(t, err)
	assert.Equal(t, "opened", e.next().Type)
	var sizes []int
	for range 3 {
		sizes = append(sizes, len(decode(t, e.next())))
	}
	assert.Equal(t, []int{32768, 32768, 4464}, sizes)
	assert.Equal(t, "exit", e.next().Type)
}

func TestShell_ResizeReachesTheQueueNewestOnly_InitialSizeFirst(t *testing.T) {
	e := newEnv(t)
	got := make(chan execs.Size, 4)
	started := make(chan struct{})
	release := make(chan struct{})
	e.exec.scripts["/bin/bash"] = func(_ context.Context, _ execs.ExecRequest, sio execs.StreamIO) error {
		<-started
		got <- <-sio.Resize
		<-release
		got <- <-sio.Resize
		return nil
	}
	ch, err := e.open(100, 30)
	require.NoError(t, err)
	close(started)
	assert.Equal(t, execs.Size{Cols: 100, Rows: 30}, testutil.Recv(t, got))
	require.NoError(t, ch.Handle(t.Context(), "exec.resize", json.RawMessage(`{"cols":110,"rows":40}`)))
	require.NoError(t, ch.Handle(t.Context(), "exec.resize", json.RawMessage(`{"cols":120,"rows":50}`)))
	close(release)
	assert.Equal(t, execs.Size{Cols: 120, Rows: 50}, testutil.Recv(t, got))
	assert.ErrorIs(t, ch.Handle(t.Context(), "exec.resize", json.RawMessage(`{"cols":0,"rows":5}`)), apperr.ErrInvalid)
}

func TestShell_FallsBackToShWhenBashCannotStart(t *testing.T) {
	for name, bashErr := range map[string]error{
		"not found":     errors.New(`exec: "/bin/bash": executable file not found in $PATH`),
		"no such file":  errors.New("stat /bin/bash: no such file or directory"),
		"exit code 127": &execs.ExitError{Code: 127, Message: "command terminated with exit code 127"},
		"exit code 126": &execs.ExitError{Code: 126, Message: "command terminated with exit code 126"},
	} {
		t.Run(name, func(t *testing.T) {
			e := newEnv(t)
			e.exec.scripts["/bin/bash"] = func(context.Context, execs.ExecRequest, execs.StreamIO) error { return bashErr }
			e.exec.scripts["/bin/sh"] = echoUntilEOF(nil)
			_, err := e.open(80, 24)
			require.NoError(t, err)
			f := e.next()
			assert.Equal(t, "opened", f.Type)
			assert.Equal(t, "/bin/sh", f.D["shell"])
			assert.Equal(t, []string{"/bin/bash", "/bin/sh"}, e.exec.commands())
		})
	}
}

func TestShell_NoShellAtAll(t *testing.T) {
	e := newEnv(t)
	delete(e.exec.scripts, "/bin/bash")
	_, err := e.open(80, 24)
	require.NoError(t, err)
	f := e.next()
	assert.Equal(t, "error", f.Type)
	assert.Equal(t, "no_shell", f.D["code"])
	assert.Equal(t, "This container has no shell (/bin/bash or /bin/sh).", f.D["message"])
	assert.Equal(t, "no_shell", testutil.Recv(t, e.sink.closed))
}

func TestShell_NoFallbackAfterInputWasSent(t *testing.T) {
	e := newEnv(t)
	release := make(chan struct{})
	e.exec.scripts["/bin/bash"] = func(_ context.Context, _ execs.ExecRequest, _ execs.StreamIO) error {
		<-release
		return &execs.ExitError{Code: 127, Message: "command terminated with exit code 127"}
	}
	ch, err := e.open(80, 24)
	require.NoError(t, err)
	require.NoError(t, ch.Handle(t.Context(), "exec.stdin", stdin("x")))
	close(release)
	f := e.next()
	assert.Equal(t, "exit", f.Type)
	assert.EqualValues(t, 127, f.D["code"])
	assert.Equal(t, []string{"/bin/bash"}, e.exec.commands())
}

func TestShell_IdleClosesTheChannelOnTheFakeClock(t *testing.T) {
	e := newEnv(t)
	ch, err := e.open(80, 24)
	require.NoError(t, err)
	assert.Equal(t, "opened", e.next().Type)
	// The shell resets its idle timer before it sends output, from its own goroutine: wait for each output
	// frame so that no reset can land after the clock moved on.
	assert.Equal(t, "$ ", decode(t, e.next()))
	e.clock.Advance(9 * time.Minute)
	select {
	case r := <-e.sink.closed:
		t.Fatalf("closed too early: %s", r)
	default:
	}
	require.NoError(t, ch.Handle(t.Context(), "exec.stdin", stdin("a")))
	assert.Equal(t, "a", decode(t, e.next()))
	e.clock.Advance(9 * time.Minute)
	select {
	case r := <-e.sink.closed:
		t.Fatalf("activity must reset the timer: %s", r)
	default:
	}
	e.clock.Advance(2 * time.Minute)
	assert.Equal(t, "idle", testutil.Recv(t, e.sink.closed))
	e.closeShell(ch)
}

func TestShell_AuditBeforeStartRefusesWhenItCannotBeWritten(t *testing.T) {
	e := newEnv(t)
	db := storetest.New(t)
	e.deps.Audit = audit.NewRecorder(db, e.clock, e.out, func() string { return "x" })
	require.NoError(t, db.Close())
	_, err := e.open(80, 24)
	require.NoError(t, err)
	f := e.next()
	assert.Equal(t, "error", f.Type)
	assert.Equal(t, "The action was refused because it could not be recorded.", f.D["message"])
	assert.Empty(t, e.exec.commands())
	assert.Equal(t, "refused", testutil.Recv(t, e.sink.closed))
}

func TestShell_NeverPutsShellBytesIntoAuditOrLogs(t *testing.T) {
	e := newEnv(t)
	e.exec.scripts["/bin/bash"] = echoUntilEOF(nil)
	ch, err := e.open(80, 24)
	require.NoError(t, err)
	e.next()
	e.next()
	require.NoError(t, ch.Handle(t.Context(), "exec.stdin", stdin("MARKER-SECRET-123\n")))
	assert.Contains(t, decode(t, e.next()), "MARKER-SECRET-123")
	e.closeShell(ch)
	assert.NotContains(t, e.out.String(), "MARKER")
}

type busy struct{}

func (busy) Busy() bool { return true }

type refusalCounter struct{ kinds []string }

func (r *refusalCounter) Refused(kind string) { r.kinds = append(r.kinds, kind) }

func TestShell_BusyServerRefusesNewShells(t *testing.T) {
	e := newEnv(t)
	e.deps.Guard = busy{}
	refusals := &refusalCounter{}
	e.deps.Refusals = refusals
	_, err := e.open(80, 24)
	assert.ErrorIs(t, err, apperr.ErrBusy)
	assert.Equal(t, "The server is busy. Try again shortly.", err.Error())
	assert.Empty(t, e.exec.commands())
	assert.Equal(t, []string{"exec"}, refusals.kinds)
}

func TestShell_CloseCancelsTheStreamAndIsIdempotent(t *testing.T) {
	e := newEnv(t)
	ctxDone := make(chan struct{})
	e.exec.scripts["/bin/bash"] = func(ctx context.Context, _ execs.ExecRequest, sio execs.StreamIO) error {
		_, _ = sio.Stdout.Write([]byte("hi"))
		<-ctx.Done()
		close(ctxDone)
		return ctx.Err()
	}
	ch, err := e.open(80, 24)
	require.NoError(t, err)
	e.next()
	e.closeShell(ch)
	testutil.Recv(t, ctxDone)
	e.closeShell(ch)
	select {
	case r := <-e.sink.closed:
		t.Fatalf("a channel closed from outside is not closed again: %s", r)
	default:
	}
}

// Cutting off the stream leaves the shell running in the container, so it is told to end first.
func TestShell_Close_EndsTheShellAsAPersonWould(t *testing.T) {
	for name, c := range map[string]struct {
		ends string // the keys after which the shell is gone; "" → it ignores them
		want string
	}{
		"at the prompt":         {ends: ctrlC + ctrlD, want: ctrlC + ctrlD},
		"a shell in the shell":  {ends: ctrlC + ctrlD + ctrlD, want: ctrlC + ctrlD + ctrlD},
		"a program that stays":  {want: ctrlC + ctrlD + ctrlD + ctrlD + ctrlD},
		"ends with its command": {ends: ctrlC, want: ctrlC},
	} {
		t.Run(name, func(t *testing.T) {
			e := newEnv(t)
			var got string
			e.exec.scripts["/bin/bash"] = func(ctx context.Context, _ execs.ExecRequest, sio execs.StreamIO) error {
				_, _ = sio.Stdout.Write([]byte("$ "))
				key := make([]byte, 1)
				for {
					if _, err := sio.Stdin.Read(key); err != nil {
						<-ctx.Done() // cut off
						return ctx.Err()
					}
					got += string(key)
					_, _ = sio.Stdout.Write([]byte("nobody reads this"))
					if c.ends != "" && got == c.ends {
						return nil
					}
				}
			}
			ch, err := e.open(80, 24)
			require.NoError(t, err)
			assert.Equal(t, "opened", e.next().Type)
			assert.Equal(t, "$ ", decode(t, e.next()))
			before := e.clock.Now()
			e.closeShell(ch)
			assert.Equal(t, c.want, got)
			if c.ends == "" {
				assert.GreaterOrEqual(t, e.clock.Now().Sub(before), time.Second)
			}
			assert.Empty(t, e.sink.frames, "a closed shell sends nothing more")
			assert.Equal(t, []string{"exec-start", "exec-stop"}, e.auditVerbs())
		})
	}
}

func TestShell_ExecCloseFromTheBrowser(t *testing.T) {
	e := newEnv(t)
	ch, err := e.open(80, 24)
	require.NoError(t, err)
	e.next()
	require.NoError(t, ch.Handle(t.Context(), "exec.close", nil))
	assert.Equal(t, "closed", testutil.Recv(t, e.sink.closed))
	e.closeShell(ch)
}

// Closing a shell right after opening it races with the start of its first attempt. Whatever the order, Close must
// return: an attempt that starts after Close was called must not create a stdin queue Close never closes (the fake
// executor, like a slow real one, reads stdin until EOF and does not watch the context). Many rounds make the
// unlucky order likely.
func TestShell_CloseRightAfterOpen_NeverHangs(t *testing.T) {
	for range 200 {
		e := newEnv(t)
		ch, err := e.open(80, 24)
		require.NoError(t, err)
		closed := make(chan struct{})
		go func() { e.closeShell(ch); close(closed) }()
		testutil.Recv(t, closed)
	}
}

func TestShell_BadOpsAndOpenRequests(t *testing.T) {
	e := newEnv(t)
	ch, err := e.open(80, 24)
	require.NoError(t, err)
	assert.ErrorIs(t, ch.Handle(t.Context(), "exec.stdin", json.RawMessage(`{`)), apperr.ErrInvalid)
	assert.ErrorIs(t, ch.Handle(t.Context(), "exec.stdin", json.RawMessage(`{"data":"!!"}`)), apperr.ErrInvalid)
	assert.ErrorIs(t, ch.Handle(t.Context(), "exec.nope", nil), apperr.ErrInvalid)
	e.closeShell(ch)
	_, err = execs.Open(t.Context(), e.deps, e.sink, sess, 2, json.RawMessage(`"x"`))
	assert.ErrorIs(t, err, apperr.ErrInvalid)
	_, err = execs.Open(t.Context(), e.deps, e.sink, sess, 2, json.RawMessage(`{"cluster":"c"}`))
	assert.ErrorIs(t, err, apperr.ErrInvalid)
}

func TestShell_UnexpectedStreamError_IsLoggedWithItsCauseAndThePod(t *testing.T) {
	e := newEnv(t)
	var logs bytes.Buffer
	e.deps.Log = slog.New(slog.NewTextHandler(&logs, nil))
	e.exec.scripts["/bin/bash"] = func(context.Context, execs.ExecRequest, execs.StreamIO) error {
		return errors.New("connection reset by peer")
	}
	_, err := e.open(80, 24)
	require.NoError(t, err)
	e.next()
	assert.Equal(t, "error", testutil.Recv(t, e.sink.closed))
	assert.Contains(t, logs.String(), "connection reset by peer", "the user sees general words, the log has the cause")
	assert.Contains(t, logs.String(), "web-1")
}

func TestShell_UnexpectedStreamErrorIsReportedInGeneralWords(t *testing.T) {
	e := newEnv(t)
	e.exec.scripts["/bin/bash"] = func(context.Context, execs.ExecRequest, execs.StreamIO) error {
		return errors.New("connection reset by peer")
	}
	_, err := e.open(80, 24)
	require.NoError(t, err)
	f := e.next()
	assert.Equal(t, "error", f.Type)
	assert.Equal(t, "The shell ended unexpectedly.", f.D["message"])
	assert.Equal(t, "error", testutil.Recv(t, e.sink.closed))
}

func TestStdinQueue_RefusesToBufferWithoutLimit(t *testing.T) {
	e := newEnv(t)
	hold := make(chan struct{})
	e.exec.scripts["/bin/bash"] = func(_ context.Context, _ execs.ExecRequest, sio execs.StreamIO) error {
		_, _ = sio.Stdout.Write([]byte("up"))
		<-hold
		return nil
	}
	ch, err := e.open(80, 24)
	require.NoError(t, err)
	e.next()
	big := strings.Repeat("a", 600<<10)
	require.NoError(t, ch.Handle(t.Context(), "exec.stdin", stdin(big)))
	assert.ErrorIs(t, ch.Handle(t.Context(), "exec.stdin", stdin(big)), apperr.ErrBusy)
	close(hold)
}

type shellCounter struct{ opened, closed atomic.Int32 }

func (c *shellCounter) ExecOpened() { c.opened.Add(1) }
func (c *shellCounter) ExecClosed() { c.closed.Add(1) }

func TestMetrics_OpenShellIsCountedUntilTheChannelCloses(t *testing.T) {
	e := newEnv(t)
	m := &shellCounter{}
	e.deps.Metrics = m
	ch, err := e.open(80, 24)
	require.NoError(t, err)
	assert.EqualValues(t, 1, m.opened.Load())
	assert.EqualValues(t, 0, m.closed.Load())

	e.closeShell(ch)
	e.closeShell(ch)
	assert.EqualValues(t, 1, m.closed.Load(), "a second close does not count twice")
}

func TestMetrics_RefusedShellIsNotCounted(t *testing.T) {
	e := newEnv(t)
	m := &shellCounter{}
	e.deps.Metrics = m
	e.deps.Guard = busy{}
	_, err := e.open(80, 24)
	require.ErrorIs(t, err, apperr.ErrBusy)
	assert.EqualValues(t, 0, m.opened.Load())
	assert.EqualValues(t, 0, m.closed.Load())
}
