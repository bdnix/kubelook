package cluster_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/cluster"
	"github.com/bdnix/kubelook/internal/egress"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/testutil/fakevault"
	"github.com/bdnix/kubelook/internal/vault"
)

const otherTok = "hvs.OTHER-VAULT-TOKEN"

// secondVault starts another Vault, which only a user knows. It has a cluster prod too, kept somewhere else.
func (e *env) secondVault(t *testing.T) (fv *fakevault.Server, in cluster.VaultSettings, prefix string) {
	t.Helper()
	fv = fakevault.New()
	t.Cleanup(fv.Close)
	fv.SetNow(e.clock.Now)
	fv.AddToken(otherTok, fakevault.Token{
		TTLSeconds: 7200, Renewable: true, RenewTTLSeconds: 9000, EntityID: "ent-2", DisplayName: "ldap-ada",
		Caps: map[string][]string{"k8s/prod/config": {"read"}, "k8s/prod/creds/sre": {"update"}},
	})
	fv.AddMount("k8s/prod/", "kubernetes")
	fv.SetConfig("k8s/prod", fakevault.ClusterConfig{Host: "https://api.other.example:6443", CACert: "pem"})
	fv.SetCreds("k8s/prod", "sre", fakevault.Creds{Token: "sa-other", LeaseID: "lease-other", LeaseDurationSeconds: 1800})
	in = cluster.VaultSettings{Address: fv.URL() + "/", Roles: []string{" sre ", "", "sre"}, MountPrefix: "/k8s", CredsNamespace: "ops"}
	return fv, in, "v-" + vault.AddressID(fv.URL()) + ":"
}

func TestVaults_TwoAtOnce_EachWithItsOwnClustersTokenAndSettings(t *testing.T) {
	e := newOpenerEnv(t)
	fv, in, prefix := e.secondVault(t)
	_, st, err := e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.NoError(t, err)
	assert.Equal(t, vault.AddressID(fv.URL()), st.ID)
	assert.Equal(t, strings.TrimPrefix(fv.URL(), "http://"), st.Label)
	assert.Equal(t, cluster.VaultSettings{Address: fv.URL(), Roles: []string{"sre"}, MountPrefix: "k8s/", CredsNamespace: "ops"}, st.VaultSettings)

	got, err := e.reg.List(t.Context(), e.sess)
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, []string{"v:prod"}, idsOf(got[0]), "the operator's Vault comes first")
	assert.Equal(t, []string{prefix + "prod"}, idsOf(got[1]))
	assert.Equal(t, []string{"sre"}, got[1].Clusters[0].Roles)
	assert.Equal(t, st.ID, got[1].Vault)

	open, err := e.op.Open(t.Context(), e.sess, prefix+"prod", "")
	require.NoError(t, err)
	assert.Equal(t, "https://api.other.example:6443", open.Server)
	tok, err := e.op.Token(t.Context(), e.sess.Hash, prefix+"prod")
	require.NoError(t, err)
	assert.Equal(t, "sa-other", tok)
	assert.Equal(t, "ops", fv.CredsRequests()[0]["kubernetes_namespace"])
	assert.Equal(t, 0, e.vault.Calls("creds"), "the first Vault has nothing to do with it")
	assert.Contains(t, e.auditOut.String(), fv.URL(), "the audit record names the Vault")

	_, err = e.op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	assert.Equal(t, 1, e.vault.Calls("creds"))
}

func TestVaults_RenewAndRemove_TouchOnlyTheirOwn(t *testing.T) {
	e := newOpenerEnv(t)
	fv, in, prefix := e.secondVault(t)
	_, st, err := e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.NoError(t, err)
	for _, id := range []string{"v:prod", prefix + "prod"} {
		_, err = e.op.Open(t.Context(), e.sess, id, "")
		require.NoError(t, err)
	}
	renewed, err := e.c.RenewVaultToken(t.Context(), e.sess, st.ID)
	require.NoError(t, err)
	assert.Equal(t, 9000, renewed.TTLSeconds)
	assert.Equal(t, st.VaultSettings, renewed.VaultSettings, "renewing keeps the settings")
	assert.Equal(t, 0, e.vault.Calls("renew-self"))
	assert.Equal(t, 1, fv.Calls("renew-self"))

	require.NoError(t, e.c.RemoveVaultToken(t.Context(), e.sess, st.ID))
	got, err := e.reg.List(t.Context(), e.sess)
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, "open", e.op.State(t.Context(), e.sess, "v:prod").State)
	assert.Equal(t, "closed", e.op.State(t.Context(), e.sess, prefix+"prod").State)
	assert.Equal(t, 1, e.count(t, "cluster_cred"))
	_, err = e.c.RenewVaultToken(t.Context(), e.sess, st.ID)
	require.ErrorIs(t, err, store.ErrNotFound)

	require.NoError(t, e.c.RemoveVaultToken(t.Context(), e.sess, e.vaultID()))
	got, err = e.reg.List(t.Context(), e.sess)
	require.NoError(t, err)
	assert.Empty(t, got)
}

