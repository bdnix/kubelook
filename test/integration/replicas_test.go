//go:build integration

package integration

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/test/integration/it"
)

// These tests address the two replicas of the environment one by one: it.Replica1URL and it.Replica2URL. They share one
// database and one encryption key; a client signed in on one reaches the other with Client.On.

// replicaSignedIn signs a fresh account in on replica 1, adds bob's Vault token and opens alpha with the devops role.
func replicaSignedIn(t *testing.T, sub string) *it.Client {
	t.Helper()
	c := it.NewClient(t)
	c.Base = it.Replica1URL
	c.Origin = it.BaseURL() // the public URL of both replicas: their WebSocket upgrades accept only that origin
	final := c.SignInGoogle(it.Account{Sub: sub, Email: sub + "@corp.example", HD: "corp.example"})
	require.Empty(t, final.Query().Get("signin_error"), "signing in as %s: %s", sub, final)
	status, _, apiErr := addToken(t, c, "BOB_TOKEN")
	require.Equal(t, http.StatusOK, status, "%+v", apiErr)
	status, _, apiErr = open(t, c, "v:alpha", "devops-role")
	require.Equal(t, http.StatusOK, status, "opening alpha: %+v", apiErr)
	return c
}

// restoreReplicas starts a stopped or killed replica again and waits until every replica answers.
func restoreReplicas(t *testing.T) {
	t.Helper()
	it.Kubelook(t, "expose")
}

func TestReplicas_ASessionAndAnOpenedCluster_AreSharedByBothReplicas(t *testing.T) {
	c1 := replicaSignedIn(t, "replicas-shared")
	c2 := c1.On(it.Replica2URL)

	var me struct {
		User struct{ Email string } `json:"user"`
	}
	require.Equal(t, http.StatusOK, c2.JSON(http.MethodGet, "/api/v1/me", nil, &me), "the session created on replica 1 is valid on replica 2")
	assert.Equal(t, "replicas-shared@corp.example", me.User.Email)

	status, items := listItems(t, c2, "v:alpha", "core", "v1", "pods", "demo")
	require.Equal(t, http.StatusOK, status, "the cluster opened on replica 1 lists pods through replica 2 without being opened again")
	assert.NotEmpty(t, items)
}

func TestReplicas_LogoutOnOneReplica_ClosesTheWebSocketOfTheOther(t *testing.T) {
	c1 := replicaSignedIn(t, "replicas-logout")
	c2 := c1.On(it.Replica2URL)
	w := c2.WS()
	ch := w.Open("watch.open", watchConfigMaps("v:alpha", "demo"))
	ch.Next("snapshot", 30*time.Second)

	require.Equal(t, http.StatusNoContent, c1.JSON(http.MethodPost, "/api/v1/auth/logout", nil, nil))
	assert.Equal(t, 4401, w.Closed(15*time.Second), "replica 2 notices within the 5-second watchdog period (A13)")
}

func TestReplicas_StoppingAReplica_TheSessionContinuesOnTheOtherAndAWatchDeliversASnapshot(t *testing.T) {
	c1 := replicaSignedIn(t, "replicas-stop")
	c2 := c1.On(it.Replica2URL)
	it.Kubelook(t, "stop", "1")
	t.Cleanup(func() { restoreReplicas(t) })

	require.Equal(t, http.StatusOK, c2.JSON(http.MethodGet, "/api/v1/me", nil, nil), "the session continues on replica 2")
	w := c2.WS()
	ch := w.Open("watch.open", watchConfigMaps("v:alpha", "demo"))
	var snap snapshotFrame
	require.NoError(t, json.Unmarshal(ch.Next("snapshot", 30*time.Second), &snap), "a watch opened on replica 2 delivers a snapshot")
	assert.NotEmpty(t, snap.Items)
}

