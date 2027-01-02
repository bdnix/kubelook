package cluster_test

import (
	"context"
	"crypto/tls"
	"encoding/pem"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"k8s.io/client-go/rest"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/cluster"
	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/crypto"
	"github.com/bdnix/kubelook/internal/egress"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/testutil/fakevault"
)

const (
	apiHost  = "https://api.prod.example:6443"
	credsMsg = "a ClusterRoleBinding cannot ref a Role"
)

type openerEnv struct {
	*env
	op *cluster.Opener
}

func newOpenerEnv(t *testing.T) *openerEnv {
	t.Helper()
	e := newEnv(t)
	e.cfg.Vault.CredsNamespace = "itops"
	e.cfg.Vault.TokenTTL = config.Duration(30 * time.Minute)
	e.cfg.Vault.RemintBefore = config.Duration(5 * time.Minute)
	e.cfg.Vault.CandidateRoles = []string{"devops-role", "ops-role"}
	e.vault.AddToken(vaultTok, fakevault.Token{
		TTLSeconds: 7200, Renewable: true, EntityID: "ent-1", DisplayName: "oidc-ada",
		Caps: map[string][]string{
			"kubernetes/prod/config": {"read"}, "kubernetes/prod/creds/devops-role": {"update"}, "kubernetes/prod/creds/ops-role": {"update"},
		},
	})
	e.vault.SetConfig("kubernetes/prod", fakevault.ClusterConfig{Host: apiHost, CACert: "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n"})
	e.vault.SetCreds("kubernetes/prod", "devops-role", fakevault.Creds{Token: "sa-token-A", ServiceAccount: "sa-1", Namespace: "itops", LeaseID: "lease-A", LeaseDurationSeconds: 1800})
	e.vault.SetCreds("kubernetes/prod", "ops-role", fakevault.Creds{Token: "sa-token-ops", ServiceAccount: "sa-2", Namespace: "itops", LeaseID: "lease-ops", LeaseDurationSeconds: 1800})
	e.add(t)
	vc := e.vaultClient()
	e.reg = cluster.NewRegistry(cluster.RegistryDeps{Credentials: e.c, Vaults: e.directory(vc), Sessions: store.NewSessions(e.db), Cache: e.cache, Config: e.cfg, Log: e.logger()})
	op := cluster.NewOpener(cluster.OpenerDeps{
		Registry: e.reg, Credentials: e.c, Sessions: store.NewSessions(e.db), Sealer: e.sealer, Vaults: e.directory(vc), Clock: e.clock,
		Config: e.cfg, Audit: audit.NewRecorder(e.db, e.clock, e.auditOut, func() string { return "a" }),
		Closers: e.sessions.Registry(), Log: e.logger(),
	})
	return &openerEnv{env: e, op: op}
}

func TestOpen_VaultCluster_MintsAndStoresSealedCredential(t *testing.T) {
	e := newOpenerEnv(t)
	st, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	assert.Equal(t, "open", st.State)
	assert.Equal(t, apiHost, st.Server)
	assert.Equal(t, "devops-role", st.Role)
	require.NotNil(t, st.CredentialExpiresAt)
	assert.Equal(t, e.clock.Now().Add(30*time.Minute).UTC(), st.CredentialExpiresAt.UTC())

	reqs := e.vault.CredsRequests()
	require.Len(t, reqs, 1)
	assert.Equal(t, "itops", reqs[0]["kubernetes_namespace"])
	assert.Equal(t, true, reqs[0]["cluster_role_binding"])
	assert.Equal(t, "30m0s", reqs[0]["ttl"])

	assert.Equal(t, 1, e.count(t, "cluster_cred"))
	row, err := store.NewSessions(e.db).GetCredential(t.Context(), e.sess.Hash, "cluster_cred", "v:prod")
	require.NoError(t, err)
	assert.NotContains(t, row.Sealed, "sa-token-A")
	assert.Equal(t, e.clock.Now().Add(30*time.Minute).UnixMilli(), row.ExpiresAt.UnixMilli())

	out := e.auditOut.String()
	assert.Contains(t, out, `"verb":"vault-credential-issued"`)
	assert.Contains(t, out, "kubernetes/prod/creds/devops-role")
	assert.Contains(t, out, "lease-A")
	assert.NotContains(t, out, "sa-token-A")
	assert.NotContains(t, e.logs.String(), "sa-token-A")
	assert.Equal(t, 0, e.vault.Calls("revoke"), "leases are never revoked")
}