func TestVaults_Restore_SendsEachTokenToItsOwnVault_AndBringsTheSettingsBack(t *testing.T) {
	e := newEnv(t)
	fv, in, _ := e.secondVault(t)
	first := e.add(t)
	second, st, err := e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.NoError(t, err)
	res := e.c.Restore(t.Context(), e.sess, []string{first, second})
	require.Len(t, res, 2)
	assert.Equal(t, "ok", res[0].Status)
	assert.Equal(t, "ok", res[1].Status)
	assert.Equal(t, st.VaultSettings, res[1].Vault.VaultSettings)

	fv.Forget(otherTok)
	require.NoError(t, e.c.RemoveVaultToken(t.Context(), e.sess, st.ID)) // as in a new session
	res = e.c.Restore(t.Context(), e.sess, []string{second})
	assert.Equal(t, "expired", res[0].Status)
	assert.Contains(t, res[0].Message, st.Label)
	require.NotNil(t, res[0].Vault, "what the user entered is kept for the new token")
	assert.True(t, res[0].Vault.Expired)
	assert.Equal(t, st.VaultSettings, res[0].Vault.VaultSettings)
}

func TestVaults_OneThatIsDown_KeepsTheOthersAndIsNotAskedAgainAtOnce(t *testing.T) {
	e := newEnv(t)
	fv, in, _ := e.secondVault(t)
	e.add(t)
	_, _, err := e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.NoError(t, err)
	fv.HangUp(true)
	for range 3 {
		got, err := e.reg.List(t.Context(), e.sess)
		require.NoError(t, err)
		require.Len(t, got, 2)
		assert.Equal(t, "ok", got[0].Status)
		assert.Equal(t, "unreachable", got[1].Status)
	}
	calls := fv.Calls("hung-up")
	fv.HangUp(false)
	e.clock.Advance(16 * time.Second)
	got, err := e.reg.List(t.Context(), e.sess)
	require.NoError(t, err)
	assert.Equal(t, "ok", got[1].Status)
	assert.LessOrEqual(t, calls, 2, "one attempt, which net/http may repeat once")
}

func TestVaults_OneThatAnswersNonsense_KeepsTheOthers(t *testing.T) {
	e := newEnv(t)
	fv, in, _ := e.secondVault(t)
	e.add(t)
	_, _, err := e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.NoError(t, err)
	fv.ForceStatus(400)
	got, err := e.reg.List(t.Context(), e.sess)
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, "ok", got[0].Status)
	assert.Equal(t, "unreachable", got[1].Status)
}

func TestVaults_WithoutRoleNames_TheRolesOfAnotherVaultAreLookedUp(t *testing.T) {
	e := newEnv(t)
	fv, in, _ := e.secondVault(t)
	fv.SetRoles("k8s/prod", "sre", "not-mine")
	in.Roles = nil
	_, _, err := e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.NoError(t, err)
	e.add(t)
	got, err := e.reg.List(t.Context(), e.sess)
	require.NoError(t, err)
	assert.Equal(t, []string{"sre"}, got[1].Clusters[0].Roles)
	assert.Equal(t, 0, e.vault.Calls("roles"), "the operator named the roles of their Vault")
}

func TestVaults_BadSettings_AreRefusedBeforeTheTokenGoesAnywhere(t *testing.T) {
	e := newEnv(t)
	fv, in, _ := e.secondVault(t)
	for name, change := range map[string]func(*cluster.VaultSettings){
		"address":   func(s *cluster.VaultSettings) { s.Address = "ftp://vault" },
		"role":      func(s *cluster.VaultSettings) { s.Roles = []string{"../../sys/seal"} },
		"namespace": func(s *cluster.VaultSettings) { s.CredsNamespace = "Not A Namespace" },
		"many":      func(s *cluster.VaultSettings) { s.Roles = strings.Split(strings.Repeat("a", 51), "") },
	} {
		bad := in
		change(&bad)
		if name == "many" {
			for i := range bad.Roles {
				bad.Roles[i] = strings.Repeat("r", i+1)
			}
		}
		_, _, err := e.c.AddVaultToken(t.Context(), e.sess, bad, otherTok)
		assert.Equal(t, http.StatusBadRequest, apiErr(t, err).Status, name)
	}
	assert.Equal(t, 0, fv.Calls("lookup-self"))
}

func TestVaults_AddressThatIsNoVault_OrHasAnUntrustedCertificate_SaysSo(t *testing.T) {
	e := newEnv(t)
	page := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("<html>")) })
	plain, secure := httptest.NewServer(page), httptest.NewTLSServer(page)
	t.Cleanup(plain.Close)
	t.Cleanup(secure.Close)
	_, _, err := e.c.AddVaultToken(t.Context(), e.sess, cluster.VaultSettings{Address: plain.URL}, "x")
	assert.Contains(t, apiErr(t, err).Message, "doesn't answer like a Vault")
	_, _, err = e.c.AddVaultToken(t.Context(), e.sess, cluster.VaultSettings{Address: secure.URL}, "x")
	assert.Contains(t, apiErr(t, err).Message, "doesn't trust the certificate")
}

