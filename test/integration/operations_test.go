//go:build integration

package integration

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/test/integration/it"
)

func TestActions_TaintAddAndRemove(t *testing.T) {
	c := devopsClient(t, "actions-taint")
	node := it.Kubectl(t, "alpha", "get", "nodes", "-o", "jsonpath={.items[0].metadata.name}")
	taints := func() string {
		return it.Kubectl(t, "alpha", "get", "node", node, "-o", `jsonpath={range .spec.taints[*]}{.key}={.value}:{.effect} {end}`)
	}
	// PreferNoSchedule keeps nothing away from the only node
	taint := map[string]string{"key": "kubelook.dev/it", "value": "yes", "effect": "PreferNoSchedule"}
	t.Cleanup(func() {
		if strings.Contains(taints(), "kubelook.dev/it") {
			it.Kubectl(t, "alpha", "taint", "node", node, "kubelook.dev/it-")
		}
	})

	status, apiErr := doAction(t, c, "taintAdd", target("nodes", "", "", node), taint)
	require.Equal(t, http.StatusOK, status, "%+v", apiErr)
	assert.Contains(t, taints(), "kubelook.dev/it=yes:PreferNoSchedule")
	status, _ = doAction(t, c, "taintAdd", target("nodes", "", "", node), taint)
	assert.Equal(t, http.StatusConflict, status, "the same taint twice")

	status, apiErr = doAction(t, c, "taintRemove", target("nodes", "", "", node), taint)
	require.Equal(t, http.StatusOK, status, "%+v", apiErr)
	assert.NotContains(t, taints(), "kubelook.dev/it")
}

func TestActions_SetImageRollsOutTheNewImage(t *testing.T) {
	c := devopsClient(t, "actions-image")
	ns := deploy(t, "app")
	image := func() string {
		return it.Kubectl(t, "alpha", "-n", ns, "get", "deployment", "app", "-o", "jsonpath={.spec.template.spec.containers[0].image}")
	}
	status, apiErr := doAction(t, c, "setImage", target("deployments", "apps", ns, "app"), map[string]any{"container": "no-such-container", "image": "busybox:1.37"})
	assert.Equal(t, http.StatusBadRequest, status, "%+v", apiErr)
	assert.Equal(t, "registry.k8s.io/pause:3.10", image())

	status, apiErr = doAction(t, c, "setImage", target("deployments", "apps", ns, "app"), map[string]any{"container": "pause", "image": "docker.io/library/busybox:1.37"})
	require.Equal(t, http.StatusOK, status, "%+v", apiErr)
	assert.Equal(t, "docker.io/library/busybox:1.37", image())
	it.Eventually(t, 30*time.Second, func() bool {
		return it.Kubectl(t, "alpha", "-n", ns, "get", "deployment", "app", "-o", `jsonpath={.metadata.annotations.deployment\.kubernetes\.io/revision}`) == "2"
	}, "the Deployment rolled out a second revision")
}

func TestActions_CronJobTriggerRunsTheJobNow(t *testing.T) {
	c := devopsClient(t, "actions-cronjob")
	ns := it.Namespace(t, "alpha")
	it.Kubectl(t, "alpha", "-n", ns, "create", "cronjob", "report", "--image=busybox:1.37", "--schedule=0 0 1 1 *", "--", "true")

	status, apiErr := doAction(t, c, "cronjobTrigger", map[string]string{"group": "batch", "version": "v1", "resource": "cronjobs", "namespace": ns, "name": "report"}, nil)
	require.Equal(t, http.StatusOK, status, "%+v", apiErr)
	it.Eventually(t, 60*time.Second, func() bool {
		return it.Kubectl(t, "alpha", "-n", ns, "get", "jobs", "-o", "jsonpath={.items[*].status.succeeded}") == "1"
	}, "the job ran to completion")
	owner := it.Kubectl(t, "alpha", "-n", ns, "get", "jobs", "-o", "jsonpath={.items[0].metadata.ownerReferences[0].kind}/{.items[0].metadata.ownerReferences[0].name}")
	assert.Equal(t, "CronJob/report", owner)
}

