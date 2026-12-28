//go:build integration

package integration

import (
	"net/http"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/test/integration/it"
)

type moduleKind struct {
	Group    string `json:"group"`
	Version  string `json:"version"`
	Resource string `json:"resource"`
	Kind     string `json:"kind"`
}

type moduleStatus struct {
	Name   string       `json:"name"`
	Active bool         `json:"active"`
	Reason string       `json:"reason"`
	Kinds  []moduleKind `json:"kinds"`
}

// modulesOf returns GET /clusters/{id}/modules by module name.
func modulesOf(t *testing.T, c *it.Client, id string) map[string]moduleStatus {
	t.Helper()
	var out struct {
		Modules []moduleStatus `json:"modules"`
	}
	require.Equal(t, http.StatusOK, c.JSON(http.MethodGet, "/api/v1/clusters/"+it.ClusterPath(id)+"/modules", nil, &out))
	byName := map[string]moduleStatus{}
	for _, m := range out.Modules {
		byName[m.Name] = m
	}
	return byName
}

// The definitions are those of the real releases (test/integration/testdata/ecosystem), so this fails when a module looks
// for a group, a kind or a version the component does not serve.
func TestEcosystem_EveryModuleIsActiveAndClaimsTheKindsOfTheRealDefinitions(t *testing.T) {
	c := devopsClient(t, "ecosystem-modules")
	mods := modulesOf(t, c, "v:alpha")
	want := map[string][]string{
		"flux":            {"Bucket", "ExternalArtifact", "GitRepository", "HelmChart", "HelmRelease", "HelmRepository", "Kustomization", "OCIRepository"},
		"karpenter":       {"EC2NodeClass", "NodeClaim", "NodeOverlay", "NodePool"},
		"keda":            {"ScaledObject"},
		"externalSecrets": {"ClusterSecretStore", "ExternalSecret", "SecretStore"},
		"vaultSecrets":    {"VaultSecret"},
		"certManager":     {"Certificate", "CertificateRequest", "ClusterIssuer", "Issuer"},
		"gatewayApi":      {"GRPCRoute", "Gateway", "GatewayClass", "HTTPRoute", "ReferenceGrant"},
		"trivy": {
			"ClusterComplianceReport", "ClusterConfigAuditReport", "ClusterInfraAssessmentReport", "ClusterRbacAssessmentReport",
			"ClusterSbomReport", "ClusterVulnerabilityReport", "ConfigAuditReport", "ExposedSecretReport",
			"InfraAssessmentReport", "RbacAssessmentReport", "SbomReport", "VulnerabilityReport",
		},
		"permissions": {"ClusterPolicy", "ClusterPolicyReport", "K8sRequiredLabels", "Policy", "PolicyReport"},
	}
	for name, kinds := range want {
		assert.True(t, mods[name].Active, "module %s is active: %+v", name, mods[name])
		var got []string
		for _, k := range mods[name].Kinds {
			got = append(got, k.Kind)
		}
		slices.Sort(got)
		assert.Equal(t, kinds, got, "the kinds of %s", name)
	}
	assert.Len(t, mods, len(want), "no module is missing here")
}

// alpha and beta are one cluster, so what a cluster without a component shows is tested by taking the component away.
func TestEcosystem_AModuleWhoseDefinitionsAreGoneIsInactiveAndClaimsNothing(t *testing.T) {
	const crd = "vaultsecrets.ricoberger.de"
	t.Cleanup(func() {
		out, err := exec.Command(filepath.Join(it.Root(), "hack", "it-ecosystem.sh")).CombinedOutput()
		require.NoError(t, err, "putting the definitions and objects back: %s", out)
	})
	it.Kubectl(t, "alpha", "delete", "crd", crd, "--wait=true", "--timeout=60s")

	c := devopsClient(t, "ecosystem-hidden") // a new session, so its discovery is not one from before
	mod := modulesOf(t, c, "v:alpha")["vaultSecrets"]
	assert.False(t, mod.Active)
	assert.Equal(t, "not_served", mod.Reason)
	assert.Empty(t, mod.Kinds)
	status, _ := listItems(t, c, "v:alpha", "ricoberger.de", "v1alpha1", "vaultsecrets", "")
	assert.Equal(t, http.StatusNotFound, status, "its objects cannot be listed either")
}
