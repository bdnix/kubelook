//go:build integration

package integration

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/test/integration/it"
)

type snapshotFrame struct {
	Items []map[string]any `json:"items"`
}

func TestWatch_ConfigMaps_SnapshotThenAddedModifiedDeleted(t *testing.T) {
	cl := "alpha"
	c := devopsClient(t, "watch-"+cl)
	ns := it.Namespace(t, cl)
	w := c.WS()
	ch := w.Open("watch.open", watchConfigMaps("v:"+cl, ns))
	var snap snapshotFrame
	require.NoError(t, json.Unmarshal(ch.Next("snapshot", 30*time.Second), &snap))

	it.Kubectl(t, cl, "-n", ns, "create", "configmap", "w1", "--from-literal=a=1")
	added := waitEvent(t, ch, "ADDED", "w1", 10*time.Second)
	md, _ := added.Object["metadata"].(map[string]any)
	assert.NotContains(t, md, "managedFields", "managedFields never reach the browser")

	it.Kubectl(t, cl, "-n", ns, "patch", "configmap", "w1", "-p", `{"data":{"a":"2"}}`)
	waitEvent(t, ch, "MODIFIED", "w1", 10*time.Second)

	// a second channel with the same key starts from the current state
	second := w.Open("watch.open", watchConfigMaps("v:"+cl, ns))
	var snap2 snapshotFrame
	require.NoError(t, json.Unmarshal(second.Next("snapshot", 30*time.Second), &snap2))
	var got []string
	for _, o := range snap2.Items {
		got = append(got, objName(o)) // every namespace also has the cluster's kube-root-ca.crt
	}
	assert.Contains(t, got, "w1")

	it.Kubectl(t, cl, "-n", ns, "delete", "configmap", "w1")
	waitEvent(t, ch, "DELETED", "w1", 10*time.Second)
}

// A list asks for the fields it shows: it gets nothing else, and hears nothing of other changes.
func TestWatch_Fields_OnlyTheyAreSent(t *testing.T) {
	cl := "alpha"
	c := devopsClient(t, "watch-fields")
	ns := it.Namespace(t, cl)
	it.Kubectl(t, cl, "-n", ns, "create", "configmap", "w1", "--from-literal=a=1")
	ch := c.WS().Open("watch.open", map[string]any{
		"cluster": "v:" + cl, "group": "core", "version": "v1", "resource": "configmaps", "namespace": ns,
		"fields": []string{"data#", "metadata.labels"},
	})
	var snap snapshotFrame
	require.NoError(t, json.Unmarshal(ch.Next("snapshot", 30*time.Second), &snap))
	var w1 map[string]any
	for _, o := range snap.Items {
		if objName(o) == "w1" {
			w1 = o
		}
	}
	require.NotNil(t, w1)
	assert.Equal(t, map[string]any{"a": nil}, w1["data"], "the keys without their values")
	assert.NotContains(t, w1["metadata"], "resourceVersion")

	it.Kubectl(t, cl, "-n", ns, "patch", "configmap", "w1", "-p", `{"data":{"a":"2"}}`) // not shown, not sent
	it.Kubectl(t, cl, "-n", ns, "label", "configmap", "w1", "seen=yes")
	changed := waitEvent(t, ch, "MODIFIED", "w1", 10*time.Second)
	md, _ := changed.Object["metadata"].(map[string]any)
	assert.Equal(t, map[string]any{"seen": "yes"}, md["labels"], "the first change that arrives is the one of the label")
}