func TestActions_ExpandPVC_GrowsAnExpandableClaimAndRefusesTheOthers(t *testing.T) {
	c := devopsClient(t, "actions-pvc")
	ns := it.Namespace(t, "alpha")
	// A static volume: the claim binds without a provisioner, and only a bound claim can grow.
	applyOnAlpha(t, fmt.Sprintf(`apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata: {name: %[1]s}
provisioner: kubernetes.io/no-provisioner
allowVolumeExpansion: true
---
apiVersion: v1
kind: PersistentVolume
metadata: {name: %[1]s}
spec:
  storageClassName: %[1]s
  capacity: {storage: 1Mi}
  accessModes: [ReadWriteOnce]
  hostPath: {path: /tmp/%[1]s}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: grows, namespace: %[1]s}
spec: {storageClassName: %[1]s, accessModes: [ReadWriteOnce], resources: {requests: {storage: 1Mi}}}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: fixed, namespace: %[1]s}
spec: {storageClassName: standard, accessModes: [ReadWriteOnce], resources: {requests: {storage: 1Mi}}}
`, ns))
	t.Cleanup(func() {
		it.Kubectl(t, "alpha", "delete", "pv/"+ns, "storageclass/"+ns, "--wait=false", "--ignore-not-found")
	})
	it.Kubectl(t, "alpha", "-n", ns, "wait", "pvc/grows", "--for=jsonpath={.status.phase}=Bound", "--timeout=60s")
	requested := func(name string) string {
		return it.Kubectl(t, "alpha", "-n", ns, "get", "pvc", name, "-o", "jsonpath={.spec.resources.requests.storage}")
	}

	status, apiErr := doAction(t, c, "expandPVC", target("persistentvolumeclaims", "", ns, "grows"), map[string]string{"storage": "2Mi"})
	require.Equal(t, http.StatusOK, status, "%+v", apiErr)
	assert.Equal(t, "2Mi", requested("grows"))

	status, apiErr = doAction(t, c, "expandPVC", target("persistentvolumeclaims", "", ns, "fixed"), map[string]string{"storage": "2Mi"})
	assert.Equal(t, http.StatusUnprocessableEntity, status, "kind's own class does not allow expansion")
	assert.Contains(t, apiErr.Error.Message, "does not allow volume expansion")
	assert.Equal(t, "1Mi", requested("fixed"))
}

type bulkJob struct {
	Status   string `json:"status"`
	Message  string `json:"message"`
	Progress struct {
		Done  int `json:"done"`
		Total int `json:"total"`
		Items []struct {
			Name   string `json:"name"`
			Status string `json:"status"`
		} `json:"items"`
	} `json:"progress"`
}

// bulk runs one bulk job to its end.
func bulk(t *testing.T, c *it.Client, action string, params any, targets ...map[string]string) bulkJob {
	t.Helper()
	var started struct {
		JobID string `json:"jobId"`
	}
	body := map[string]any{"action": action, "targets": targets, "params": params}
	require.Equal(t, http.StatusOK, c.JSON(http.MethodPost, alphaAPI+"/bulk", body, &started))
	var job bulkJob
	it.Eventually(t, time.Minute, func() bool {
		require.Equal(t, http.StatusOK, c.JSON(http.MethodGet, "/api/v1/jobs/"+started.JobID, nil, &job))
		return job.Status != "queued" && job.Status != "running"
	}, "the bulk job ends")
	return job
}

