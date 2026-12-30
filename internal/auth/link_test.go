package auth_test

import (
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/auth"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/testutil"
)

// linkEnv is the sign-in env with a Link in place of the provider.
func linkEnv(t *testing.T) (*signinEnv, *auth.Link) {
	t.Helper()
	e := newSigninEnv(t)
	l := auth.NewLink(auth.NewHandlers(auth.Deps{
		PublicURL: publicURL + "/", Clock: e.clock, Rand: testutil.Rand("link"), Users: e.users, Sessions: e.sessions,
		Audit: audit.NewRecorder(e.db, e.clock, e.auditOut, store.NewID), Log: slog.New(slog.NewJSONHandler(e.logs, nil)), Local: true,
		Fail: func(w http.ResponseWriter, _ *http.Request, _ error) { w.WriteHeader(http.StatusInternalServerError) },
	}), "Ada")
	mux := http.NewServeMux()
	l.Register(mux)
	e.handler = mux
	return e, l
}

func open(e *signinEnv, link string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	return e.do(httptest.NewRequest(http.MethodGet, strings.TrimPrefix(link, publicURL), nil), cookies...)
}

func TestLink_SignsInOnce(t *testing.T) {
	e, l := linkEnv(t)
	link, err := l.New()
	require.NoError(t, err)
	require.True(t, strings.HasPrefix(link, publicURL+"/auth/local/open?key="), link)

	w := open(e, link)
	assert.Equal(t, http.StatusFound, w.Code)
	assert.Equal(t, "/", w.Header().Get("Location"))
	c := cookieNamed(w, "kubelook_session")
	require.NotNil(t, c)
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.AddCookie(c)
	s, err := e.sessions.Load(t.Context(), r)
	require.NoError(t, err)
	u, err := e.users.Get(t.Context(), s.UserID)
	require.NoError(t, err)
	assert.Equal(t, "local", u.Provider)
	assert.Equal(t, "Ada", u.Name)
	assert.Contains(t, e.auditOut.String(), `"verb":"sign-in"`)

	again := open(e, link)
	assert.Equal(t, "/?signin_error=link", again.Header().Get("Location"))
	assert.Nil(t, cookieNamed(again, "kubelook_session"))
	assert.Equal(t, "/", open(e, link, c).Header().Get("Location"), "the browser that used it stays signed in")

	key, err := url.Parse(link)
	require.NoError(t, err)
	assert.NotContains(t, e.logs.String()+e.auditOut.String(), key.Query().Get("key"))
}

func TestLink_OnlyTheNewestWorks_AndNothingElseDoes(t *testing.T) {
	e, l := linkEnv(t)
	for _, guess := range []string{"/auth/local/open", "/auth/local/open?key=", "/auth/local/open?key=x"} {
		assert.Equal(t, "/?signin_error=link", open(e, guess).Header().Get("Location"), "before there is a link: "+guess)
	}
	first, err := l.New()
	require.NoError(t, err)
	second, err := l.New()
	require.NoError(t, err)
	assert.NotEqual(t, first, second)
	for _, bad := range []string{first, "/auth/local/open?key=", "/auth/local/open?key=x"} {
		assert.Nil(t, cookieNamed(open(e, bad), "kubelook_session"), bad)
	}
	assert.NotNil(t, cookieNamed(open(e, second), "kubelook_session"), "a wrong key does not use the link up")
}

func TestLink_TheSignInPageLearnsThatThereIsOne(t *testing.T) {
	e, _ := linkEnv(t)
	assert.JSONEq(t, `{"providers":[],"local":true}`, e.do(httptest.NewRequest(http.MethodGet, "/api/v1/auth/providers", nil)).Body.String())
}

type noRandom struct{}

func (noRandom) Read([]byte) (int, error) { return 0, errors.New("no randomness") }

func TestLink_Failures(t *testing.T) {
	_, err := auth.NewLink(auth.NewHandlers(auth.Deps{Rand: noRandom{}}), "Ada").New()
	require.Error(t, err, "never a link that can be guessed")

	e, l := linkEnv(t)
	link, err := l.New()
	require.NoError(t, err)
	require.NoError(t, e.db.Close())
	w := open(e, link)
	assert.Equal(t, http.StatusInternalServerError, w.Code)
	assert.Nil(t, cookieNamed(w, "kubelook_session"))
}
