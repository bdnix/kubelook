package store_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/store"
)

func openSQLite(t *testing.T) *store.DB {
	t.Helper()
	db, err := store.Open(t.Context(), "sqlite://"+filepath.Join(t.TempDir(), "k.db"))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func pragma(t *testing.T, db *store.DB, name string) string {
	t.Helper()
	var v string
	require.NoError(t, db.QueryRow(t.Context(), "PRAGMA "+name).Scan(&v))
	return v
}

func TestOpen_SQLite_EnablesForeignKeysAndWAL(t *testing.T) {
	db := openSQLite(t)
	assert.Equal(t, store.SQLite, db.Dialect())
	assert.Equal(t, "1", pragma(t, db, "foreign_keys"))
	assert.Equal(t, "wal", pragma(t, db, "journal_mode"))
	assert.Equal(t, "5000", pragma(t, db, "busy_timeout"))
	assert.Equal(t, 1, db.Stats().MaxOpenConnections)
}

func TestOpen_SQLite_CreatesTheFileAndItsDirectoryForItselfOnly(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "data", "db")
	path := filepath.Join(dir, "k.db")
	mode := func(p string) os.FileMode {
		t.Helper()
		info, err := os.Stat(p)
		require.NoError(t, err)
		return info.Mode().Perm()
	}
	write := func() *store.DB {
		t.Helper()
		db, err := store.Open(t.Context(), "sqlite://"+path)
		require.NoError(t, err)
		t.Cleanup(func() { _ = db.Close() })
		_, err = db.Exec(t.Context(), "CREATE TABLE IF NOT EXISTS a (id TEXT)")
		require.NoError(t, err)
		return db
	}
	db := write()
	assert.Equal(t, os.FileMode(0o700), mode(dir))
	for _, p := range []string{path, path + "-wal", path + "-shm"} {
		assert.Equal(t, os.FileMode(0o600), mode(p), p)
	}
	require.NoError(t, db.Close())

	require.NoError(t, os.Chmod(path, 0o644)) // as an earlier version left it
	db = write()
	assert.Equal(t, os.FileMode(0o600), mode(path))
	assert.Equal(t, 1, count(t, db, "sqlite_master"), "an existing database is kept")
}

func TestOpen_SQLite_ImpossiblePath_ReturnsError(t *testing.T) {
	file := filepath.Join(t.TempDir(), "file")
	require.NoError(t, os.WriteFile(file, nil, 0o600))
	for _, path := range []string{file + "/k.db", filepath.Dir(file)} {
		_, err := store.Open(t.Context(), "sqlite://"+path)
		assert.Error(t, err, path)
	}
}

func TestOpen_SQLite_RelativePath(t *testing.T) {
	t.Chdir(t.TempDir())
	db, err := store.Open(t.Context(), "sqlite:k.db")
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	assert.FileExists(t, "k.db")
}

func TestOpen_Postgres_DoesNotConnect(t *testing.T) {
	for _, u := range []string{"postgres://u:p@127.0.0.1:1/db", "postgresql://u:p@127.0.0.1:1/db"} {
		db, err := store.Open(t.Context(), u)
		require.NoError(t, err, u)
		t.Cleanup(func() { _ = db.Close() })
		assert.Equal(t, store.Postgres, db.Dialect())
		assert.Equal(t, 20, db.Stats().MaxOpenConnections)
	}
}

func TestOpen_UnsupportedURL_NamesTheSchemeButNotThePassword(t *testing.T) {
	_, err := store.Open(t.Context(), "mysql://user:hunter2@h/db")
	require.Error(t, err)
	assert.ErrorContains(t, err, "mysql")
	assert.NotContains(t, err.Error(), "hunter2")
	_, err = store.Open(t.Context(), "")
	assert.Error(t, err)
}