func TestBulk_LabelRestartAndDelete_ReportEachObject(t *testing.T) {
	c := devopsClient(t, "actions-bulk")
	ns := it.Namespace(t, "alpha")
	for _, name := range []string{"one", "two"} {
		it.Kubectl(t, "alpha", "-n", ns, "create", "deployment", name, "--image=registry.k8s.io/pause:3.10")
	}
	one, two := target("deployments", "apps", ns, "one"), target("deployments", "apps", ns, "two")
	each := func(path string) string {
		return it.Kubectl(t, "alpha", "-n", ns, "get", "deployments", "-o", "jsonpath={.items[*]"+path+"}")
	}

	job := bulk(t, c, "label", map[string]any{"add": map[string]string{"tier": "web"}}, one, two)
	require.Equal(t, "succeeded", job.Status, job.Message)
	assert.Equal(t, "web web", each(".metadata.labels.tier"))

	job = bulk(t, c, "restart", nil, one, two)
	require.Equal(t, "succeeded", job.Status, job.Message)
	assert.Len(t, strings.Fields(each(`.spec.template.metadata.annotations.kubectl\.kubernetes\.io/restartedAt`)), 2)

	// one object is gone already: the job deletes the others and says which one failed
	job = bulk(t, c, "delete", nil, one, target("deployments", "apps", ns, "gone"), two)
	assert.Equal(t, "failed", job.Status)
	assert.Contains(t, job.Message, "1 of 3 items failed")
	got := map[string]string{}
	for _, i := range job.Progress.Items {
		got[i.Name] = i.Status
	}
	assert.Equal(t, map[string]string{ns + "/one": "done", ns + "/gone": "failed", ns + "/two": "done"}, got)
	assert.Empty(t, each(".metadata.name"))
}

func TestHelm_InstallFromAnOCIRegistry(t *testing.T) {
	c := devopsClient(t, "helm-oci")
	ns := it.Namespace(t, "alpha")
	const ref = "oci://kubelook-it-registry:5000/charts/demo"

	job := helmJob(t, c, "alpha", "install", jobRequest(ns, "web", map[string]any{
		"chart": map[string]string{"oci": ref, "version": "0.1.0"}, "values": map[string]any{"greeting": "from-oci"},
	}))
	require.Equal(t, "succeeded", job.Status, job.Message)
	assert.Equal(t, "from-oci", greetingIn(t, "alpha", ns, "web"))
	assertCLISees(t, "helm", "alpha", ns, "web", 1, "deployed")

	job = helmJob(t, c, "alpha", "install", jobRequest(ns, "other", map[string]any{"chart": map[string]string{"oci": ref, "version": "9.9.9"}}))
	assert.Equal(t, "failed", job.Status, "a version the registry does not have")
	assert.Len(t, listReleases(t, c, "alpha", ns), 1, "nothing else was installed")
}

func TestDebug_NodeShellRunsOnTheNodeAndIsRemoved(t *testing.T) {
	c := devopsClient(t, "node-shell")
	node := it.Kubectl(t, "alpha", "get", "nodes", "-o", "jsonpath={.items[0].metadata.name}")
	var shell struct {
		Namespace string `json:"namespace"`
		Pod       string `json:"pod"`
		Container string `json:"container"`
	}
	status, data := c.Do(http.MethodPost, alphaAPI+"/debug/node", mustJSON(t, map[string]string{"node": node}), nil)
	require.Equal(t, http.StatusOK, status, "%s", data)
	unmarshal(data, &shell)
	t.Cleanup(func() {
		it.Kubectl(t, "alpha", "-n", shell.Namespace, "delete", "pod", shell.Pod, "--ignore-not-found", "--wait=false")
	})

	ch := c.WS().Open("exec.open", map[string]any{
		"cluster": "v:alpha", "namespace": shell.Namespace, "pod": shell.Pod, "container": shell.Container, "nodeShell": true, "cols": 80, "rows": 24,
	})
	awaitShell(t, ch)
	// the kubelet's files are on the node, not in the busybox image
	ch.Send("exec.stdin", stdin("ls /var/lib/kubelet/config.yaml && echo node-$((6*7))\n"))
	readUntil(t, ch, "node-42", 60*time.Second)

	require.Equal(t, http.StatusOK, c.JSON(http.MethodDelete, alphaAPI+"/debug/node/"+shell.Pod, nil, nil))
	it.Eventually(t, 60*time.Second, func() bool {
		return it.Kubectl(t, "alpha", "-n", shell.Namespace, "get", "pod", shell.Pod, "--ignore-not-found") == ""
	}, "the node shell's pod is gone")
	status, _ = c.Do(http.MethodDelete, alphaAPI+"/debug/node/"+podOf(t, "alpha", "web"), nil, nil)
	assert.Equal(t, http.StatusNotFound, status, "only node shells are deleted this way")
}
