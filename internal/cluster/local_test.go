package cluster_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/cluster"
	"github.com/bdnix/kubelook/internal/kubeconfig"
	"github.com/bdnix/kubelook/internal/store"
)

func TestLocalKubeconfigs_AreInEverySession_NextToItsVaults(t *testing.T) {
	e := newEnv(t)
	p := filepath.Join(t.TempDir(), "config")
	require.NoError(t, os.WriteFile(p, []byte(kubeconfigFor("https://127.0.0.1:6443")), 0o600))
	dir := e.directory(e.vaultClient())
	e.c = cluster.NewCredentials(cluster.Deps{
		Sessions: store.NewSessions(e.db), Roles: store.NewClusterRoles(e.db, e.clock), Sealer: e.sealer, Vaults: dir, Clock: e.clock, Config: e.cfg,
		Audit: audit.NewRecorder(e.db, e.clock, e.auditOut, func() string { return "a" }), Registry: e.sessions.Registry(), Ender: e.sessions,
		Log: e.logger(), Cache: e.cache, Local: kubeconfig.NewLocal(p, nil, e.logger()),
	})
	reg := cluster.NewRegistry(cluster.RegistryDeps{Credentials: e.c, Vaults: dir, Sessions: store.NewSessions(e.db), Cache: e.cache, Config: e.cfg, Log: e.logger()})
	e.add(t)
	got, err := reg.List(t.Context(), e.sess)
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, []string{"v:prod"}, idsOf(got[0]))
	assert.Equal(t, []string{"k:config/ctx"}, idsOf(got[1]))
}
