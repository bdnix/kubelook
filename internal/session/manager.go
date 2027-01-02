// Package session creates, loads and ends browser sessions and protects requests with them.
package session

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/store"
)

const (
	cookieName = "kubelook_session"
	// lookPeriod is how often a replica looks for sessions ended elsewhere when the database cannot notify it.
	lookPeriod = 5 * time.Second
	// listenRetry is the wait before listening again after the connection to the database was lost.
	listenRetry     = 5 * time.Second
	secretByteCount = 32
)

// Session is the part of a stored session that request handlers see.
type Session struct {
	Hash, UserID, CSRFToken string
	CreatedAt, ExpiresAt    time.Time
}

// Deps are the Manager's dependencies.
type Deps struct {
	Store        *store.Sessions
	Clock        clock.Clock
	Rand         io.Reader
	Log          *slog.Logger
	MaxLifetime  time.Duration // from the sign-in to the end of the session, whatever the user does
	CookieSecure bool
	// Listen tells of sessions that end on other replicas; nil → Store.ListenEnded.
	Listen func(ctx context.Context, ready func(), ended func(hash string)) error
}

// Manager owns the session lifecycle.
type Manager struct {
	d        Deps
	registry *Registry

	mu     sync.Mutex
	timers map[string]clock.Timer // by session hash: ends the session when its time is over
}

// NewManager returns a Manager with an empty registry.
func NewManager(d Deps) *Manager {
	if d.Listen == nil {
		d.Listen = d.Store.ListenEnded
	}
	return &Manager{d: d, registry: NewRegistry(), timers: map[string]clock.Timer{}}
}

// Registry returns the per-replica registry of things to close when a session ends.
func (m *Manager) Registry() *Registry { return m.registry }

// Hash is the form in which a session ID is stored: hex(sha256(id)).
func Hash(id string) string {
	sum := sha256.Sum256([]byte(id))
	return hex.EncodeToString(sum[:])
}