func TestOpen_Role_DefaultAllowedRememberedAndForbidden(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "nope")
	require.ErrorIs(t, err, apperr.ErrForbidden)

	st, err := e.op.Open(t.Context(), e.sess, "v:prod", "ops-role")
	require.NoError(t, err)
	assert.Equal(t, "ops-role", st.Role)

	st, err = e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	assert.Equal(t, "ops-role", st.Role, "the chosen role is remembered")
	assert.Equal(t, 1, e.count(t, "cluster_role"))
}

func TestOpen_TheChosenRole_IsRememberedInEverySession(t *testing.T) {
	e := newOpenerEnv(t)
	signIn := func() session.Session {
		t.Helper()
		_, sess, err := e.sessions.Create(t.Context(), e.user.ID)
		require.NoError(t, err)
		_, _, err = e.c.AddVaultToken(t.Context(), sess, cluster.VaultSettings{}, vaultTok)
		require.NoError(t, err)
		return sess
	}
	selected := func(sess session.Session) string {
		t.Helper()
		sources, err := e.reg.List(t.Context(), sess)
		require.NoError(t, err)
		return sources[0].Clusters[0].SelectedRole
	}

	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	assert.Empty(t, selected(signIn()), "the default is nobody's choice: the next session asks")

	_, err = e.op.Open(t.Context(), e.sess, "v:prod", "ops-role")
	require.NoError(t, err)
	later := signIn()
	assert.Equal(t, "ops-role", selected(later), "chosen in an earlier session")
	st, err := e.op.Open(t.Context(), later, "v:prod", "")
	require.NoError(t, err)
	assert.Equal(t, "ops-role", st.Role)

	_, err = e.op.Open(t.Context(), later, "v:prod", "devops-role")
	require.NoError(t, err)
	assert.Equal(t, "devops-role", selected(signIn()), "a switch is the choice from then on")

	e.vault.SetCredsError("kubernetes/prod", "ops-role", credsMsg)
	_, err = e.op.Open(t.Context(), later, "v:prod", "ops-role")
	require.Error(t, err)
	assert.Equal(t, "devops-role", selected(signIn()), "a role that does not open is not remembered")

	e.cfg.Vault.CandidateRoles = []string{"ops-role"}
	assert.Empty(t, selected(signIn()), "a role that is no longer allowed is asked for again")
}

func TestOpen_AnotherRole_IsToldOnlyWhenItChanges(t *testing.T) {
	e := newOpenerEnv(t)
	var changed []string
	e.op.OnRoleChange(func(s session.Session, id string) {
		assert.Equal(t, e.sess.Hash, s.Hash)
		tok, err := e.op.Token(t.Context(), s.Hash, id)
		require.NoError(t, err)
		changed = append(changed, id+" "+tok)
	})
	for _, role := range []string{"devops-role", "devops-role", "", "ops-role"} {
		_, err := e.op.Open(t.Context(), e.sess, "v:prod", role)
		require.NoError(t, err)
	}
	assert.Equal(t, []string{"v:prod sa-token-ops"}, changed, "told once, when the new credential is in use")
}

func TestList_ReportsTheRoleAVaultClusterWasOpenedWith(t *testing.T) {
	e := newOpenerEnv(t)
	selected := func() string {
		t.Helper()
		sources, err := e.reg.List(t.Context(), e.sess)
		require.NoError(t, err)
		require.Len(t, sources, 1)
		require.Len(t, sources[0].Clusters, 1)
		return sources[0].Clusters[0].SelectedRole
	}
	assert.Empty(t, selected(), "never opened: the first allowed role is the default")

	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "ops-role")
	require.NoError(t, err)
	assert.Equal(t, "ops-role", selected())

	e.cfg.Vault.CandidateRoles = []string{"devops-role"}
	e.cache.Invalidate(e.sess.Hash, e.vaultID())
	assert.Empty(t, selected(), "a role that is no longer allowed is not reported")
}

