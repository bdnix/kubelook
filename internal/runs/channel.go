package runs

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/ws"
)

// Sink is where a channel sends frames; *ws.Conn implements it.
type Sink interface {
	// SendLatest may replace an older frame of the channel that is still waiting.
	SendLatest(ch int, typ string, d any) error
}

// openRequest starts a run, or with Attach finds one that was started before: the tab was not connected for a while. A tab
// asks to start a run once only, so that nothing is done twice.
type openRequest struct {
	ID      string          `json:"id"` // made by the browser
	Attach  bool            `json:"attach"`
	Cluster string          `json:"cluster"`
	Type    string          `json:"type"`
	Params  json.RawMessage `json:"params"`
}

var validID = regexp.MustCompile(`^[A-Za-z0-9-]{8,64}$`)

// Factory returns the "run.open" factory for the WebSocket mux.
func (r *Runner) Factory() ws.Factory {
	return func(ctx context.Context, c *ws.Conn, ch int, raw json.RawMessage) (ws.Channel, error) {
		return r.open(ctx, c, c.Session(), ch, raw)
	}
}

func (r *Runner) open(ctx context.Context, sink Sink, sess session.Session, ch int, raw json.RawMessage) (ws.Channel, error) {
	var req openRequest
	if err := json.Unmarshal(raw, &req); err != nil || !validID.MatchString(req.ID) {
		return nil, fmt.Errorf("run.open needs an id, a cluster, a type and params: %w", apperr.ErrInvalid)
	}
	n := r.find(sess.Hash, req.ID)
	if n == nil {
		if req.Attach {
			return nil, ErrLost
		}
		if req.Cluster == "" {
			return nil, fmt.Errorf("an action needs a cluster: %w", apperr.ErrInvalid)
		}
		var err error
		if n, err = r.start(ctx, req.Type, Run{ID: req.ID, Session: sess, Cluster: req.Cluster, Params: req.Params}); err != nil {
			return nil, err
		}
	}
	return &channel{r: r, n: n, cancel: n.watch(func(s State) { _ = sink.SendLatest(ch, "state", s) })}, nil
}

// channel is a tab that hears of a run. Closing it does not stop the run.
type channel struct {
	r      *Runner
	n      *run
	cancel func()
}

// Handle takes run.heard: the browser has the outcome, so the run can be forgotten.
func (c *channel) Handle(_ context.Context, op string, _ json.RawMessage) error {
	if op != "run.heard" {
		return fmt.Errorf("unknown op %q for an action: %w", op, apperr.ErrInvalid)
	}
	c.r.forget(c.n)
	return nil
}

// Close implements ws.Channel.
func (c *channel) Close() { c.cancel() }