func (m *Manager) secret() (string, error) {
	b := make([]byte, secretByteCount)
	if _, err := io.ReadFull(m.d.Rand, b); err != nil {
		return "", fmt.Errorf("reading random bytes: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// Create starts a session for the user and returns the plain session ID (for the cookie).
func (m *Manager) Create(ctx context.Context, userID string) (id string, s Session, err error) {
	if id, err = m.secret(); err != nil {
		return "", Session{}, err
	}
	csrf, err := m.secret()
	if err != nil {
		return "", Session{}, err
	}
	now := m.d.Clock.Now()
	s = Session{Hash: Hash(id), UserID: userID, CSRFToken: csrf, CreatedAt: now, ExpiresAt: now.Add(m.d.MaxLifetime)}
	if err := m.d.Store.Create(ctx, s.Hash, userID, csrf, now, s.ExpiresAt); err != nil {
		return "", Session{}, err
	}
	// Nothing runs by the clock to look after old sessions: whoever signs in does. It is no reason to refuse them.
	if err := m.d.Store.DeleteExpired(ctx, now); err != nil {
		m.d.Log.Warn("deleting expired sessions", "error", err.Error())
	}
	m.endInTime(s.Hash, s.ExpiresAt)
	return id, s, nil
}

// Load returns the session for the request's cookie. A session whose time is over is ended.
func (m *Manager) Load(ctx context.Context, r *http.Request) (Session, error) {
	c, err := r.Cookie(cookieName)
	if err != nil || c.Value == "" {
		return Session{}, apperr.ErrUnauthenticated
	}
	hash := Hash(c.Value)
	row, err := m.d.Store.Get(ctx, hash)
	if errors.Is(err, store.ErrNotFound) {
		return Session{}, apperr.ErrUnauthenticated
	}
	if err != nil {
		return Session{}, err
	}
	if !m.d.Clock.Now().Before(row.ExpiresAt) {
		m.Expire(ctx, hash)
		return Session{}, apperr.ErrUnauthenticated
	}
	m.endInTime(hash, row.ExpiresAt)
	return Session{Hash: hash, UserID: row.UserID, CSRFToken: row.CSRFToken, CreatedAt: row.CreatedAt, ExpiresAt: row.ExpiresAt}, nil
}

// endInTime makes sure that the session ends on this replica when its time is over.
func (m *Manager) endInTime(hash string, at time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.timers[hash]; ok {
		return
	}
	m.timers[hash] = m.d.Clock.AfterFunc(at.Sub(m.d.Clock.Now()), func() { m.Expire(context.Background(), hash) })
}

// Expire ends a session if its time is over; before that it does nothing. The user's streams are closed at once. A job
// that still runs keeps the session's credentials until it is done: then its runner calls Expire again.
func (m *Manager) Expire(ctx context.Context, hash string) {
	row, err := m.d.Store.Get(ctx, hash)
	if err == nil && m.d.Clock.Now().Before(row.ExpiresAt) {
		return
	}
	gone, err := m.d.Store.DeleteIfOver(ctx, hash, m.d.Clock.Now())
	if err != nil {
		m.d.Log.Warn("ending expired session", "error", err.Error())
	}
	if gone {
		m.closeQuietly(hash)
		return
	}
	if err := m.registry.CloseMatching(hash, func(name string) bool { return name == Streams }); err != nil {
		m.d.Log.Warn("closing session streams", "error", err.Error())
	}
}

// close forgets the session on this replica and closes everything registered for it.
func (m *Manager) close(hash string) error {
	m.mu.Lock()
	if t, ok := m.timers[hash]; ok {
		t.Stop()
		delete(m.timers, hash)
	}
	m.mu.Unlock()
	return m.registry.Close(hash)
}

// End deletes the session and its credentials and closes everything registered for it on
// this replica. The closers run even if the delete fails; all errors are joined.
func (m *Manager) End(ctx context.Context, hash string) error {
	delErr := m.d.Store.Delete(ctx, hash)
	closeErr := m.close(hash)
	return errors.Join(delErr, closeErr)
}

// SetCookie writes the session cookie: a browser-session cookie, HttpOnly, SameSite=Lax.
func (m *Manager) SetCookie(w http.ResponseWriter, id string) {
	//nolint:gosec // Secure follows server.publicURL on purpose (A8): plain HTTP is only for local development
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: id, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: m.d.CookieSecure,
	})
}

// ClearCookie tells the browser to drop the session cookie.
func (m *Manager) ClearCookie(w http.ResponseWriter) {
	//nolint:gosec // see SetCookie
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteLaxMode, Secure: m.d.CookieSecure,
	})
}

// RunSignOuts closes what is open here for sessions that end on another replica, such as when the user signs out there.
// The database server tells. It blocks until ctx is done, or returns at once when there is no other replica.
func (m *Manager) RunSignOuts(ctx context.Context) {
	for {
		err := m.d.Listen(ctx, func() { m.closeEnded(ctx) }, m.closeQuietly)
		switch {
		case ctx.Err() != nil || errors.Is(err, store.ErrOneReplica):
			return
		case errors.Is(err, store.ErrNoNotifications):
			m.d.Log.Warn("The database does not pass on notifications, so this replica looks for sessions that ended on others every 5 seconds. "+
				"With a connection pooler, connect to the database directly or use session pooling.", "error", err.Error())
			m.look(ctx)
			return
		}
		m.d.Log.Warn("listening for ended sessions", "error", err.Error())
		t := m.d.Clock.NewTimer(listenRetry)
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C():
		}
	}
}

// look looks for ended sessions until ctx is done.
func (m *Manager) look(ctx context.Context) {
	t := m.d.Clock.NewTicker(lookPeriod)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C():
			m.closeEnded(ctx)
		}
	}
}

// closeEnded closes what is registered here for sessions that are no longer in the database.
func (m *Manager) closeEnded(ctx context.Context) {
	hashes := m.registry.Hashes()
	if len(hashes) == 0 {
		return
	}
	alive, err := m.d.Store.Exists(ctx, hashes)
	if err != nil {
		m.d.Log.Warn("looking for ended sessions", "error", err.Error())
		return
	}
	for _, h := range hashes {
		if !slices.Contains(alive, h) {
			m.closeQuietly(h)
		}
	}
}

func (m *Manager) closeQuietly(hash string) {
	if err := m.close(hash); err != nil {
		m.d.Log.Warn("closing session resources", "error", err.Error())
	}
}
