//go:build integration

package integration

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/test/integration/it"
)

const alphaAPI = "/api/v1/clusters/v:alpha"

type mapGraph struct {
	Nodes []struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	} `json:"nodes"`
	Edges []struct {
		From string `json:"from"`
		To   string `json:"to"`
		Type string `json:"type"`
	} `json:"edges"`
	OmittedKinds []string `json:"omittedKinds"`
}

// links returns the edges as "type from -> to", with the generated part of a pod's name replaced by "*".
func (g mapGraph) links(podPrefix string) []string {
	short := func(id string) string {
		if i := strings.Index(id, "/"+podPrefix+"-"); strings.HasPrefix(id, "Pod/") && i >= 0 {
			return id[:i] + "/" + podPrefix + "-*"
		}
		return id
	}
	var out []string
	for _, e := range g.Edges {
		out = append(out, e.Type+" "+short(e.From)+" -> "+short(e.To))
	}
	return out
}

func TestResourceMap_LinksAWorkloadToWhatItUsesAndToItsHelmRelease(t *testing.T) {
	c := devopsClient(t, "platform-map")
	ns := it.Namespace(t, "alpha")
	applyOnAlpha(t, fmt.Sprintf(`apiVersion: v1
kind: ConfigMap
metadata: {name: app-config, namespace: %[1]s}
---
apiVersion: v1
kind: ConfigMap
metadata: {name: unused, namespace: %[1]s}
---
apiVersion: v1
kind: Secret
metadata: {name: app-secret, namespace: %[1]s}
stringData: {password: map-secret-value}
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: app-data, namespace: %[1]s}
spec: {accessModes: [ReadWriteOnce], resources: {requests: {storage: 1Mi}}}
---
apiVersion: v1
kind: Service
metadata: {name: app, namespace: %[1]s}
spec: {selector: {app: app}, ports: [{port: 80}]}
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: app
  namespace: %[1]s
  labels: {app.kubernetes.io/managed-by: Helm}
  annotations: {meta.helm.sh/release-name: shop, meta.helm.sh/release-namespace: %[1]s}
spec:
  selector: {matchLabels: {app: app}}
  template:
    metadata: {labels: {app: app}}
    spec:
      containers:
        - name: app
          image: registry.k8s.io/pause:3.10
          envFrom: [{configMapRef: {name: app-config}}]
          env: [{name: PASSWORD, valueFrom: {secretKeyRef: {name: app-secret, key: password}}}]
          volumeMounts: [{name: data, mountPath: /data}]
      volumes: [{name: data, persistentVolumeClaim: {claimName: app-data}}]
`, ns))
	it.Kubectl(t, "alpha", "-n", ns, "rollout", "status", "deployment/app", "--timeout=120s")

	ch := c.WS().Open("map.open", map[string]any{"cluster": "v:alpha", "namespaces": []string{ns}})
	raw := ch.Next("graph", 30*time.Second)
	assert.NotContains(t, string(raw), "map-secret-value", "the map holds names and links only")
	var g mapGraph
	require.NoError(t, json.Unmarshal(raw, &g))
	assert.Empty(t, g.OmittedKinds)
	pod := "Pod/" + ns + "/app-*"
	assert.ElementsMatch(t, []string{
		"owns Deployment/" + ns + "/app -> " + pod,
		"selects Service/" + ns + "/app -> " + pod,
		"uses " + pod + " -> ConfigMap/" + ns + "/app-config",
		"uses " + pod + " -> Secret/" + ns + "/app-secret",
		"uses " + pod + " -> PersistentVolumeClaim/" + ns + "/app-data",
		"helm Deployment/" + ns + "/app -> HelmRelease/" + ns + "/shop",
	}, g.links("app"), "ConfigMaps nothing uses are not drawn")

	it.Kubectl(t, "alpha", "-n", ns, "delete", "service", "app")
	it.Eventually(t, 30*time.Second, func() bool {
		var next mapGraph
		require.NoError(t, json.Unmarshal(ch.Next("graph", 30*time.Second), &next))
		return !strings.Contains(strings.Join(next.links("app"), "\n"), "Service/")
	}, "the map is sent again without the deleted Service")
}

type usageAnswer struct {
	Available bool `json:"available"`
	Items     []struct {
		Namespace     string `json:"namespace"`
		Name          string `json:"name"`
		CPUMillicores int64  `json:"cpuMillicores"`
		MemoryBytes   int64  `json:"memoryBytes"`
		Containers    []struct {
			Name string `json:"name"`
		} `json:"containers"`
	} `json:"items"`
}

