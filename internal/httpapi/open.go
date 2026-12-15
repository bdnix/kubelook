package httpapi

import (
	"net/http"

	"github.com/bdnix/kubelook/internal/session"
)

type openRequest struct {
	Role string `json:"role"`
}

// registerOpen mounts the endpoint that opens clusters.
func (d Deps) registerOpen(mux *http.ServeMux) {
	if d.Opener == nil {
		return
	}
	mux.HandleFunc("POST /api/v1/clusters/{cluster}/open", d.openCluster)
}

func (d Deps) openCluster(w http.ResponseWriter, r *http.Request) {
	s, ok := session.FromContext(r.Context())
	if !ok {
		writeError(w, r, d.Log, ErrUnauthenticated)
		return
	}
	var req openRequest
	if r.ContentLength != 0 {
		if err := decodeJSON(w, r, &req); err != nil {
			writeError(w, r, d.Log, err)
			return
		}
	}
	st, err := d.Opener.Open(r.Context(), s, r.PathValue("cluster"), req.Role)
	if err != nil {
		writeError(w, r, d.Log, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}
