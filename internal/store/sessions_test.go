package store_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/store/storetest"
	"github.com/bdnix/kubelook/internal/testutil"
)

type sessionEnv struct {
	db       *store.DB
	sessions *store.Sessions
	userID   string
}

func newSessions(t *testing.T) sessionEnv {
	t.Helper()
	db := storetest.New(t)
	u, err := store.NewUsers(db, clock.NewFake(t0), func() string { return "u1" }).Upsert(t.Context(), "google", "s", "e@x", "n")
	require.NoError(t, err)
	return sessionEnv{db: db, sessions: store.NewSessions(db), userID: u.ID}
}

func (e sessionEnv) create(t *testing.T, hash string, expires time.Time) {
	t.Helper()
	require.NoError(t, e.sessions.Create(t.Context(), hash, e.userID, "csrf-"+hash, t0, expires))
}

func (e sessionEnv) count(t *testing.T, table string) int {
	t.Helper()
	return count(t, e.db, table)
}

func TestSessions_CreateThenGet(t *testing.T) {
	e := newSessions(t)
	e.create(t, "h1", t0.Add(12*time.Hour))
	got, err := e.sessions.Get(t.Context(), "h1")
	require.NoError(t, err)
	assert.Equal(t, store.SessionRow{
		Hash: "h1", UserID: e.userID, CSRFToken: "csrf-h1",
		CreatedAt: t0, ExpiresAt: t0.Add(12 * time.Hour), ActiveAt: t0,
	}, got)
}

func TestSessions_Get_Unknown_ErrNotFound(t *testing.T) {
	_, err := newSessions(t).sessions.Get(t.Context(), "nope")
	assert.ErrorIs(t, err, store.ErrNotFound)
}

func TestSessions_Create_UnknownUser_ReturnsError(t *testing.T) {
	e := newSessions(t)
	assert.Error(t, e.sessions.Create(t.Context(), "h", "ghost", "c", t0, t0.Add(time.Hour)))
}

func TestSessions_Delete_RemovesSessionAndCredentials(t *testing.T) {
	e := newSessions(t)
	e.create(t, "h1", t0.Add(time.Hour))
	e.create(t, "h2", t0.Add(time.Hour))
	require.NoError(t, e.sessions.PutCredential(t.Context(), "h1", store.CredentialRow{Kind: store.CredVaultToken, Sealed: "s"}, t0))
	require.NoError(t, e.sessions.PutCredential(t.Context(), "h2", store.CredentialRow{Kind: store.CredVaultToken, Sealed: "s"}, t0))

	require.NoError(t, e.sessions.Delete(t.Context(), "h1"))
	assert.Equal(t, 1, e.count(t, "sessions"))
	assert.Equal(t, 1, e.count(t, "session_credentials"))
	assert.NoError(t, e.sessions.Delete(t.Context(), "h1"), "deleting twice is not an error")
}

// oldJob stores a job as a replica of the version before does.
func (e sessionEnv) oldJob(t *testing.T, id, session, status string, lease time.Time) {
	t.Helper()
	_, err := e.db.Exec(t.Context(), `INSERT INTO jobs (id, user_id, session_hash, cluster, type, target, sealed_params, status, progress, message, offers, lease_owner, lease_expires_at, created_at, updated_at, finished_at)
VALUES (?, ?, ?, 'c', 'drain', '{}', '', ?, '{}', '', '[]', 'r', ?, 0, 0, 0)`, id, e.userID, session, status, lease.UnixMilli())
	require.NoError(t, err)
}

func TestSessions_DeleteExpired_KeepsTheOnesThatAnActionNeeds(t *testing.T) {
	e := newSessions(t)
	now := t0.Add(time.Hour)
	e.create(t, "over", now)
	e.create(t, "over-done", now)
	require.NoError(t, e.sessions.Hold(t.Context(), "over-done"))
	require.NoError(t, e.sessions.Release(t.Context(), "over-done"))
	e.create(t, "over-running", now)
	require.NoError(t, e.sessions.Hold(t.Context(), "over-running"))
	e.create(t, "current", now.Add(time.Millisecond))

	gone, err := e.sessions.DeleteExpired(t.Context(), now, 2*time.Hour)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{"over", "over-done"}, gone)
	left, err := e.sessions.Exists(t.Context(), []string{"over", "over-done", "over-running", "current"})
	require.NoError(t, err)
	assert.Equal(t, []string{"current", "over-running"}, left)

	require.NoError(t, e.sessions.DeleteAll(t.Context()))
	assert.Zero(t, e.count(t, "sessions"))
}

