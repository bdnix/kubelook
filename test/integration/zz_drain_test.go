//go:build integration

package integration

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/test/integration/it"
)

// This file sorts last on purpose: draining the only node of the cluster restarts every pod there.
func TestDrain_TheNode_IsCordonedAndItsPodsAreEvicted(t *testing.T) {
	c := devopsClient(t, "drain")
	ns := it.Namespace(t, "alpha")
	it.Kubectl(t, "alpha", "-n", ns, "create", "deployment", "victim", "--image=registry.k8s.io/pause:3.10", "--replicas=1")
	it.Kubectl(t, "alpha", "-n", ns, "rollout", "status", "deployment/victim", "--timeout=120s")
	before := it.Kubectl(t, "alpha", "-n", ns, "get", "pods", "-l", "app=victim", "-o", "jsonpath={.items[0].metadata.uid}")
	// a pod whose namespace is being deleted, which the API server refuses to evict; busybox ignores SIGTERM, so it stays
	// for the whole grace period
	going := it.Namespace(t, "alpha")
	applyOnAlpha(t, fmt.Sprintf(`apiVersion: v1
kind: Pod
metadata: {name: going, namespace: %s}
spec:
  terminationGracePeriodSeconds: 15
  containers: [{name: c, image: "busybox:1.37", command: [sleep, "1000000"]}]
`, going))
	it.Kubectl(t, "alpha", "-n", going, "wait", "pod/going", "--for=condition=Ready", "--timeout=60s")
	node := it.Kubectl(t, "alpha", "get", "nodes", "-o", "jsonpath={.items[0].metadata.name}")
	// the fixture budget of "web" allows no disruption at all and would block the drain for good
	it.Kubectl(t, "alpha", "-n", "demo", "delete", "pdb", "web", "--ignore-not-found")
	t.Cleanup(func() {
		it.Kubectl(t, "alpha", "apply", "-f", "test/integration/testdata/manifests/pdb.yaml")
		it.Kubectl(t, "alpha", "uncordon", node)
		it.Kubectl(t, "alpha", "-n", "demo", "rollout", "status", "deployment/shell", "--timeout=180s")
	})

	it.Kubectl(t, "alpha", "delete", "namespace", going, "--wait=false")
	var started struct {
		JobID string `json:"jobId"`
	}
	require.Equal(t, http.StatusOK, c.JSON(http.MethodPost, "/api/v1/clusters/v:alpha/nodes/"+node+"/drain", map[string]any{}, &started))
	require.NotEmpty(t, started.JobID)

	var job struct {
		Status  string `json:"status"`
		Message string `json:"message"`
	}
	it.Eventually(t, 5*time.Minute, func() bool {
		c.JSON(http.MethodGet, "/api/v1/jobs/"+started.JobID, nil, &job)
		return job.Status == "succeeded" || job.Status == "failed" || job.Status == "interrupted"
	}, "the drain job finishes")
	assert.Equal(t, "succeeded", job.Status, job.Message)

	assert.Equal(t, "true", it.Kubectl(t, "alpha", "get", "node", node, "-o", "jsonpath={.spec.unschedulable}"), "the node is cordoned")
	after := it.Kubectl(t, "alpha", "-n", ns, "get", "pods", "-l", "app=victim", "-o", "jsonpath={.items[*].metadata.uid}")
	assert.NotContains(t, after, before, "the original pod was evicted")
}
