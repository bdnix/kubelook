package runs_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/runs"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/testutil"
	"github.com/bdnix/kubelook/internal/ws"
)

// sessions counts what is held and has a real registry.
type sessions struct {
	mu   sync.Mutex
	held map[string]int
	gone bool
	reg  *session.Registry
}

func (s *sessions) Hold(_ context.Context, hash string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.gone {
		return errors.New("no session")
	}
	s.held[hash]++
	return nil
}

func (s *sessions) Release(_ context.Context, hash string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.held[hash]--
}
func (s *sessions) Registry() *session.Registry { return s.reg }
func (s *sessions) of(hash string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.held[hash]
}

// work is a handler whose runs wait for the test. Its parameters are `{"refuse":true}`, `{"panic":true}` or nothing.
type work struct {
	typ     string
	started chan *step
}

type step struct {
	run    *runs.Run
	report func(runs.Progress)
	end    chan error
}

func (w *work) Type() string { return w.typ }
func (w *work) Check(_ context.Context, r *runs.Run) error {
	if strings.Contains(string(r.Params), "refuse") {
		return fmt.Errorf("not like this: %w", apperr.ErrInvalid)
	}
	return nil
}

func (w *work) Run(ctx context.Context, r *runs.Run, report func(runs.Progress)) error {
	if strings.Contains(string(r.Params), "panic") {
		panic("oops")
	}
	s := &step{run: r, report: report, end: make(chan error)}
	select {
	case w.started <- s:
	case <-ctx.Done():
		return ctx.Err()
	}
	select {
	case err := <-s.end:
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}

// tab is a browser tab: it hears the states of its channels.
type tab chan runs.State

func (t tab) SendLatest(_ int, typ string, d any) error {
	if typ == "state" {
		t <- d.(runs.State)
	}
	return nil
}

// until waits for a state with the status.
func (t tab) until(tb testing.TB, want runs.Status) runs.State {
	tb.Helper()
	for {
		if s := testutil.Recv(tb, t); s.Status == want {
			return s
		}
	}
}

type env struct {
	*runs.Runner
	sessions    *sessions
	drain, helm *work
}

func newEnv(t *testing.T) *env {
	t.Helper()
	e := &env{
		sessions: &sessions{held: map[string]int{}, reg: session.NewRegistry()},
		drain:    &work{typ: "drain", started: make(chan *step, 10)}, helm: &work{typ: "helm-install", started: make(chan *step, 10)},
	}
	e.Runner = runs.NewRunner(runs.Deps{Sessions: e.sessions, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), HelmLimit: 1})
	e.Register(e.drain)
	e.Register(e.helm)
	t.Cleanup(func() {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		e.Close(ctx)
	})
	return e
}

var sess = session.Session{Hash: "h1", UserID: "u1"}

func id(n int) string { return fmt.Sprintf("run-%05d", n) }

// open starts run n, or attaches to it.
func (e *env) open(t *testing.T, to tab, n int, more string) ws.Channel {
	t.Helper()
	ch, err := e.Open(t.Context(), to, sess, 1, fmt.Sprintf(`{"id":%q,"cluster":"c","type":"drain"%s}`, id(n), more))
	require.NoError(t, err)
	return ch
}

func TestRun_TheTabHearsEachState_AndTheEnd(t *testing.T) {
	e := newEnv(t)
	to := make(tab, 10)
	ch := e.open(t, to, 1, `,"params":{"node":"n1"}`)
	to.until(t, runs.Running) // it may have started before the tab hears of it
	s := testutil.Recv(t, e.drain.started)
	assert.Equal(t, "c", s.run.Cluster)
	assert.Equal(t, sess, s.run.Session)
	assert.JSONEq(t, `{"node":"n1"}`, string(s.run.Params))
	assert.Equal(t, 1, e.sessions.of("h1"), "the credentials are kept while it runs")
	assert.Equal(t, map[string]int{"drain": 1}, e.Count())

	s.report(runs.Progress{Done: 1, Total: 2, Text: "Evicted 1 of 2 pods"})
	assert.Equal(t, runs.State{Status: runs.Running, Progress: runs.Progress{Done: 1, Total: 2, Text: "Evicted 1 of 2 pods"}}, testutil.Recv(t, to))
	s.end <- errors.New("it is stuck" + strings.Repeat("é", 2000))
	last := testutil.Recv(t, to)
	assert.Equal(t, runs.Failed, last.Status)
	assert.Equal(t, 1, last.Progress.Done, "how far it got stays")
	assert.True(t, strings.HasPrefix(last.Message, "it is stucké"))
	assert.Len(t, []rune(last.Message), 1000)
	require.Eventually(t, func() bool { return e.sessions.of("h1") == 0 }, 5*time.Second, time.Millisecond)
	assert.Empty(t, e.Count())

	require.NoError(t, ch.Handle(t.Context(), "run.heard", nil))
	assert.Zero(t, e.Kept(), "the browser has the outcome")
	require.ErrorIs(t, ch.Handle(t.Context(), "run.stop", nil), apperr.ErrInvalid)
	ch.Close()
}

