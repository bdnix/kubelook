//go:build integration

package integration

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/test/integration/it"
)

// A release made outside Kubelook shows up because the cluster says so, not because somebody asks again.
func TestChanges_AReleaseMadeElsewhere_IsHeardOf(t *testing.T) {
	c := devopsClient(t, "changes-helm")
	ns := it.Namespace(t, "alpha")
	ch := c.WS().Open("changes.open", map[string]any{"cluster": "v:alpha", "what": "helm"})

	mustCLI(t, "helm", "alpha", "install", "elsewhere", filepath.Join(it.Root(), ".it", "charts", "demo-0.1.0.tgz"), "-n", ns)
	require.NotNil(t, ch.Next("changed", 30*time.Second))
	require.Len(t, listReleases(t, c, "alpha", ns), 1)
}

// A custom kind that is installed while a cluster is open is served at once.
func TestChanges_ANewCustomKind_IsServed(t *testing.T) {
	c := devopsClient(t, "changes-api")
	served := func() bool {
		var d struct {
			Resources []struct{ Group, Kind string }
		}
		c.JSON("GET", "/api/v1/clusters/v:alpha/discovery", nil, &d)
		for _, r := range d.Resources {
			if r.Group == "changes.kubelook.example" && r.Kind == "Gadget" {
				return true
			}
		}
		return false
	}
	require.False(t, served())
	ch := c.WS().Open("changes.open", map[string]any{"cluster": "v:alpha", "what": "api"})
	const name = "gadgets.changes.kubelook.example"
	t.Cleanup(func() { it.Kubectl(t, "alpha", "delete", "customresourcedefinition", name, "--ignore-not-found") })
	crd := filepath.Join(t.TempDir(), "gadgets.json")
	require.NoError(t, os.WriteFile(crd, []byte(`{"apiVersion":"apiextensions.k8s.io/v1","kind":"CustomResourceDefinition","metadata":{"name":"`+name+`"},
		"spec":{"group":"changes.kubelook.example","scope":"Namespaced","names":{"plural":"gadgets","singular":"gadget","kind":"Gadget","listKind":"GadgetList"},
		"versions":[{"name":"v1","served":true,"storage":true,"schema":{"openAPIV3Schema":{"type":"object"}}}]}}`), 0o600))
	it.Kubectl(t, "alpha", "apply", "-f", crd)
	it.Eventually(t, 30*time.Second, func() bool {
		ch.NextOf(5*time.Second, "changed")
		return served()
	}, "the new kind is served")
}
