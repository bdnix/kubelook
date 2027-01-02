package store

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeConn hands out the payloads it has, then fails with err, or waits when err is nil.
type fakeConn struct {
	payloads  []string
	err       error
	refused   error // of LISTEN
	listening bool
}

func (c *fakeConn) Exec(context.Context, string, ...any) (pgconn.CommandTag, error) {
	c.listening = c.refused == nil
	return pgconn.CommandTag{}, c.refused
}

func (c *fakeConn) WaitForNotification(ctx context.Context) (*pgconn.Notification, error) {
	if len(c.payloads) > 0 {
		p := c.payloads[0]
		c.payloads = c.payloads[1:]
		return &pgconn.Notification{Payload: p}, nil
	}
	if c.err != nil {
		return nil, c.err
	}
	<-ctx.Done()
	return nil, ctx.Err()
}

func TestListen(t *testing.T) {
	lost, no := errors.New("connection lost"), errors.New("no")
	for name, tc := range map[string]struct {
		conn   *fakeConn
		after  []string // what arrives after its own notification; nil → not even that one
		notify error
		want   error
		ready  bool
		ended  []string
	}{
		"hears of ended sessions, not of tests": {&fakeConn{payloads: []string{"h0"}, err: lost}, []string{"h1", "test b", "h2"}, nil, lost, true, []string{"h1", "h2"}},
		"a pooler loses them":                   {&fakeConn{payloads: []string{"test of another replica"}}, nil, nil, ErrNoNotifications, false, nil},
		"the connection is lost at once":        {&fakeConn{err: lost}, nil, nil, lost, false, nil},
		"it may not listen":                     {&fakeConn{refused: no}, nil, nil, no, false, nil},
		"it may not notify":                     {&fakeConn{}, nil, no, no, false, nil},
	} {
		t.Run(name, func(t *testing.T) {
			notify := func(payload string) error {
				assert.True(t, tc.conn.listening, "it listens before it tests")
				if tc.after != nil {
					tc.conn.payloads = append(append(tc.conn.payloads, payload), tc.after...)
				}
				return tc.notify
			}
			ready := false
			var ended []string
			err := listen(t.Context(), tc.conn, notify, 10*time.Millisecond, func() { ready = true }, func(h string) { ended = append(ended, h) })
			require.ErrorIs(t, err, tc.want)
			assert.Equal(t, tc.ready, ready, "what ended before it listens (h0) is looked up when it is ready")
			assert.Equal(t, tc.ended, ended)
		})
	}
}

func TestListenEnded_AServerThatCannotBeReached(t *testing.T) {
	db, err := Open(t.Context(), "postgres://u@127.0.0.1:1/db?sslmode=disable")
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	require.ErrorContains(t, NewSessions(db).ListenEnded(t.Context(), nil, nil), "connecting to listen")
}