func TestOpen_UnknownCluster_Unavailable(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:missing", "")
	require.ErrorIs(t, err, apperr.ErrClusterUnavailable)
	_, err = e.op.Open(t.Context(), e.sess, "garbage", "")
	require.ErrorIs(t, err, apperr.ErrClusterUnavailable)
}

func TestOpen_MountWithoutConfig_Unprocessable(t *testing.T) {
	for name, cc := range map[string]*fakevault.ClusterConfig{
		"no host":   {Host: "", CACert: "pem"},
		"no ca":     {Host: apiHost},
		"no config": nil,
	} {
		t.Run(name, func(t *testing.T) {
			e := newOpenerEnv(t)
			if cc != nil {
				e.vault.SetConfig("kubernetes/prod", *cc)
			} else {
				e.vault.SetConfig("kubernetes/prod", fakevault.ClusterConfig{})
			}
			_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
			a := apiErr(t, err)
			assert.Equal(t, http.StatusUnprocessableEntity, a.Status)
			assert.Equal(t, "unprocessable", a.Code)
			assert.Equal(t, "This cluster's Vault mount has no API server address or CA configured, so Kubelook can't open it.", a.Message)
			assert.Equal(t, 0, e.count(t, "cluster_cred"))
			assert.Equal(t, 0, e.vault.Calls("creds"))
		})
	}
}

func TestOpen_VaultUnreachable_503(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.reg.List(t.Context(), e.sess) // fills the discovery cache
	require.NoError(t, err)
	e.vault.HangUp(true)
	_, err = e.op.Open(t.Context(), e.sess, "v:prod", "")
	a := apiErr(t, err)
	assert.Equal(t, http.StatusServiceUnavailable, a.Status)
	assert.Equal(t, "vault_unreachable", a.Code)
	assert.Equal(t, "Vault is unreachable, so this cluster can't be opened right now", a.Message)
}

func TestOpen_VaultRefusesCreds_422WithVaultMessage(t *testing.T) {
	e := newOpenerEnv(t)
	e.vault.SetCredsError("kubernetes/prod", "devops-role", credsMsg)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	a := apiErr(t, err)
	assert.Equal(t, http.StatusUnprocessableEntity, a.Status)
	assert.Contains(t, a.Message, credsMsg)
}

func TestOpen_VaultTokenMissing_Unavailable(t *testing.T) {
	e := newOpenerEnv(t)
	require.NoError(t, e.c.RemoveVaultToken(t.Context(), e.sess, e.vaultID()))
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.ErrorIs(t, err, apperr.ErrClusterUnavailable)
}

func TestToken_FreshCredential_NoVaultCall(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	e.clock.Advance(20 * time.Minute) // 10 minutes left, more than remintBefore
	tok, err := e.op.Token(t.Context(), e.sess.Hash, "v:prod")
	require.NoError(t, err)
	assert.Equal(t, "sa-token-A", tok)
	assert.Equal(t, 1, e.vault.Calls("creds"))
}

func TestToken_NearExpiry_RemintsAndAudits(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	e.vault.SetCreds("kubernetes/prod", "devops-role", fakevault.Creds{Token: "sa-token-B", LeaseID: "lease-B", LeaseDurationSeconds: 1800})
	e.clock.Advance(26 * time.Minute)
	tok, err := e.op.Token(t.Context(), e.sess.Hash, "v:prod")
	require.NoError(t, err)
	assert.Equal(t, "sa-token-B", tok)
	assert.Equal(t, 2, e.vault.Calls("creds"))
	assert.Contains(t, e.auditOut.String(), "lease-B")
	st := e.op.State(t.Context(), e.sess, "v:prod")
	assert.Equal(t, e.clock.Now().Add(30*time.Minute).UTC(), st.CredentialExpiresAt.UTC())
}

