package httpapi

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/bdnix/kubelook/internal/metrics"
	"github.com/bdnix/kubelook/internal/session"
)

const defaultSeriesMinutes = 60

func (d Deps) registerMetrics(mux *http.ServeMux) {
	if d.Metrics == nil {
		return
	}
	const base = "GET /api/v1/clusters/{cluster}/metrics/"
	mux.HandleFunc(base+"pods", func(w http.ResponseWriter, r *http.Request) {
		s, ok := d.sessionOrFail(w, r)
		if !ok {
			return
		}
		u, err := d.Metrics.Pods(r.Context(), s, r.PathValue("cluster"), r.URL.Query().Get("namespace"))
		d.writeResult(w, r, u, err)
	})
	mux.HandleFunc(base+"nodes", func(w http.ResponseWriter, r *http.Request) {
		s, ok := d.sessionOrFail(w, r)
		if !ok {
			return
		}
		u, err := d.Metrics.Nodes(r.Context(), s, r.PathValue("cluster"))
		d.writeResult(w, r, u, err)
	})
	mux.HandleFunc(base+"series", func(w http.ResponseWriter, r *http.Request) {
		s, ok := d.sessionOrFail(w, r)
		if !ok {
			return
		}
		p := r.URL.Query()
		q := metrics.SeriesQuery{Metric: p.Get("metric"), By: p.Get("by"), Namespace: p.Get("namespace"), Minutes: defaultSeriesMinutes}
		if v := p.Get("names"); v != "" {
			q.Names = strings.Split(v, ",")
		}
		if v := p.Get("minutes"); v != "" {
			n, err := strconv.Atoi(v)
			if err != nil {
				writeError(w, r, d.Log, fmt.Errorf("minutes must be a number: %w", ErrInvalid))
				return
			}
			q.Minutes = n
		}
		set, err := d.Metrics.SeriesOf(r.Context(), s, r.PathValue("cluster"), q)
		d.writeResult(w, r, set, err)
	})
}

func (d Deps) sessionOrFail(w http.ResponseWriter, r *http.Request) (session.Session, bool) {
	s, ok := session.FromContext(r.Context())
	if !ok {
		writeError(w, r, d.Log, ErrUnauthenticated)
	}
	return s, ok
}

func (d Deps) writeResult(w http.ResponseWriter, r *http.Request, v any, err error) {
	if err != nil {
		writeError(w, r, d.Log, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}
