package helm_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	v1 "helm.sh/helm/v4/pkg/release/v1"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/helm"
	"github.com/bdnix/kubelook/internal/helm/helm4"
	"github.com/bdnix/kubelook/internal/runs"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/testutil/helmtest"
)

// factory hands out the Helm 4 adapter over one in-memory cluster and remembers the working directories.
type factory struct {
	env  *helmtest.Env
	dirs []string
}

func (f *factory) Driver(_ context.Context, _ session.Session, _, _, workDir string) (helm.Driver, error) {
	f.dirs = append(f.dirs, workDir)
	return helm4.New(f.env.Open).WithWorkDir(workDir), nil
}

type rig struct {
	w        *world
	f        *factory
	out      *bytes.Buffer
	tempRoot string
	handlers map[string]runs.Handler
	svc      *helm.Service
}

func newRig(t *testing.T) *rig {
	t.Helper()
	w := newWorld(t)
	srv := repoServer(t, [2]string{}, nil)
	out := &bytes.Buffer{}
	n := 0
	rec := audit.NewRecorder(w.db, w.clock, out, func() string { n++; return fmt.Sprintf("a%d", n) })
	f := &factory{env: helmtest.New(t)}
	root := t.TempDir()
	repos := w.repos(config.HelmRepo{Name: "charts", URL: srv.URL})
	svc := &helm.Service{Factory: f, Repos: repos, Fetcher: &helm.Fetcher{MaxBytes: 1 << 20}, Audit: rec, TempRoot: root}
	m := map[string]runs.Handler{}
	for _, h := range svc.Handlers() {
		m[h.Type()] = h
	}
	return &rig{w: w, f: f, out: out, tempRoot: root, handlers: m, svc: svc}
}

func (r *rig) request(t *testing.T, req helm.Change) *runs.Run {
	t.Helper()
	params, err := json.Marshal(req)
	require.NoError(t, err)
	return &runs.Run{ID: "r1", Session: session.Session{Hash: "h1", UserID: r.w.user}, Cluster: "c", Params: params}
}

func (r *rig) run(t *testing.T, typ string, req helm.Change) error {
	t.Helper()
	return r.handlers[typ].Run(t.Context(), r.request(t, req), func(runs.Progress) {})
}

func (r *rig) audited() []string {
	var out []string
	for _, l := range strings.Split(strings.TrimSpace(r.out.String()), "\n") {
		if l == "" {
			continue
		}
		var m struct {
			Verb, Outcome string
			Resource      struct{ Kind, Name string }
		}
		_ = json.Unmarshal([]byte(l), &m)
		if m.Outcome == "requested" {
			continue // every action is recorded twice: when it is requested and when it ends
		}
		out = append(out, fmt.Sprintf("%s:%s %s", m.Verb, m.Outcome, m.Resource.Name))
	}
	return out
}

func (r *rig) tempEmpty(t *testing.T) {
	t.Helper()
	left, err := os.ReadDir(r.tempRoot)
	require.NoError(t, err)
	assert.Empty(t, left, "the action's temporary directory is removed")
}

var install = helm.Change{Namespace: "team-a", Name: "web", Chart: &helm.ChartRef{Repo: "charts", Name: "web", Version: "1.0.0"}, Values: map[string]any{"password": "topsecret"}}

func TestRunTypes_ShareTheHelmLimit(t *testing.T) {
	r := newRig(t)
	assert.Len(t, r.handlers, 5)
	for typ := range r.handlers {
		assert.True(t, strings.HasPrefix(typ, "helm"), typ)
	}
}

func TestRun_Install_FromARepository_IsAuditedWithoutValues(t *testing.T) {
	r := newRig(t)
	require.NoError(t, r.run(t, "helm-install", install))
	got, err := r.f.env.Open("team-a")
	require.NoError(t, err)
	rel, err := got.Releases.Last("web")
	require.NoError(t, err)
	assert.Equal(t, 1, rel.(*v1.Release).Version)
	assert.Equal(t, []string{"helm-install:success web"}, r.audited())
	assert.Contains(t, r.out.String(), `"1.0.0"`, "the chart version is recorded")
	assert.Contains(t, r.out.String(), `"web"`)
	assert.NotContains(t, r.out.String(), "topsecret", "values are never audited")
	r.tempEmpty(t)
}