func TestMetrics_PodAndNodeUsageComeFromMetricsServer(t *testing.T) {
	c := devopsClient(t, "platform-metrics")
	node := it.Kubectl(t, "alpha", "get", "nodes", "-o", "jsonpath={.items[0].metadata.name}")

	var nodes usageAnswer
	it.Eventually(t, 90*time.Second, func() bool { // metrics-server scrapes every 15 s
		return c.JSON(http.MethodGet, alphaAPI+"/metrics/nodes", nil, &nodes) == http.StatusOK && len(nodes.Items) == 1
	}, "metrics-server has measured the node")
	assert.True(t, nodes.Available)
	assert.Equal(t, node, nodes.Items[0].Name)
	assert.Positive(t, nodes.Items[0].CPUMillicores)
	assert.Greater(t, nodes.Items[0].MemoryBytes, int64(100<<20), "a node with a control plane uses more than 100 MiB")

	pod := podOf(t, "alpha", "logger")
	var pods usageAnswer
	it.Eventually(t, 90*time.Second, func() bool {
		pods = usageAnswer{}
		if c.JSON(http.MethodGet, alphaAPI+"/metrics/pods?namespace=demo", nil, &pods) != http.StatusOK {
			return false
		}
		for _, p := range pods.Items {
			if p.Name == pod && p.MemoryBytes > 0 && len(p.Containers) == 1 && p.Containers[0].Name == "logger" {
				return true
			}
		}
		return false
	}, "the logger pod is measured")
	for _, p := range pods.Items {
		assert.Equal(t, "demo", p.Namespace, "only the namespace asked for")
	}
}

// The overview is drawn from the lists of nodes, pods and events; a pod whose image cannot be pulled must show in all it reads.
func TestOverview_AFailingPodIsInThePodsAndTheEventsTheOverviewReads(t *testing.T) {
	c := devopsClient(t, "platform-overview")
	ns := it.Namespace(t, "alpha")
	it.Kubectl(t, "alpha", "-n", ns, "run", "broken", "--image=kubelook-it-registry:5000/no/such-image:1", "--restart=Never")

	status, nodes := listItems(t, c, "v:alpha", "core", "v1", "nodes", "")
	require.Equal(t, http.StatusOK, status)
	require.Len(t, nodes, 1)
	assert.Equal(t, "True", conditionOf(nodes[0], "Ready")["status"])

	it.Eventually(t, 60*time.Second, func() bool {
		_, pods := listItems(t, c, "v:alpha", "core", "v1", "pods", ns)
		return len(pods) == 1 && strings.Contains(string(mustJSON(t, pods[0]["status"])), "ImagePull")
	}, "the pod's status says that its image cannot be pulled")
	it.Eventually(t, 30*time.Second, func() bool {
		_, events := listItems(t, c, "v:alpha", "core", "v1", "events", ns)
		for _, e := range events {
			if e["type"] == "Warning" && e["reason"] == "Failed" {
				return true
			}
		}
		return false
	}, "the kubelet's warning is among the events")
}

// conditionOf returns the condition of that type in the object's status, or an empty map.
func conditionOf(o map[string]any, typ string) map[string]any {
	status, _ := o["status"].(map[string]any)
	list, _ := status["conditions"].([]any)
	for _, item := range list {
		if c, ok := item.(map[string]any); ok && c["type"] == typ {
			return c
		}
	}
	return map[string]any{}
}

func byName(items []map[string]any) map[string]map[string]any {
	out := map[string]map[string]any{}
	for _, o := range items {
		out[objName(o)] = o
	}
	return out
}

