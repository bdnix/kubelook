// Package httpapi is the HTTP layer: routing, middleware, the error format and the SPA.
package httpapi

import (
	"context"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"

	"go.opentelemetry.io/otel/trace"

	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/cluster"
	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/execs"
	"github.com/bdnix/kubelook/internal/files"
	"github.com/bdnix/kubelook/internal/flux"
	"github.com/bdnix/kubelook/internal/helm"
	"github.com/bdnix/kubelook/internal/jobs"
	"github.com/bdnix/kubelook/internal/kube"
	"github.com/bdnix/kubelook/internal/metrics"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/webui"
)

// Deps are the dependencies of the HTTP handler. Later steps add fields;
// a nil field means "feature not wired yet".
type Deps struct {
	Config *config.Config
	Clock  clock.Clock
	Log    *slog.Logger
	WebFS  fs.FS
	Ready  func(context.Context) error
	NewID  func() string // request IDs; nil → store.NewID

	Sessions *session.Manager // nil → no session or CSRF checks (not wired yet)
	Users    *store.Users
	// Auth mounts the sign-in routes (/auth/…, /api/v1/auth/…); nil → none.
	Auth interface{ Register(*http.ServeMux) }
	// Credentials manages saved credentials; nil (no vault.address) → the credential endpoints answer 404.
	Credentials *cluster.Credentials
	// Clusters lists and resolves the session's clusters; nil → /api/v1/clusters answers 404.
	Clusters *cluster.Registry
	// Opener opens clusters; nil → the open endpoints are not mounted.
	Opener *cluster.Opener
	// Audit records every mutating action; nil → the mutating cluster endpoints are not mounted.
	Audit *audit.Recorder
	// Debugger adds debug containers and node shells; nil → the debug endpoints are not mounted.
	Debugger *execs.Debugger
	// Kube reads from clusters; nil → the cluster read endpoints are not mounted.
	Kube kube.Clients
	// Access answers permission questions; nil → one of its own.
	Access *kube.Access
	// Jobs runs long actions as durable jobs; nil → the job endpoints are not mounted.
	Jobs *jobs.Runner
	// Flux reads what Kustomizations and HelmReleases manage; nil → the inventory endpoint is not mounted.
	Flux *flux.Inventory
	// Helm lists and changes Helm releases; nil → the Helm endpoints are not mounted.
	Helm *helm.Service
	// Metrics reads pod and node usage; nil → the metrics endpoints are not mounted.
	Metrics *metrics.Service
	// Files is the file browser of pods; nil → its endpoints are not mounted.
	Files *files.Browser
	// WS serves GET /api/v1/ws; nil → no WebSocket endpoint.
	WS http.Handler
	// Tracer makes one server span per request; nil → no spans.
	Tracer trace.Tracer
	// Telemetry serves GET /metrics and receives one observation per request; nil → neither.
	Telemetry Telemetry
	// KeyID identifies the encryption key; shown in /api/v1/me so the browser can tell when it changed.
	KeyID string
}

// New builds the handler.
func New(d Deps) http.Handler {
	if d.NewID == nil {
		d.NewID = store.NewID
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /readyz", func(w http.ResponseWriter, r *http.Request) {
		if d.Ready != nil {
			if err := d.Ready(r.Context()); err != nil {
				d.Log.Error("not ready", "error", err.Error())
				writeError(w, r, d.Log, &APIError{Status: http.StatusServiceUnavailable, Code: "internal", Message: "not ready"})
				return
			}
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	d.registerTelemetry(mux)
	mux.HandleFunc("GET /api/v1/me", d.me)
	d.registerSettings(mux)
	if d.Auth != nil {
		d.Auth.Register(mux)
	}
	d.registerCredentials(mux)
	if d.Clusters != nil {
		mux.HandleFunc("GET /api/v1/clusters", d.listClusters(d.Clusters.List))
		mux.HandleFunc("POST /api/v1/clusters/refresh", d.listClusters(d.Clusters.Refresh))
	}
	d.registerOpen(mux)
	d.registerFiles(mux)
	d.registerJobs(mux)
	d.registerKube(mux)
	d.registerWS(mux)
	// API routes are registered above the SPA catch-all; unknown API paths get a JSON 404.
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, r, d.Log, fmt.Errorf("no such API route: %w", ErrNotFound))
	})
	mux.Handle("/", webui.Handler(d.WebFS))

	mws := []middleware{recoverPanics(d.Log), requestID(d.NewID), withRoute()}
	if d.Tracer != nil {
		mws = append(mws, traceRequests(d.Tracer))
	}
	mws = append(mws, accessLog(d.Log, d.Clock, d.Telemetry), securityHeaders(d.Config.CookieSecure()), compress)
	if d.Sessions != nil {
		fail := func(w http.ResponseWriter, r *http.Request, err error) { writeError(w, r, d.Log, err) }
		mws = append(mws, d.Sessions.Require(fail), session.CSRF(fail))
		if d.Users != nil {
			mws = append(mws, auditIdentity(d.Users, d.Credentials))
		}
	}
	return chain(recordRoute(mux), mws...)
}
