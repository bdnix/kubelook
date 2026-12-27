package metrics

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/kube"
	"github.com/bdnix/kubelook/internal/session"
)

const (
	maxMinutes   = 1440
	maxPoints    = 120
	minStep      = 15
	rateWindow   = 300 // seconds
	maxNames     = 200
	maxLines     = 7 // more are added up as "others"
	maxResponse  = 16 << 20
	unavailable  = "Prometheus did not answer."
	statusOK     = "success"
	rangeQueries = "/api/v1/query_range"
)

// What a query can measure, and what its lines stand for.
const (
	MetricCPU     = "cpu"     // cores
	MetricMemory  = "memory"  // bytes
	MetricNetwork = "network" // bytes per second, received and sent

	ByNamespace = "namespace"
	ByNode      = "node"
	ByPod       = "pod"
)

// SeriesQuery asks for usage over the last minutes. Names narrows it to those pods or nodes.
type SeriesQuery struct {
	Metric, By, Namespace string
	Names                 []string
	Minutes               int
}

func (q SeriesQuery) validate() error {
	switch {
	case q.Metric != MetricCPU && q.Metric != MetricMemory && q.Metric != MetricNetwork:
		return fmt.Errorf("metric must be cpu, memory or network: %w", apperr.ErrInvalid)
	case q.By != ByNamespace && q.By != ByNode && q.By != ByPod:
		return fmt.Errorf("by must be namespace, node or pod: %w", apperr.ErrInvalid)
	case q.Metric == MetricNetwork && (q.By != ByPod || len(q.Names) == 0):
		return fmt.Errorf("network needs the names of pods: %w", apperr.ErrInvalid)
	case q.By == ByPod && q.Namespace == "":
		return fmt.Errorf("pods need a namespace: %w", apperr.ErrInvalid)
	case len(q.Names) > maxNames:
		return fmt.Errorf("at most %d names: %w", maxNames, apperr.ErrInvalid)
	case q.Minutes < 1 || q.Minutes > maxMinutes:
		return fmt.Errorf("minutes must be between 1 and %d: %w", maxMinutes, apperr.ErrInvalid)
	}
	return nil
}

// check is the permission that shows the same objects: the console's Prometheus credentials are not the user's.
func (q SeriesQuery) check() kube.Check {
	if q.By == ByNode {
		return kube.Check{Verb: "list", Resource: "nodes"}
	}
	return kube.Check{Verb: "list", Resource: "pods", Namespace: q.Namespace}
}

// quote makes a value a PromQL string: users never write PromQL, they only supply names.
func quote(v string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`).Replace(v) + `"`
}

// anyOf is a regular expression for exactly these names, or for any name when there are none.
func anyOf(names []string) string {
	if len(names) == 0 {
		return ".+"
	}
	quoted := make([]string, len(names))
	for i, n := range names {
		quoted[i] = regexp.QuoteMeta(n)
	}
	return strings.Join(quoted, "|")
}

type promQuery struct {
	expr string
	line string // the name of its one line; "" → one line per value of the label
}

func (q SeriesQuery) queries(step int) []promQuery {
	rate := func(sel string) string { return fmt.Sprintf("rate(%s[%ds])", sel, max(rateWindow, step)) }
	if q.Metric == MetricNetwork {
		sel := fmt.Sprintf("{namespace=%s,pod=~%s}", quote(q.Namespace), quote(anyOf(q.Names)))
		return []promQuery{
			{"sum(" + rate("container_network_receive_bytes_total"+sel) + ")", "Received"},
			{"sum(" + rate("container_network_transmit_bytes_total"+sel) + ")", "Sent"},
		}
	}
	usage := func(sel string) string { return rate("container_cpu_usage_seconds_total" + sel) }
	if q.Metric == MetricMemory {
		usage = func(sel string) string { return "container_memory_working_set_bytes" + sel }
	}
	if q.By == ByNode {
		return []promQuery{{expr: nodeExpr(usage, anyOf(q.Names))}}
	}
	sel := `container!=""`
	if q.Namespace != "" {
		sel += ",namespace=" + quote(q.Namespace)
	}
	if q.By == ByPod && len(q.Names) > 0 {
		sel += ",pod=~" + quote(anyOf(q.Names))
	}
	return []promQuery{{expr: fmt.Sprintf("sum by (%s) (%s)", q.By, usage("{"+sel+"}"))}}
}

// nodeExpr adds up per node. The root cgroup is the whole machine; a Prometheus that drops it still has the containers.
// The name of the node is the label "node" (Prometheus Operator) or "instance" (the community chart).
func nodeExpr(usage func(sel string) string, names string) string {
	var terms []string
	for _, what := range []string{`id="/"`, `container!=""`} {
		terms = append(terms,
			fmt.Sprintf("sum by (node) (%s)", usage(fmt.Sprintf("{%s,node=~%s}", what, quote(names)))),
			fmt.Sprintf(`sum by (node) (label_replace(%s, "node", "$1", "instance", "([^:]+)(:.*)?"))`,
				usage(fmt.Sprintf(`{%s,node="",instance=~%s}`, what, quote("("+names+")(:.*)?")))),
		)
	}
	return strings.Join(terms, " or ")
}

