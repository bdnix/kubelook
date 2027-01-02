package helm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"

	"k8s.io/apimachinery/pkg/util/validation"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/runs"
	"github.com/bdnix/kubelook/internal/session"
)

// The Helm actions. The types of their runs start with "helm", so they share one limit (`helm.maxConcurrentJobs`).
const (
	ActionInstall   = "install"
	ActionUpgrade   = "upgrade"
	ActionRollback  = "rollback"
	ActionUninstall = "uninstall"
	ActionTest      = "test"
)

var actions = []string{ActionInstall, ActionUpgrade, ActionRollback, ActionUninstall, ActionTest}

// RunType is the type of the runs of an action.
func RunType(action string) string { return "helm-" + action }

var auditVerbs = map[string]string{
	ActionInstall:   audit.VerbHelmInstall,
	ActionUpgrade:   audit.VerbHelmUpgrade,
	ActionRollback:  audit.VerbHelmRollback,
	ActionUninstall: audit.VerbHelmUninstall,
	ActionTest:      audit.VerbHelmTest,
}

// ChartRef names a chart: in a repository (by the name the user gave it) or by an OCI reference.
type ChartRef struct {
	Repo    string `json:"repo,omitempty"`
	OCI     string `json:"oci,omitempty"`
	Name    string `json:"name,omitempty"`
	Version string `json:"version,omitempty"`
}

// Change is what a Helm action is asked to do. The values may hold secrets: they are never audited, logged or stored.
type Change struct {
	Namespace string         `json:"namespace"`
	Name      string         `json:"name"`
	Chart     *ChartRef      `json:"chart,omitempty"`
	Values    map[string]any `json:"values,omitempty"`
	// Revision is the revision a rollback goes to.
	Revision int `json:"revision,omitempty"`
}

// Validate checks a request for an action.
func (r Change) Validate(action string) error {
	if len(validation.IsDNS1123Label(r.Namespace)) > 0 {
		return fmt.Errorf("%q is not a namespace name: %w", r.Namespace, apperr.ErrInvalid)
	}
	if len(validation.IsDNS1123Subdomain(r.Name)) > 0 || len(r.Name) > 53 {
		return fmt.Errorf("%q is not a release name: %w", r.Name, apperr.ErrInvalid)
	}
	switch action {
	case ActionInstall, ActionUpgrade:
		return r.validateChart()
	case ActionRollback:
		if r.Revision < 1 {
			return fmt.Errorf("a rollback needs the revision to go back to: %w", apperr.ErrInvalid)
		}
	}
	return nil
}

func (r Change) validateChart() error {
	c := r.Chart
	switch {
	case c == nil:
		return fmt.Errorf("no chart given: %w", apperr.ErrInvalid)
	case c.Repo != "" && c.OCI != "":
		return fmt.Errorf("give a repository or an OCI reference, not both: %w", apperr.ErrInvalid)
	case c.OCI != "":
		if !strings.HasPrefix(c.OCI, "oci://") {
			return fmt.Errorf("an OCI reference starts with oci://: %w", apperr.ErrInvalid)
		}
	case c.Repo != "" && c.Name != "":
	default:
		return fmt.Errorf("give a repository and a chart name, or an OCI reference: %w", apperr.ErrInvalid)
	}
	return nil
}

// DriverFactory makes the Helm driver of a cluster for a user.
type DriverFactory interface {
	Driver(ctx context.Context, sess session.Session, clusterID, namespace, workDir string) (Driver, error)
}

// ActionDeps are the dependencies of the Helm actions.
type ActionDeps struct {
	Factory DriverFactory
	Repos   *Repos
	Fetcher *Fetcher
	Audit   *audit.Recorder
	// TempRoot is where each action makes its own working directory ("" is the system's temporary directory).
	TempRoot string
}

type handler struct {
	d      ActionDeps
	svc    *Service // nil in a handler that only works out a preview
	action string
}

// Handlers returns one handler per Helm action.
func (s *Service) Handlers() []runs.Handler {
	out := make([]runs.Handler, 0, len(actions))
	for _, a := range actions {
		out = append(out, &handler{d: s.ActionDeps(), svc: s, action: a})
	}
	return out
}

func (h *handler) Type() string { return RunType(h.action) }

func decode(r *runs.Run, action string) (Change, error) {
	var req Change
	if err := json.Unmarshal(r.Params, &req); err != nil {
		return req, fmt.Errorf("the parameters are not valid: %w", apperr.ErrInvalid)
	}
	return req, req.Validate(action)
}

