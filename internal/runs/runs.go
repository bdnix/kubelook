// Package runs carries out the actions that take a while: Helm changes, drains and changes of many objects. An action runs
// on the replica its tab is connected to, and goes on when the tab is hidden or closed. What it got to is in the cluster,
// so nothing of it is stored: a tab hears of it over its own connection, and after a crash the cluster shows how far it came.
package runs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/session"
)

// Status of a run.
type Status string

// A run is queued while the replica works on as many as it may.
const (
	Queued    Status = "queued"
	Running   Status = "running"
	Succeeded Status = "succeeded"
	Failed    Status = "failed"
)

// Failure is an item that failed in a run that works through a list.
type Failure struct {
	Name    string `json:"name"`
	Message string `json:"message"`
}

// Progress is what a run reports.
type Progress struct {
	Done     int       `json:"done"`
	Total    int       `json:"total"`
	Text     string    `json:"text"`
	Failures []Failure `json:"failures,omitempty"`
}

// State is what a tab hears of a run: always all of it, so only the newest counts.
type State struct {
	Status   Status   `json:"status"`
	Progress Progress `json:"progress"`
	Message  string   `json:"message"`
}

// Run is a run as its handler sees it.
type Run struct {
	ID      string
	Session session.Session // its hash finds the user's cluster credentials
	Cluster string
	Params  json.RawMessage
}

// Handler carries out one type of run.
type Handler interface {
	Type() string
	// Check refuses what cannot work before anything is done. The user is still looking at the dialog then.
	Check(ctx context.Context, r *Run) error
	// Run does the work. It must stop when ctx ends. The user reads its error.
	Run(ctx context.Context, r *Run, report func(Progress)) error
}

const (
	defaultHelmLimit  = 5
	defaultOtherLimit = 2
	// longest is the time after which a run is given up, such as a drain that a disruption budget never lets through.
	longest = 12 * time.Hour
	// maxKept bounds the runs of one session: those that work, and those whose end no tab has heard of yet, of which the
	// oldest goes first.
	maxKept    = 100
	maxMessage = 1000 // characters
)

// Sessions keeps the credentials of a session that ends while a run needs them (*session.Manager).
type Sessions interface {
	Hold(ctx context.Context, hash string) error
	Release(ctx context.Context, hash string)
	Registry() *session.Registry
}

// Deps are the Runner's dependencies.
type Deps struct {
	Sessions  Sessions
	Log       *slog.Logger
	HelmLimit int // how many Helm runs work at once on this replica; 0 → 5
	// Context adds what handlers need to the context of a run, such as the identity for audit records. Optional.
	Context func(ctx context.Context, r *Run) context.Context
}

var (
	errClosed = errors.New("the server is stopping")
	errPanic  = errors.New("it crashed unexpectedly")
	errTooOld = errors.New("it was given up after 12 hours")

	// ErrLost is the answer for a run this replica knows nothing of: another one has it, or had it when it stopped.
	ErrLost = &apperr.APIError{Status: 404, Code: "run_lost", Message: "This page lost touch with the action. The cluster shows how far it got."}
)

type run struct {
	Run
	typ string
	seq int // the order in which they started

	mu       sync.Mutex
	state    State
	watchers map[*watcher]struct{}
}

// watcher is a tab that hears of a run. Its function must not block.
type watcher struct{ hear func(State) }

type key struct{ hash, id string }

// Runner has the runs of this replica.
type Runner struct {
	d     Deps
	base  context.Context
	stop  context.CancelCauseFunc
	wg    sync.WaitGroup
	turns map[bool]chan struct{} // Helm or not → a place for each run that works at once

	mu       sync.Mutex
	closed   bool
	started  int
	handlers map[string]Handler
	runs     map[key]*run
	sessions map[string]bool // whose end is listened for
}

// NewRunner returns a Runner.
func NewRunner(d Deps) *Runner {
	if d.HelmLimit <= 0 {
		d.HelmLimit = defaultHelmLimit
	}
	base, stop := context.WithCancelCause(context.Background())
	return &Runner{
		d: d, base: base, stop: stop, handlers: map[string]Handler{}, runs: map[key]*run{}, sessions: map[string]bool{},
		turns: map[bool]chan struct{}{true: make(chan struct{}, d.HelmLimit), false: make(chan struct{}, defaultOtherLimit)},
	}
}

// Register adds the handler for its type. It is called before the server starts.
func (r *Runner) Register(h Handler) { r.handlers[h.Type()] = h }

// start begins a run, or finds it: a tab that is not sure whether its request arrived asks again.
func (r *Runner) start(ctx context.Context, typ string, in Run) (*run, error) {
	h, ok := r.handlers[typ]
	if !ok {
		return nil, fmt.Errorf("unknown action %q: %w", typ, apperr.ErrInvalid)
	}
	if known := r.find(in.Session.Hash, in.ID); known != nil {
		return known, nil
	}
	if err := h.Check(ctx, &in); err != nil {
		return nil, err
	}
	if err := r.d.Sessions.Hold(ctx, in.Session.Hash); err != nil {
		return nil, err
	}
	n := &run{Run: in, typ: typ, state: State{Status: Queued}, watchers: map[*watcher]struct{}{}}
	k := key{in.Session.Hash, in.ID}
	r.mu.Lock()
	known := r.runs[k]
	refuse := r.closed || (known == nil && !r.roomLocked(k.hash))
	listen := false
	if known == nil && !refuse {
		r.started++
		n.seq = r.started
		r.runs[k] = n
		listen = !r.sessions[k.hash]
		r.sessions[k.hash] = true
		r.wg.Add(1)
	}
	r.mu.Unlock()
	if known != nil || refuse {
		r.d.Sessions.Release(context.WithoutCancel(ctx), k.hash)
		if known != nil {
			return known, nil
		}
		return nil, fmt.Errorf("the server takes no more actions of yours right now: %w", apperr.ErrBusy)
	}
	if listen {
		r.d.Sessions.Registry().Register(k.hash, "runs", func() error { r.forgetSession(k.hash); return nil })
	}
	go r.execute(h, n)
	return n, nil
}

