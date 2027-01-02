package httpapi

import (
	"context"
	"net/http"

	"github.com/bdnix/kubelook/internal/cluster"
	"github.com/bdnix/kubelook/internal/session"
)

// listClusters answers with the session's sources and their clusters: GET /api/v1/clusters with the ones that are known,
// and POST /api/v1/clusters/refresh after asking the Vaults again.
func (d Deps) listClusters(list func(context.Context, session.Session) ([]cluster.Source, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		s, ok := session.FromContext(r.Context())
		if !ok {
			writeError(w, r, d.Log, ErrUnauthenticated)
			return
		}
		sources, err := list(r.Context(), s)
		if err != nil {
			writeError(w, r, d.Log, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"sources": sources})
	}
}
