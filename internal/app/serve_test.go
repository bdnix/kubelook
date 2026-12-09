package app_test

import (
	"context"
	"io"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/app"
	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/testutil"
)

func loadConfig(t *testing.T, extra string) *config.Config {
	t.Helper()
	body := "server:\n  publicURL: http://localhost\n  listenAddress: 127.0.0.1:0\ndatabase:\n" + extra
	cfg, err := config.Load(writeConfig(t, body), envFn(map[string]string{"KUBELOOK_ENCRYPTION_KEY": encKey,
		"KUBELOOK_DATABASE_URL": "sqlite://" + filepath.Join(t.TempDir(), "k.db")}))
	require.NoError(t, err)
	return cfg
}

type running struct {
	addr   string
	result chan error
	ready  app.Ready
	cancel context.CancelFunc
}

// start runs Serve on a loopback listener and returns once it is ready.
func start(t *testing.T, cfg *config.Config, useListener bool) *running {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)
	r := &running{result: make(chan error, 1), cancel: cancel}
	readyCh := make(chan app.Ready, 1)
	opts := app.ServeOptions{Stdout: io.Discard, OnReady: func(rd app.Ready) { readyCh <- rd }}
	if useListener {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		require.NoError(t, err)
		opts.Listener = ln
	}
	go func() { r.result <- app.Serve(ctx, cfg, opts) }()
	select {
	case r.ready = <-readyCh:
		r.addr = r.ready.Addr
	case err := <-r.result:
		t.Fatalf("Serve returned before it was ready: %v", err)
	}
	return r
}