func TestSessions_DeleteIfOver(t *testing.T) {
	e := newSessions(t)
	now := t0.Add(time.Hour)
	e.create(t, "over", now)
	e.create(t, "current", now.Add(time.Hour))
	e.create(t, "needed", now)
	require.NoError(t, e.sessions.Hold(t.Context(), "needed"))
	for hash, want := range map[string]bool{"over": true, "unknown": true, "current": false, "needed": false} {
		gone, err := e.sessions.DeleteIfOver(t.Context(), hash, now, 2*time.Hour)
		require.NoError(t, err)
		assert.Equal(t, want, gone, hash)
	}
	assert.Equal(t, 2, e.count(t, "sessions"))
}

func TestSessions_Hold_CountsEachAction(t *testing.T) {
	e := newSessions(t)
	now := t0.Add(time.Hour)
	e.create(t, "h", now)
	gone := func(at time.Time) bool {
		ok, err := e.sessions.DeleteIfOver(t.Context(), "h", at, 2*time.Hour)
		require.NoError(t, err)
		return ok
	}
	require.NoError(t, e.sessions.Hold(t.Context(), "h"))
	require.NoError(t, e.sessions.Hold(t.Context(), "h"))
	require.NoError(t, e.sessions.Release(t.Context(), "h"))
	assert.False(t, gone(now), "one is left")
	require.NoError(t, e.sessions.Release(t.Context(), "h"))
	assert.True(t, gone(now))
	require.ErrorIs(t, e.sessions.Hold(t.Context(), "h"), store.ErrNotFound)
	require.NoError(t, e.sessions.Release(t.Context(), "h"))
}

// A replica that crashed does not release what it held.
func TestSessions_Hold_EndsInAnyCase_ADayAfterTheSession(t *testing.T) {
	e := newSessions(t)
	now := t0.Add(time.Hour)
	e.create(t, "h", now)
	require.NoError(t, e.sessions.Hold(t.Context(), "h"))
	gone, err := e.sessions.DeleteExpired(t.Context(), now.Add(24*time.Hour-time.Millisecond), 2*time.Hour)
	require.NoError(t, err)
	assert.Empty(t, gone)
	gone, err = e.sessions.DeleteExpired(t.Context(), now.Add(24*time.Hour), 2*time.Hour)
	require.NoError(t, err)
	assert.Equal(t, []string{"h"}, gone)
}

// During an upgrade a replica of the version before still runs its jobs, and renews their leases.
func TestSessions_AJobOfTheVersionBefore_KeepsItsSession_WhileItIsAlive(t *testing.T) {
	e := newSessions(t)
	now := t0.Add(time.Hour)
	for id, lease := range map[string]time.Time{"alive": now.Add(time.Second), "dead": now} {
		e.create(t, id, now)
		e.oldJob(t, "j-"+id, id, "running", lease)
	}
	e.create(t, "done", now)
	e.oldJob(t, "j-done", "done", "failed", now.Add(time.Second))
	gone, err := e.sessions.DeleteExpired(t.Context(), now, 2*time.Hour)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{"dead", "done"}, gone)
}

func TestSessions_ListenEnded_HearsOfEveryEnd(t *testing.T) {
	e := newSessions(t)
	e.create(t, "a", t0)
	e.create(t, "b", t0)
	if e.db.Dialect() == store.SQLite {
		require.ErrorIs(t, e.sessions.ListenEnded(t.Context(), nil, nil), store.ErrOneReplica)
		return
	}
	ctx, cancel := context.WithCancel(t.Context())
	ready, ended, done := make(chan struct{}), make(chan string, 4), make(chan error, 1)
	go func() { done <- e.sessions.ListenEnded(ctx, func() { close(ready) }, func(h string) { ended <- h }) }()
	testutil.Recv(t, ready)
	require.NoError(t, e.sessions.Delete(t.Context(), "nobody"))
	require.NoError(t, e.sessions.Delete(t.Context(), "a"))
	gone, err := e.sessions.DeleteIfOver(t.Context(), "b", t0, time.Hour)
	require.NoError(t, err)
	assert.True(t, gone)
	e.create(t, "c", t0.Add(time.Hour))
	require.NoError(t, e.sessions.EndNow(t.Context(), "c", t0))
	all, err := e.sessions.DeleteExpired(t.Context(), t0, time.Hour)
	require.NoError(t, err)
	assert.Equal(t, []string{"c"}, all)
	assert.Equal(t, "a", testutil.Recv(t, ended), "and nothing about a session that was not there")
	assert.Equal(t, "b", testutil.Recv(t, ended))
	assert.Equal(t, "c", testutil.Recv(t, ended), "its end")
	assert.Equal(t, "c", testutil.Recv(t, ended), "its removal")
	cancel()
	require.ErrorIs(t, testutil.Recv(t, done), context.Canceled)
}

