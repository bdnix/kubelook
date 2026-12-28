package store_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/store/storetest"
)

func TestClusterRoles_KeepTheLastChoicePerUserAndCluster(t *testing.T) {
	db, c := storetest.New(t), clock.NewFake(t0)
	n := 0
	users := store.NewUsers(db, c, func() string { n++; return []string{"ann", "bob"}[n-1] })
	for _, sub := range []string{"1", "2"} {
		_, err := users.Upsert(t.Context(), "google", sub, "x@example.com", "X")
		require.NoError(t, err)
	}
	roles := store.NewClusterRoles(db, c)
	for _, r := range [][3]string{
		{"ann", "v:prod", "admin"}, {"ann", "v:dev", "admin"}, {"bob", "v:prod", "admin"}, {"ann", "v:prod", "viewer"},
	} {
		require.NoError(t, roles.Put(t.Context(), r[0], r[1], r[2]))
	}
	got, err := roles.List(t.Context(), "ann")
	require.NoError(t, err)
	assert.Equal(t, map[string]string{"v:prod": "viewer", "v:dev": "admin"}, got)

	_, err = db.Exec(t.Context(), "DELETE FROM users WHERE id = ?", "ann")
	require.NoError(t, err)
	got, err = roles.List(t.Context(), "ann")
	require.NoError(t, err)
	assert.Empty(t, got, "they go with the user")
}

func TestClusterRoles_Failures_AreErrors(t *testing.T) {
	db := storetest.New(t)
	roles := store.NewClusterRoles(db, clock.NewFake(t0))
	require.Error(t, roles.Put(t.Context(), "nobody", "v:prod", "admin"))
	require.NoError(t, db.Close())
	_, err := roles.List(t.Context(), "ann")
	require.Error(t, err)
}
