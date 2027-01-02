package kube

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/discovery"

	"github.com/bdnix/kubelook/internal/apperr"
)

// Resource describes one resource a cluster serves in one version.
type Resource struct {
	Group      string   `json:"group"`
	Version    string   `json:"version"`
	Resource   string   `json:"resource"`
	Kind       string   `json:"kind"`
	Namespaced bool     `json:"namespaced"`
	Verbs      []string `json:"verbs"`
	// Preferred marks the one version to use of the resource; ServedVersions are all that serve it, that one first.
	Preferred      bool     `json:"preferred"`
	ServedVersions []string `json:"servedVersions"`
}

// Discovery is what a cluster serves. Subresources (names with a "/") are not in Resources.
type Discovery struct {
	ServerVersion string     `json:"serverVersion"`
	Resources     []Resource `json:"resources"`
	// Partial says that a group did not answer and is missing.
	Partial bool `json:"-"`
}

// Resolve returns the preferred served version of the resource of the group.
func (d *Discovery) Resolve(group, resource string) (schema.GroupVersionResource, error) {
	for _, r := range d.Resources {
		if r.Preferred && r.Group == group && r.Resource == resource {
			return schema.GroupVersionResource{Group: r.Group, Version: r.Version, Resource: r.Resource}, nil
		}
	}
	return schema.GroupVersionResource{}, fmt.Errorf("the cluster does not serve %s: %w", qualified(resource, group), apperr.ErrNotFound)
}

// ResolveKind returns the preferred served version of the kind of the group.
func (d *Discovery) ResolveKind(group, kind string) (schema.GroupVersionResource, error) {
	for _, r := range d.Resources {
		if r.Preferred && r.Group == group && r.Kind == kind {
			return schema.GroupVersionResource{Group: r.Group, Version: r.Version, Resource: r.Resource}, nil
		}
	}
	return schema.GroupVersionResource{}, fmt.Errorf("the cluster does not serve the kind %s: %w", qualified(kind, group), apperr.ErrNotFound)
}

// Find returns the entry for an exact group, version and resource.
func (d *Discovery) Find(gvr schema.GroupVersionResource) (Resource, bool) {
	for _, r := range d.Resources {
		if r.Group == gvr.Group && r.Version == gvr.Version && r.Resource == gvr.Resource {
			return r, true
		}
	}
	return Resource{}, false
}

// FindKind returns the entry for an exact group version and kind.
func (d *Discovery) FindKind(gv schema.GroupVersion, kind string) (Resource, bool) {
	for _, r := range d.Resources {
		if r.Group == gv.Group && r.Version == gv.Version && r.Kind == kind {
			return r, true
		}
	}
	return Resource{}, false
}

func qualified(name, group string) string {
	if group == "" {
		return name
	}
	return name + "." + group
}

// BuildDiscovery asks the cluster what it serves. A group that fails to load is left out; the
// rest is still returned.
func BuildDiscovery(c discovery.DiscoveryInterface) (*Discovery, error) {
	groups, lists, err := c.ServerGroupsAndResources()
	if err != nil && !discovery.IsGroupDiscoveryFailedError(err) {
		return nil, fmt.Errorf("discovering the cluster's API: %w", err)
	}
	d := &Discovery{Partial: err != nil}
	if v, verr := c.ServerVersion(); verr == nil && v != nil {
		d.ServerVersion = v.GitVersion
	}
	// A group's versions in the server's order of preference, the preferred one first.
	order := map[string][]string{}
	for _, g := range groups {
		order[g.Name] = []string{g.PreferredVersion.Version}
		for _, v := range g.Versions {
			if v.Version != g.PreferredVersion.Version {
				order[g.Name] = append(order[g.Name], v.Version)
			}
		}
	}
	type served struct {
		gv schema.GroupVersion
		r  metav1.APIResource
	}
	var all []served
	versions := map[schema.GroupResource]map[string]bool{} // resource → the versions that serve it
	for _, l := range lists {
		gv, perr := schema.ParseGroupVersion(l.GroupVersion)
		if perr != nil {
			continue
		}
		for _, r := range l.APIResources {
			if strings.Contains(r.Name, "/") {
				continue
			}
			gr := schema.GroupResource{Group: gv.Group, Resource: r.Name}
			if versions[gr] == nil {
				versions[gr] = map[string]bool{}
			}
			versions[gr][gv.Version] = true
			all = append(all, served{gv, r})
		}
	}
	for _, s := range all {
		in := versions[schema.GroupResource{Group: s.gv.Group, Resource: s.r.Name}]
		var by []string
		for _, v := range order[s.gv.Group] {
			if in[v] {
				by = append(by, v)
			}
		}
		d.Resources = append(d.Resources, toResource(s.gv, s.r, by))
	}
	sort.SliceStable(d.Resources, func(i, j int) bool {
		a, b := d.Resources[i], d.Resources[j]
		switch {
		case a.Group != b.Group:
			return a.Group < b.Group
		case a.Resource != b.Resource:
			return a.Resource < b.Resource
		}
		return a.Version < b.Version
	})
	return d, nil
}

// toResource describes the resource in the version gv. served are the versions that serve it, the preferred one first: a
// group prefers one version, but a resource that version lacks is preferred in the next one, as kubectl does.
func toResource(gv schema.GroupVersion, r metav1.APIResource, served []string) Resource {
	if len(served) == 0 {
		served = []string{gv.Version}
	}
	verbs := slices.Clone(r.Verbs)
	sort.Strings(verbs)
	return Resource{
		Group: gv.Group, Version: gv.Version, Resource: r.Name, Kind: r.Kind, Namespaced: r.Namespaced,
		Verbs: verbs, Preferred: served[0] == gv.Version, ServedVersions: served,
	}
}