func TestRun_GoesOnWithoutItsTab_WhichFindsItAgain(t *testing.T) {
	e := newEnv(t)
	first := make(tab, 10)
	ch := e.open(t, first, 1, "")
	s := testutil.Recv(t, e.drain.started)
	require.NoError(t, ch.Handle(t.Context(), "run.heard", nil))
	ch.Close()
	s.report(runs.Progress{Text: "half-way"})
	s.end <- nil
	require.Eventually(t, func() bool { return e.sessions.of("h1") == 0 }, 5*time.Second, time.Millisecond)

	again := make(tab, 10)
	ch = e.open(t, again, 1, `,"attach":true`)
	assert.Equal(t, runs.State{Status: runs.Succeeded, Progress: runs.Progress{Text: "half-way"}}, testutil.Recv(t, again))
	assert.Len(t, e.drain.started, 0, "and it did not start again")
	e.open(t, again, 1, "") // nor does a second request with its ID start it
	assert.Equal(t, runs.Succeeded, testutil.Recv(t, again).Status)
	require.NoError(t, ch.Handle(t.Context(), "run.heard", nil))

	_, err := e.Open(t.Context(), again, sess, 1, `{"id":"`+id(1)+`","attach":true}`)
	require.ErrorIs(t, err, runs.ErrLost)
}

func TestRun_OfAnotherSession_IsNotFound(t *testing.T) {
	e := newEnv(t)
	e.open(t, make(tab, 10), 1, "")
	_, err := e.Open(t.Context(), make(tab, 10), session.Session{Hash: "h2"}, 1, `{"id":"`+id(1)+`","attach":true}`)
	require.ErrorIs(t, err, runs.ErrLost)
}

func TestRun_IsRefusedBeforeAnythingIsDone(t *testing.T) {
	e := newEnv(t)
	for name, raw := range map[string]string{
		"not JSON":       `nonsense`,
		"no ID":          `{"cluster":"c","type":"drain"}`,
		"a bad ID":       `{"id":"../../etc/passwd","cluster":"c","type":"drain"}`,
		"no cluster":     `{"id":"run-00001","type":"drain"}`,
		"unknown action": `{"id":"run-00001","cluster":"c","type":"explode"}`,
		"refused":        `{"id":"run-00001","cluster":"c","type":"drain","params":{"refuse":true}}`,
	} {
		_, err := e.Open(t.Context(), make(tab, 1), sess, 1, raw)
		require.ErrorIs(t, err, apperr.ErrInvalid, name)
	}
	e.sessions.gone = true
	_, err := e.Open(t.Context(), make(tab, 1), sess, 1, `{"id":"run-00001","cluster":"c","type":"drain"}`)
	require.Error(t, err)
	assert.Zero(t, e.Kept())
}

func TestRun_APanic_IsAFailureWithoutDetails(t *testing.T) {
	e := newEnv(t)
	to := make(tab, 10)
	e.open(t, to, 1, `,"params":{"panic":true}`)
	assert.Equal(t, runs.State{Status: runs.Failed, Message: "it crashed unexpectedly"}, to.until(t, runs.Failed))
}

func TestRun_TooManyAtOnce_Wait(t *testing.T) {
	e := newEnv(t)
	for n := range 3 {
		e.open(t, make(tab, 10), n, "")
	}
	e.open(t, make(tab, 10), 9, `,"type":"helm-install"`)
	first := testutil.Recv(t, e.drain.started)
	testutil.Recv(t, e.drain.started)
	testutil.Recv(t, e.helm.started) // has places of its own
	testutil.NoRecv(t, e.drain.started)
	assert.Equal(t, map[string]int{"drain": 3, "helm-install": 1}, e.Count())
	first.end <- nil
	testutil.Recv(t, e.drain.started)
}

