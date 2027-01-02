package helm_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/helm"
)

// svcRig is a Service over the job rig, with a runner for Submit.
func TestService_ListDetailAndReveal(t *testing.T) {
	r := newRig(t)
	require.NoError(t, r.run(t, "helm-install", install))
	sess := r.w.session("h1")

	list, err := r.svc.List(t.Context(), sess, "c", "")
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, "web", list[0].Name)

	d, hist, err := r.svc.Detail(t.Context(), sess, "c", "team-a", "web", 0)
	require.NoError(t, err)
	assert.Equal(t, 1, d.Revision)
	assert.Len(t, hist, 1)
	_, _, err = r.svc.Detail(t.Context(), sess, "c", "team-a", "nope", 0)
	assert.ErrorIs(t, err, apperr.ErrNotFound)

	user, computed, err := r.svc.Reveal(t.Context(), sess, "c", "team-a", "web", 0)
	require.NoError(t, err)
	assert.Contains(t, user, "topsecret")
	assert.Contains(t, computed, "password: topsecret")
	assert.Equal(t, []string{"helm-install:success web", "helm-values-reveal:success web"}, r.audited())
	_, _, err = r.svc.Reveal(t.Context(), sess, "c", "team-a", "nope", 0)
	assert.ErrorIs(t, err, apperr.ErrNotFound)
	assert.Contains(t, r.audited(), "helm-values-reveal:failure nope")
}

func TestService_Preview(t *testing.T) {
	r := newRig(t)
	sess := r.w.session("h1")
	req := helm.Change{Namespace: "team-a", Name: "web", Chart: &helm.ChartRef{Repo: "charts", Name: "web", Version: "1.0.0"}, Values: map[string]any{"replicas": 4}}
	current, next, err := r.svc.Preview(t.Context(), sess, "c", helm.ActionInstall, req)
	require.NoError(t, err)
	assert.Empty(t, current, "nothing is deployed yet")
	assert.Contains(t, next, `replicas: "4"`)

	require.NoError(t, r.run(t, "helm-install", install))
	current, next, err = r.svc.Preview(t.Context(), sess, "c", helm.ActionUpgrade, req)
	require.NoError(t, err)
	assert.Contains(t, current, "kind: ConfigMap")
	assert.Contains(t, next, `replicas: "4"`)

	bad := req
	bad.Chart = &helm.ChartRef{Repo: "nope", Name: "web"}
	_, _, err = r.svc.Preview(t.Context(), sess, "c", helm.ActionInstall, bad)
	assert.ErrorIs(t, err, apperr.ErrNotFound)
	bad.Namespace = "Bad Ns"
	_, _, err = r.svc.Preview(t.Context(), sess, "c", helm.ActionInstall, bad)
	assert.ErrorIs(t, err, apperr.ErrInvalid)
}
