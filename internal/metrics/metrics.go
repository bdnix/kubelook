// Package metrics reads CPU and memory of pods and nodes: the current usage from metrics-server through the
// user's own credentials, and the history from an optional Prometheus per cluster.
package metrics

import (
	"context"
	"net/http"
	"time"

	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/kube"
	"github.com/bdnix/kubelook/internal/session"
)

// Container is the usage of one container of a pod.
type Container struct {
	Name          string `json:"name"`
	CPUMillicores int64  `json:"cpuMillicores"`
	MemoryBytes   int64  `json:"memoryBytes"`
}

// Item is the usage of one pod or node.
type Item struct {
	Namespace     string      `json:"namespace,omitempty"`
	Name          string      `json:"name"`
	CPUMillicores int64       `json:"cpuMillicores"`
	MemoryBytes   int64       `json:"memoryBytes"`
	Containers    []Container `json:"containers,omitempty"`
}

// Usage is the answer of the current-usage endpoints. Available is false when the cluster serves no metrics.
type Usage struct {
	Available bool   `json:"available"`
	Items     []Item `json:"items"`
}

// Series is one line of a chart. Values belong to the times of the answer; nil where there was nothing to measure.
type Series struct {
	Name   string     `json:"name"`
	Values []*float64 `json:"values"`
}

// Others are the lines that are too many to draw, added up.
type Others struct {
	Count  int        `json:"count"`
	Values []*float64 `json:"values"`
}

// SeriesSet is the answer of the series endpoint. Available is false without a working Prometheus; Message says why.
type SeriesSet struct {
	Available bool     `json:"available"`
	Times     []int64  `json:"times"` // unix seconds, evenly spaced
	Series    []Series `json:"series"`
	Others    *Others  `json:"others,omitempty"`
	Message   string   `json:"message,omitempty"`
}

// AccessChecker says what the user may do; kube.Access implements it.
type AccessChecker interface {
	Can(ctx context.Context, sess session.Session, clusterID string, c kube.Check) (allowed bool, reason string, err error)
}

// Deps are the Service's dependencies.
type Deps struct {
	Clients    kube.Clients
	Access     AccessChecker
	Clock      clock.Clock
	HTTP       *http.Client // nil → a client with a 10 second timeout
	Prometheus config.Prometheus
}

// Service reads metrics.
type Service struct{ d Deps }

// New returns a Service.
func New(d Deps) *Service {
	if d.HTTP == nil {
		d.HTTP = &http.Client{Timeout: 10 * time.Second}
	}
	return &Service{d: d}
}
