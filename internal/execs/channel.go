package execs

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sync"
	"time"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/ws"
)

// Limits.
const (
	maxOutFrame   = 32 << 10
	maxStdinQueue = 1 << 20
	// DefaultIdleTimeout applies when the configuration sets none.
	DefaultIdleTimeout = 30 * time.Minute
	// leaveEvery and leaveTries bound how long a shell gets to end by itself when it is closed: a second in all.
	leaveEvery = 200 * time.Millisecond
	leaveTries = 5
)

// Guard says whether the server refuses new work (the memory guard of Step 6.3).
type Guard interface{ Busy() bool }

type neverBusy struct{}

func (neverBusy) Busy() bool { return false }

// Metrics receives what the metrics need from the shells.
type Metrics interface {
	ExecOpened()
	ExecClosed()
}

type noMetrics struct{}

func (noMetrics) ExecOpened() {}
func (noMetrics) ExecClosed() {}

// Refusals counts the requests refused because the server was busy.
type Refusals interface{ Refused(kind string) }

// Sink is where a shell sends frames; *ws.Conn implements it.
type Sink interface {
	Send(ch int, typ string, d any) error
	CloseChannel(ch int, reason string)
}

// Deps are the dependencies of the shell channel.
type Deps struct {
	Executor    Executor
	Clock       clock.Clock
	Audit       *audit.Recorder
	IdleTimeout time.Duration // ≤ 0 → DefaultIdleTimeout
	Guard       Guard         // nil → never refuses
	Refusals    Refusals      // nil → refusals are not counted
	NodeShell   bool          // allow {nodeShell: true} opens
	Log         *slog.Logger  // nil → the unexpected end of a shell is not logged
	Metrics     Metrics       // nil → nothing is reported
}

type openRequest struct {
	Cluster   string `json:"cluster"`
	Namespace string `json:"namespace"`
	Pod       string `json:"pod"`
	Container string `json:"container"`
	Cols      uint16 `json:"cols"`
	Rows      uint16 `json:"rows"`
	// NodeShell asks for the node shell command instead of bash or sh; only when node shells are enabled.
	NodeShell bool `json:"nodeShell"`
}

// NewFactory returns the "exec.open" factory for the WebSocket mux.
func NewFactory(d Deps) ws.Factory {
	return func(ctx context.Context, c *ws.Conn, ch int, raw json.RawMessage) (ws.Channel, error) {
		return open(ctx, d, c, c.Session(), ch, raw)
	}
}

func open(ctx context.Context, d Deps, sink Sink, sess session.Session, ch int, raw json.RawMessage) (ws.Channel, error) {
	if d.Guard == nil {
		d.Guard = neverBusy{}
	}
	if d.Metrics == nil {
		d.Metrics = noMetrics{}
	}
	if d.IdleTimeout <= 0 {
		d.IdleTimeout = DefaultIdleTimeout
	}
	var req openRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		return nil, fmt.Errorf("exec.open needs {cluster, namespace, pod, container, cols, rows}: %w", apperr.ErrInvalid)
	}
	if req.Cluster == "" || req.Namespace == "" || req.Pod == "" {
		return nil, fmt.Errorf("exec.open needs a cluster, a namespace and a pod: %w", apperr.ErrInvalid)
	}
	if req.NodeShell && !d.NodeShell {
		return nil, fmt.Errorf("node shells are not enabled: %w", apperr.ErrNotFound)
	}
	if d.Guard.Busy() {
		if d.Refusals != nil {
			d.Refusals.Refused("exec")
		}
		return nil, apperr.ErrServerBusy
	}
	// Not the context of the connection, which is over before its shells are closed: a shell is told to end first.
	runCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	s := &shell{d: d, sink: sink, sess: sess, ch: ch, req: req, cancel: cancel, done: make(chan struct{}), resize: make(chan Size, 1), candidates: shellCandidates}
	if req.NodeShell {
		s.candidates = [][]string{NodeShellCommand}
	}
	s.idle = d.Clock.AfterFunc(d.IdleTimeout, func() { s.sink.CloseChannel(s.ch, "idle") })
	if req.Cols > 0 && req.Rows > 0 {
		s.resize <- Size{Cols: req.Cols, Rows: req.Rows}
	}
	d.Metrics.ExecOpened()
	go s.run(runCtx)
	return s, nil
}

// stdinQueue is the process's stdin: writes never block the connection, reads block the exec stream.
type stdinQueue struct {
	mu     sync.Mutex
	cond   *sync.Cond
	buf    []byte
	closed bool
}

