package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
)

// Credential kinds stored with a session.
const (
	CredVaultToken  = "vault_token"  // ref ""
	CredKubeconfig  = "kubeconfig"   // ref = file label
	CredClusterCred = "cluster_cred" // ref = cluster ID
	CredClusterRole = "cluster_role" // ref = cluster ID; the chosen Vault role (kept together, not secret)
	CredHelmRepo    = "helm_repo"    // ref = repository name
)

// SessionRow is a stored session. The session ID itself is never stored, only its hash.
type SessionRow struct {
	Hash, UserID, CSRFToken string
	CreatedAt, ExpiresAt    time.Time
	Connections             int       // browser tabs that are connected
	ActiveAt                time.Time // when the user last did something, as of the last tab that disconnected; zero → not known
}

// CredentialRow is one sealed credential. The store never sees plaintext.
type CredentialRow struct {
	Kind, Ref, Sealed string
	ExpiresAt         time.Time // zero when the credential does not expire
}

// Sessions stores sessions and their credentials.
type Sessions struct{ db *DB }

// NewSessions returns a Sessions store.
func NewSessions(db *DB) *Sessions { return &Sessions{db: db} }

// Create inserts a session. The column last_seen_at is not used any more. It is filled for replicas of the version
// before, which run next to this one during an upgrade and end a session that they believe idle.
func (s *Sessions) Create(ctx context.Context, hash, userID, csrf string, now, expiresAt time.Time) error {
	_, err := s.db.Exec(ctx,
		"INSERT INTO sessions (id_hash, user_id, csrf_token, created_at, last_seen_at, expires_at, active_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
		hash, userID, csrf, ms(now), ms(expiresAt), ms(expiresAt), ms(now))
	if err != nil {
		return fmt.Errorf("creating session: %w", err)
	}
	return nil
}

// Get returns the session or ErrNotFound.
func (s *Sessions) Get(ctx context.Context, hash string) (SessionRow, error) {
	var r SessionRow
	var created, expires, active int64
	err := s.db.QueryRow(ctx,
		"SELECT id_hash, user_id, csrf_token, created_at, expires_at, connections, active_at FROM sessions WHERE id_hash = ?", hash).
		Scan(&r.Hash, &r.UserID, &r.CSRFToken, &created, &expires, &r.Connections, &active)
	if errors.Is(err, sql.ErrNoRows) {
		return SessionRow{}, fmt.Errorf("session: %w", ErrNotFound)
	}
	if err != nil {
		return SessionRow{}, fmt.Errorf("reading session: %w", err)
	}
	r.CreatedAt, r.ExpiresAt = fromMS(created), fromMS(expires)
	if active > 0 {
		r.ActiveAt = fromMS(active)
	}
	return r, nil
}

// Count returns the number of stored sessions.
func (s *Sessions) Count(ctx context.Context) (int, error) {
	var n int
	if err := s.db.QueryRow(ctx, "SELECT COUNT(*) FROM sessions").Scan(&n); err != nil {
		return 0, fmt.Errorf("counting sessions: %w", err)
	}
	return n, nil
}

// sessionEnded is the PostgreSQL channel on which a replica tells the others that a session ended.
const sessionEnded = "kubelook_session_ended"

// Delete removes the session and, by cascade, its credentials, and tells the other replicas. Deleting a missing session
// is not an error.
func (s *Sessions) Delete(ctx context.Context, hash string) error {
	if _, err := s.changeAndTell(ctx, hash, "DELETE FROM sessions WHERE id_hash = ?", hash); err != nil {
		return fmt.Errorf("deleting session: %w", err)
	}
	return nil
}

// heldFor is the longest that an action keeps the credentials of a session whose time is over. No action runs as long: one
// that is still counted then was lost in a crash.
const heldFor = 24 * time.Hour

// unused is the condition on a session that no action needs. Its arguments are the time before which a session must have
// ended to go in any case, and now: a replica of the version before, during an upgrade, still keeps its actions as jobs.
const unused = "(runs <= 0 OR expires_at <= ?) AND NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.session_hash = sessions.id_hash AND jobs.status IN ('queued', 'running') AND jobs.lease_expires_at > ?)"

// over is the condition on a session whose time is over, or that no tab is connected for and nobody used for a while.
// Its arguments are now, and the time of the last use that is too long ago.
const over = "(expires_at <= ? OR (connections <= 0 AND active_at > 0 AND active_at <= ?))"

// DeleteIfOver removes the session when it is over and no action needs it any more; idle is how long it may go unused.
// It reports whether the session is gone.
func (s *Sessions) DeleteIfOver(ctx context.Context, hash string, now time.Time, idle time.Duration) (gone bool, err error) {
	deleted, err := s.changeAndTell(ctx, hash, "DELETE FROM sessions WHERE id_hash = ? AND "+over+" AND "+unused, hash, ms(now), ms(now.Add(-idle)), ms(now.Add(-heldFor)), ms(now))
	if err != nil {
		return false, fmt.Errorf("deleting session: %w", err)
	}
	if deleted {
		return true, nil
	}
	_, err = s.Get(ctx, hash)
	if errors.Is(err, ErrNotFound) {
		return true, nil
	}
	return false, err
}