// Check implements runs.Handler. An action on a release that does not exist is refused, except an install.
func (h *handler) Check(ctx context.Context, r *runs.Run) error {
	if g := h.svc.Guard; g != nil && g.Busy() {
		if h.svc.Refusals != nil {
			h.svc.Refusals.Refused("helm")
		}
		return apperr.ErrServerBusy
	}
	req, err := decode(r, h.action)
	if err != nil {
		return err
	}
	return h.svc.withDriver(ctx, r.Session, r.Cluster, req.Namespace, func(drv Driver, _ string) error {
		_, err := drv.Status(ctx, req.Namespace, req.Name)
		if h.action == ActionInstall && errors.Is(err, apperr.ErrNotFound) {
			return nil
		}
		return err
	})
}

// withWorkDir gives fn a fresh directory and removes it afterwards, whether fn succeeded or not.
func (h *handler) withWorkDir(fn func(dir string) error) error {
	dir, err := os.MkdirTemp(h.d.TempRoot, "kubelook-helm-*")
	if err != nil {
		return fmt.Errorf("creating the action's directory: %w", err)
	}
	defer func() { _ = os.RemoveAll(dir) }()
	return fn(dir)
}

// Run implements runs.Handler. The action is recorded in the audit log before it starts, without the values.
func (h *handler) Run(ctx context.Context, r *runs.Run, report func(runs.Progress)) error {
	req, err := decode(r, h.action)
	if err != nil {
		return err
	}
	details := map[string]any{"job": r.ID}
	if req.Chart != nil {
		details["chart"] = req.Chart.Name
		details["version"] = req.Chart.Version
		if req.Chart.OCI != "" {
			details["chart"] = req.Chart.OCI
		}
	}
	if h.action == ActionRollback {
		details["revision"] = req.Revision
	}
	p, err := h.d.Audit.Begin(ctx, audit.Event{
		Cluster: r.Cluster, Namespace: req.Namespace, Verb: auditVerbs[h.action],
		ResourceKind: "helm release", ResourceName: req.Name, Details: details,
	})
	if err != nil {
		return apperr.ErrNotRecorded
	}
	err = h.withWorkDir(func(dir string) error {
		report(runs.Progress{Text: fmt.Sprintf("Running helm %s for %s/%s", h.action, req.Namespace, req.Name)})
		return h.do(ctx, r, req, dir, p)
	})
	p.Done(context.WithoutCancel(ctx), err)
	return err
}

func (h *handler) source(ctx context.Context, sess session.Session, c *ChartRef, dir string) (ChartSource, error) {
	if c.OCI != "" {
		return ChartSource{OCI: c.OCI, Version: c.Version}, nil
	}
	repo, err := h.d.Repos.Resolve(ctx, sess, c.Repo)
	if err != nil {
		return ChartSource{}, err
	}
	path, err := h.d.Fetcher.Fetch(ctx, repo, c.Name, c.Version, dir)
	if err != nil {
		return ChartSource{}, err
	}
	return ChartSource{Path: path}, nil
}

func (h *handler) do(ctx context.Context, r *runs.Run, req Change, dir string, p *audit.Pending) error {
	sess := r.Session
	drv, err := h.d.Factory.Driver(ctx, sess, r.Cluster, req.Namespace, dir)
	if err != nil {
		return err
	}
	switch h.action {
	case ActionInstall, ActionUpgrade:
		src, err := h.source(ctx, sess, req.Chart, dir)
		if err != nil {
			return err
		}
		var rel *Release
		if h.action == ActionInstall {
			rel, err = drv.Install(ctx, InstallOptions{Namespace: req.Namespace, Name: req.Name, Chart: src, Values: req.Values})
		} else {
			rel, err = drv.Upgrade(ctx, UpgradeOptions{Namespace: req.Namespace, Name: req.Name, Chart: src, Values: req.Values})
		}
		if err != nil {
			return err
		}
		p.Annotate("chartVersion", rel.ChartVersion)
		p.Annotate("revision", rel.Revision)
		return nil
	case ActionRollback:
		return drv.Rollback(ctx, req.Namespace, req.Name, req.Revision)
	case ActionUninstall:
		return drv.Uninstall(ctx, req.Namespace, req.Name)
	default:
		res, err := drv.Test(ctx, req.Namespace, req.Name)
		for _, hook := range res.Hooks {
			if hook.Phase == "Failed" {
				return fmt.Errorf("the test %s failed", hook.Name)
			}
		}
		return err
	}
}