func TestFlux_SourcesAndKustomizationsReconciledByTheRealControllers(t *testing.T) {
	c := devopsClient(t, "platform-flux")
	list := func(group, resource string) map[string]map[string]any {
		status, items := listItems(t, c, "v:alpha", group, "v1", resource, "flux-apps")
		require.Equal(t, http.StatusOK, status)
		return byName(items)
	}

	// what the dashboard counts: one ready, one failed and one suspended Kustomization
	ks := list("kustomize.toolkit.fluxcd.io", "kustomizations")
	require.Len(t, ks, 3)
	assert.Equal(t, "True", conditionOf(ks["shop"], "Ready")["status"])
	assert.Equal(t, "False", conditionOf(ks["wrong-path"], "Ready")["status"])
	assert.Equal(t, true, ks["suspended"]["spec"].(map[string]any)["suspend"])
	repos := list("source.toolkit.fluxcd.io", "ocirepositories")
	assert.Equal(t, "True", conditionOf(repos["shop"], "Ready")["status"])
	assert.Equal(t, "False", conditionOf(repos["missing"], "Ready")["status"])

	// the controllers the dashboard finds by their labels
	_, deployments := listItems(t, c, "v:alpha", "apps", "v1", "deployments", "flux-system")
	for name, version := range map[string]string{"source-controller": "v1.10.3", "kustomize-controller": "v1.10.3"} {
		labels, _ := byName(deployments)[name]["metadata"].(map[string]any)["labels"].(map[string]any)
		assert.Equal(t, "flux", labels["app.kubernetes.io/part-of"], name)
		assert.Equal(t, version, labels["app.kubernetes.io/version"], name)
	}

	type entry struct{ Group, Version, Kind, Namespace, Name string }
	inventory := func(group, kind, name string) []entry {
		var out struct {
			Entries []entry `json:"entries"`
			Note    string  `json:"note"`
		}
		path := fmt.Sprintf("%s/flux/inventory?group=%s&kind=%s&namespace=flux-apps&name=%s", alphaAPI, group, kind, name)
		require.Equal(t, http.StatusOK, c.JSON(http.MethodGet, path, nil, &out))
		assert.Empty(t, out.Note)
		return out.Entries
	}
	assert.ElementsMatch(t, []entry{
		{"", "v1", "ConfigMap", "flux-apps", "shop-settings"},
		{"", "v1", "Service", "flux-apps", "shop"},
		{"apps", "v1", "Deployment", "flux-apps", "shop"},
	}, inventory("kustomize.toolkit.fluxcd.io", "Kustomization", "shop"))
	assert.ElementsMatch(t, []entry{
		{"", "v1", "ConfigMap", "flux-apps", "demo-demo"},
		{"", "v1", "Secret", "flux-apps", "demo-demo"},
	}, inventory("helm.toolkit.fluxcd.io", "HelmRelease", "demo"))
}

// Reconcile is more than an annotation when a controller reads it: the drift is corrected at once, not in 10 minutes.
func TestFlux_ReconcileMakesTheControllerApplyTheSourceAgain(t *testing.T) {
	c := devopsClient(t, "platform-flux-reconcile")
	region := func() string {
		return it.Kubectl(t, "alpha", "-n", "flux-apps", "get", "configmap", "shop-settings", "-o", "jsonpath={.data.region}")
	}
	require.Equal(t, "eu-west", region())
	it.Kubectl(t, "alpha", "-n", "flux-apps", "patch", "configmap", "shop-settings", "--type=merge", "-p", `{"data":{"region":"drifted"}}`)

	status, apiErr := doAction(t, c, "fluxReconcile", customTarget("kustomize.toolkit.fluxcd.io", "v1", "kustomizations", "flux-apps", "shop"), nil)
	require.Equal(t, http.StatusOK, status, "%+v", apiErr)
	it.Eventually(t, 60*time.Second, func() bool { return region() == "eu-west" }, "Flux applied the source again")
}

// Every module's lists and details show what the component's controller writes; the web app reads these fields.
func TestModules_ListsAndDetailsHoldWhatTheControllersWrite(t *testing.T) {
	c := devopsClient(t, "platform-modules")
	for _, k := range []struct {
		group, version, resource, ns string
		condition                    string
		want                         map[string]string // name → status/reason of the condition
	}{
		{"cert-manager.io", "v1", "certificates", "ecosystem", "Ready", map[string]string{"shop": "True/Ready", "stuck": "False/DoesNotExist"}},
		{"cert-manager.io", "v1", "issuers", "ecosystem", "Ready", map[string]string{"broken-ca": "False/ErrGetKeyPair"}},
		{"cert-manager.io", "v1", "clusterissuers", "", "Ready", map[string]string{"self-signed": "True/IsReady"}},
		{"cert-manager.io", "v1", "certificaterequests", "ecosystem", "Ready", map[string]string{"shop-1": "True/Issued", "stuck-1": "False/Pending"}},
		{"keda.sh", "v1alpha1", "scaledobjects", "ecosystem", "Ready", map[string]string{"worker": "True/ScaledObjectReady", "no-target": "False/ScaledObjectCheckFailed"}},
		{"external-secrets.io", "v1", "externalsecrets", "ecosystem", "Ready", map[string]string{"payments": "True/SecretSynced", "missing-key": "False/SecretSyncedError"}},
		{"external-secrets.io", "v1", "secretstores", "ecosystem", "Ready", map[string]string{"vault": "True/Valid"}},
		{"external-secrets.io", "v1", "clustersecretstores", "", "Ready", map[string]string{"shared": "True/Valid"}},
		{"ricoberger.de", "v1alpha1", "vaultsecrets", "ecosystem", "SecretCreated", map[string]string{"shop": "True/Created", "no-such-path": "False/FetchFailed"}},
		{"gateway.networking.k8s.io", "v1", "gatewayclasses", "", "Accepted", map[string]string{"it": "True/Handled"}},
		{"gateway.networking.k8s.io", "v1", "gateways", "ecosystem", "Programmed", map[string]string{"public": "True/Programmed"}},
		{"karpenter.k8s.aws", "v1", "ec2nodeclasses", "", "Ready", map[string]string{"default": "True/Ready"}},
		{"karpenter.sh", "v1", "nodepools", "", "Ready", map[string]string{"default": "True/Ready"}},
		{"karpenter.sh", "v1", "nodeclaims", "", "Ready", map[string]string{"default-m6pzn": "True/Ready", "default-x2x7k": "Unknown/ReconcilingDependents"}},
		{"kyverno.io", "v1", "clusterpolicies", "", "Ready", map[string]string{"require-team-label": "True/Succeeded"}},
	} {
		t.Run(k.resource, func(t *testing.T) {
			status, items := listItems(t, c, "v:alpha", k.group, k.version, k.resource, k.ns)
			require.Equal(t, http.StatusOK, status)
			got := map[string]string{}
			for name, o := range byName(items) {
				cond := conditionOf(o, k.condition)
				got[name] = fmt.Sprintf("%v/%v", cond["status"], cond["reason"])

				var one map[string]any
				path := fmt.Sprintf("%s/resources/%s/%s/%s/%s?namespace=%s", alphaAPI, k.group, k.version, k.resource, name, k.ns)
				require.Equal(t, http.StatusOK, c.JSON(http.MethodGet, path, nil, &one))
				assert.Equal(t, o["status"], one["status"], "the details of %s hold the status of the list", name)
			}
			assert.Equal(t, k.want, got)
		})
	}
}