func newStdinQueue() *stdinQueue {
	q := &stdinQueue{}
	q.cond = sync.NewCond(&q.mu)
	return q
}

func (q *stdinQueue) write(p []byte) error {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.closed {
		return io.ErrClosedPipe
	}
	if len(q.buf)+len(p) > maxStdinQueue {
		return fmt.Errorf("the shell is not reading its input: %w", apperr.ErrBusy)
	}
	q.buf = append(q.buf, p...)
	q.cond.Signal()
	return nil
}

func (q *stdinQueue) Read(p []byte) (int, error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	for len(q.buf) == 0 && !q.closed {
		q.cond.Wait()
	}
	if len(q.buf) == 0 {
		return 0, io.EOF
	}
	n := copy(p, q.buf)
	q.buf = q.buf[n:]
	return n, nil
}

func (q *stdinQueue) close() {
	q.mu.Lock()
	q.closed = true
	q.mu.Unlock()
	q.cond.Broadcast()
}

// shell is one browser terminal.
type shell struct {
	d      Deps
	sink   Sink
	sess   session.Session
	ch     int
	req    openRequest
	cancel context.CancelFunc
	done   chan struct{}
	resize chan Size
	idle   clock.Timer
	// candidates are the commands tried in order.
	candidates [][]string

	mu        sync.Mutex
	stdin     *stdinQueue
	sentInput bool
	closing   bool
	closeOnce sync.Once
}

// Close stops the shell and waits for it to finish.
func (s *shell) Close() {
	s.closeOnce.Do(func() {
		s.d.Metrics.ExecClosed()
		s.mu.Lock()
		s.closing = true
		q := s.stdin
		s.mu.Unlock()
		s.idle.Stop()
		if q != nil {
			s.leave(q)
			q.close()
		}
		s.cancel()
		<-s.done
	})
}

// leave asks the shell to end the way a person would: Ctrl+C for the command that runs, then Ctrl+D until the shell is
// gone. Cutting the stream off does not end it, because the container runtime leaves the process in the container.
// Ctrl+D is repeated because a shell inside the shell takes one, and bash with stopped jobs takes two.
func (s *shell) leave(q *stdinQueue) {
	tick := s.d.Clock.NewTicker(leaveEvery)
	defer tick.Stop()
	key := "\x03"
	for range leaveTries {
		if q.write([]byte(key)) != nil {
			return
		}
		select {
		case <-s.done:
			return
		case <-tick.C():
		}
		key = "\x04"
	}
}

func (s *shell) isClosing() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.closing
}

func (s *shell) touch() { s.idle.Reset(s.d.IdleTimeout) }

type stdinOp struct {
	Data string `json:"data"`
}

type resizeOp struct {
	Cols uint16 `json:"cols"`
	Rows uint16 `json:"rows"`
}

// Handle processes exec.stdin, exec.resize and exec.close.
func (s *shell) Handle(_ context.Context, op string, raw json.RawMessage) error {
	switch op {
	case "exec.stdin":
		var in stdinOp
		if err := json.Unmarshal(raw, &in); err != nil {
			return fmt.Errorf("exec.stdin needs {data}: %w", apperr.ErrInvalid)
		}
		b, err := base64.StdEncoding.DecodeString(in.Data)
		if err != nil {
			return fmt.Errorf("exec.stdin data must be base64: %w", apperr.ErrInvalid)
		}
		s.mu.Lock()
		q := s.stdin
		s.sentInput = true
		s.mu.Unlock()
		s.touch()
		if q == nil {
			return nil // between attempts: the shell has not started yet
		}
		return q.write(b)
	case "exec.resize":
		var r resizeOp
		if err := json.Unmarshal(raw, &r); err != nil || r.Cols == 0 || r.Rows == 0 {
			return fmt.Errorf("exec.resize needs {cols, rows}: %w", apperr.ErrInvalid)
		}
		select {
		case <-s.resize: // keep only the newest size
		default:
		}
		s.resize <- Size(r)
		return nil
	case "exec.close":
		go s.sink.CloseChannel(s.ch, "closed")
		return nil
	}
	return fmt.Errorf("unknown op %q for a shell: %w", op, apperr.ErrInvalid)
}

// out writes process output as frames of at most 32 KiB; the first one announces the shell.
type out struct {
	s    *shell
	cmd  []string
	once sync.Once
}