func TestRebind(t *testing.T) {
	tests := []struct {
		name    string
		dialect store.Dialect
		in, out string
	}{
		{"sqlite unchanged", store.SQLite, "a=? AND b=?", "a=? AND b=?"},
		{"postgres numbered", store.Postgres, "a=? AND b=?", "a=$1 AND b=$2"},
		{"quoted question mark untouched", store.Postgres, "a='?' AND b=? AND c='it''s ?' AND d=?", "a='?' AND b=$1 AND c='it''s ?' AND d=$2"},
		{"no placeholders", store.Postgres, "SELECT 1", "SELECT 1"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.out, store.Rebind(tt.dialect, tt.in))
		})
	}
}

func TestDB_ExecQueryAndQueryRow(t *testing.T) {
	ctx := t.Context()
	db := openSQLite(t)
	_, err := db.Exec(ctx, "CREATE TABLE t (id TEXT PRIMARY KEY, n BIGINT)")
	require.NoError(t, err)
	_, err = db.Exec(ctx, "INSERT INTO t VALUES (?, ?), (?, ?)", "a", 1, "b", 2)
	require.NoError(t, err)

	rows, err := db.Query(ctx, "SELECT id FROM t WHERE n >= ? ORDER BY id", 1)
	require.NoError(t, err)
	defer func() { _ = rows.Close() }()
	var ids []string
	for rows.Next() {
		var id string
		require.NoError(t, rows.Scan(&id))
		ids = append(ids, id)
	}
	require.NoError(t, rows.Err())
	assert.Equal(t, []string{"a", "b"}, ids)

	var n int
	require.NoError(t, db.QueryRow(ctx, "SELECT n FROM t WHERE id = ?", "b").Scan(&n))
	assert.Equal(t, 2, n)
}

func TestInTx_CommitsOnNilAndRollsBackOnError(t *testing.T) {
	ctx := t.Context()
	db := openSQLite(t)
	_, err := db.Exec(ctx, "CREATE TABLE t (id TEXT PRIMARY KEY)")
	require.NoError(t, err)

	require.NoError(t, db.InTx(ctx, func(tx *store.Tx) error {
		_, err := tx.Exec(ctx, "INSERT INTO t VALUES (?)", "kept")
		return err
	}))

	boom := errors.New("boom")
	err = db.InTx(ctx, func(tx *store.Tx) error {
		if _, err := tx.Exec(ctx, "INSERT INTO t VALUES (?)", "dropped"); err != nil {
			return err
		}
		var n int
		require.NoError(t, tx.QueryRow(ctx, "SELECT COUNT(*) FROM t").Scan(&n))
		assert.Equal(t, 2, n)
		rows, err := tx.Query(ctx, "SELECT id FROM t")
		require.NoError(t, err)
		require.NoError(t, rows.Close())
		return boom
	})
	assert.ErrorIs(t, err, boom)

	var n int
	require.NoError(t, db.QueryRow(ctx, "SELECT COUNT(*) FROM t").Scan(&n))
	assert.Equal(t, 1, n)
}

func TestInTx_CancelledContext_ReturnsError(t *testing.T) {
	db := openSQLite(t)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	assert.Error(t, db.InTx(ctx, func(*store.Tx) error { return nil }))
}

func TestInTx_Panic_RollsBackAndRepanics(t *testing.T) {
	ctx := t.Context()
	db := openSQLite(t)
	_, err := db.Exec(ctx, "CREATE TABLE t (id TEXT PRIMARY KEY)")
	require.NoError(t, err)
	assert.PanicsWithValue(t, "oops", func() {
		_ = db.InTx(ctx, func(tx *store.Tx) error {
			_, _ = tx.Exec(ctx, "INSERT INTO t VALUES ('x')")
			panic("oops")
		})
	})
	var n int
	require.NoError(t, db.QueryRow(ctx, "SELECT COUNT(*) FROM t").Scan(&n))
	assert.Equal(t, 0, n)
}

func TestOpen_BadURLs_ReturnErrorsWithoutThePassword(t *testing.T) {
	for _, u := range []string{
		"postgres://user:hunter2@h:notaport/db",      // not a URL
		"sqlite:",                                    // names no file
		"postgres://user:hunter2@h/db?sslmode=bogus", // the driver refuses it
	} {
		_, err := store.Open(t.Context(), u)
		require.Error(t, err, u)
		assert.NotContains(t, err.Error(), "hunter2", u)
	}
}
