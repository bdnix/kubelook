// Package storetest provides migrated databases for tests.
package storetest

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/bdnix/kubelook/internal/store"
)

// ServerEnv names a database server (a URL whose role may create databases). When it is set, New gives each test a
// fresh database on that server; otherwise each test gets a database file of its own. The tests are the same either way.
const ServerEnv = "KUBELOOK_TEST_DATABASE_URL"

// New returns a migrated database for the test.
func New(t testing.TB) *store.DB {
	t.Helper()
	dbURL := "sqlite://" + filepath.Join(t.TempDir(), "kubelook.db")
	if server := os.Getenv(ServerEnv); server != "" {
		dbURL = freshDatabase(t, server)
	}
	ctx := t.Context()
	db, err := store.Open(ctx, dbURL)
	if err != nil {
		t.Fatalf("opening test database: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	if err := store.Migrate(ctx, db, store.Migrations()); err != nil {
		t.Fatalf("migrating test database: %v", err)
	}
	return db
}

// freshDatabase creates an empty database on the server, drops it when the test ends, and returns its URL.
func freshDatabase(t testing.TB, server string) string {
	t.Helper()
	u, err := url.Parse(server)
	if err != nil {
		t.Fatalf("%s: %v", ServerEnv, err)
	}
	admin, err := sql.Open("pgx", server)
	if err != nil {
		t.Fatalf("opening %s: %v", ServerEnv, err)
	}
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	name := "t_" + hex.EncodeToString(b)
	if _, err := admin.ExecContext(t.Context(), "CREATE DATABASE "+name); err != nil {
		_ = admin.Close()
		t.Fatalf("creating test database: %v", err)
	}
	// Registered before the database's own Close (cleanups run last in, first out), so it drops a closed database.
	t.Cleanup(func() {
		_, _ = admin.ExecContext(context.Background(), "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
		_ = admin.Close()
	})
	u.Path = "/" + name
	return u.String()
}