func TestToken_ConcurrentRemint_OneCredsCall(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	e.clock.Advance(26 * time.Minute)
	var wg sync.WaitGroup
	for range 16 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := e.op.Token(t.Context(), e.sess.Hash, "v:prod")
			assert.NoError(t, err)
		}()
	}
	wg.Wait()
	assert.Equal(t, 2, e.vault.Calls("creds"), "one call for the open, one for all re-mints")
}

func TestToken_VaultDownWhileCredentialValid_KeepsWorkingThenFails(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	e.vault.HangUp(true)
	e.clock.Advance(26 * time.Minute)
	tok, err := e.op.Token(t.Context(), e.sess.Hash, "v:prod")
	require.NoError(t, err)
	assert.Equal(t, "sa-token-A", tok)

	e.clock.Advance(5 * time.Minute) // expired
	_, err = e.op.Token(t.Context(), e.sess.Hash, "v:prod")
	assert.Equal(t, "vault_unreachable", apiErr(t, err).Code)
}

func TestToken_VaultDown_AFailedRemintIsNotRetriedOnEveryCall(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	e.vault.HangUp(true)
	e.clock.Advance(26 * time.Minute) // due for a re-mint, still valid
	before := e.vault.Calls("hung-up")
	for range 5 {
		tok, err := e.op.Token(t.Context(), e.sess.Hash, "v:prod")
		require.NoError(t, err)
		assert.Equal(t, "sa-token-A", tok)
	}
	assert.Equal(t, before+1, e.vault.Calls("hung-up"), "one attempt, then the still-valid credential is used without asking Vault again")

	e.clock.Advance(time.Minute) // after the pause the next call tries again
	_, err = e.op.Token(t.Context(), e.sess.Hash, "v:prod")
	require.NoError(t, err)
	assert.Equal(t, before+2, e.vault.Calls("hung-up"))
}

func TestToken_VaultTokenGone_Disconnected(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	e.vault.Forget(vaultTok)
	e.clock.Advance(26 * time.Minute)
	_, err = e.op.Token(t.Context(), e.sess.Hash, "v:prod")
	a := apiErr(t, err)
	assert.Equal(t, "unauthenticated", a.Code)
	assert.Contains(t, a.Message, "Paste a new Vault token")
	assert.Equal(t, "disconnected", e.op.State(t.Context(), e.sess, "v:prod").State)
}

func TestState_ClosedOpenAndFromStoredCredential(t *testing.T) {
	e := newOpenerEnv(t)
	assert.Equal(t, "closed", e.op.State(t.Context(), e.sess, "v:prod").State)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	assert.Equal(t, "open", e.op.State(t.Context(), e.sess, "v:prod").State)
	assert.Equal(t, "open", e.op.StateOf(t.Context(), e.sess, "v:prod"))

	// A replica that never opened the cluster still sees the stored credential.
	other := cluster.NewOpener(cluster.OpenerDeps{Sessions: store.NewSessions(e.db), Clock: e.clock, Config: e.cfg})
	assert.Equal(t, "open", other.State(t.Context(), e.sess, "v:prod").State)
}

func TestOpen_SeveralRequestsAtOnce_ShareOneCredential(t *testing.T) {
	e := newOpenerEnv(t)
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
			assert.NoError(t, err)
		})
		wg.Go(func() {
			_, err := e.op.RESTConfig(t.Context(), e.sess, "v:prod")
			assert.NoError(t, err)
		})
	}
	wg.Wait()
	assert.Equal(t, 1, e.vault.Calls("creds"))
	assert.Equal(t, 1, e.vault.Calls("config"))
}

func TestOpen_WhoeverAskedFirstMayLeave(t *testing.T) {
	e := newOpenerEnv(t)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err := e.op.Open(ctx, e.sess, "v:prod", "")
	if err != nil { // reading the session may notice; what matters is that nobody else is harmed
		_, err = e.op.Open(t.Context(), e.sess, "v:prod", "")
	}
	require.NoError(t, err)
}

