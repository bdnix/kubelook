package metrics_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/kube"
	"github.com/bdnix/kubelook/internal/metrics"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/testutil/fakekube"
)

type promServer struct {
	*httptest.Server
	mu      sync.Mutex
	queries []url.Values
	paths   []string
	answer  func(q string) (int, string)
}

func newProm(t *testing.T) *promServer {
	t.Helper()
	p := &promServer{answer: func(string) (int, string) {
		return 200, matrix(line(map[string]string{"namespace": "shop", "pod": "web-1", "node": "n1"}, 0, 0.25, 0.5))
	}}
	p.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		p.mu.Lock()
		p.queries = append(p.queries, r.PostForm)
		p.paths = append(p.paths, r.URL.Path)
		status, body := p.answer(r.PostForm.Get("query"))
		p.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(p.Close)
	return p
}

func (p *promServer) last() url.Values {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.queries[len(p.queries)-1]
}

// can answers every permission question and remembers them.
type can struct {
	no  bool
	err error
	got []kube.Check
}

func (c *can) Can(_ context.Context, _ session.Session, _ string, k kube.Check) (allowed bool, reason string, err error) {
	c.got = append(c.got, k)
	return !c.no, "missing permission: " + k.Verb + " " + k.Resource, c.err
}

// line is a series of samples 30 seconds apart, the first one `from` steps after the start of the last hour.
func line(labels map[string]string, from int, values ...float64) map[string]any {
	samples := make([]any, len(values))
	for i, v := range values {
		samples[i] = []any{float64(t0.Add(-time.Hour).Unix() + int64(from+i)*30), strconv.FormatFloat(v, 'f', -1, 64)}
	}
	return map[string]any{"metric": labels, "values": samples}
}

func matrix(lines ...map[string]any) string {
	b, _ := json.Marshal(map[string]any{"status": "success", "data": map[string]any{"resultType": "matrix", "result": lines}})
	return string(b)
}

func (p *promServer) service(t *testing.T) *metrics.Service {
	t.Helper()
	return p.serviceFor(t, &can{})
}

func (p *promServer) serviceFor(t *testing.T, access metrics.AccessChecker) *metrics.Service {
	t.Helper()
	return metrics.New(metrics.Deps{
		Clients: fakekube.New(), Access: access, Clock: clock.NewFake(t0), HTTP: p.Client(),
		Prometheus: config.Prometheus{Clusters: map[string]config.PrometheusCluster{"c": {URL: p.URL}}},
	})
}

func (p *promServer) exprs() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]string, len(p.queries))
	for i, q := range p.queries {
		out[i] = q.Get("query")
	}
	return out
}

func ask(metric, by string, names ...string) metrics.SeriesQuery {
	return metrics.SeriesQuery{Metric: metric, By: by, Namespace: "ns1", Names: names, Minutes: 60}
}

func numbers(v []*float64) []float64 {
	out := []float64{}
	for _, f := range v {
		if f != nil {
			out = append(out, *f)
		}
	}
	return out
}

func TestSeries_NotConfigured_IsUnavailable(t *testing.T) {
	svc := metrics.New(metrics.Deps{Clients: fakekube.New(), Clock: clock.NewFake(t0)})
	got, err := svc.SeriesOf(t.Context(), sess, "c", ask("cpu", "pod", "web"))
	require.NoError(t, err)
	assert.False(t, got.Available)
	assert.NotNil(t, got.Series, "an empty list, not null, for the browser")
	assert.NotNil(t, got.Times)
}