// credentialsWith are the env's credentials with another directory of Vaults.
func (e *openerEnv) with(t *testing.T, cfg vault.DirectoryConfig) *cluster.Opener {
	t.Helper()
	dir, err := vault.NewDirectory(cfg)
	require.NoError(t, err)
	rec := audit.NewRecorder(e.db, e.clock, e.auditOut, func() string { return "a" })
	e.c = cluster.NewCredentials(cluster.Deps{
		Sessions: store.NewSessions(e.db), Roles: store.NewClusterRoles(e.db, e.clock), Sealer: e.sealer, Vaults: dir, Clock: e.clock, Config: e.cfg,
		Audit: rec, Registry: e.sessions.Registry(), Ender: e.sessions, Log: e.logger(), Cache: e.cache,
	})
	e.reg = cluster.NewRegistry(cluster.RegistryDeps{Credentials: e.c, Vaults: dir, Sessions: store.NewSessions(e.db), Cache: e.cache, Config: e.cfg, Log: e.logger()})
	return cluster.NewOpener(cluster.OpenerDeps{
		Registry: e.reg, Credentials: e.c, Sessions: store.NewSessions(e.db), Sealer: e.sealer, Vaults: dir, Clock: e.clock,
		Config: e.cfg, Audit: rec, Closers: e.sessions.Registry(), Log: e.logger(), BlockLocal: true,
	})
}

func TestVaults_AVaultOnALocalAddress_IsRefusedUnlessTheOperatorChoseIt(t *testing.T) {
	e := newOpenerEnv(t)
	fv, in, _ := e.secondVault(t)
	guarded := &http.Client{Transport: egress.Transport(http.DefaultTransport.(*http.Transport), true)}
	e.with(t, vault.DirectoryConfig{Default: e.vault.URL(), Operator: e.vault.Client(), User: guarded})
	_, _, err := e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.ErrorIs(t, err, egress.ErrBlocked)
	assert.Equal(t, 0, fv.Calls("lookup-self"))

	e.with(t, vault.DirectoryConfig{Default: e.vault.URL(), Allowed: []string{fv.URL()}, Operator: e.vault.Client(), User: guarded})
	_, _, err = e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.NoError(t, err)
}

func TestVaults_TheClustersOfAUsersVault_AreUnderTheEgressGuard(t *testing.T) {
	e := newOpenerEnv(t)
	fv, in, prefix := e.secondVault(t)
	op := e.with(t, vault.DirectoryConfig{Default: e.vault.URL(), Operator: e.vault.Client(), User: e.vault.Client()})
	_, _, err := e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.NoError(t, err)

	for _, host := range []string{"https://169.254.169.254", "https://127.0.0.1:6443"} {
		fv.SetConfig("k8s/prod", fakevault.ClusterConfig{Host: host, CACert: "pem"})
		_, err = op.Open(t.Context(), e.sess, prefix+"prod", "")
		require.ErrorIs(t, err, egress.ErrBlocked, host)
	}
	fv.SetConfig("k8s/prod", fakevault.ClusterConfig{Host: "https://localhost:6443", CACert: "pem"})
	cfg, err := op.RESTConfig(t.Context(), e.sess, prefix+"prod")
	require.NoError(t, err)
	require.NotNil(t, cfg.Dial, "a name is checked when it is connected to")

	op = e.with(t, vault.DirectoryConfig{Default: e.vault.URL(), Allowed: []string{fv.URL()}, Operator: e.vault.Client()})
	cfg, err = op.RESTConfig(t.Context(), e.sess, prefix+"prod")
	require.NoError(t, err)
	assert.Nil(t, cfg.Dial, "the operator allowed this Vault")
}

func TestVaults_AnAddressThatIsNoLongerAllowed_IsNotUsed(t *testing.T) {
	e := newOpenerEnv(t)
	fv, in, prefix := e.secondVault(t)
	sealed, _, err := e.c.AddVaultToken(t.Context(), e.sess, in, otherTok)
	require.NoError(t, err)
	calls := fv.Calls("lookup-self") + fv.Calls("mounts")

	op := e.with(t, vault.DirectoryConfig{Default: e.vault.URL(), Allowed: []string{"https://eu.example"}, Operator: e.vault.Client(), User: e.vault.Client()})
	got, err := e.reg.List(t.Context(), e.sess)
	require.NoError(t, err)
	assert.Len(t, got, 1)
	_, err = op.Open(t.Context(), e.sess, prefix+"prod", "")
	require.Error(t, err)
	res := e.c.Restore(t.Context(), e.sess, []string{sealed})
	assert.Equal(t, "invalid", res[0].Status)
	assert.Contains(t, res[0].Message, "doesn't allow")
	assert.Equal(t, calls, fv.Calls("lookup-self")+fv.Calls("mounts"))
}