// replica is an opener with no memory of the others, on the same database.
func (e *openerEnv) replica() *cluster.Opener {
	return cluster.NewOpener(cluster.OpenerDeps{
		Registry: e.reg, Credentials: e.c, Sessions: store.NewSessions(e.db), Sealer: e.sealer, Vaults: e.directory(e.vaultClient()), Clock: e.clock,
		Config: e.cfg, Audit: audit.NewRecorder(e.db, e.clock, e.auditOut, func() string { return "a" }),
		Closers: e.sessions.Registry(), Log: e.logger(),
	})
}

func TestOpen_AnotherReplicaOrARestart_UsesTheSameCredential(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	other := e.replica()
	tok, err := other.Token(t.Context(), e.sess.Hash, "v:prod")
	require.NoError(t, err)
	assert.Equal(t, "sa-token-A", tok)
	assert.Equal(t, 1, e.vault.Calls("creds"))
	assert.Equal(t, 1, e.vault.Calls("config"))

	// The one that needs a new one first gets it for both.
	e.vault.SetCreds("kubernetes/prod", "devops-role", fakevault.Creds{Token: "sa-token-B", LeaseID: "lease-B", LeaseDurationSeconds: 1800})
	e.clock.Advance(26 * time.Minute)
	for _, op := range []*cluster.Opener{other, e.op} {
		tok, err = op.Token(t.Context(), e.sess.Hash, "v:prod")
		require.NoError(t, err)
		assert.Equal(t, "sa-token-B", tok)
	}
	assert.Equal(t, 2, e.vault.Calls("creds"))

	// Another role is another credential.
	_, err = other.Open(t.Context(), e.sess, "v:prod", "ops-role")
	require.NoError(t, err)
	assert.Equal(t, 3, e.vault.Calls("creds"))
}

func TestToken_NobodyAsks_NobodyRenews(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	e.clock.Advance(3 * time.Hour)
	assert.Equal(t, 1, e.vault.Calls("creds"))
}

func TestToken_ACredentialShorterThanRemintBefore_IsNotReplacedAtEveryCall(t *testing.T) {
	e := newOpenerEnv(t)
	e.vault.SetCreds("kubernetes/prod", "devops-role", fakevault.Creds{Token: "short", LeaseID: "l", LeaseDurationSeconds: 120})
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	for range 5 {
		_, err = e.op.Token(t.Context(), e.sess.Hash, "v:prod")
		require.NoError(t, err)
	}
	assert.Equal(t, 1, e.vault.Calls("creds"))
	e.clock.Advance(time.Minute)
	_, err = e.op.Token(t.Context(), e.sess.Hash, "v:prod")
	require.NoError(t, err)
	assert.Equal(t, 2, e.vault.Calls("creds"))
}

func TestAddVaultToken_TheCredentialsOfTheOneBeforeAreNotUsedAgain(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	e.add(t)
	_, err = e.replica().Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	assert.Equal(t, 2, e.vault.Calls("creds"))
}

func TestRESTConfig_ARefusedToken_IsReplacedOnce(t *testing.T) {
	e := newOpenerEnv(t)
	var accepted atomic.Value
	accepted.Store("sa-token-A")
	api := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+accepted.Load().(string) {
			w.WriteHeader(http.StatusUnauthorized)
		}
	}))
	t.Cleanup(api.Close)
	ca := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: api.Certificate().Raw}))
	e.vault.SetConfig("kubernetes/prod", fakevault.ClusterConfig{Host: api.URL, CACert: ca})
	cfg, err := e.op.RESTConfig(t.Context(), e.sess, "v:prod")
	require.NoError(t, err)
	hc, err := rest.HTTPClientFor(cfg)
	require.NoError(t, err)
	get := func() int {
		resp, err := hc.Get(api.URL)
		require.NoError(t, err)
		require.NoError(t, resp.Body.Close())
		return resp.StatusCode
	}
	require.Equal(t, http.StatusOK, get())

	accepted.Store("sa-token-B") // the service account is gone before its time
	assert.Equal(t, http.StatusUnauthorized, get(), "a new one that is refused is not replaced at every request")
	assert.Equal(t, 1, e.vault.Calls("creds"))
	e.clock.Advance(2 * time.Minute)
	e.vault.SetCreds("kubernetes/prod", "devops-role", fakevault.Creds{Token: "sa-token-B", LeaseID: "lease-B", LeaseDurationSeconds: 1800})
	e.vault.HangUp(true)
	assert.Equal(t, http.StatusUnauthorized, get(), "without Vault, the cluster's own answer says what is wrong")
	e.vault.HangUp(false)
	assert.Equal(t, http.StatusOK, get())
	assert.Equal(t, 2, e.vault.Calls("creds"))
}