func get(t *testing.T, url string) (int, string) {
	t.Helper()
	client := &http.Client{Transport: &http.Transport{DisableKeepAlives: true}, Timeout: 5 * time.Second}
	resp, err := client.Get(url) //nolint:noctx // loopback request in a test
	require.NoError(t, err)
	defer func() { _ = resp.Body.Close() }()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

func TestServe_HealthReadyAndGracefulShutdown(t *testing.T) {
	r := start(t, loadConfig(t, ""), true)

	code, body := get(t, "http://"+r.addr+"/healthz")
	assert.Equal(t, 200, code)
	assert.JSONEq(t, `{"status":"ok"}`, body)
	code, _ = get(t, "http://"+r.addr+"/readyz")
	assert.Equal(t, 200, code)

	r.cancel()
	assert.NoError(t, testutil.Recv(t, r.result))
	_, err := net.DialTimeout("tcp", r.addr, time.Second)
	assert.Error(t, err, "the listener is closed")
}

func TestServe_NoListener_ListensOnConfiguredAddress(t *testing.T) {
	r := start(t, loadConfig(t, ""), false)
	code, _ := get(t, "http://"+r.addr+"/healthz")
	assert.Equal(t, 200, code)
	r.cancel()
	assert.NoError(t, testutil.Recv(t, r.result))
}

func TestServe_MigrateOnStartTrue_CreatesTables(t *testing.T) {
	cfg := loadConfig(t, "")
	r := start(t, cfg, true)
	r.cancel()
	require.NoError(t, testutil.Recv(t, r.result))

	db, err := store.Open(t.Context(), cfg.DatabaseURL)
	require.NoError(t, err)
	defer func() { _ = db.Close() }()
	var n int
	require.NoError(t, db.QueryRow(t.Context(), "SELECT COUNT(*) FROM users").Scan(&n))
	assert.Zero(t, n)
}

func TestServe_MigrateOnStartFalse_EmptyDatabase_Refuses(t *testing.T) {
	err := app.Serve(t.Context(), loadConfig(t, "  migrateOnStart: false\n"), app.ServeOptions{Stdout: io.Discard})
	require.Error(t, err)
	assert.Contains(t, err.Error(), `database schema is not up to date; run "kubelook migrate"`)
}

func TestServe_MigrateOnStartFalse_MigratedDatabase_Starts(t *testing.T) {
	cfg := loadConfig(t, "  migrateOnStart: false\n")
	db, err := store.Open(t.Context(), cfg.DatabaseURL)
	require.NoError(t, err)
	require.NoError(t, store.Migrate(t.Context(), db, store.Migrations()))
	require.NoError(t, db.Close())

	r := start(t, cfg, true)
	r.cancel()
	assert.NoError(t, testutil.Recv(t, r.result))
}

func TestServe_Shutdown_CallsEverySessionRegistryCloser(t *testing.T) {
	r := start(t, loadConfig(t, ""), true)
	closed := make(chan string, 2)
	r.ready.Registry.Register("hash-1", "a", func() error { closed <- "a"; return nil })
	r.ready.Registry.Register("hash-2", "b", func() error { closed <- "b"; return nil })

	r.cancel()
	assert.NoError(t, testutil.Recv(t, r.result))
	got := []string{testutil.Recv(t, closed), testutil.Recv(t, closed)}
	assert.ElementsMatch(t, []string{"a", "b"}, got)
}

func TestServe_UnopenableDatabase_ReturnsError(t *testing.T) {
	cfg := loadConfig(t, "")
	cfg.DatabaseURL = "sqlite:///nonexistent-dir/x/k.db"
	err := app.Serve(t.Context(), cfg, app.ServeOptions{Stdout: io.Discard})
	assert.Error(t, err)
}

func TestServe_UnbindableAddress_ReturnsError(t *testing.T) {
	cfg := loadConfig(t, "")
	cfg.Server.ListenAddress = "256.256.256.256:1"
	err := app.Serve(t.Context(), cfg, app.ServeOptions{Stdout: io.Discard})
	assert.Error(t, err)
}

func TestServe_LogsListeningAndConfigWarnings(t *testing.T) {
	body := "server:\n  publicURL: http://localhost\n  listenAddress: 127.0.0.1:0\nauth:\n  google:\n    clientId: x\n"
	cfg, err := config.Load(writeConfig(t, body), envFn(map[string]string{
		"KUBELOOK_ENCRYPTION_KEY": encKey, "KUBELOOK_GOOGLE_CLIENT_SECRET": "s",
		"KUBELOOK_DATABASE_URL": "sqlite://" + filepath.Join(t.TempDir(), "k.db"),
	}))
	require.NoError(t, err)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var out strings.Builder
	require.NoError(t, app.Serve(ctx, cfg, app.ServeOptions{Stdout: &out, OnReady: func(app.Ready) { cancel() }}))
	assert.Contains(t, out.String(), `"msg":"listening"`)
	assert.Contains(t, out.String(), "auth.google.allowedDomains")
	assert.NotContains(t, out.String(), encKey)
}

func TestMainWithContext_ServeMissingConfig_Exit1(t *testing.T) {
	var out, errb strings.Builder
	code := app.MainWithContext(t.Context(), []string{"serve"}, &out, &errb,
		envFn(map[string]string{"KUBELOOK_CONFIG": filepath.Join(t.TempDir(), "none.yaml")}))
	assert.Equal(t, 1, code)
	assert.Contains(t, errb.String(), "reading config")
}

func TestMainWithContext_ServeCancelledContext_ExitsZero(t *testing.T) {
	cfg := writeConfig(t, "server:\n  publicURL: http://localhost\n  listenAddress: 127.0.0.1:0\n")
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	var out, errb strings.Builder
	code := app.MainWithContext(ctx, []string{"serve"}, &out, &errb,
		envFn(map[string]string{"KUBELOOK_CONFIG": cfg, "KUBELOOK_ENCRYPTION_KEY": encKey,
			"KUBELOOK_DATABASE_URL": "sqlite://" + filepath.Join(t.TempDir(), "k.db")}))
	assert.Equal(t, 0, code, errb.String())
	assert.Empty(t, errb.String())
}

func TestServe_CancelledBeforeStart_ReturnsNil(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	assert.NoError(t, app.Serve(ctx, loadConfig(t, ""), app.ServeOptions{Stdout: io.Discard}))
}

func TestMainWithContext_ServeFailure_Exit1WithMessage(t *testing.T) {
	cfg := writeConfig(t, "server:\n  publicURL: http://localhost\n  listenAddress: 127.0.0.1:0\n")
	var out, errb strings.Builder
	code := app.MainWithContext(t.Context(), []string{"serve"}, &out, &errb,
		envFn(map[string]string{"KUBELOOK_CONFIG": cfg, "KUBELOOK_ENCRYPTION_KEY": encKey, "KUBELOOK_DATABASE_URL": "sqlite:///nonexistent-dir/x/k.db"}))
	assert.Equal(t, 1, code)
	assert.Contains(t, errb.String(), "serve:")
}

func TestMainWithContext_BadLogLevel_Exit1(t *testing.T) {
	var out, errb strings.Builder
	code := app.MainWithContext(t.Context(), []string{"serve"}, &out, &errb, envFn(map[string]string{"KUBELOOK_LOG_LEVEL": "loud"}))
	assert.Equal(t, 1, code)
	assert.Contains(t, errb.String(), "KUBELOOK_LOG_LEVEL")
}

func TestMainWithContext_LogLevels_Accepted(t *testing.T) {
	for _, level := range []string{"debug", "info", "warn", "error", "INFO"} {
		cfg := writeConfig(t, "server:\n  publicURL: http://localhost\n  listenAddress: 127.0.0.1:0\n")
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		var out, errb strings.Builder
		code := app.MainWithContext(ctx, []string{"serve"}, &out, &errb,
			envFn(map[string]string{"KUBELOOK_CONFIG": cfg, "KUBELOOK_ENCRYPTION_KEY": encKey, "KUBELOOK_LOG_LEVEL": level,
				"KUBELOOK_DATABASE_URL": "sqlite://" + filepath.Join(t.TempDir(), "k.db")}))
		assert.Equal(t, 0, code, level+": "+errb.String())
	}
}

func TestMainWithContext_Migrate_PrintsUpToDate(t *testing.T) {
	cfg := writeConfig(t, "server:\n  publicURL: http://localhost\n")
	env := envFn(map[string]string{"KUBELOOK_CONFIG": cfg, "KUBELOOK_ENCRYPTION_KEY": encKey,
		"KUBELOOK_DATABASE_URL": "sqlite://" + filepath.Join(t.TempDir(), "k.db")})
	for i := 0; i < 2; i++ { // the second run changes nothing
		var out, errb strings.Builder
		code := app.MainWithContext(t.Context(), []string{"migrate"}, &out, &errb, env)
		assert.Equal(t, 0, code, errb.String())
		assert.Equal(t, "migrate: schema is up to date\n", out.String())
	}
}

// A deployment may migrate with its own credentials, for any database: then that URL is used, not the server's.
func TestMainWithContext_Migrate_UsesTheMigrateURLWhenItIsSet(t *testing.T) {
	cfg := writeConfig(t, "server:\n  publicURL: http://localhost\n")
	var out, errb strings.Builder
	code := app.MainWithContext(t.Context(), []string{"migrate"}, &out, &errb, envFn(map[string]string{
		"KUBELOOK_CONFIG": cfg, "KUBELOOK_ENCRYPTION_KEY": encKey,
		"KUBELOOK_DATABASE_URL":         "sqlite:///nonexistent-dir/x/k.db",
		"KUBELOOK_MIGRATE_DATABASE_URL": "sqlite://" + filepath.Join(t.TempDir(), "k.db"),
	}))
	assert.Equal(t, 0, code, errb.String())
	assert.Equal(t, "migrate: schema is up to date\n", out.String())
}

func TestMainWithContext_Migrate_MissingConfig_Exit1(t *testing.T) {
	var out, errb strings.Builder
	code := app.MainWithContext(t.Context(), []string{"migrate"}, &out, &errb,
		envFn(map[string]string{"KUBELOOK_CONFIG": filepath.Join(t.TempDir(), "none.yaml")}))
	assert.Equal(t, 1, code)
	assert.Contains(t, errb.String(), "reading config")
}

func TestMainWithContext_Migrate_UnopenableDatabase_Exit1(t *testing.T) {
	cfg := writeConfig(t, "server:\n  publicURL: http://localhost\n")
	var out, errb strings.Builder
	code := app.MainWithContext(t.Context(), []string{"migrate"}, &out, &errb,
		envFn(map[string]string{"KUBELOOK_CONFIG": cfg, "KUBELOOK_ENCRYPTION_KEY": encKey, "KUBELOOK_DATABASE_URL": "sqlite:///nonexistent-dir/x/k.db"}))
	assert.Equal(t, 1, code)
	assert.Contains(t, errb.String(), "migrate:")
}

func TestSignalContext_StopCancelsTheContext(t *testing.T) {
	ctx, stop := app.SignalContext()
	assert.NoError(t, ctx.Err())
	stop()
	testutil.Recv(t, ctx.Done())
}

func TestServe_ProvidersFollowTheConfiguredClientIDs(t *testing.T) {
	body := func(extra string) *config.Config {
		t.Helper()
		path := writeConfig(t, "server:\n  publicURL: http://localhost\n  listenAddress: 127.0.0.1:0\n"+extra)
		cfg, err := config.Load(path, envFn(map[string]string{
			"KUBELOOK_ENCRYPTION_KEY": encKey, "KUBELOOK_GOOGLE_CLIENT_SECRET": "g", "KUBELOOK_GITHUB_CLIENT_SECRET": "h",
			"KUBELOOK_DATABASE_URL": "sqlite://" + filepath.Join(t.TempDir(), "k.db"),
		}))
		require.NoError(t, err)
		return cfg
	}
	cases := []struct{ name, extra, want string }{
		{"none", "", `{"providers":[]}`},
		{"google only", "auth:\n  google:\n    clientId: gid\n    issuerURL: http://127.0.0.1:1\n", `{"providers":["google"]}`},
		{"both, sorted", "auth:\n  google:\n    clientId: gid\n    issuerURL: http://127.0.0.1:1\n  github:\n    clientId: hid\n", `{"providers":["github","google"]}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := start(t, body(tc.extra), true)
			code, got := get(t, "http://"+r.addr+"/api/v1/auth/providers")
			assert.Equal(t, http.StatusOK, code)
			assert.JSONEq(t, tc.want, got)
			code, _ = get(t, "http://"+r.addr+"/api/v1/me")
			assert.Equal(t, http.StatusUnauthorized, code)
		})
	}
}

func TestServe_VaultConfigured_StartsAndKeepsAPIProtected(t *testing.T) {
	cfg := loadConfig(t, "vault:\n  address: http://127.0.0.1:1\n  candidateRoles: [devops-role]\n")
	r := start(t, cfg, true)
	code, _ := get(t, "http://"+r.addr+"/healthz")
	assert.Equal(t, http.StatusOK, code)
	code, _ = get(t, "http://"+r.addr+"/api/v1/me")
	assert.Equal(t, http.StatusUnauthorized, code)
}

func TestServe_MetricsEndpoint_ExportsTheServersOwnMetrics(t *testing.T) {
	r := start(t, loadConfig(t, ""), true)
	get(t, "http://"+r.addr+"/healthz")

	code, body := get(t, "http://"+r.addr+"/metrics")

	assert.Equal(t, 200, code)
	assert.Contains(t, body, `kubelook_http_requests_total{method="GET",route="GET /healthz",status="200"} 1`)
	assert.Contains(t, body, "kubelook_sessions_active 0")
	assert.Contains(t, body, "kubelook_watches_active 0")
	assert.Contains(t, body, "kubelook_ws_connections 0")
	assert.Contains(t, body, "kubelook_build_info{")
	lines := 0
	for _, l := range strings.Split(body, "\n") {
		if strings.HasPrefix(l, "kubelook_") {
			lines++
		}
	}
	assert.GreaterOrEqual(t, lines, 10)
	r.cancel()
	assert.NoError(t, testutil.Recv(t, r.result))
}

func TestServe_OTLPEndpointConfigured_StartsAndStopsWithoutAnyGoroutineLeft(t *testing.T) {
	// No request is made, so no span waits for the unreachable collector when the server stops.
	r := start(t, loadConfig(t, "telemetry:\n  otlpEndpoint: 127.0.0.1:1\n"), true)
	r.cancel()
	assert.NoError(t, testutil.Recv(t, r.result))
}

func TestServe_MemoryGuardBusy_StillAnswersHealthChecksAndMetrics(t *testing.T) {
	cfg := loadConfig(t, "")
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	ready := make(chan app.Ready, 1)
	result := make(chan error, 1)
	go func() {
		result <- app.Serve(ctx, cfg, app.ServeOptions{
			Listener: ln, OnReady: func(r app.Ready) { ready <- r },
			MemoryUsage: func() uint64 { return 100 }, MemoryLimit: func() uint64 { return 100 }, // full
		})
	}()
	addr := testutil.Recv(t, ready).Addr

	code, _ := get(t, "http://"+addr+"/healthz")
	assert.Equal(t, 200, code)
	code, _ = get(t, "http://"+addr+"/metrics")
	assert.Equal(t, 200, code)
	cancel()
	assert.NoError(t, testutil.Recv(t, result))
}