// roomLocked makes room for one more run of the session, and reports whether there is.
func (r *Runner) roomLocked(hash string) bool {
	kept, oldest := 0, (*run)(nil)
	for k, n := range r.runs {
		if k.hash != hash {
			continue
		}
		kept++
		if n.over() && (oldest == nil || n.seq < oldest.seq) {
			oldest = n
		}
	}
	if kept < maxKept {
		return true
	}
	if oldest != nil {
		delete(r.runs, key{hash, oldest.ID})
	}
	return oldest != nil
}

func (r *Runner) find(hash, id string) *run {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.runs[key{hash, id}]
}

// forget drops a run that is over: its tab has heard of it.
func (r *Runner) forget(n *run) {
	if n.over() {
		r.mu.Lock()
		delete(r.runs, key{n.Session.Hash, n.ID})
		r.mu.Unlock()
	}
}

// forgetSession drops what is over when the session ends. What runs is dropped when it ends, because nobody can ask then.
func (r *Runner) forgetSession(hash string) {
	r.mu.Lock()
	delete(r.sessions, hash)
	var mine []*run
	for k, n := range r.runs {
		if k.hash == hash {
			mine = append(mine, n)
		}
	}
	r.mu.Unlock()
	for _, n := range mine {
		r.forget(n)
	}
}

func (r *Runner) execute(h Handler, n *run) {
	defer r.wg.Done()
	ctx, cancel := context.WithTimeoutCause(r.base, longest, errTooOld)
	defer cancel()
	if r.d.Context != nil {
		ctx = r.d.Context(ctx, &n.Run)
	}
	turns := r.turns[strings.HasPrefix(n.typ, "helm")]
	select {
	case turns <- struct{}{}:
		defer func() { <-turns }()
	case <-ctx.Done():
	}
	if ctx.Err() != nil { // its turn may come at the moment it is given up: nothing is started then
		r.end(n, context.Cause(ctx))
		return
	}
	n.update(func(s *State) { s.Status = Running })
	r.end(n, r.call(ctx, h, n))
}

// call runs the handler and turns a panic into a failure whose details are logged, not shown.
func (r *Runner) call(ctx context.Context, h Handler, n *run) (err error) {
	defer func() {
		if p := recover(); p != nil {
			r.d.Log.Error("a run panicked", "type", n.typ, "panic", fmt.Sprint(p))
			err = errPanic
		}
	}()
	err = h.Run(ctx, &n.Run, func(p Progress) { n.update(func(s *State) { s.Progress = p }) })
	if err != nil && ctx.Err() != nil {
		return context.Cause(ctx)
	}
	return err
}

func (r *Runner) end(n *run, err error) {
	n.update(func(s *State) {
		if s.Status = Succeeded; err != nil {
			s.Status, s.Message = Failed, shorten(err.Error())
		}
	})
	r.d.Sessions.Release(context.WithoutCancel(r.base), n.Session.Hash)
	r.mu.Lock()
	orphan := !r.sessions[n.Session.Hash]
	r.mu.Unlock()
	if orphan {
		r.forget(n)
	}
}

func shorten(message string) string {
	if r := []rune(message); len(r) > maxMessage {
		return string(r[:maxMessage])
	}
	return message
}

func (n *run) update(change func(*State)) {
	n.mu.Lock()
	defer n.mu.Unlock()
	change(&n.state)
	for w := range n.watchers {
		w.hear(n.state) // under the lock, so that no tab hears of an older state after a newer one
	}
}

func (n *run) over() bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.state.Status == Succeeded || n.state.Status == Failed
}

// watch makes hear hear the state now and each time it changes, until cancel is called.
func (n *run) watch(hear func(State)) (cancel func()) {
	w := &watcher{hear: hear}
	n.mu.Lock()
	defer n.mu.Unlock()
	n.watchers[w] = struct{}{}
	hear(n.state)
	return func() {
		n.mu.Lock()
		delete(n.watchers, w)
		n.mu.Unlock()
	}
}

// Count returns how many runs of each type are queued or work, for the metrics.
func (r *Runner) Count() map[string]int {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := map[string]int{}
	for _, n := range r.runs {
		if !n.over() {
			out[n.typ]++
		}
	}
	return out
}

// Close takes no more runs and waits for those that work until ctx ends. Then it cuts them off.
func (r *Runner) Close(ctx context.Context) {
	r.mu.Lock()
	r.closed = true
	r.mu.Unlock()
	done := make(chan struct{})
	go func() { r.wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-ctx.Done():
	}
	r.stop(errClosed)
	<-done
}