func TestRun_UpgradeRollbackTestUninstall_AreAuditedWithTheirVerbs(t *testing.T) {
	r := newRig(t)
	require.NoError(t, r.run(t, "helm-install", install))
	up := install
	up.Chart = &helm.ChartRef{Repo: "charts", Name: "web", Version: "1.1.0"}
	require.NoError(t, r.run(t, "helm-upgrade", up))
	require.NoError(t, r.run(t, "helm-rollback", helm.Change{Namespace: "team-a", Name: "web", Revision: 1}))
	require.NoError(t, r.run(t, "helm-test", helm.Change{Namespace: "team-a", Name: "web"}))
	require.NoError(t, r.run(t, "helm-uninstall", helm.Change{Namespace: "team-a", Name: "web"}))
	assert.Equal(t, []string{
		"helm-install:success web", "helm-upgrade:success web", "helm-rollback:success web", "helm-test:success web", "helm-uninstall:success web",
	}, r.audited())
	r.tempEmpty(t)
}

func TestRun_AFailure_IsAuditedAndTheDirectoryIsStillRemoved(t *testing.T) {
	r := newRig(t)
	require.NoError(t, r.run(t, "helm-install", install))
	err := r.run(t, "helm-install", install)
	assert.ErrorIs(t, err, apperr.ErrConflict)
	assert.Equal(t, []string{"helm-install:success web", "helm-install:failure web"}, r.audited())
	r.tempEmpty(t)
}

func TestRun_AChartThatIsNotInTheRepository_FailsWithNotFound(t *testing.T) {
	r := newRig(t)
	req := install
	req.Chart = &helm.ChartRef{Repo: "charts", Name: "nope"}
	assert.ErrorIs(t, r.run(t, "helm-install", req), apperr.ErrNotFound)
	r.tempEmpty(t)
}

func TestRun_AnUnknownRepository_FailsWithNotFound(t *testing.T) {
	r := newRig(t)
	req := install
	req.Chart = &helm.ChartRef{Repo: "elsewhere", Name: "web"}
	assert.ErrorIs(t, r.run(t, "helm-install", req), apperr.ErrNotFound)
}

func TestRun_BadParameters_Invalid(t *testing.T) {
	r := newRig(t)
	assert.ErrorIs(t, r.run(t, "helm-install", helm.Change{Namespace: "team-a", Name: "web"}), apperr.ErrInvalid, "no chart")
	assert.ErrorIs(t, r.run(t, "helm-install", helm.Change{Namespace: "Team A", Name: "web", Chart: install.Chart}), apperr.ErrInvalid, "bad namespace")
	assert.ErrorIs(t, r.run(t, "helm-rollback", helm.Change{Namespace: "n", Name: "web"}), apperr.ErrInvalid, "no revision")
	both := install
	both.Chart = &helm.ChartRef{Repo: "charts", OCI: "oci://x/y", Name: "web"}
	assert.ErrorIs(t, r.run(t, "helm-install", both), apperr.ErrInvalid, "a repository and an OCI reference")
	bad := install
	bad.Chart = &helm.ChartRef{OCI: "https://x/y"}
	assert.ErrorIs(t, r.run(t, "helm-install", bad), apperr.ErrInvalid, "an OCI reference must start with oci://")
	j := r.request(t, install)
	j.Params = json.RawMessage(`{"namespace":`)
	assert.ErrorIs(t, r.handlers["helm-install"].Run(t.Context(), j, func(runs.Progress) {}), apperr.ErrInvalid)
}

type busy struct{}

func (busy) Busy() bool { return true }

type refused struct{ kinds []string }

func (r *refused) Refused(kind string) { r.kinds = append(r.kinds, kind) }

// What cannot work is refused while the user still looks at the dialog.
func TestCheck(t *testing.T) {
	r := newRig(t)
	check := func(typ string, c helm.Change) error { return r.handlers[typ].Check(t.Context(), r.request(t, c)) }
	require.NoError(t, check("helm-install", install), "a release that does not exist yet")
	assert.ErrorIs(t, check("helm-uninstall", install), apperr.ErrNotFound)
	assert.ErrorIs(t, check("helm-install", helm.Change{Namespace: "team-a", Name: "web"}), apperr.ErrInvalid)
	require.NoError(t, r.run(t, "helm-install", install))
	require.NoError(t, check("helm-uninstall", install))

	log := &refused{}
	r.svc.Guard, r.svc.Refusals = busy{}, log
	assert.ErrorIs(t, check("helm-uninstall", install), apperr.ErrServerBusy)
	assert.Equal(t, []string{"helm"}, log.kinds)
}