func (o *out) Write(p []byte) (int, error) {
	if o.s.isClosing() {
		return len(p), nil // nobody is there to read it
	}
	o.once.Do(func() { _ = o.s.sink.Send(o.s.ch, "opened", map[string]string{"shell": o.cmd[0]}) })
	o.s.touch()
	written := 0
	for len(p) > 0 {
		n := min(len(p), maxOutFrame)
		if err := o.s.sink.Send(o.s.ch, "out", map[string]string{"data": base64.StdEncoding.EncodeToString(p[:n])}); err != nil {
			return written, err
		}
		written += n
		p = p[n:]
	}
	return written, nil
}

func (s *shell) sent() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sentInput
}

func (s *shell) attempt(ctx context.Context, cmd []string) error {
	q := newStdinQueue()
	s.mu.Lock()
	// An attempt must not start once Close has taken the queue: Close would never close the new one, and an executor
	// that reads stdin until EOF would keep Close waiting forever. It is checked before the audit record, so a shell
	// that never started records nothing.
	if s.closing {
		s.mu.Unlock()
		return context.Canceled
	}
	s.stdin = q
	s.mu.Unlock()
	defer q.close()
	ev := audit.Event{Cluster: s.req.Cluster, Namespace: s.req.Namespace, ResourceKind: "Pod", ResourceName: s.req.Pod}
	ev.Verb, ev.Outcome = audit.VerbExecStart, "success"
	ev.Details = map[string]any{"container": s.req.Container, "shell": cmd[0]}
	if err := s.d.Audit.Record(ctx, ev); err != nil {
		return apperr.ErrNotRecorded
	}
	started := s.d.Clock.Now()
	err := s.d.Executor.Stream(ctx, s.sess, s.req.Cluster,
		ExecRequest{Namespace: s.req.Namespace, Pod: s.req.Pod, Container: s.req.Container, Command: cmd, TTY: true, Stdin: true},
		StreamIO{Stdin: q, Stdout: &out{s: s, cmd: cmd}, Resize: s.resize})
	stop := ev
	stop.Verb, stop.Outcome = audit.VerbExecStop, "success"
	stop.Details = map[string]any{
		"container": s.req.Container, "shell": cmd[0], "durationSeconds": int64(s.d.Clock.Now().Sub(started) / time.Second), "exitCode": exitCode(err),
	}
	if err != nil && !notStarted(err) {
		stop.Outcome = "failure"
	}
	_ = s.d.Audit.Record(context.WithoutCancel(ctx), stop)
	return err
}

func exitCode(err error) int {
	var exit *ExitError
	switch {
	case err == nil:
		return 0
	case errors.As(err, &exit):
		return exit.Code
	}
	return -1
}

func (s *shell) run(ctx context.Context) {
	_, err := startShell(s.candidates, s.sent, func(cmd []string) error { return s.attempt(ctx, cmd) })
	reason := s.finish(err)
	close(s.done)
	if reason != "" {
		// After done is closed: closing the channel calls Close, which waits for done.
		s.sink.CloseChannel(s.ch, reason)
	}
}

// finish tells the browser how the shell ended and returns the reason to close the channel with ("" when the
// channel was closed from outside).
func (s *shell) finish(err error) string {
	var exit *ExitError
	switch {
	case s.isClosing():
		return ""
	case err == nil:
		_ = s.sink.Send(s.ch, "exit", map[string]any{"code": 0})
		return "exited"
	case errors.As(err, &exit):
		_ = s.sink.Send(s.ch, "exit", map[string]any{"code": exit.Code, "message": exit.Message})
		return "exited"
	case errors.Is(err, ErrNoShell):
		_ = s.sink.Send(s.ch, "error", map[string]string{"code": "no_shell", "message": ErrNoShell.Error()})
		return "no_shell"
	case errors.Is(err, apperr.ErrNotRecorded):
		_ = s.sink.Send(s.ch, "error", map[string]string{"code": "internal", "message": apperr.ErrNotRecorded.Message})
		return "refused"
	}
	if s.d.Log != nil {
		// The user sees general words; the operator needs the cause. The error text holds no shell input or output.
		s.d.Log.Warn("shell ended unexpectedly", "cluster", s.req.Cluster, "namespace", s.req.Namespace, "pod", s.req.Pod,
			"container", s.req.Container, "error", err.Error())
	}
	_ = s.sink.Send(s.ch, "error", map[string]string{"code": "internal", "message": "The shell ended unexpectedly."})
	return "error"
}
