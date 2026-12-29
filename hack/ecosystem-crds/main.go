// Command ecosystem-crds writes the CustomResourceDefinitions of the ecosystem components that the integration
// environment installs (hack/it-ecosystem.sh) to test/integration/testdata/ecosystem/<component>/crds.yaml, from the
// pinned upstream releases below. After changing a version, run it, and check the component's objects.yaml against what
// that version of the controller writes:
//
//	go run ./hack/ecosystem-crds
//
// The definitions are upstream's, made smaller: no descriptions, and a top-level schema larger than maxSchema becomes
// an object of any shape. No conversion webhook is kept, because none runs.
package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"sigs.k8s.io/yaml"
)

const (
	outDir    = "test/integration/testdata/ecosystem"
	maxSchema = 32 << 10 // bytes of YAML
)

// source is one file of a release and the definitions to take from it (all when names is empty).
type source struct {
	path  string
	names []string
}

type component struct {
	name, repo, version string
	sources             []source
}

func files(dir string, names ...string) []source {
	out := make([]source, 0, len(names))
	for _, n := range names {
		out = append(out, source{path: dir + "/" + n + ".yaml"})
	}
	return out
}

var components = []component{
	{"flux/source-controller", "fluxcd/source-controller", "v1.10.3", files("config/crd/bases",
		"source.toolkit.fluxcd.io_buckets", "source.toolkit.fluxcd.io_externalartifacts", "source.toolkit.fluxcd.io_gitrepositories",
		"source.toolkit.fluxcd.io_helmcharts", "source.toolkit.fluxcd.io_helmrepositories", "source.toolkit.fluxcd.io_ocirepositories")},
	{"flux/kustomize-controller", "fluxcd/kustomize-controller", "v1.10.3", files("config/crd/bases", "kustomize.toolkit.fluxcd.io_kustomizations")},
	{"flux/helm-controller", "fluxcd/helm-controller", "v1.7.3", files("config/crd/bases", "helm.toolkit.fluxcd.io_helmreleases")},
	{"cert-manager", "cert-manager/cert-manager", "v1.22.0", files("deploy/crds",
		"cert-manager.io_certificaterequests", "cert-manager.io_certificates", "cert-manager.io_clusterissuers", "cert-manager.io_issuers")},
	{"keda", "kedacore/keda", "v2.21.2", files("config/crd/bases", "keda.sh_scaledobjects")},
	{"external-secrets", "external-secrets/external-secrets", "v3.0.0", files("config/crds/bases",
		"external-secrets.io_clustersecretstores", "external-secrets.io_externalsecrets", "external-secrets.io_secretstores")},
	{"gateway-api", "kubernetes-sigs/gateway-api", "v1.7.1", files("config/crd/standard",
		"gateway.networking.k8s.io_gatewayclasses", "gateway.networking.k8s.io_gateways", "gateway.networking.k8s.io_grpcroutes",
		"gateway.networking.k8s.io_httproutes", "gateway.networking.k8s.io_referencegrants")},
	{"kyverno", "kyverno/kyverno", "v1.19.2", append(
		files("config/crds/kyverno", "kyverno.io_clusterpolicies", "kyverno.io_policies"),
		files("config/crds/policyreport", "wgpolicyk8s.io_clusterpolicyreports", "wgpolicyk8s.io_policyreports")...)},
	{"gatekeeper", "open-policy-agent/gatekeeper", "v3.24.0", []source{{"deploy/gatekeeper.yaml", []string{"constrainttemplates.templates.gatekeeper.sh"}}}},
	{"trivy-operator", "aquasecurity/trivy-operator", "v0.37.0", files("deploy/helm/crds",
		"aquasecurity.github.io_clustercompliancereports", "aquasecurity.github.io_clusterconfigauditreports",
		"aquasecurity.github.io_clusterinfraassessmentreports", "aquasecurity.github.io_clusterrbacassessmentreports",
		"aquasecurity.github.io_clustersbomreports", "aquasecurity.github.io_clustervulnerabilityreports",
		"aquasecurity.github.io_configauditreports", "aquasecurity.github.io_exposedsecretreports",
		"aquasecurity.github.io_infraassessmentreports", "aquasecurity.github.io_rbacassessmentreports",
		"aquasecurity.github.io_sbomreports", "aquasecurity.github.io_vulnerabilityreports")},
	{"vault-secrets-operator", "ricoberger/vault-secrets-operator", "v1.29.0", files("charts/vault-secrets-operator/crds", "ricoberger.de_vaultsecrets")},
	{"karpenter", "aws/karpenter-provider-aws", "v1.16.0", files("pkg/apis/crds",
		"karpenter.k8s.aws_ec2nodeclasses", "karpenter.sh_nodeclaims", "karpenter.sh_nodeoverlays", "karpenter.sh_nodepools")},
}