func TestModules_RoutesNameTheGatewayThatRefusedThem(t *testing.T) {
	c := devopsClient(t, "platform-routes")
	status, items := listItems(t, c, "v:alpha", "gateway.networking.k8s.io", "v1", "httproutes", "ecosystem")
	require.Equal(t, http.StatusOK, status)
	accepted := map[string]any{}
	for name, o := range byName(items) {
		parents, _ := o["status"].(map[string]any)["parents"].([]any)
		require.Len(t, parents, 1, name)
		accepted[name] = conditionOf(map[string]any{"status": parents[0]}, "Accepted")["reason"]
	}
	assert.Equal(t, map[string]any{"shop": "Accepted", "orphan": "NoMatchingParent"}, accepted)
}

func TestModules_TrivyFindingsOfAWorkload(t *testing.T) {
	c := devopsClient(t, "platform-trivy")
	for resource, list := range map[string]string{"vulnerabilityreports": "vulnerabilities", "configauditreports": "checks", "exposedsecretreports": "secrets"} {
		status, items := listItems(t, c, "v:alpha", "aquasecurity.github.io", "v1alpha1", resource, "ecosystem")
		require.Equal(t, http.StatusOK, status, resource)
		require.Len(t, items, 1, resource)
		labels, _ := items[0]["metadata"].(map[string]any)["labels"].(map[string]any)
		assert.Equal(t, "ReplicaSet", labels["trivy-operator.resource.kind"], "the console finds a workload's reports by these labels")
		assert.Equal(t, "shop-5d98b8d5b5", labels["trivy-operator.resource.name"], resource)
		findings, _ := items[0]["report"].(map[string]any)[list].([]any)
		assert.NotEmpty(t, findings, resource)
		if resource == "exposedsecretreports" {
			assert.NotContains(t, string(mustJSON(t, items)), `"match"`, "the text that matched is removed on the server, in lists too")
		}
	}
}

func TestPolicies_KyvernoAndGatekeeperViolations(t *testing.T) {
	c := devopsClient(t, "platform-policies")
	status, reports := listItems(t, c, "v:alpha", "wgpolicyk8s.io", "v1alpha2", "policyreports", "ecosystem")
	require.Equal(t, http.StatusOK, status)
	failed := 0
	for _, r := range reports {
		results, _ := r["results"].([]any)
		for _, item := range results {
			if res, _ := item.(map[string]any); res["result"] == "fail" {
				assert.Equal(t, "require-team-label", res["policy"], "the console counts a policy's violations by this name")
				failed++
			}
		}
	}
	assert.Equal(t, 3, failed, "the policy fails for the Deployment, its ReplicaSet and its Pod")

	status, constraints := listItems(t, c, "v:alpha", "constraints.gatekeeper.sh", "v1beta1", "k8srequiredlabels", "")
	require.Equal(t, http.StatusOK, status)
	require.Len(t, constraints, 1)
	st, _ := constraints[0]["status"].(map[string]any)
	assert.InDelta(t, 2, st["totalViolations"], 0)
	assert.Len(t, st["violations"], 2)
}