func TestSeries_TheQueriesAreFixedTemplates(t *testing.T) {
	all := ask("memory", "namespace")
	all.Namespace = ""
	day := ask("cpu", "pod", "web-1")
	day.Minutes = 1440
	for name, c := range map[string]struct {
		q    metrics.SeriesQuery
		want []string
	}{
		"cpu of pods":         {ask("cpu", "pod", "web-1", "web-2"), []string{`sum by (pod) (rate(container_cpu_usage_seconds_total{container!="",namespace="ns1",pod=~"web-1|web-2"}[300s]))`}},
		"every pod":           {ask("memory", "pod"), []string{`sum by (pod) (container_memory_working_set_bytes{container!="",namespace="ns1"})`}},
		"every namespace":     {all, []string{`sum by (namespace) (container_memory_working_set_bytes{container!=""})`}},
		"the window of a day": {day, []string{`sum by (pod) (rate(container_cpu_usage_seconds_total{container!="",namespace="ns1",pod=~"web-1"}[720s]))`}},
		"network, both ways": {ask("network", "pod", "web-1"), []string{
			`sum(rate(container_network_receive_bytes_total{namespace="ns1",pod=~"web-1"}[300s]))`,
			`sum(rate(container_network_transmit_bytes_total{namespace="ns1",pod=~"web-1"}[300s]))`,
		}},
		"a node by either label, from the machine or its containers": {ask("memory", "node", "n1"), []string{
			`sum by (node) (container_memory_working_set_bytes{id="/",node=~"n1"})` +
				` or sum by (node) (label_replace(container_memory_working_set_bytes{id="/",node="",instance=~"(n1)(:.*)?"}, "node", "$1", "instance", "([^:]+)(:.*)?"))` +
				` or sum by (node) (container_memory_working_set_bytes{container!="",node=~"n1"})` +
				` or sum by (node) (label_replace(container_memory_working_set_bytes{container!="",node="",instance=~"(n1)(:.*)?"}, "node", "$1", "instance", "([^:]+)(:.*)?"))`,
		}},
	} {
		t.Run(name, func(t *testing.T) {
			p := newProm(t)
			_, err := p.service(t).SeriesOf(t.Context(), sess, "c", c.q)
			require.NoError(t, err)
			assert.Equal(t, c.want, p.exprs())
			assert.Equal(t, "/api/v1/query_range", p.paths[0])
		})
	}
}

func TestSeries_NamesCannotLeaveTheirPlaceInTheQuery(t *testing.T) {
	p := newProm(t)
	q := ask("memory", "pod", `we"b\x`, "a.b")
	q.Namespace = `n"s`
	_, err := p.service(t).SeriesOf(t.Context(), sess, "c", q)
	require.NoError(t, err)
	assert.Equal(t, []string{`sum by (pod) (container_memory_working_set_bytes{container!="",namespace="n\"s",pod=~"we\"b\\\\x|a\\.b"})`}, p.exprs())
}

func TestSeries_NeedsTheRightToListWhatItShows(t *testing.T) {
	p := newProm(t)
	no := &can{no: true}
	svc := p.serviceFor(t, no)
	everywhere := ask("cpu", "namespace")
	everywhere.Namespace = ""
	for _, q := range []metrics.SeriesQuery{ask("cpu", "pod", "web"), everywhere, ask("cpu", "node")} {
		_, err := svc.SeriesOf(t.Context(), sess, "c", q)
		require.ErrorIs(t, err, apperr.ErrForbidden)
	}
	assert.Equal(t, []kube.Check{
		{Verb: "list", Resource: "pods", Namespace: "ns1"}, {Verb: "list", Resource: "pods"}, {Verb: "list", Resource: "nodes"},
	}, no.got)
	assert.Empty(t, p.exprs(), "Prometheus is not asked")

	broken := errors.New("cluster is away")
	_, err := p.serviceFor(t, &can{err: broken}).SeriesOf(t.Context(), sess, "c", ask("cpu", "pod", "web"))
	assert.ErrorIs(t, err, broken)
}

func TestSeries_TheTimesAreEvenAndEndNow(t *testing.T) {
	p := newProm(t)
	got, err := p.service(t).SeriesOf(t.Context(), sess, "c", ask("cpu", "pod", "web-1"))
	require.NoError(t, err)
	require.True(t, got.Available)
	require.Len(t, got.Times, 121)
	assert.Equal(t, t0.Add(-time.Hour).Unix(), got.Times[0])
	assert.Equal(t, t0.Unix(), got.Times[120])
	q := p.last()
	assert.Equal(t, "2026-11-14T11:00:00Z", q.Get("start"))
	assert.Equal(t, "2026-11-14T12:00:00Z", q.Get("end"))
	assert.Equal(t, "30s", q.Get("step"))
}

func TestSeries_AGapStaysAGap(t *testing.T) {
	p := newProm(t)
	p.answer = func(string) (int, string) {
		return 200, `{"status":"success","data":{"result":[{"metric":{"pod":"late"},"values":[[` +
			strconv.FormatInt(t0.Add(-time.Hour).Unix()+60, 10) + `,"2"],[` + strconv.FormatInt(t0.Unix()+3600, 10) + `,"9"],[1,"NaN"],["x",2]]}]}}`
	}
	got, err := p.service(t).SeriesOf(t.Context(), sess, "c", ask("cpu", "pod", "late"))
	require.NoError(t, err)
	require.Len(t, got.Series, 1)
	assert.Equal(t, "late", got.Series[0].Name)
	assert.Nil(t, got.Series[0].Values[0])
	assert.InDelta(t, 2, *got.Series[0].Values[2], 0)
	assert.Equal(t, []float64{2}, numbers(got.Series[0].Values), "a sample outside the range or that is no number is left out")
}

