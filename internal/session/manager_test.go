package session_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"regexp"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/store/storetest"
	"github.com/bdnix/kubelook/internal/testutil"
)

var t0 = time.Date(2026, 11, 13, 12, 0, 0, 0, time.UTC)

type env struct {
	m      *session.Manager
	fake   *clock.Fake
	db     *store.DB
	store  *store.Sessions
	userID string
}

func newEnv(t *testing.T, secure bool) env {
	t.Helper()
	db := storetest.New(t)
	fake := clock.NewFake(t0)
	u, err := store.NewUsers(db, fake, func() string { return "u1" }).Upsert(t.Context(), "google", "s", "e@x", "n")
	require.NoError(t, err)
	st := store.NewSessions(db)
	m := session.NewManager(session.Deps{
		Store: st, Clock: fake, Rand: testutil.Rand("seed"), Log: nopLogger(),
		MaxLifetime: 12 * time.Hour, CookieSecure: secure,
	})
	return env{m: m, fake: fake, db: db, store: st, userID: u.ID}
}

func (e env) request(id string) *http.Request {
	r := httptest.NewRequest(http.MethodGet, "/api/v1/x", nil)
	if id != "" {
		r.AddCookie(&http.Cookie{Name: "kubelook_session", Value: id})
	}
	return r
}

func TestCreate_IDAndCSRFAre43CharBase64URL_StoreHoldsOnlyHash(t *testing.T) {
	e := newEnv(t, false)
	id, s, err := e.m.Create(t.Context(), e.userID)
	require.NoError(t, err)

	b64 := regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
	assert.Regexp(t, b64, id)
	assert.Regexp(t, b64, s.CSRFToken)
	assert.NotEqual(t, id, s.CSRFToken)

	sum := sha256.Sum256([]byte(id))
	assert.Equal(t, hex.EncodeToString(sum[:]), session.Hash(id))
	assert.Equal(t, session.Hash(id), s.Hash)
	assert.Equal(t, e.userID, s.UserID)
	assert.Equal(t, t0, s.CreatedAt)
	assert.Equal(t, t0.Add(12*time.Hour), s.ExpiresAt)

	var stored string
	require.NoError(t, e.db.QueryRow(t.Context(), "SELECT id_hash FROM sessions").Scan(&stored))
	assert.Equal(t, session.Hash(id), stored)
	var n int
	require.NoError(t, e.db.QueryRow(t.Context(), "SELECT COUNT(*) FROM sessions WHERE id_hash = ? OR csrf_token = ?", id, id).Scan(&n))
	assert.Zero(t, n, "the plain session ID is never stored")
}

func TestCreate_TwoSessionsDiffer(t *testing.T) {
	e := newEnv(t, false)
	a, _, _ := e.m.Create(t.Context(), e.userID)
	b, _, _ := e.m.Create(t.Context(), e.userID)
	assert.NotEqual(t, a, b)
}

func TestCreate_RandomSourceFails_ReturnsError(t *testing.T) {
	e := newEnv(t, false)
	m := session.NewManager(session.Deps{Store: e.store, Clock: e.fake, Rand: failingReader{}, Log: nopLogger(), MaxLifetime: time.Hour})
	_, _, err := m.Create(t.Context(), e.userID)
	assert.Error(t, err)
}

func TestCreate_UnknownUser_ReturnsError(t *testing.T) {
	_, _, err := newEnv(t, false).m.Create(t.Context(), "ghost")
	assert.Error(t, err)
}

func TestSetCookie_Attributes(t *testing.T) {
	for _, secure := range []bool{false, true} {
		e := newEnv(t, secure)
		rec := httptest.NewRecorder()
		e.m.SetCookie(rec, "the-id")
		cookies := rec.Result().Cookies()
		require.Len(t, cookies, 1)
		c := cookies[0]
		assert.Equal(t, "kubelook_session", c.Name)
		assert.Equal(t, "the-id", c.Value)
		assert.Equal(t, "/", c.Path)
		assert.True(t, c.HttpOnly)
		assert.Equal(t, http.SameSiteLaxMode, c.SameSite)
		assert.Equal(t, secure, c.Secure)
		assert.Zero(t, c.MaxAge, "session cookie")
		assert.True(t, c.Expires.IsZero(), "session cookie")
	}
}

