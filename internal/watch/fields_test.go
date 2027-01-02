package watch_test

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/testutil"
	"github.com/bdnix/kubelook/internal/watch"
)

// The browser's tests and the demo cut objects down in the same way: both are checked against this file.
func TestFields_KeepWhatTheyName(t *testing.T) {
	raw, err := os.ReadFile("testdata/fields.json")
	require.NoError(t, err)
	var cases []struct {
		Name   string
		Fields []string
		Object map[string]any
		Want   map[string]any
	}
	require.NoError(t, json.Unmarshal(raw, &cases))
	require.NotEmpty(t, cases)
	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			f, err := watch.NewFields(c.Fields)
			require.NoError(t, err)
			assert.Equal(t, c.Want, watch.Select(f, c.Object))
		})
	}
}

func TestNewFields(t *testing.T) {
	a, err := watch.NewFields([]string{"spec.b", "spec.a", "spec.b"})
	require.NoError(t, err)
	b, err := watch.NewFields([]string{"spec.a", "metadata.name", "spec.b"})
	require.NoError(t, err)
	assert.Equal(t, a, b, "the order and repetitions do not matter")
	none, err := watch.NewFields(nil)
	require.NoError(t, err)
	assert.Empty(t, none)

	for _, bad := range [][]string{{""}, {"spec..a"}, {"#"}, {".a"}, {strings.Repeat("a", 501)}, make([]string, 201)} {
		_, err := watch.NewFields(bad)
		require.ErrorIs(t, err, apperr.ErrInvalid)
	}
}

// objRec reports the whole object of each event.
type objRec struct{ *rec }

func (r *objRec) Event(typ string, o *unstructured.Unstructured) {
	b, _ := json.Marshal(o.Object)
	r.frames <- typ + " " + string(b)
}

func TestHub_Fields_OnlyTheyAreKeptAndSent_AndOtherChangesAreNotSent(t *testing.T) {
	e := newHubEnv(t)
	fields, err := watch.NewFields([]string{"status.phase"})
	require.NoError(t, err)
	r := &objRec{rec: newRec()}
	unsub, err := e.hub.Subscribe(t.Context(), sessA, watch.Key{UserID: sessA.UserID, Cluster: "c", GVR: podsGVR, Fields: fields}, r)
	require.NoError(t, err)
	t.Cleanup(unsub)
	w := e.watcher(t)
	p := func(phase, node, rv string) *unstructured.Unstructured {
		o := withRV(pod("x"), rv)
		o.Object["spec"] = map[string]any{"nodeName": node}
		o.Object["status"] = map[string]any{"phase": phase}
		return o
	}
	w.Add(p("Pending", "", "101"))
	w.Modify(p("Pending", "node-1", "102")) // not a field of this view
	w.Modify(p("Running", "node-1", "103"))
	w.Delete(p("Running", "node-1", "104"))
	assert.Contains(t, testutil.Recv(t, r.frames), "snapshot")
	object := `{"apiVersion":"v1","kind":"Pod","metadata":{"name":"x","namespace":"ns1","uid":"Pod/ns1/x"},"status":{"phase":"%s"}}`
	for _, want := range []string{"ADDED " + fmt.Sprintf(object, "Pending"), "MODIFIED " + fmt.Sprintf(object, "Running"), "DELETED " + fmt.Sprintf(object, "Running")} {
		assert.Equal(t, want, testutil.Recv(t, r.frames))
	}

	whole := newRec()
	e.subscribe(t, sessA, "", whole)
	assert.Equal(t, 2, e.hub.Stats().Watches, "a view of whole objects has a watch of its own")
}

func TestChannel_Fields(t *testing.T) {
	e := newChanEnv(t)
	c := e.connect(t)
	open := func(ch int, fields any) {
		sendOp(t, c, "watch.open", ch, map[string]any{"cluster": "c", "group": "core", "version": "v1", "resource": "pods", "fields": fields})
	}
	open(1, []string{"metadata.labels#"})
	assert.Equal(t, "opened", recvFrame(t, c).T)
	item := recvFrame(t, c).D["items"].([]any)[0].(map[string]any)
	assert.Equal(t, "Pod", item["kind"])
	assert.NotContains(t, item, "spec")
	open(2, []string{"a..b"})
	f := recvFrame(t, c)
	assert.Equal(t, "error", f.T)
	assert.Equal(t, "bad_request", f.D["code"])
}