func TestOpen_AStoredCredentialOfAUsersVault_IsUnderTheEgressGuard(t *testing.T) {
	e := newOpenerEnv(t)
	_, in, prefix := e.secondVault(t)
	_, _, err := e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.NoError(t, err)
	sealed, err := e.sealer.Seal([]byte(`{"host":"https://127.0.0.1:6443","token":"t","role":"sre","mintedAt":"2026-11-14T12:00:00Z","expiresAt":"2099-01-01T00:00:00Z"}`),
		crypto.AAD(crypto.PurposeSessionCredential, e.sess.Hash))
	require.NoError(t, err)
	require.NoError(t, store.NewSessions(e.db).PutCredential(t.Context(), e.sess.Hash, store.CredentialRow{Kind: "cluster_cred", Ref: prefix + "prod", Sealed: sealed}, e.clock.Now()))
	_, err = e.guardedOpener(t).Open(t.Context(), e.sess, prefix+"prod", "sre")
	require.ErrorIs(t, err, egress.ErrBlocked)
}

func TestRESTConfig_VaultCluster_AttachesCurrentTokenPerRequest(t *testing.T) {
	e := newOpenerEnv(t)
	var mu sync.Mutex
	var seen []string
	api := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.Header.Get("Authorization"))
		mu.Unlock()
		_, _ = w.Write([]byte("ok"))
	}))
	api.TLS = &tls.Config{MinVersion: tls.VersionTLS12}
	api.StartTLS()
	t.Cleanup(api.Close)
	caPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: api.Certificate().Raw})
	e.vault.SetConfig("kubernetes/prod", fakevault.ClusterConfig{Host: api.URL, CACert: string(caPEM)})

	cfg, err := e.op.RESTConfig(t.Context(), e.sess, "v:prod") // opens lazily
	require.NoError(t, err)
	assert.Equal(t, api.URL, cfg.Host)
	assert.Equal(t, caPEM, cfg.CAData)
	assert.Empty(t, cfg.BearerToken)
	assert.Empty(t, cfg.BearerTokenFile)
	assert.EqualValues(t, 50, cfg.QPS)
	assert.Equal(t, 100, cfg.Burst)
	assert.Equal(t, time.Duration(0), cfg.Timeout)
	assert.Contains(t, cfg.UserAgent, "kubelook/")

	hc, err := rest.HTTPClientFor(cfg)
	require.NoError(t, err)
	get := func() {
		resp, err := hc.Get(api.URL + "/x")
		require.NoError(t, err)
		_ = resp.Body.Close()
	}
	get()
	e.vault.SetCreds("kubernetes/prod", "devops-role", fakevault.Creds{Token: "sa-token-B", LeaseID: "lease-B", LeaseDurationSeconds: 1800})
	e.clock.Advance(26 * time.Minute)
	get()
	mu.Lock()
	defer mu.Unlock()
	assert.Equal(t, []string{"Bearer sa-token-A", "Bearer sa-token-B"}, seen)
}

func TestRESTConfig_UnknownCluster_Unavailable(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.RESTConfig(t.Context(), e.sess, "v:missing")
	require.ErrorIs(t, err, apperr.ErrClusterUnavailable)
}