// SeriesOf returns usage over time. The queries are fixed templates; only escaped names are filled in. The user must be
// allowed to list what the lines stand for. Without a working Prometheus for the cluster it is unavailable.
func (s *Service) SeriesOf(ctx context.Context, sess session.Session, cluster string, q SeriesQuery) (SeriesSet, error) {
	if err := q.validate(); err != nil {
		return SeriesSet{}, err
	}
	none := SeriesSet{Times: []int64{}, Series: []Series{}}
	cfg, ok := s.d.Prometheus.Clusters[cluster]
	if !ok || cfg.URL == "" {
		return none, nil
	}
	allowed, reason, err := s.d.Access.Can(ctx, sess, cluster, q.check())
	if err != nil {
		return SeriesSet{}, err
	}
	if !allowed {
		return SeriesSet{}, fmt.Errorf("%s: %w", reason, apperr.ErrForbidden)
	}
	step := int64(max(minStep, (q.Minutes*60+maxPoints-1)/maxPoints))
	end := s.d.Clock.Now().Unix() / step * step
	start := end - int64(q.Minutes)*60/step*step
	out := SeriesSet{Available: true, Series: []Series{}}
	for t := start; t <= end; t += step {
		out.Times = append(out.Times, t)
	}
	for _, p := range q.queries(int(step)) {
		lines, msg := s.queryRange(ctx, cfg.URL, p.expr, out.Times, step)
		if msg != "" {
			none.Message = msg
			return none, nil
		}
		for _, l := range lines {
			name := p.line
			if name == "" {
				name = l.Metric[q.By]
			}
			out.Series = append(out.Series, Series{Name: name, Values: onGrid(l.Values, start, step, len(out.Times))})
		}
	}
	fold(&out)
	return out, nil
}

// onGrid puts the samples at their places among n times, so that all lines of a chart can be read and added together.
func onGrid(samples [][2]json.RawMessage, start, step int64, n int) []*float64 {
	out := make([]*float64, n)
	for _, v := range samples {
		var ts float64
		var raw string
		if json.Unmarshal(v[0], &ts) != nil || json.Unmarshal(v[1], &raw) != nil {
			continue
		}
		i := (int64(ts) - start + step/2) / step
		if f, err := strconv.ParseFloat(raw, 64); err == nil && f == f && i >= 0 && i < int64(n) {
			out[i] = &f
		}
	}
	return out
}

// fold keeps the largest lines, in the order of their names, and adds up the rest.
func fold(set *SeriesSet) {
	slices.SortFunc(set.Series, func(a, b Series) int {
		return cmp.Or(cmp.Compare(total(b), total(a)), strings.Compare(a.Name, b.Name))
	})
	if len(set.Series) > maxLines+1 {
		rest := set.Series[maxLines:]
		set.Series = set.Series[:maxLines]
		o := &Others{Count: len(rest), Values: make([]*float64, len(set.Times))}
		for _, l := range rest {
			for i, v := range l.Values {
				if v == nil {
					continue
				}
				if o.Values[i] == nil {
					o.Values[i] = new(float64)
				}
				*o.Values[i] += *v
			}
		}
		set.Others = o
	}
	slices.SortFunc(set.Series, func(a, b Series) int { return strings.Compare(a.Name, b.Name) })
}

func total(l Series) float64 {
	sum := 0.0
	for _, v := range l.Values {
		if v != nil {
			sum += *v
		}
	}
	return sum
}

type promLine struct {
	Metric map[string]string    `json:"metric"`
	Values [][2]json.RawMessage `json:"values"`
}

type rangeResponse struct {
	Status string `json:"status"`
	Error  string `json:"error"`
	Data   struct {
		Result []promLine `json:"result"`
	} `json:"data"`
}

func (s *Service) queryRange(ctx context.Context, base, query string, times []int64, step int64) (lines []promLine, msg string) {
	at := func(t int64) string { return time.Unix(t, 0).UTC().Format(time.RFC3339) }
	q := url.Values{
		"query": {query}, "start": {at(times[0])}, "end": {at(times[len(times)-1])}, "step": {strconv.FormatInt(step, 10) + "s"},
	}
	// A form: the names of many pods do not fit an address.
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(base, "/")+rangeQueries, strings.NewReader(q.Encode()))
	if err != nil {
		return nil, unavailable
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := s.d.HTTP.Do(req)
	if err != nil {
		return nil, unavailable
	}
	defer func() { _ = res.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(res.Body, maxResponse))
	if err != nil {
		return nil, unavailable
	}
	var parsed rangeResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, fmt.Sprintf("Prometheus answered HTTP %d with something that is not JSON.", res.StatusCode)
	}
	if res.StatusCode/100 != 2 || parsed.Status != statusOK {
		if parsed.Error != "" {
			return nil, "Prometheus reported an error: " + parsed.Error
		}
		return nil, fmt.Sprintf("Prometheus answered HTTP %d.", res.StatusCode)
	}
	return parsed.Data.Result, ""
}