func TestRun_TheOldestThatIsOver_MakesRoom(t *testing.T) {
	e := newEnv(t)
	for n := range runs.MaxKept {
		to := make(tab, 10)
		e.open(t, to, n, "")
		testutil.Recv(t, e.drain.started).end <- nil
		to.until(t, runs.Succeeded)
	}
	e.open(t, make(tab, 10), 500, "")
	assert.Equal(t, runs.MaxKept, e.Kept())
	_, err := e.Open(t.Context(), make(tab, 1), sess, 1, `{"id":"`+id(0)+`","attach":true}`)
	require.ErrorIs(t, err, runs.ErrLost)
	e.open(t, make(tab, 10), 1, `,"attach":true`)
}

func TestRun_MoreThanMayWait_AreRefused(t *testing.T) {
	e := newEnv(t)
	for n := range runs.MaxKept {
		e.open(t, make(tab, 10), n, "")
	}
	_, err := e.Open(t.Context(), make(tab, 1), sess, 1, `{"id":"run-99999","cluster":"c","type":"drain"}`)
	require.ErrorIs(t, err, apperr.ErrBusy)
	assert.Equal(t, runs.MaxKept, e.sessions.of("h1"), "what is refused holds nothing")
}

func TestRun_TheEndOfTheSession_ForgetsWhatIsOver(t *testing.T) {
	e := newEnv(t)
	to := make(tab, 10)
	e.open(t, to, 1, "")
	s := testutil.Recv(t, e.drain.started)
	e.open(t, make(tab, 10), 2, "")
	testutil.Recv(t, e.drain.started).end <- nil
	require.Eventually(t, func() bool { return e.sessions.of("h1") == 1 }, 5*time.Second, time.Millisecond)
	require.NoError(t, e.sessions.reg.Close("h1"))
	assert.Equal(t, 1, e.Kept())
	s.end <- nil
	require.Eventually(t, func() bool { return e.Kept() == 0 }, 5*time.Second, time.Millisecond)
}

func TestClose_WaitsForWhatRuns_ThenCutsItOff(t *testing.T) {
	e := newEnv(t)
	to := make(tab, 10)
	e.open(t, to, 1, "")
	testutil.Recv(t, e.drain.started)
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { e.Close(ctx); close(done) }()
	next := 1
	require.Eventually(t, func() bool {
		next++
		_, err := e.Open(t.Context(), make(tab, 10), sess, 1, `{"id":"`+id(next)+`","cluster":"c","type":"drain"}`)
		return errors.Is(err, apperr.ErrBusy)
	}, 5*time.Second, time.Millisecond, "it takes no more")
	testutil.NoRecv(t, done)
	cancel()
	<-done
	var last runs.State
	for len(to) > 0 {
		last = <-to
	}
	assert.Equal(t, runs.State{Status: runs.Failed, Message: "the server is stopping"}, last)
}

func TestClose_ReturnsAtOnce_WhenTheLastOneEnds(t *testing.T) {
	e := newEnv(t)
	to := make(tab, 10)
	e.open(t, to, 1, "")
	s := testutil.Recv(t, e.drain.started)
	done := make(chan struct{})
	go func() { e.Close(context.Background()); close(done) }()
	s.end <- nil
	testutil.Recv(t, done)
}

func TestRun_ThatNeverEnds_IsGivenUp_AlsoWhileItWaits(t *testing.T) {
	e := newEnv(t)
	tabs := make([]tab, 3)
	for n := range tabs {
		tabs[n] = make(tab, 10)
		e.open(t, tabs[n], n, "")
	}
	e.Expire()
	for _, to := range tabs {
		assert.Contains(t, to.until(t, runs.Failed).Message, "it was given up")
	}
}

func TestRun_TheContextOfTheServer_ReachesTheHandler(t *testing.T) {
	type name struct{}
	got := make(chan any, 1)
	r := runs.NewRunner(runs.Deps{
		Sessions: &sessions{held: map[string]int{}, reg: session.NewRegistry()}, Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Context: func(ctx context.Context, r *runs.Run) context.Context {
			return context.WithValue(ctx, name{}, r.Session.UserID)
		},
	})
	r.Register(handlerFunc(func(ctx context.Context) { got <- ctx.Value(name{}) }))
	_, err := r.Open(t.Context(), make(tab, 10), sess, 1, `{"id":"run-00001","cluster":"c","type":"f"}`)
	require.NoError(t, err)
	assert.Equal(t, "u1", testutil.Recv(t, got))
	r.Close(t.Context())
}

type handlerFunc func(ctx context.Context)

func (handlerFunc) Type() string                           { return "f" }
func (handlerFunc) Check(context.Context, *runs.Run) error { return nil }
func (f handlerFunc) Run(ctx context.Context, _ *runs.Run, _ func(runs.Progress)) error {
	f(ctx)
	return nil
}