func TestSessions_Exists_ReturnsSubset(t *testing.T) {
	e := newSessions(t)
	e.create(t, "h1", t0.Add(time.Hour))
	e.create(t, "h2", t0.Add(time.Hour))

	got, err := e.sessions.Exists(t.Context(), []string{"h2", "gone", "h1"})
	require.NoError(t, err)
	assert.Equal(t, []string{"h1", "h2"}, got)

	got, err = e.sessions.Exists(t.Context(), nil)
	require.NoError(t, err)
	assert.Empty(t, got)
}

func TestSessions_Credentials_PutGetListDelete(t *testing.T) {
	ctx := t.Context()
	e := newSessions(t)
	e.create(t, "h1", t0.Add(time.Hour))

	exp := t0.Add(30 * time.Minute)
	require.NoError(t, e.sessions.PutCredential(ctx, "h1", store.CredentialRow{Kind: store.CredKubeconfig, Ref: "prod", Sealed: "s1", ExpiresAt: exp}, t0))
	require.NoError(t, e.sessions.PutCredential(ctx, "h1", store.CredentialRow{Kind: store.CredKubeconfig, Ref: "dev", Sealed: "s2"}, t0))
	require.NoError(t, e.sessions.PutCredential(ctx, "h1", store.CredentialRow{Kind: store.CredVaultToken, Sealed: "tok"}, t0))

	got, err := e.sessions.GetCredential(ctx, "h1", store.CredKubeconfig, "prod")
	require.NoError(t, err)
	assert.Equal(t, store.CredentialRow{Kind: "kubeconfig", Ref: "prod", Sealed: "s1", ExpiresAt: exp}, got)

	got, err = e.sessions.GetCredential(ctx, "h1", store.CredKubeconfig, "dev")
	require.NoError(t, err)
	assert.True(t, got.ExpiresAt.IsZero(), "no expiry is the zero time")

	list, err := e.sessions.ListCredentials(ctx, "h1", store.CredKubeconfig)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, []string{"dev", "prod"}, []string{list[0].Ref, list[1].Ref})

	// upsert replaces
	require.NoError(t, e.sessions.PutCredential(ctx, "h1", store.CredentialRow{Kind: store.CredKubeconfig, Ref: "prod", Sealed: "s1b"}, t0))
	got, _ = e.sessions.GetCredential(ctx, "h1", store.CredKubeconfig, "prod")
	assert.Equal(t, "s1b", got.Sealed)
	assert.Equal(t, 3, e.count(t, "session_credentials"))

	require.NoError(t, e.sessions.DeleteCredential(ctx, "h1", store.CredKubeconfig, "prod"))
	_, err = e.sessions.GetCredential(ctx, "h1", store.CredKubeconfig, "prod")
	assert.ErrorIs(t, err, store.ErrNotFound)
	assert.Equal(t, 2, e.count(t, "session_credentials"))
}

func TestSessions_PutCredential_MissingSession_ReturnsError(t *testing.T) {
	e := newSessions(t)
	err := e.sessions.PutCredential(t.Context(), "ghost", store.CredentialRow{Kind: store.CredVaultToken, Sealed: "x"}, t0)
	assert.Error(t, err)
}

func TestSessions_CredentialKindConstants(t *testing.T) {
	assert.Equal(t, "vault_token", store.CredVaultToken)
	assert.Equal(t, "kubeconfig", store.CredKubeconfig)
	assert.Equal(t, "cluster_cred", store.CredClusterCred)
	assert.Equal(t, "cluster_role", store.CredClusterRole)
	assert.Equal(t, "helm_repo", store.CredHelmRepo)
}