func main() {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	for _, c := range components {
		if err := write(ctx, c); err != nil {
			log.Error("writing the CRDs", "component", c.name, "err", err)
			cancel()
			os.Exit(1) //nolint:gocritic // exitAfterDefer: cancelled above
		}
		log.Info("written", "component", c.name, "version", c.version)
	}
}

func write(ctx context.Context, c component) error {
	var out bytes.Buffer
	fmt.Fprintf(&out, "# %s %s, written by hack/ecosystem-crds. Do not edit.\n", c.repo, c.version)
	for _, s := range c.sources {
		data, err := fetch(ctx, "https://raw.githubusercontent.com/"+c.repo+"/"+c.version+"/"+s.path)
		if err != nil {
			return err
		}
		found := 0
		for _, doc := range strings.Split("\n"+string(data), "\n---") {
			var crd map[string]any
			if err := yaml.Unmarshal([]byte(doc), &crd); err != nil {
				return fmt.Errorf("%s: %w", s.path, err)
			}
			if !wanted(crd, s.names) {
				continue
			}
			found++
			if err := shrink(crd); err != nil {
				return err
			}
			b, err := yaml.Marshal(crd)
			if err != nil {
				return err
			}
			out.WriteString("---\n")
			out.Write(b)
		}
		if found == 0 {
			return fmt.Errorf("%s has none of the definitions", s.path)
		}
	}
	dir := filepath.Join(outDir, filepath.FromSlash(c.name))
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "crds.yaml"), out.Bytes(), 0o600)
}

func fetch(ctx context.Context, url string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s: %s", url, resp.Status)
	}
	return io.ReadAll(resp.Body)
}

func wanted(o map[string]any, names []string) bool {
	if o["kind"] != "CustomResourceDefinition" {
		return false
	}
	meta, _ := o["metadata"].(map[string]any)
	for _, n := range names {
		if meta["name"] == n {
			return true
		}
	}
	return len(names) == 0
}

// shrink drops what the tests do not need from a definition.
func shrink(crd map[string]any) error {
	delete(crd, "status")
	spec, _ := crd["spec"].(map[string]any)
	delete(spec, "conversion")
	versions, _ := spec["versions"].([]any)
	for _, v := range versions {
		version, _ := v.(map[string]any)
		holder, _ := version["schema"].(map[string]any)
		schema, _ := holder["openAPIV3Schema"].(map[string]any)
		dropDescriptions(schema)
		props, _ := schema["properties"].(map[string]any)
		for name, p := range props {
			b, err := yaml.Marshal(p)
			if err != nil {
				return err
			}
			if len(b) > maxSchema {
				props[name] = map[string]any{"type": "object", "x-kubernetes-preserve-unknown-fields": true}
			}
		}
	}
	return nil
}

// dropDescriptions removes the descriptions of a schema and of every schema in it. A property named "description" stays.
func dropDescriptions(schema map[string]any) {
	delete(schema, "description")
	for key, v := range schema {
		switch v := v.(type) {
		case map[string]any:
			if key != "properties" {
				if key != "default" {
					dropDescriptions(v)
				}
				continue
			}
			for _, p := range v {
				if p, ok := p.(map[string]any); ok {
					dropDescriptions(p)
				}
			}
		case []any:
			if key == "enum" || key == "default" {
				continue
			}
			for _, item := range v {
				if item, ok := item.(map[string]any); ok {
					dropDescriptions(item)
				}
			}
		}
	}
}
