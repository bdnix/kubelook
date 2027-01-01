package cluster_test

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/cluster"
	"github.com/bdnix/kubelook/internal/kubeconfig"
	"github.com/bdnix/kubelook/internal/session"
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

func TestFollowKubeconfigs_OpenClustersGetTheNewConnection_AndGoneOnesAreClosed(t *testing.T) {
	e := newOpenerEnv(t)
	assert.Zero(t, e.op.FollowKubeconfigs(t.Context()), "a server has none")

	p := filepath.Join(t.TempDir(), "config")
	tick := time.Date(2099, 1, 1, 0, 0, 0, 0, time.UTC)
	write := func(content string) {
		t.Helper()
		require.NoError(t, os.WriteFile(p, []byte(content), 0o600))
		tick = tick.Add(time.Second)
		require.NoError(t, os.Chtimes(p, tick, tick))
	}
	write(kubeconfigFor("https://old"))
	dir := e.directory(e.vaultClient())
	creds := cluster.NewCredentials(cluster.Deps{
		Sessions: store.NewSessions(e.db), Roles: store.NewClusterRoles(e.db, e.clock), Sealer: e.sealer, Vaults: dir, Clock: e.clock, Config: e.cfg,
		Audit: audit.NewRecorder(e.db, e.clock, e.auditOut, func() string { return "a" }), Registry: e.sessions.Registry(), Ender: e.sessions,
		Log: e.logger(), Cache: e.cache, Local: kubeconfig.NewLocal(p, nil, e.logger()),
	})
	reg := cluster.NewRegistry(cluster.RegistryDeps{Credentials: creds, Vaults: dir, Sessions: store.NewSessions(e.db), Cache: e.cache, Config: e.cfg, Log: e.logger()})
	op := cluster.NewOpener(cluster.OpenerDeps{
		Registry: reg, Credentials: creds, Sessions: store.NewSessions(e.db), Sealer: e.sealer, Vaults: dir, Clock: e.clock, Config: e.cfg,
		Audit: audit.NewRecorder(e.db, e.clock, e.auditOut, func() string { return "a" }), Closers: e.sessions.Registry(), Log: e.logger(),
	})
	var heard []string
	op.OnReconnect(func(s session.Session, id string) {
		assert.Equal(t, e.sess.Hash, s.Hash)
		heard = append(heard, id+" "+op.State(t.Context(), s, id).State)
	})
	const id = "k:config/ctx"
	_, err := op.Open(t.Context(), e.sess, id, "")
	require.NoError(t, err)
	_, err = op.Open(t.Context(), e.sess, "v:prod", "")
	require.NoError(t, err)
	first := op.FollowKubeconfigs(t.Context())
	assert.Equal(t, first, op.FollowKubeconfigs(t.Context()))
	assert.Empty(t, heard)

	write(kubeconfigFor("https://new"))
	assert.NotEqual(t, first, op.FollowKubeconfigs(t.Context()))
	assert.Equal(t, []string{id + " open"}, heard, "told once the new connection is in use")
	cfg, err := op.RESTConfig(t.Context(), e.sess, id)
	require.NoError(t, err)
	assert.Equal(t, "https://new", cfg.Host)

	// Opening it does the same as following.
	write(kubeconfigFor("https://newer"))
	_, err = op.Open(t.Context(), e.sess, id, "")
	require.NoError(t, err)
	assert.Len(t, heard, 2)

	require.NoError(t, os.Remove(p))
	op.FollowKubeconfigs(t.Context())
	assert.Equal(t, id+" closed", heard[2])
	_, err = op.RESTConfig(t.Context(), e.sess, id)
	require.ErrorIs(t, err, apperr.ErrClusterUnavailable)
	assert.Equal(t, "open", op.State(t.Context(), e.sess, "v:prod").State)
}
