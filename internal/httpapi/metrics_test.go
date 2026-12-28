package httpapi_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	authv1 "k8s.io/api/authorization/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	clienttesting "k8s.io/client-go/testing"

	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/kube"
	"github.com/bdnix/kubelook/internal/metrics"
	"github.com/bdnix/kubelook/internal/testutil/fakekube"
)

func withMetrics(t *testing.T, e *kubeEnv, prom config.Prometheus) {
	t.Helper()
	list := func(name, kind string, ns bool) *metav1.APIResourceList {
		return &metav1.APIResourceList{GroupVersion: "metrics.k8s.io/v1beta1", APIResources: []metav1.APIResource{{Name: name, Namespaced: ns, Kind: kind, Verbs: metav1.Verbs{"get", "list"}}}}
	}
	e.fakes.AddResources(list("pods", "PodMetrics", true), list("nodes", "NodeMetrics", false))
	require.NoError(t, e.fakes.Dyn.Tracker().Create(schema.GroupVersionResource{Group: "metrics.k8s.io", Version: "v1beta1", Resource: "pods"}, fakekube.Object("metrics.k8s.io/v1beta1", "PodMetrics", "ns1", "web", map[string]any{
		"containers": []any{map[string]any{"name": "app", "usage": map[string]any{"cpu": "250m", "memory": "128Mi"}}},
	}), "ns1"))
	require.NoError(t, e.fakes.Dyn.Tracker().Create(schema.GroupVersionResource{Group: "metrics.k8s.io", Version: "v1beta1", Resource: "nodes"}, fakekube.Object("metrics.k8s.io/v1beta1", "NodeMetrics", "", "n1", map[string]any{
		"usage": map[string]any{"cpu": "1", "memory": "1Gi"},
	}), ""))
	e.deps.Metrics = metrics.New(metrics.Deps{Clients: e.fakes, Access: kube.NewAccess(e.fakes, e.fake, nil), Clock: e.fake, Prometheus: prom})
}

func TestMetricsAPI_PodsAndNodes(t *testing.T) {
	e := newKubeEnv(t)
	withMetrics(t, e, config.Prometheus{})
	rec := e.get("/api/v1/clusters/v:prod/metrics/pods?namespace=ns1")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"available":true,"items":[{"namespace":"ns1","name":"web","cpuMillicores":250,"memoryBytes":134217728,
		"containers":[{"name":"app","cpuMillicores":250,"memoryBytes":134217728}]}]}`, rec.Body.String())
	rec = e.get("/api/v1/clusters/v:prod/metrics/nodes")
	require.Equal(t, http.StatusOK, rec.Code)
	assert.JSONEq(t, `{"available":true,"items":[{"name":"n1","cpuMillicores":1000,"memoryBytes":1073741824}]}`, rec.Body.String())
}

func TestMetricsAPI_NotServed_IsUnavailableNotAnError(t *testing.T) {
	e := newKubeEnv(t)
	e.deps.Metrics = metrics.New(metrics.Deps{Clients: e.fakes, Clock: e.fake})
	rec := e.get("/api/v1/clusters/v:prod/metrics/pods")
	require.Equal(t, http.StatusOK, rec.Code)
	assert.JSONEq(t, `{"available":false,"items":[]}`, rec.Body.String())
}

func TestMetricsAPI_Series(t *testing.T) {
	var query string
	prom := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		query = r.FormValue("query")
		_, _ = w.Write([]byte(`{"status":"success","data":{"resultType":"matrix","result":[]}}`))
	}))
	t.Cleanup(prom.Close)
	e := newKubeEnv(t)
	withMetrics(t, e, config.Prometheus{Clusters: map[string]config.PrometheusCluster{"v:prod": {URL: prom.URL}}})
	allow := false
	e.fakes.Kube.PrependReactor("create", "selfsubjectaccessreviews", func(clienttesting.Action) (bool, runtime.Object, error) {
		return true, &authv1.SelfSubjectAccessReview{Status: authv1.SubjectAccessReviewStatus{Allowed: allow}}, nil
	})
	const path = "/api/v1/clusters/v:prod/metrics/series?metric=memory&by=pod&namespace=ns1&names=web-1,web-2&minutes=1"
	assert.Equal(t, http.StatusForbidden, e.get(path).Code, "only who may list the pods sees their usage")
	assert.Empty(t, query)
	allow = true
	e.fake.Advance(2 * time.Minute)
	rec := e.get(path)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), `"available":true`)
	assert.Contains(t, query, `pod=~"web-1|web-2"`)
}

func TestMetricsAPI_SeriesWithoutPrometheus_IsUnavailable(t *testing.T) {
	e := newKubeEnv(t)
	withMetrics(t, e, config.Prometheus{})
	rec := e.get("/api/v1/clusters/v:prod/metrics/series?metric=cpu&by=node")
	require.Equal(t, http.StatusOK, rec.Code)
	assert.JSONEq(t, `{"available":false,"times":[],"series":[]}`, rec.Body.String())
}

func TestMetricsAPI_Validation(t *testing.T) {
	e := newKubeEnv(t)
	withMetrics(t, e, config.Prometheus{Clusters: map[string]config.PrometheusCluster{"v:prod": {URL: "http://127.0.0.1:1"}}})
	for name, query := range map[string]string{
		"nothing asked":  "",
		"too many":       "?metric=cpu&by=node&minutes=1441",
		"minutes a word": "?metric=cpu&by=node&minutes=soon",
	} {
		assert.Equal(t, http.StatusBadRequest, e.get("/api/v1/clusters/v:prod/metrics/series"+query).Code, name)
	}
	assert.Equal(t, http.StatusNotFound, e.get("/api/v1/clusters/v:nope/metrics/pods").Code)
}

func TestMetricsAPI_NotMountedWithoutTheService(t *testing.T) {
	e := newKubeEnv(t)
	assert.Equal(t, http.StatusNotFound, e.get("/api/v1/clusters/v:prod/metrics/pods").Code)
}