func (s *Sessions) changeAndTell(ctx context.Context, hash, query string, args ...any) (changed bool, err error) {
	err = s.db.InTx(ctx, func(tx *Tx) error {
		res, err := tx.Exec(ctx, query, args...)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		changed = n > 0
		if changed && s.db.Dialect() == Postgres {
			_, err = tx.Exec(ctx, "SELECT pg_notify(?, ?)", sessionEnded, hash) // sent with the commit
		}
		return err
	})
	return changed, err
}

// DeleteExpired removes the sessions that are over, except those that an action still needs, and returns their hashes.
// The other replicas are told.
func (s *Sessions) DeleteExpired(ctx context.Context, now time.Time, idle time.Duration) ([]string, error) {
	var gone []string
	err := s.db.InTx(ctx, func(tx *Tx) error {
		rows, err := tx.Query(ctx, "DELETE FROM sessions WHERE "+over+" AND "+unused+" RETURNING id_hash", ms(now), ms(now.Add(-idle)), ms(now.Add(-heldFor)), ms(now))
		if err != nil {
			return err
		}
		defer func() { _ = rows.Close() }()
		for rows.Next() {
			var h string
			if err := rows.Scan(&h); err != nil {
				return err
			}
			gone = append(gone, h)
		}
		if err := rows.Err(); err != nil || s.db.Dialect() != Postgres {
			return err
		}
		if err := rows.Close(); err != nil {
			return err
		}
		for _, h := range gone {
			if _, err := tx.Exec(ctx, "SELECT pg_notify(?, ?)", sessionEnded, h); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("deleting expired sessions: %w", err)
	}
	return gone, nil
}

// DeleteAll removes every session.
func (s *Sessions) DeleteAll(ctx context.Context) error {
	if _, err := s.db.Exec(ctx, "DELETE FROM sessions"); err != nil {
		return fmt.Errorf("deleting the sessions: %w", err)
	}
	return nil
}

// Connected counts a browser tab that connected. It returns ErrNotFound when the session is gone.
func (s *Sessions) Connected(ctx context.Context, hash string) error {
	res, err := s.db.Exec(ctx, "UPDATE sessions SET connections = connections + 1 WHERE id_hash = ?", hash)
	if ok, err := won(res, err, "counting a connection"); err != nil {
		return err
	} else if !ok {
		return fmt.Errorf("session: %w", ErrNotFound)
	}
	return nil
}

// Disconnected uncounts a browser tab, and keeps when the user last did something in it (zero: not known).
func (s *Sessions) Disconnected(ctx context.Context, hash string, active time.Time) error {
	var at int64
	if !active.IsZero() {
		at = ms(active)
	}
	_, err := s.db.Exec(ctx, `UPDATE sessions SET connections = CASE WHEN connections > 0 THEN connections - 1 ELSE 0 END,
active_at = CASE WHEN active_at < ? THEN ? ELSE active_at END WHERE id_hash = ?`, at, at, hash)
	if err != nil {
		return fmt.Errorf("uncounting a connection: %w", err)
	}
	return nil
}

// ForgetConnections uncounts every tab and action of a database file, which has one replica: a crash leaves them counted. When their
// users last did something is not known, so their time starts again. With a server it does nothing: others have tabs.
func (s *Sessions) ForgetConnections(ctx context.Context, now time.Time) error {
	if s.db.Dialect() != SQLite {
		return nil
	}
	if _, err := s.db.Exec(ctx, "UPDATE sessions SET connections = 0, active_at = ? WHERE connections > 0", ms(now)); err != nil {
		return fmt.Errorf("uncounting connections: %w", err)
	}
	if _, err := s.db.Exec(ctx, "UPDATE sessions SET runs = 0 WHERE runs > 0"); err != nil {
		return fmt.Errorf("uncounting actions: %w", err)
	}
	return nil
}

// EndNow makes now the end of the session and tells the other replicas. It stays until DeleteIfOver removes it.
func (s *Sessions) EndNow(ctx context.Context, hash string, now time.Time) error {
	_, err := s.changeAndTell(ctx, hash, "UPDATE sessions SET expires_at = ? WHERE id_hash = ? AND expires_at > ?", ms(now), hash, ms(now))
	if err != nil {
		return fmt.Errorf("ending session: %w", err)
	}
	return nil
}

// Hold counts an action that runs with the credentials of the session: it is not deleted until Release, even when it is
// over. It returns ErrNotFound when the session is gone.
func (s *Sessions) Hold(ctx context.Context, hash string) error {
	res, err := s.db.Exec(ctx, "UPDATE sessions SET runs = runs + 1 WHERE id_hash = ?", hash)
	if ok, err := won(res, err, "holding a session"); err != nil {
		return err
	} else if !ok {
		return fmt.Errorf("session: %w", ErrNotFound)
	}
	return nil
}

// Release uncounts an action that ended.
func (s *Sessions) Release(ctx context.Context, hash string) error {
	if _, err := s.db.Exec(ctx, "UPDATE sessions SET runs = CASE WHEN runs > 0 THEN runs - 1 ELSE 0 END WHERE id_hash = ?", hash); err != nil {
		return fmt.Errorf("releasing a session: %w", err)
	}
	return nil
}

// Exists returns the subset of hashes that still exist, sorted.
func (s *Sessions) Exists(ctx context.Context, hashes []string) ([]string, error) {
	if len(hashes) == 0 {
		return nil, nil
	}
	args := make([]any, len(hashes))
	for i, h := range hashes {
		args[i] = h
	}
	q := "SELECT id_hash FROM sessions WHERE id_hash IN (?" + strings.Repeat(", ?", len(hashes)-1) + ")"
	rows, err := s.db.Query(ctx, q, args...)
	if err != nil {
		return nil, fmt.Errorf("checking sessions: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var out []string
	for rows.Next() {
		var h string
		if err := rows.Scan(&h); err != nil {
			return nil, fmt.Errorf("checking sessions: %w", err)
		}
		out = append(out, h)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("checking sessions: %w", err)
	}
	sort.Strings(out)
	return out, nil
}

// PutCredential inserts or replaces the credential identified by (session, kind, ref).
func (s *Sessions) PutCredential(ctx context.Context, hash string, c CredentialRow, now time.Time) error {
	_, err := s.db.Exec(ctx, `
INSERT INTO session_credentials (session_hash, kind, ref, sealed, expires_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT (session_hash, kind, ref) DO UPDATE SET sealed = excluded.sealed, expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
		hash, c.Kind, c.Ref, c.Sealed, optMS(c.ExpiresAt), ms(now))
	if err != nil {
		return fmt.Errorf("saving credential: %w", err)
	}
	return nil
}

// GetCredential returns one credential or ErrNotFound.
func (s *Sessions) GetCredential(ctx context.Context, hash, kind, ref string) (CredentialRow, error) {
	row := s.db.QueryRow(ctx,
		"SELECT kind, ref, sealed, expires_at FROM session_credentials WHERE session_hash = ? AND kind = ? AND ref = ?", hash, kind, ref)
	c, err := scanCredential(row)
	if errors.Is(err, sql.ErrNoRows) {
		return CredentialRow{}, fmt.Errorf("credential %s: %w", kind, ErrNotFound)
	}
	if err != nil {
		return CredentialRow{}, fmt.Errorf("reading credential: %w", err)
	}
	return c, nil
}

// ListCredentials returns the session's credentials of one kind, sorted by ref.
func (s *Sessions) ListCredentials(ctx context.Context, hash, kind string) ([]CredentialRow, error) {
	rows, err := s.db.Query(ctx,
		"SELECT kind, ref, sealed, expires_at FROM session_credentials WHERE session_hash = ? AND kind = ? ORDER BY ref", hash, kind)
	if err != nil {
		return nil, fmt.Errorf("listing credentials: %w", err)
	}
	defer func() { _ = rows.Close() }()
	var out []CredentialRow
	for rows.Next() {
		c, err := scanCredential(rows)
		if err != nil {
			return nil, fmt.Errorf("listing credentials: %w", err)
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("listing credentials: %w", err)
	}
	return out, nil
}

// DeleteCredential removes one credential. A missing credential is not an error.
func (s *Sessions) DeleteCredential(ctx context.Context, hash, kind, ref string) error {
	_, err := s.db.Exec(ctx, "DELETE FROM session_credentials WHERE session_hash = ? AND kind = ? AND ref = ?", hash, kind, ref)
	if err != nil {
		return fmt.Errorf("deleting credential: %w", err)
	}
	return nil
}

type scanner interface{ Scan(dest ...any) error }

func scanCredential(r scanner) (CredentialRow, error) {
	var c CredentialRow
	var exp int64
	if err := r.Scan(&c.Kind, &c.Ref, &c.Sealed, &exp); err != nil {
		return CredentialRow{}, err
	}
	if exp != 0 {
		c.ExpiresAt = fromMS(exp)
	}
	return c, nil
}

// optMS stores the zero time as 0 ("no expiry").
func optMS(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return ms(t)
}

// won reports whether an UPDATE changed exactly the row the caller meant.
func won(res sql.Result, err error, what string) (bool, error) {
	if err != nil {
		return false, fmt.Errorf("%s: %w", what, err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("%s: %w", what, err)
	}
	return n == 1, nil
}