func TestReplicas_ADrainJobOfAKilledReplica_IsInterruptedWithARetryOfferSeenFromTheOther(t *testing.T) {
	c1 := replicaSignedIn(t, "replicas-job")
	c2 := c1.On(it.Replica2URL)
	node := it.Kubectl(t, "alpha", "get", "nodes", "-o", "jsonpath={.items[0].metadata.name}")
	t.Cleanup(func() {
		restoreReplicas(t)
		it.Kubectl(t, "alpha", "uncordon", node)
		for _, d := range []string{"logger", "shell"} {
			it.Kubectl(t, "alpha", "-n", "demo", "rollout", "status", "deployment/"+d, "--timeout=180s")
		}
	})

	// The PodDisruptionBudget of "web" (maxUnavailable: 0) keeps the drain from ever finishing.
	var started struct {
		JobID string `json:"jobId"`
	}
	require.Equal(t, http.StatusOK, c1.JSON(http.MethodPost, "/api/v1/clusters/v:alpha/nodes/"+node+"/drain", map[string]any{}, &started))
	require.NotEmpty(t, started.JobID)
	var job struct {
		Status  string   `json:"status"`
		Message string   `json:"message"`
		Offers  []string `json:"offers"`
	}
	it.Eventually(t, 60*time.Second, func() bool {
		c1.JSON(http.MethodGet, "/api/v1/jobs/"+started.JobID, nil, &job)
		return job.Status == "running"
	}, "the drain job runs")

	it.Kubelook(t, "kill", "1")
	it.Eventually(t, 90*time.Second, func() bool {
		job.Status, job.Offers = "", nil
		c2.JSON(http.MethodGet, "/api/v1/jobs/"+started.JobID, nil, &job)
		require.NotContains(t, []string{"failed", "succeeded"}, job.Status, "the job ended before its replica was killed: %s", job.Message)
		return job.Status == "interrupted"
	}, "replica 2 sees the job as interrupted within 90 seconds")
	assert.Contains(t, job.Offers, "retry")
}

// This test replaces the key of both replicas.
func TestEncryptionKey_Changing_SignsUsersOutAndDiscardsSavedCopiesWithoutLeakingAKey(t *testing.T) {
	c := replicaSignedIn(t, "key-change")
	sealed := c.AddVaultToken(it.Token("BOB_TOKEN"))
	oldKey := it.AppKey()

	raw := make([]byte, 32)
	_, err := rand.Read(raw)
	require.NoError(t, err)
	newKey := base64.StdEncoding.EncodeToString(raw)
	// The new key stays: later tests sign in afresh, and hack/it-kubelook.sh install (make it-up) applies the key of
	// .it/app.env again.
	t.Log(it.Kubelook(t, "rekey", newKey))
	start := time.Now()

	// The spec: active-session credentials become unreadable, so every signed-in user is signed out. The first request
	// that reads the session's credential ends the session; after that the cookie is refused.
	it.Eventually(t, 30*time.Second, func() bool {
		return c.JSON(http.MethodGet, "/api/v1/clusters", nil, nil) == http.StatusUnauthorized
	}, "the old session is ended once the key changed")
	t.Logf("the old session was ended %s after the rekey returned", time.Since(start).Round(time.Second))
	assert.Equal(t, http.StatusUnauthorized, c.JSON(http.MethodGet, "/api/v1/me", nil, nil))

	again := it.NewClient(t)
	again.Base = it.Replica1URL
	again.Origin = it.BaseURL()
	final := again.SignInGoogle(it.Account{Sub: "key-change", Email: "key-change@corp.example", HD: "corp.example"})
	require.Empty(t, final.Query().Get("signin_error"), "%s", final)
	var res struct {
		Results []struct {
			Status  string `json:"status"`
			Message string `json:"message"`
		} `json:"results"`
	}
	require.Equal(t, http.StatusOK, again.JSON(http.MethodPost, "/api/v1/credentials/restore", map[string]any{"items": []map[string]string{{"sealed": sealed}}}, &res))
	require.Len(t, res.Results, 1)
	assert.Equal(t, "key_changed", res.Results[0].Status)
	assert.Contains(t, res.Results[0].Message, "encryption key was changed")

	var found bool
	for _, l := range it.AuditLines(t) {
		if l.Verb != "key-changed" {
			continue
		}
		found = true
		saved, _ := l.Details["savedKeyId"].(string)
		current, _ := l.Details["currentKeyId"].(string)
		assert.NotEmpty(t, saved)
		assert.NotEmpty(t, current)
		assert.NotEqual(t, saved, current, "two different key IDs")
		assert.NotContains(t, l.Raw, oldKey)
		assert.NotContains(t, l.Raw, newKey)
	}
	assert.True(t, found, "the audit output has a key-changed line")
	assert.False(t, strings.Contains(it.Logs(t), newKey), "the log never contains the key")
}