func TestClearCookie_ExpiresTheCookie(t *testing.T) {
	rec := httptest.NewRecorder()
	newEnv(t, true).m.ClearCookie(rec)
	c := rec.Result().Cookies()[0]
	assert.Equal(t, "kubelook_session", c.Name)
	assert.Empty(t, c.Value)
	assert.Equal(t, -1, c.MaxAge)
	assert.True(t, c.HttpOnly)
	assert.True(t, c.Secure)
}

func TestLoad_ValidCookie_ReturnsSession(t *testing.T) {
	e := newEnv(t, false)
	id, created, _ := e.m.Create(t.Context(), e.userID)
	got, err := e.m.Load(t.Context(), e.request(id))
	require.NoError(t, err)
	assert.Equal(t, created, got)
}

func TestLoad_NoCookieOrUnknownCookie_ErrUnauthenticated(t *testing.T) {
	e := newEnv(t, false)
	for _, id := range []string{"", "not-a-session"} {
		_, err := e.m.Load(t.Context(), e.request(id))
		assert.ErrorIs(t, err, apperr.ErrUnauthenticated, id)
	}
}

func TestLoad_WritesNothing_AndTheSessionLastsItsTimeWhateverTheUserDoes(t *testing.T) {
	e := newEnv(t, false)
	id, s, _ := e.m.Create(t.Context(), e.userID)
	closed := make(chan struct{}, 1)
	e.m.Registry().Register(s.Hash, session.Streams, func() error { closed <- struct{}{}; return nil })
	changes := func() (n int) {
		require.NoError(t, e.db.QueryRow(t.Context(), "SELECT last_seen_at FROM sessions").Scan(&n))
		return n
	}
	before := changes()

	e.fake.Advance(11 * time.Hour) // nobody touched it
	_, err := e.m.Load(t.Context(), e.request(id))
	require.NoError(t, err)
	assert.Equal(t, before, changes())
	testutil.NoRecv(t, closed)

	e.fake.Advance(time.Hour)
	testutil.Recv(t, closed)
	_, err = e.store.Get(t.Context(), s.Hash)
	require.ErrorIs(t, err, store.ErrNotFound, "gone with nobody asking for it")
	_, err = e.m.Load(t.Context(), e.request(id))
	assert.ErrorIs(t, err, apperr.ErrUnauthenticated)
}

func TestLoad_ASessionOfAnotherReplica_EndsInTimeHereToo(t *testing.T) {
	e := newEnv(t, false)
	id, s, _ := e.m.Create(t.Context(), e.userID)
	other := session.NewManager(session.Deps{Store: e.store, Clock: e.fake, Rand: testutil.Rand("other"), Log: nopLogger(), MaxLifetime: 12 * time.Hour})
	_, err := other.Load(t.Context(), e.request(id))
	require.NoError(t, err)
	closed := make(chan struct{}, 1)
	other.Registry().Register(s.Hash, session.Streams, func() error { closed <- struct{}{}; return nil })
	e.fake.Advance(12 * time.Hour)
	testutil.Recv(t, closed)
}

func TestLoad_AfterTheEnd_WithoutATimer_IsRefused(t *testing.T) {
	e := newEnv(t, false)
	require.NoError(t, e.store.Create(t.Context(), session.Hash("old"), e.userID, "c", t0.Add(-time.Hour), t0))
	_, err := e.m.Load(t.Context(), e.request("old"))
	require.ErrorIs(t, err, apperr.ErrUnauthenticated)
	_, err = e.store.Get(t.Context(), session.Hash("old"))
	assert.ErrorIs(t, err, store.ErrNotFound)
}

func TestCreate_RemovesTheSessionsThatAreOver(t *testing.T) {
	e := newEnv(t, false)
	require.NoError(t, e.store.Create(t.Context(), "old", e.userID, "c", t0.Add(-time.Hour), t0))
	_, _, err := e.m.Create(t.Context(), e.userID)
	require.NoError(t, err)
	_, err = e.store.Get(t.Context(), "old")
	assert.ErrorIs(t, err, store.ErrNotFound)
}

