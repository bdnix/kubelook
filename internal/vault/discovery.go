package vault

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strings"
	"sync"
)

// kubernetesMountType is the type of Vault's Kubernetes secrets engine.
const kubernetesMountType = "kubernetes"

// Cluster is a Kubernetes mount a token can open.
type Cluster struct {
	Name  string   `json:"name"`  // mount path below the prefix, e.g. "prod" or "eu/prod"
	Mount string   `json:"mount"` // full mount path without trailing slash, e.g. "kubernetes/prod"
	Roles []string `json:"roles"` // allowed roles in preference order; Roles[0] is the default
}

// roleLookups is how many mounts are asked for their roles at a time.
const roleLookups = 8

// DiscoverOptions say where a Vault keeps its clusters.
type DiscoverOptions struct {
	Prefix string   // of the mounts, e.g. "kubernetes/"
	Roles  []string // the roles to try on every cluster, in order of preference
	// LookupRoles also tries the roles each mount says it has, after Roles, where the token may list them.
	LookupRoles bool
}

// Discover computes exactly the clusters the token can open: Kubernetes mounts under the prefix
// where the token may read the config and use `update` on the creds of at least one role. It makes one Mounts
// call, one Roles call per mount when roles are looked up, and one Capabilities call (which the client splits at 100
// paths).
func Discover(ctx context.Context, api API, token string, o DiscoverOptions) ([]Cluster, error) {
	mounts, err := api.Mounts(ctx, token)
	if err != nil {
		return nil, fmt.Errorf("listing vault mounts: %w", err)
	}
	var found []Cluster
	for path, typ := range mounts {
		if typ != kubernetesMountType || !strings.HasPrefix(path, o.Prefix) {
			continue
		}
		mount := strings.TrimSuffix(path, "/")
		name := strings.TrimSuffix(strings.TrimPrefix(path, o.Prefix), "/")
		if name == "" {
			continue
		}
		found = append(found, Cluster{Name: name, Mount: mount, Roles: slices.Clone(o.Roles)})
	}
	if len(found) == 0 {
		return nil, nil
	}
	if o.LookupRoles {
		if err := lookupRoles(ctx, api, token, found); err != nil {
			return nil, fmt.Errorf("listing vault roles: %w", err)
		}
	}
	var paths []string
	for _, c := range found {
		paths = append(paths, c.Mount+"/config")
		for _, r := range c.Roles {
			paths = append(paths, c.Mount+"/creds/"+r)
		}
	}
	caps, err := api.Capabilities(ctx, token, paths)
	if err != nil {
		return nil, fmt.Errorf("checking vault capabilities: %w", err)
	}
	var clusters []Cluster
	for _, c := range found {
		if !can(caps[c.Mount+"/config"], "read") {
			continue
		}
		c.Roles = slices.DeleteFunc(c.Roles, func(r string) bool { return !can(caps[c.Mount+"/creds/"+r], "update") })
		if len(c.Roles) > 0 {
			clusters = append(clusters, c)
		}
	}
	sort.Slice(clusters, func(i, j int) bool { return clusters[i].Name < clusters[j].Name })
	return clusters, nil
}

// lookupRoles adds to each cluster the roles its mount lists. A mount that refuses in any way adds none; only a Vault
// that cannot be reached is an error.
func lookupRoles(ctx context.Context, api API, token string, clusters []Cluster) error {
	errs := make([]error, len(clusters))
	slots := make(chan struct{}, roleLookups)
	var wg sync.WaitGroup
	for i := range clusters {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			names, err := api.Roles(ctx, token, clusters[i].Mount)
			if errors.Is(err, ErrUnreachable) || ctx.Err() != nil {
				errs[i] = err
				return
			}
			slices.Sort(names)
			for _, n := range names {
				if !slices.Contains(clusters[i].Roles, n) {
					clusters[i].Roles = append(clusters[i].Roles, n)
				}
			}
		})
	}
	wg.Wait()
	return errors.Join(errs...)
}

// can reports whether the capabilities include want: root allows everything, deny nothing.
func can(caps []string, want string) bool {
	if slices.Contains(caps, "root") {
		return true
	}
	if slices.Contains(caps, "deny") {
		return false
	}
	return slices.Contains(caps, want)
}
