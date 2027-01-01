// Package store is the persistence layer: one SQL database, reached through database/sql. The database's URL decides
// which one: sqlite:<path> for a database file, postgres:// or postgresql:// for a PostgreSQL server.
package store

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	_ "modernc.org/sqlite" // registers the "sqlite" driver
)

// Dialect identifies the SQL flavour in use.
type Dialect int

// Supported dialects.
const (
	SQLite Dialect = iota
	Postgres
)

// DB wraps *sql.DB, rebinding placeholders for the active dialect.
type DB struct {
	*sql.DB
	dialect Dialect
}

// Open opens the database the URL names: sqlite:///absolute/path, sqlite:relative/path, or a postgres:// (postgresql://)
// URL. A database file is created and checked at once; a server is connected to lazily, on first use.
func Open(ctx context.Context, rawURL string) (*DB, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, fmt.Errorf("the database URL is not a URL") // never echo it: it may hold a password
	}
	switch u.Scheme {
	case "sqlite":
		path := u.Path
		if u.Opaque != "" {
			path = u.Opaque
		}
		if p := strings.TrimPrefix(path, "/"); filepath.VolumeName(p) != "" {
			path = p // sqlite:///C:/Users/… on Windows
		}
		if path == "" {
			return nil, fmt.Errorf("the database URL %q names no file", u.Redacted())
		}
		return openSQLite(ctx, path)
	case "postgres", "postgresql":
		cfg, err := pgx.ParseConfig(rawURL) // checked now, so a bad URL fails at start and not at the first query
		if err != nil {
			return nil, fmt.Errorf("the database URL %s is not valid: %w", u.Redacted(), err)
		}
		sdb := stdlib.OpenDB(*cfg)
		sdb.SetMaxOpenConns(20)
		return &DB{DB: sdb, dialect: Postgres}, nil
	default:
		return nil, fmt.Errorf("unsupported database URL scheme %q: use sqlite: or postgres://", u.Scheme)
	}
}

// openSQLite opens the database file, and creates it and its directory when they do not exist. The file holds sessions and
// sealed credentials, so only the user Kubelook runs as may read it; SQLite gives its side files the same mode.
func openSQLite(ctx context.Context, path string) (*DB, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, fmt.Errorf("creating the directory of the database file: %w", err)
	}
	f, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0o600) //nolint:gosec // the path is Kubelook's own, not a user's
	if err != nil {
		return nil, fmt.Errorf("creating the database file: %w", err)
	}
	// A file of an earlier version may be open to others. One that belongs to somebody else keeps its mode.
	_ = f.Chmod(0o600)
	if err := f.Close(); err != nil {
		return nil, fmt.Errorf("creating the database file: %w", err)
	}
	esc := strings.NewReplacer("%", "%25", "?", "%3f", "#", "%23").Replace(path)
	dsn := "file:" + esc + "?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)"
	sdb, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("opening sqlite: %w", err)
	}
	sdb.SetMaxOpenConns(1) // single writer: avoids SQLITE_BUSY
	if err := sdb.PingContext(ctx); err != nil {
		_ = sdb.Close()
		return nil, fmt.Errorf("opening sqlite %s: %w", path, err)
	}
	return &DB{DB: sdb, dialect: SQLite}, nil
}

// Dialect returns the active dialect.
func (d *DB) Dialect() Dialect { return d.dialect }

// runner is what *sql.DB and *sql.Tx share.
type runner interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// bound runs statements on a runner after rebinding placeholders for its dialect.
type bound struct {
	r       runner
	dialect Dialect
}

// Exec rebinds and executes a statement.
func (b bound) Exec(ctx context.Context, query string, args ...any) (sql.Result, error) {
	return b.r.ExecContext(ctx, Rebind(b.dialect, query), args...)
}

// Query rebinds and runs a query. Callers must close the rows and check rows.Err.
func (b bound) Query(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	return b.r.QueryContext(ctx, Rebind(b.dialect, query), args...)
}

// QueryRow rebinds and runs a query expected to return one row.
func (b bound) QueryRow(ctx context.Context, query string, args ...any) *sql.Row {
	return b.r.QueryRowContext(ctx, Rebind(b.dialect, query), args...)
}

// Exec rebinds and executes a statement.
func (d *DB) Exec(ctx context.Context, query string, args ...any) (sql.Result, error) {
	return bound{d.DB, d.dialect}.Exec(ctx, query, args...)
}

// Query rebinds and runs a query. Callers must close the rows and check rows.Err.
func (d *DB) Query(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	return bound{d.DB, d.dialect}.Query(ctx, query, args...)
}

// QueryRow rebinds and runs a query expected to return one row.
func (d *DB) QueryRow(ctx context.Context, query string, args ...any) *sql.Row {
	return bound{d.DB, d.dialect}.QueryRow(ctx, query, args...)
}

// Tx is a transaction with the same rebinding helpers as DB.
type Tx struct{ bound }

// InTx runs fn in a transaction: commit when it returns nil, roll back on error or panic.
func (d *DB) InTx(ctx context.Context, fn func(tx *Tx) error) (err error) {
	sqlTx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("beginning transaction: %w", err)
	}
	defer func() {
		if p := recover(); p != nil {
			_ = sqlTx.Rollback()
			panic(p)
		}
	}()
	if err := fn(&Tx{bound{sqlTx, d.dialect}}); err != nil {
		_ = sqlTx.Rollback()
		return err
	}
	if err := sqlTx.Commit(); err != nil {
		return fmt.Errorf("committing transaction: %w", err)
	}
	return nil
}

// Rebind converts ? placeholders to $1, $2, … for PostgreSQL. Question marks inside
// single-quoted strings are left alone. SQLite queries are returned unchanged.
func Rebind(d Dialect, query string) string {
	if d != Postgres {
		return query
	}
	var b strings.Builder
	inQuote := false
	n := 0
	for i := 0; i < len(query); i++ {
		switch c := query[i]; {
		case c == '\'':
			inQuote = !inQuote // a doubled '' toggles twice
			b.WriteByte(c)
		case c == '?' && !inQuote:
			n++
			b.WriteString("$" + strconv.Itoa(n))
		default:
			b.WriteByte(c)
		}
	}
	return b.String()
}