func TestSessions_Count_CountsEveryStoredSession(t *testing.T) {
	e := newSessions(t)
	got, err := e.sessions.Count(t.Context())
	require.NoError(t, err)
	assert.Equal(t, 0, got)

	e.create(t, "h1", t0.Add(time.Hour))
	e.create(t, "h2", t0.Add(time.Hour))
	got, err = e.sessions.Count(t.Context())
	require.NoError(t, err)
	assert.Equal(t, 2, got)
}

func TestSessions_TheDatabaseFails_SoDoesRemoving(t *testing.T) {
	e := newSessions(t)
	require.NoError(t, e.db.Close())
	_, err := e.sessions.DeleteExpired(t.Context(), t0, time.Hour)
	require.Error(t, err)
	require.Error(t, e.sessions.EndNow(t.Context(), "h", t0))
	require.Error(t, e.sessions.Connected(t.Context(), "h"))
	require.Error(t, e.sessions.Disconnected(t.Context(), "h", t0))
	require.Error(t, e.sessions.DeleteAll(t.Context()))
	require.Error(t, e.sessions.Delete(t.Context(), "h"))
	_, err = e.sessions.DeleteIfOver(t.Context(), "h", t0, time.Hour)
	require.Error(t, err)
}

func TestSessions_Connections_AndTheLastUse(t *testing.T) {
	e := newSessions(t)
	e.create(t, "h", t0.Add(6*time.Hour))
	get := func() (int, time.Time) {
		r, err := e.sessions.Get(t.Context(), "h")
		require.NoError(t, err)
		return r.Connections, r.ActiveAt
	}
	require.NoError(t, e.sessions.Connected(t.Context(), "h"))
	require.NoError(t, e.sessions.Connected(t.Context(), "h"))
	require.NoError(t, e.sessions.Disconnected(t.Context(), "h", t0.Add(20*time.Minute)))
	n, at := get()
	assert.Equal(t, 1, n)
	assert.Equal(t, t0.Add(20*time.Minute), at)
	require.NoError(t, e.sessions.Disconnected(t.Context(), "h", t0.Add(10*time.Minute)))
	require.NoError(t, e.sessions.Disconnected(t.Context(), "h", time.Time{}))
	n, at = get()
	assert.Zero(t, n, "never below none")
	assert.Equal(t, t0.Add(20*time.Minute), at, "the latest of what the tabs said")
	require.ErrorIs(t, e.sessions.Connected(t.Context(), "nobody"), store.ErrNotFound)
}

func TestSessions_DeleteExpired_TheOnesNobodyUses(t *testing.T) {
	e := newSessions(t)
	end := t0.Add(6 * time.Hour)
	e.create(t, "left", end)
	e.create(t, "connected", end)
	require.NoError(t, e.sessions.Connected(t.Context(), "connected"))
	e.create(t, "earlier-version", end)
	_, err := e.db.Exec(t.Context(), "UPDATE sessions SET active_at = 0 WHERE id_hash = 'earlier-version'")
	require.NoError(t, err)
	gone, err := e.sessions.DeleteExpired(t.Context(), t0.Add(29*time.Minute), 30*time.Minute)
	require.NoError(t, err)
	assert.Empty(t, gone)
	gone, err = e.sessions.DeleteExpired(t.Context(), t0.Add(30*time.Minute), 30*time.Minute)
	require.NoError(t, err)
	assert.Equal(t, []string{"left"}, gone)
}

func TestSessions_ForgetConnections_OnlyWithADatabaseFile(t *testing.T) {
	e := newSessions(t)
	e.create(t, "h", t0.Add(6*time.Hour))
	require.NoError(t, e.sessions.Connected(t.Context(), "h"))
	require.NoError(t, e.sessions.ForgetConnections(t.Context(), t0.Add(time.Hour)))
	r, err := e.sessions.Get(t.Context(), "h")
	require.NoError(t, err)
	if e.db.Dialect() == store.Postgres {
		assert.Equal(t, 1, r.Connections, "a tab of another replica")
		return
	}
	assert.Zero(t, r.Connections)
	assert.Equal(t, t0.Add(time.Hour), r.ActiveAt)
}
