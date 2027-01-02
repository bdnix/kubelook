package runs

import (
	"context"

	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/ws"
)

// Open opens a channel without a WebSocket connection.
func (r *Runner) Open(ctx context.Context, sink Sink, sess session.Session, ch int, raw string) (ws.Channel, error) {
	return r.open(ctx, sink, sess, ch, []byte(raw))
}

// MaxKept is the most runs that are kept of a session.
const MaxKept = maxKept

// Kept returns how many runs there are, also those that are over.
func (r *Runner) Kept() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.runs)
}

// Expire ends every run as if it took too long.
func (r *Runner) Expire() { r.stop(errTooOld) }