func TestExpire_ARunningJobKeepsTheCredentialsButNoStream(t *testing.T) {
	e := newEnv(t, false)
	_, s, _ := e.m.Create(t.Context(), e.userID)
	jobs := store.NewJobs(e.db)
	require.NoError(t, jobs.Insert(t.Context(), store.JobRow{
		ID: "j", UserID: e.userID, SessionHash: s.Hash, Type: "drain", Target: "{}", Status: store.JobRunning, Progress: "{}", Offers: "[]",
		LeaseOwner: "r", LeaseExpiresAt: t0, CreatedAt: t0, UpdatedAt: t0,
	}))
	closed := make(chan string, 4)
	for _, name := range []string{session.Streams, "v:prod"} {
		e.m.Registry().Register(s.Hash, name, func() error { closed <- name; return nil })
	}
	e.m.Expire(t.Context(), s.Hash) // too early: nothing happens
	testutil.NoRecv(t, closed)

	e.fake.Advance(12 * time.Hour)
	assert.Equal(t, session.Streams, testutil.Recv(t, closed))
	testutil.NoRecv(t, closed)
	_, err := e.store.Get(t.Context(), s.Hash)
	require.NoError(t, err, "the job signs in to the cluster with it")

	_, err = jobs.Finish(t.Context(), "j", "r", store.JobSucceeded, "", "[]", e.fake.Now())
	require.NoError(t, err)
	e.m.Expire(t.Context(), s.Hash)
	assert.Equal(t, "v:prod", testutil.Recv(t, closed))
	_, err = e.store.Get(t.Context(), s.Hash)
	assert.ErrorIs(t, err, store.ErrNotFound)
}

func TestEnd_DeletesSessionAndCredentials_RunsClosersOnceInOrder(t *testing.T) {
	e := newEnv(t, false)
	_, s, _ := e.m.Create(t.Context(), e.userID)
	require.NoError(t, e.store.PutCredential(t.Context(), s.Hash, store.CredentialRow{Kind: store.CredVaultToken, Sealed: "x"}, t0))

	var order []string
	boomA, boomC := errors.New("boom a"), errors.New("boom c")
	reg := e.m.Registry()
	reg.Register(s.Hash, "a", func() error { order = append(order, "a"); return boomA })
	reg.Register(s.Hash, "b", func() error { order = append(order, "b"); return nil })
	reg.Register(s.Hash, "c", func() error { order = append(order, "c"); return boomC })

	err := e.m.End(t.Context(), s.Hash)
	assert.ErrorIs(t, err, boomA)
	assert.ErrorIs(t, err, boomC)
	assert.Equal(t, []string{"a", "b", "c"}, order)

	_, err = e.store.Get(t.Context(), s.Hash)
	assert.ErrorIs(t, err, store.ErrNotFound)
	_, err = e.store.GetCredential(t.Context(), s.Hash, store.CredVaultToken, "")
	assert.ErrorIs(t, err, store.ErrNotFound)

	require.NoError(t, e.m.End(t.Context(), s.Hash))
	assert.Equal(t, []string{"a", "b", "c"}, order, "closers run exactly once")
}

func TestEnd_StoreFailure_StillRunsClosersAndReportsError(t *testing.T) {
	e := newEnv(t, false)
	_, s, _ := e.m.Create(t.Context(), e.userID)
	ran := false
	e.m.Registry().Register(s.Hash, "a", func() error { ran = true; return nil })
	require.NoError(t, e.db.Close())
	assert.Error(t, e.m.End(t.Context(), s.Hash))
	assert.True(t, ran)
}

func TestRunSignOuts_ClosesWhatIsOpenForASessionThatEndedElsewhere(t *testing.T) {
	e := newEnv(t, false)
	if e.db.Dialect() == store.SQLite {
		e.m.RunSignOuts(t.Context()) // returns: a database file has one replica
		return
	}
	_, alive, _ := e.m.Create(t.Context(), e.userID)
	_, before, _ := e.m.Create(t.Context(), e.userID)
	_, after, _ := e.m.Create(t.Context(), e.userID)
	closed := make(chan string, 4)
	for name, s := range map[string]session.Session{"alive": alive, "before": before, "after": after} {
		e.m.Registry().Register(s.Hash, name, func() error { closed <- name; return nil })
	}
	require.NoError(t, e.store.Delete(t.Context(), before.Hash)) // another replica, before this one listens

	ctx, cancel := contextWithCancel(t)
	done := runAsync(func() { e.m.RunSignOuts(ctx) })
	assert.Equal(t, "before", testutil.Recv(t, closed))
	require.NoError(t, e.store.Delete(t.Context(), after.Hash))
	assert.Equal(t, "after", testutil.Recv(t, closed))
	cancel()
	testutil.Recv(t, done)
	testutil.NoRecv(t, closed)
	assert.Equal(t, 1, e.m.Registry().Count(alive.Hash))
}

