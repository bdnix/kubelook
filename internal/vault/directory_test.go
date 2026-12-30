package vault_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/testutil/fakevault"
	"github.com/bdnix/kubelook/internal/vault"
)

func TestNormalizeAddress(t *testing.T) {
	for in, want := range map[string]string{
		"https://vault.example.org":                      "https://vault.example.org",
		"https://Vault.Example.org:443/":                 "https://vault.example.org",
		"http://vault:80":                                "http://vault",
		"http://vault:8200/":                             "http://vault:8200",
		"vault.example.org":                              "https://vault.example.org",
		"vault.example.org:8200":                         "https://vault.example.org:8200",
		"https://example.org/vault/":                     "https://example.org/vault",
		"https://vault.example.org/ui/vault/secrets?a=b": "https://vault.example.org",
		"https://[2001:DB8::1]:443":                      "https://[2001:db8::1]",
	} {
		got, err := vault.NormalizeAddress(in)
		require.NoError(t, err, in)
		assert.Equal(t, want, got, in)
	}
	got, err := vault.NormalizeAddress(" https://vault ")
	require.NoError(t, err)
	assert.Equal(t, "https://vault", got)
	for _, in := range []string{"", "  ", "ftp://vault", "https://", "file:///etc/passwd", "https://user:pw@vault", "https://a b", "://x"} {
		_, err := vault.NormalizeAddress(in)
		var ae *apperr.APIError
		require.ErrorAs(t, err, &ae, in)
		assert.Equal(t, http.StatusBadRequest, ae.Status, in)
	}
}

func TestDirectory_Resolve(t *testing.T) {
	open, err := vault.NewDirectory(vault.DirectoryConfig{Default: "https://main.example/"})
	require.NoError(t, err)
	got, err := open.Resolve("")
	require.NoError(t, err)
	assert.Equal(t, "https://main.example", got, "no address means the operator's")
	got, err = open.Resolve("other.example")
	require.NoError(t, err)
	assert.Equal(t, "https://other.example", got)
	assert.True(t, open.Trusted("https://main.example"))
	assert.False(t, open.Trusted("https://other.example"))

	limited, err := vault.NewDirectory(vault.DirectoryConfig{Default: "https://main.example", Allowed: []string{"https://eu.example"}})
	require.NoError(t, err)
	for _, a := range []string{"https://main.example", "https://EU.example/"} {
		got, err = limited.Resolve(a)
		require.NoError(t, err)
		assert.True(t, limited.Trusted(got))
	}
	_, err = limited.Resolve("https://other.example")
	var ae *apperr.APIError
	require.ErrorAs(t, err, &ae)
	assert.Equal(t, http.StatusForbidden, ae.Status)
	assert.Contains(t, ae.Message, "other.example")

	none, err := vault.NewDirectory(vault.DirectoryConfig{})
	require.NoError(t, err)
	_, err = none.Resolve("")
	require.Error(t, err)
	assert.False(t, none.Trusted(""))

	_, err = vault.NewDirectory(vault.DirectoryConfig{Default: "ftp://x"})
	require.ErrorContains(t, err, "vault.address")
	_, err = vault.NewDirectory(vault.DirectoryConfig{Allowed: []string{"ftp://x"}})
	require.ErrorContains(t, err, "vault.allowedAddresses")
}

func TestDirectory_API_UsesTheOperatorsConnectionOnlyForTheOperatorsVaults(t *testing.T) {
	fv := fakevault.New()
	t.Cleanup(fv.Close)
	fv.AddToken("tok", fakevault.Token{EntityID: "e"})
	refuse := &http.Client{Transport: refusing{}}

	d, err := vault.NewDirectory(vault.DirectoryConfig{Allowed: []string{fv.URL()}, Operator: fv.Client(), User: refuse})
	require.NoError(t, err)
	_, err = d.API(fv.URL()).LookupSelf(t.Context(), "tok")
	require.NoError(t, err)

	d, err = vault.NewDirectory(vault.DirectoryConfig{Operator: fv.Client(), User: refuse})
	require.NoError(t, err)
	_, err = d.API(fv.URL()).LookupSelf(t.Context(), "tok")
	require.ErrorIs(t, err, vault.ErrUnreachable)
}

type refusing struct{}

func (refusing) RoundTrip(*http.Request) (*http.Response, error) { return nil, http.ErrHandlerTimeout }

func TestClient_AnythingElseAtTheAddress_IsNotAVault(t *testing.T) {
	for _, status := range []int{http.StatusOK, http.StatusNotFound, http.StatusForbidden} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(status)
			_, _ = w.Write([]byte("<html>hello</html>"))
		}))
		_, err := vault.NewClient(srv.URL, srv.Client()).LookupSelf(t.Context(), "tok")
		srv.Close()
		require.ErrorIs(t, err, vault.ErrNotVault, status)
	}
}

func TestClient_Roles(t *testing.T) {
	f, c := newFake(t)
	got, err := c.Roles(t.Context(), secretToken, "kubernetes/prod")
	require.NoError(t, err, "a token that may not list them")
	assert.Empty(t, got)
	f.SetRoles("kubernetes/prod", "admin", "viewer")
	got, err = c.Roles(t.Context(), secretToken, "kubernetes/prod")
	require.NoError(t, err)
	assert.Equal(t, []string{"admin", "viewer"}, got)
	f.HangUp(true)
	_, err = c.Roles(t.Context(), secretToken, "kubernetes/prod")
	require.ErrorIs(t, err, vault.ErrUnreachable)
}