func TestSeries_ManyLines_KeepsTheLargestByNameAndAddsUpTheRest(t *testing.T) {
	p := newProm(t)
	p.answer = func(string) (int, string) {
		lines := make([]map[string]any, 12)
		for i := range lines {
			lines[i] = line(map[string]string{"pod": fmt.Sprintf("p%02d", i)}, i%2, float64(i+1))
		}
		return 200, matrix(lines...)
	}
	got, err := p.service(t).SeriesOf(t.Context(), sess, "c", ask("cpu", "pod"))
	require.NoError(t, err)
	names := make([]string, len(got.Series))
	for i, l := range got.Series {
		names[i] = l.Name
	}
	assert.Equal(t, "p05 p06 p07 p08 p09 p10 p11", strings.Join(names, " "))
	require.NotNil(t, got.Others)
	assert.Equal(t, 5, got.Others.Count)
	assert.Equal(t, []float64{1 + 3 + 5, 2 + 4}, numbers(got.Others.Values))
}

func TestSeries_NetworkIsTwoNamedLines(t *testing.T) {
	p := newProm(t)
	got, err := p.service(t).SeriesOf(t.Context(), sess, "c", ask("network", "pod", "web-1"))
	require.NoError(t, err)
	require.Len(t, got.Series, 2)
	assert.Equal(t, "Received", got.Series[0].Name)
	assert.Equal(t, "Sent", got.Series[1].Name)
	assert.Nil(t, got.Others)
}

func TestSeries_WhatIsAskedIsLimited(t *testing.T) {
	p := newProm(t)
	svc := p.service(t)
	with := func(change func(*metrics.SeriesQuery)) metrics.SeriesQuery {
		q := ask("cpu", "pod", "web")
		change(&q)
		return q
	}
	for name, q := range map[string]metrics.SeriesQuery{
		"metric":           ask("disk", "pod", "web"),
		"by":               ask("cpu", "container", "web"),
		"pods everywhere":  with(func(q *metrics.SeriesQuery) { q.Namespace = "" }),
		"network of nodes": ask("network", "node", "n1"),
		"network of all":   ask("network", "pod"),
		"no minutes":       with(func(q *metrics.SeriesQuery) { q.Minutes = 0 }),
		"over a day":       with(func(q *metrics.SeriesQuery) { q.Minutes = 1441 }),
		"too many names":   ask("cpu", "pod", make([]string, 201)...),
	} {
		_, err := svc.SeriesOf(t.Context(), sess, "c", q)
		assert.ErrorIs(t, err, apperr.ErrInvalid, name)
	}
	assert.Empty(t, p.exprs())
}

func TestSeries_PrometheusErrors_MakeItUnavailableWithAMessage(t *testing.T) {
	p := newProm(t)
	svc := p.service(t)
	for name, answer := range map[string]func(string) (int, string){
		"http error": func(string) (int, string) { return 500, "boom" },
		"api error": func(string) (int, string) {
			return 200, `{"status":"error","errorType":"bad_data","error":"parse error"}`
		},
		"not json":     func(string) (int, string) { return 200, "<html>" },
		"unauthorised": func(string) (int, string) { return 401, "{}" },
	} {
		p.mu.Lock()
		p.answer = answer
		p.mu.Unlock()
		got, err := svc.SeriesOf(t.Context(), sess, "c", ask("cpu", "pod", "web"))
		require.NoError(t, err, name)
		assert.False(t, got.Available, name)
		assert.NotEmpty(t, got.Message, name)
	}
	p.Close()
	got, err := svc.SeriesOf(t.Context(), sess, "c", ask("cpu", "pod", "web"))
	require.NoError(t, err)
	assert.False(t, got.Available)
	assert.NotEmpty(t, got.Message)
}

func TestSeries_NoDataIsAvailableAndEmpty(t *testing.T) {
	p := newProm(t)
	p.answer = func(string) (int, string) { return 200, matrix() }
	got, err := p.service(t).SeriesOf(t.Context(), sess, "c", ask("cpu", "pod", "web"))
	require.NoError(t, err)
	assert.True(t, got.Available)
	assert.Empty(t, got.Series)
}