// listening is a manager that hears of ended sessions through listen.
func (e env) listening(listen func(ctx context.Context, ready func(), ended func(string)) error) *session.Manager {
	return session.NewManager(session.Deps{
		Store: e.store, Clock: e.fake, Rand: testutil.Rand("l"), Log: nopLogger(), MaxLifetime: 12 * time.Hour, Listen: listen,
	})
}

func TestRunSignOuts_AfterALostConnection_ListensAgainAndLooksUpWhatItMissed(t *testing.T) {
	e := newEnv(t, false)
	_, s, _ := e.m.Create(t.Context(), e.userID)
	tries := 0
	m := e.listening(func(ctx context.Context, ready func(), _ func(string)) error {
		if tries++; tries == 1 {
			return errors.New("connection lost")
		}
		ready()
		<-ctx.Done()
		return ctx.Err()
	})
	closed := make(chan string, 1)
	m.Registry().Register(s.Hash, "stream", func() error { closed <- "stream"; return nil })
	ctx, cancel := contextWithCancel(t)
	done := runAsync(func() { m.RunSignOuts(ctx) })
	e.fake.BlockUntil(2)                                    // the end of the session, and the wait
	require.NoError(t, e.store.Delete(t.Context(), s.Hash)) // nobody listens now
	testutil.NoRecv(t, closed)
	e.fake.Advance(5 * time.Second)
	assert.Equal(t, "stream", testutil.Recv(t, closed))
	cancel()
	testutil.Recv(t, done)
}

func TestRunSignOuts_WithoutNotifications_LooksEveryFiveSeconds(t *testing.T) {
	e := newEnv(t, false)
	_, alive, _ := e.m.Create(t.Context(), e.userID)
	_, gone, _ := e.m.Create(t.Context(), e.userID)
	m := e.listening(func(context.Context, func(), func(string)) error { return store.ErrNoNotifications })
	closed := make(chan string, 2)
	for name, s := range map[string]session.Session{"alive": alive, "gone": gone} {
		m.Registry().Register(s.Hash, name, func() error { closed <- name; return nil })
	}
	ctx, cancel := contextWithCancel(t)
	done := runAsync(func() { m.RunSignOuts(ctx) })
	e.fake.BlockUntil(3) // the ends of the two sessions, and the ticker
	require.NoError(t, e.store.Delete(t.Context(), gone.Hash))
	e.fake.Advance(5 * time.Second)
	assert.Equal(t, "gone", testutil.Recv(t, closed))
	testutil.NoRecv(t, closed)
	cancel()
	testutil.Recv(t, done)
}

func TestRunSignOuts_StopsWhileItWaitsToListenAgain(t *testing.T) {
	e := newEnv(t, false)
	m := e.listening(func(context.Context, func(), func(string)) error { return errors.New("connection lost") })
	ctx, cancel := contextWithCancel(t)
	done := runAsync(func() { m.RunSignOuts(ctx) })
	e.fake.BlockUntil(1)
	cancel()
	testutil.Recv(t, done)
}

func TestExpire_TheDatabaseFails_TheStreamsCloseAllTheSame(t *testing.T) {
	e := newEnv(t, false)
	_, s, _ := e.m.Create(t.Context(), e.userID)
	closed := make(chan string, 2)
	e.m.Registry().Register(s.Hash, session.Streams, func() error { closed <- "stream"; return errors.New("already gone") })
	require.NoError(t, e.db.Close())
	e.fake.Advance(12 * time.Hour)
	assert.Equal(t, "stream", testutil.Recv(t, closed))
}

func TestRunSignOuts_TheDatabaseFails_NothingIsClosedOnASuspicion(t *testing.T) {
	e := newEnv(t, false)
	_, s, _ := e.m.Create(t.Context(), e.userID)
	m := e.listening(func(_ context.Context, ready func(), _ func(string)) error {
		ready() // nothing is open yet: nothing to look up
		return store.ErrNoNotifications
	})
	ctx, cancel := contextWithCancel(t)
	done := runAsync(func() { m.RunSignOuts(ctx) })
	e.fake.BlockUntil(2)
	closed := make(chan string, 1)
	m.Registry().Register(s.Hash, "stream", func() error { closed <- "stream"; return nil })
	require.NoError(t, e.db.Close())
	e.fake.Advance(5 * time.Second)
	e.fake.Advance(5 * time.Second)
	cancel()
	testutil.Recv(t, done)
	testutil.NoRecv(t, closed)
}
