package httpapi

import (
	"net/http"

	"github.com/bdnix/kubelook/internal/kube"
	"github.com/bdnix/kubelook/internal/session"
)

// registerKube mounts the endpoints that read from a cluster; without Kube nothing is mounted.
func (d Deps) registerKube(mux *http.ServeMux) {
	if d.Kube == nil {
		return
	}
	mux.HandleFunc("GET /api/v1/clusters/{cluster}/discovery", d.discovery)
	d.registerResources(mux, kube.NewResources(d.Kube))
	if d.Access == nil {
		d.Access = kube.NewAccess(d.Kube, d.Clock, d.sessionRegistry())
	}
	d.registerAccess(mux, d.Access)
	d.registerOpenAPI(mux, kube.NewOpenAPI(d.Kube, d.Clock))
	d.registerActions(mux)
	d.registerBulk(mux)
	d.registerHelm(mux)
	d.registerFlux(mux)
	d.registerLogs(mux)
	d.registerMetrics(mux)
	d.registerModules(mux)
	d.registerDebug(mux)
	d.registerSecrets(mux, kube.NewResources(d.Kube))
}

// discovery answers what the cluster serves now. Everything else on the server uses the last answer: a page asks when it
// is loaded, and when it hears that the answer changed (internal/changes).
func (d Deps) discovery(w http.ResponseWriter, r *http.Request) {
	s, ok := session.FromContext(r.Context())
	if !ok {
		writeError(w, r, d.Log, ErrUnauthenticated)
		return
	}
	if k, ok := d.Kube.(kube.Renewer); ok {
		k.Renew(s, r.PathValue("cluster"))
	}
	disc, err := d.Kube.Discovery(r.Context(), s, r.PathValue("cluster"))
	if err != nil {
		writeError(w, r, d.Log, err)
		return
	}
	writeJSON(w, http.StatusOK, disc)
}

func (d Deps) sessionRegistry() *session.Registry {
	if d.Sessions == nil {
		return nil
	}
	return d.Sessions.Registry()
}
