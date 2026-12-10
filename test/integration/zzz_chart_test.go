//go:build integration

package integration

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/bdnix/kubelook/test/integration/it"
)

// The Helm chart is Kubelook's own: installed with the smallest valid values, the release becomes ready (the image
// starts with the configuration, probes and security settings the chart gives it), and a change of the configuration
// rolls new pods out. It runs last, after the drain test has given the node back.
func TestChart_InstallsReadyAndAConfigurationChangeRollsOutNewPods(t *testing.T) {
	ns := it.Namespace(t, "alpha")
	it.Kind(t, "load", "docker-image", "kubelook:dev", "--name", "kubelook-it-alpha")
	it.Kubectl(t, "alpha", "-n", ns, "create", "secret", "generic", "kubelook-key", "--from-literal=key="+it.AppKey())
	release := func(verb string, set ...string) {
		args := []string{verb, "kubelook", "deploy/helm/kubelook", "-n", ns, "-f", "deploy/helm/kubelook/ci/minimal-values.yaml",
			"--set", "image.repository=kubelook", "--set", "image.tag=dev", "--set", "image.pullPolicy=Never",
			"--wait", "--timeout", "180s"}
		for _, s := range set {
			args = append(args, "--set", s)
		}
		t.Log(it.Helm(t, args...))
	}
	checksum := func() string {
		return it.Kubectl(t, "alpha", "-n", ns, "get", "deployment", "kubelook", "-o", `jsonpath={.spec.template.metadata.annotations.checksum/config}`)
	}

	release("install")
	before := checksum()
	release("upgrade", "maintenance.banner=upgraded")
	assert.NotEqual(t, before, checksum(), "the pod template changed with the configuration")
	it.Kubectl(t, "alpha", "-n", ns, "rollout", "status", "deployment/kubelook", "--timeout=120s")
	assert.Contains(t, it.Kubectl(t, "alpha", "-n", ns, "get", "configmap", "-o", "yaml"), "upgraded", "the new configuration is in place")
}