func TestToken_WithoutEntry_OpensWithTheStoredSession(t *testing.T) {
	e := newOpenerEnv(t)
	tok, err := e.op.Token(t.Context(), e.sess.Hash, "v:prod")
	require.NoError(t, err)
	assert.Equal(t, "sa-token-A", tok)
	_, err = e.op.Token(t.Context(), "no-such-session", "v:prod")
	require.ErrorIs(t, err, apperr.ErrClusterUnavailable)
}

func TestOpen_Kubeconfig_NoVaultCallsAndStateOpen(t *testing.T) {
	e := newOpenerEnv(t)
	_, _, err := e.c.AddKubeconfig(t.Context(), e.sess, "work", tokenKubeconfig)
	require.NoError(t, err)
	callsBefore := e.vault.Calls("creds") + e.vault.Calls("config")
	st, err := e.op.Open(t.Context(), e.sess, "k:work/ctx1", "")
	require.NoError(t, err)
	assert.Equal(t, "open", st.State)
	assert.Equal(t, apiHost, st.Server)
	assert.Equal(t, callsBefore, e.vault.Calls("creds")+e.vault.Calls("config"))

	cfg, err := e.op.RESTConfig(t.Context(), e.sess, "k:work/ctx1")
	require.NoError(t, err)
	assert.Equal(t, "static-token", cfg.BearerToken)
	tok, err := e.op.Token(t.Context(), e.sess.Hash, "k:work/ctx1")
	require.NoError(t, err)
	assert.Empty(t, tok, "static kubeconfig credentials are carried by the config itself")

	_, err = e.op.Open(t.Context(), e.sess, "k:other/ctx1", "")
	require.ErrorIs(t, err, apperr.ErrClusterUnavailable)
}

func TestSessionEnd_DropsClusterCredentialsAndMemory(t *testing.T) {
	e := newOpenerEnv(t)
	_, err := e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	require.Equal(t, 1, e.count(t, "cluster_cred"))
	require.NoError(t, e.sessions.End(t.Context(), e.sess.Hash))
	assert.Equal(t, 0, e.count(t, "cluster_cred"))
	assert.Equal(t, 0, e.sessions.Registry().Count(e.sess.Hash))
	assert.Equal(t, "closed", e.op.State(t.Context(), e.sess, "v:prod").State)
	assert.Equal(t, 0, e.vault.Calls("revoke"))
}

func (e *env) logger() *slog.Logger { return slog.New(slog.NewJSONHandler(e.logs, nil)) }

func TestOpen_AStoredCredentialThatCannotBeRead_IsReplaced(t *testing.T) {
	e := newOpenerEnv(t)
	notJSON, err := e.sealer.Seal([]byte("not json"), crypto.AAD(crypto.PurposeSessionCredential, e.sess.Hash))
	require.NoError(t, err)
	for i, sealed := range []string{"garbage", notJSON} {
		require.NoError(t, store.NewSessions(e.db).PutCredential(t.Context(), e.sess.Hash, store.CredentialRow{Kind: "cluster_cred", Ref: "v:prod", Sealed: sealed}, e.clock.Now()))
		_, err := e.replica().Open(t.Context(), e.sess, "v:prod", "")
		require.NoError(t, err)
		assert.Equal(t, i+1, e.vault.Calls("creds"))
	}
}

func TestOpen_AStoredCredential_NeedsNoVault(t *testing.T) {
	e := newOpenerEnv(t)
	sealed, err := e.sealer.Seal([]byte(`{"host":"https://127.0.0.1:6443","token":"t","role":"devops-role","mintedAt":"2026-11-14T12:00:00Z","expiresAt":"2099-01-01T00:00:00Z"}`),
		crypto.AAD(crypto.PurposeSessionCredential, e.sess.Hash))
	require.NoError(t, err)
	require.NoError(t, store.NewSessions(e.db).PutCredential(t.Context(), e.sess.Hash, store.CredentialRow{Kind: "cluster_cred", Ref: "v:prod", Sealed: sealed}, e.clock.Now()))
	_, err = e.replica().Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err, "the operator's own Vault is trusted")
	assert.Zero(t, e.vault.Calls("creds"))
}
