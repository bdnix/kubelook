package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

var (
	// ErrOneReplica is answered by ListenEnded for a database file: there is no other replica to hear from.
	ErrOneReplica = errors.New("a database file serves one replica")
	// ErrNoNotifications is answered by ListenEnded when notifications do not arrive. A connection pooler that gives
	// each transaction another connection, such as PgBouncer in transaction mode, loses them.
	ErrNoNotifications = errors.New("the database server's notifications do not arrive")
)

// listenTest is how long the first notification, which the listener sends itself, may take.
const listenTest = 5 * time.Second

// testPrefix starts the payload of that notification. A session hash is hexadecimal.
const testPrefix = "test "

// ListenEnded calls ended for every session that a replica ends, until ctx is done or the connection is lost. ready is
// called once it listens: what ended before that has to be looked up.
func (s *Sessions) ListenEnded(ctx context.Context, ready func(), ended func(hash string)) error {
	if s.db.Dialect() != Postgres {
		return ErrOneReplica
	}
	conn, err := pgx.ConnectConfig(ctx, s.db.pg.Copy())
	if err != nil {
		return fmt.Errorf("connecting to listen: %w", err)
	}
	defer func() { _ = conn.Close(context.WithoutCancel(ctx)) }()
	notify := func(payload string) error {
		_, err := s.db.Exec(ctx, "SELECT pg_notify(?, ?)", sessionEnded, payload)
		return err
	}
	return listen(ctx, conn, notify, listenTest, ready, ended)
}

// listener is what listen needs of a connection (*pgx.Conn).
type listener interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	WaitForNotification(ctx context.Context) (*pgconn.Notification, error)
}

// listen sends itself a notification through notify, which shows that they arrive, and then hands over every other one.
func listen(ctx context.Context, conn listener, notify func(payload string) error, patience time.Duration, ready func(), ended func(hash string)) error {
	if _, err := conn.Exec(ctx, "LISTEN "+sessionEnded); err != nil {
		return fmt.Errorf("listening: %w", err)
	}
	test := testPrefix + NewID()
	if err := notify(test); err != nil {
		return fmt.Errorf("testing the notifications: %w", err)
	}
	testCtx, cancel := context.WithTimeout(ctx, patience)
	defer cancel()
	for {
		n, err := conn.WaitForNotification(testCtx)
		switch {
		case err != nil && ctx.Err() == nil && testCtx.Err() != nil:
			return ErrNoNotifications
		case err != nil:
			return fmt.Errorf("waiting for the first notification: %w", err)
		}
		if n.Payload == test {
			break
		}
	}
	ready()
	for {
		n, err := conn.WaitForNotification(ctx)
		if err != nil {
			return fmt.Errorf("waiting for notifications: %w", err)
		}
		if !strings.HasPrefix(n.Payload, testPrefix) {
			ended(n.Payload)
		}
	}
}
