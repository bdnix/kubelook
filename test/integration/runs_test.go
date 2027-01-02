//go:build integration

package integration

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/test/integration/it"
)

// runState is what a tab hears of an action that takes a while (internal/runs).
type runState struct {
	Status   string `json:"status"`
	Message  string `json:"message"`
	Progress struct {
		Done     int    `json:"done"`
		Total    int    `json:"total"`
		Text     string `json:"text"`
		Failures []struct {
			Name    string `json:"name"`
			Message string `json:"message"`
		} `json:"failures"`
	} `json:"progress"`
}

func newRunID() string { return fmt.Sprintf("it-%d", time.Now().UnixNano()) }

// startRun starts an action and returns its ID and the channel that hears of it.
func startRun(t *testing.T, w *it.WS, cluster, typ string, params any) (string, *it.Channel) {
	t.Helper()
	id := newRunID()
	return id, w.Open("run.open", map[string]any{"id": id, "cluster": "v:" + cluster, "type": typ, "params": params})
}

// hear waits for a state that satisfies ok.
func hear(t *testing.T, ch *it.Channel, within time.Duration, ok func(runState) bool) runState {
	t.Helper()
	for deadline := time.Now().Add(within); ; {
		var s runState
		require.NoError(t, json.Unmarshal(ch.Next("state", time.Until(deadline)), &s))
		if ok(s) {
			return s
		}
	}
}

func over(s runState) bool { return s.Status == "succeeded" || s.Status == "failed" }

// run carries out an action to its end.
func run(t *testing.T, c *it.Client, cluster, typ string, params any) runState {
	t.Helper()
	_, ch := startRun(t, c.WS(), cluster, typ, params)
	s := hear(t, ch, 3*time.Minute, over)
	ch.Send("run.heard", nil)
	return s
}

// Closing the tab does not stop what it started, and the page finds it again when it is loaded again.
func TestRuns_GoOnWithoutTheirTab(t *testing.T) {
	c := devopsClient(t, "runs-tab")
	addChartRepo(t, c, "alpha")
	ns := it.Namespace(t, "alpha")
	first := c.WS()
	id, _ := startRun(t, first, "alpha", "helm-install", jobRequest(ns, "web", map[string]any{"chart": demoChart()}))
	first.Close()

	ch := c.WS().Open("run.open", map[string]any{"id": id, "attach": true})
	s := hear(t, ch, 3*time.Minute, over)
	require.Equal(t, "succeeded", s.Status, s.Message)
	require.Len(t, listReleases(t, c, "alpha", ns), 1)
}
