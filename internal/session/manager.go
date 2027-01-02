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
	IdleTimeout  time.Duration // how long the user may do nothing; the server knows from the tabs (Connected)
	CookieSecure bool
	// Listen tells of sessions that end on other replicas; nil → Store.ListenEnded.
	Listen func(ctx context.Context, ready func(), ended func(hash string)) error
}

// Manager owns the session lifecycle.
type Manager struct {
	d        Deps
	registry *Registry
}

// NewManager returns a Manager with an empty registry.
func NewManager(d Deps) *Manager {
	if d.Listen == nil {
		d.Listen = d.Store.ListenEnded
	}
	return &Manager{d: d, registry: NewRegistry()}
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
	if err := m.DeleteExpired(ctx); err != nil {
		m.d.Log.Warn("deleting expired sessions", "error", err.Error())
	}
	return id, s, nil
}

// Load returns the session for the request's cookie. A session that is over is ended. Requests do not count
// as use: pages make them by themselves.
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
	if m.over(row) {
		m.Expire(ctx, hash)
		return Session{}, apperr.ErrUnauthenticated
	}
	return Session{Hash: hash, UserID: row.UserID, CSRFToken: row.CSRFToken, CreatedAt: row.CreatedAt, ExpiresAt: row.ExpiresAt}, nil
}

// over reports whether the session may not be used any more: its time is over, or the user did nothing for too long. While
// a tab is connected, the connection looks after that (Idle).
func (m *Manager) over(row store.SessionRow) bool {
	now := m.d.Clock.Now()
	return !now.Before(row.ExpiresAt) ||
		(row.Connections <= 0 && !row.ActiveAt.IsZero() && !now.Before(row.ActiveAt.Add(m.d.IdleTimeout)))
}

// Connected counts a browser tab that connected. An error means that the session is gone.
func (m *Manager) Connected(ctx context.Context, hash string) error {
	return m.d.Store.Connected(ctx, hash)
}

// Disconnected uncounts it. active is when the user last did something, in any tab; zero when the browser did not say.
func (m *Manager) Disconnected(ctx context.Context, hash string, active time.Time) {
	if err := m.d.Store.Disconnected(ctx, hash, active); err != nil {
		m.d.Log.Warn("uncounting a connection", "error", err.Error())
	}
}

// EndIfIdle ends the session of a connected tab when its time is over or the user last did something too long ago. It
// reports whether it did.
func (m *Manager) EndIfIdle(ctx context.Context, s Session, active time.Time) bool {
	now := m.d.Clock.Now()
	if now.Before(s.ExpiresAt) && now.Before(active.Add(m.d.IdleTimeout)) {
		return false
	}
	if err := m.d.Store.EndNow(ctx, s.Hash, now); err != nil {
		m.d.Log.Warn("ending idle session", "error", err.Error())
	}
	m.Expire(ctx, s.Hash)
	return true
}

// Start puts the sessions in order before the server takes requests: the ones that are over go. With a database file this
// is the only replica, so no tab is connected yet, whatever a crash left in the database.
func (m *Manager) Start(ctx context.Context) error {
	if err := m.d.Store.ForgetConnections(ctx, m.d.Clock.Now()); err != nil {
		return err
	}
	return m.DeleteExpired(ctx)
}

// DeleteExpired removes the sessions that are over, and closes what is open here for them.
func (m *Manager) DeleteExpired(ctx context.Context) error {
	gone, err := m.d.Store.DeleteExpired(ctx, m.d.Clock.Now(), m.d.IdleTimeout)
	for _, h := range gone {
		m.closeQuietly(h)
	}
	return err
}

// Hold keeps the session's credentials for an action, also when the session ends meanwhile, until Release.
func (m *Manager) Hold(ctx context.Context, hash string) error { return m.d.Store.Hold(ctx, hash) }

// Release hears that the action is over. When the session's time is over too, it goes now.
func (m *Manager) Release(ctx context.Context, hash string) {
	if err := m.d.Store.Release(ctx, hash); err != nil {
		m.d.Log.Warn("releasing a session", "error", err.Error())
	}
	m.Expire(ctx, hash)
}

// Expire ends a session if it is over; before that it does nothing. The user's streams are closed at once. An action
// that still runs keeps the session's credentials until it is done (Hold).
func (m *Manager) Expire(ctx context.Context, hash string) {
	row, err := m.d.Store.Get(ctx, hash)
	if err == nil && !m.over(row) {
		return
	}
	gone, err := m.d.Store.DeleteIfOver(ctx, hash, m.d.Clock.Now(), m.d.IdleTimeout)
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

// End deletes the session and its credentials and closes everything registered for it on
// this replica. The closers run even if the delete fails; all errors are joined.
func (m *Manager) End(ctx context.Context, hash string) error {
	delErr := m.d.Store.Delete(ctx, hash)
	closeErr := m.registry.Close(hash)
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
		err := m.d.Listen(ctx, func() { m.closeEnded(ctx) }, func(hash string) { m.Expire(ctx, hash) })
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
	if err := m.registry.Close(hash); err != nil {
		m.d.Log.Warn("closing session resources", "error", err.Error())
	}
}
