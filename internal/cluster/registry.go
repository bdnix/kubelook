package cluster

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/vault"
)

// Source and cluster states, as the cluster list reports them.
const (
	SourceVault      = "vault"
	SourceKubeconfig = "kubeconfig"

	SourceOK          = "ok"
	SourceUnreachable = "unreachable"
	SourceExpired     = "expired"

	StateClosed       = "closed"
	StateDisconnected = "disconnected"
)

// Entry is one cluster in the list.
type Entry struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Roles []string `json:"roles,omitempty"`
	// SelectedRole is the role the open cluster uses, and for a closed one the role the user chose for it, in this
	// session or an earlier one; empty → never chosen, or no longer allowed.
	SelectedRole string `json:"selectedRole,omitempty"`
	State        string `json:"state"`
	Server       string `json:"server,omitempty"`
	// Revision changes when the server or the credentials of the cluster do, in a kubeconfig of this machine.
	Revision int `json:"revision,omitempty"`
}

// Source is a group of clusters that come from one credential.
type Source struct {
	Type     string  `json:"type"`
	Vault    string  `json:"vault,omitempty"` // the ID of the Vault
	Label    string  `json:"label"`
	Status   string  `json:"status"`
	Clusters []Entry `json:"clusters"`
}

// Ref identifies a cluster of the session precisely enough to connect to it (Step 3.1).
type Ref struct {
	ID      string
	Source  string
	Mount   string   // vault
	Roles   []string // vault
	VaultID string   // vault
	Label   string   // kubeconfig
	Context string   // kubeconfig
}

// RegistryDeps are the dependencies of Registry.
type RegistryDeps struct {
	Credentials *Credentials
	Vaults      *vault.Directory
	Sessions    *store.Sessions
	Cache       *DiscoveryCache
	Config      *config.Config
	Log         *slog.Logger
	// States reports the live state of a cluster ("open", "disconnected", "closed"); nil → everything is closed.
	States func(ctx context.Context, sess session.Session, clusterID string) string
}

// Registry lists and resolves the clusters of a session.
type Registry struct{ d RegistryDeps }

// NewRegistry returns the cluster registry.
func NewRegistry(d RegistryDeps) *Registry { return &Registry{d: d} }

// SetStates installs the provider of live cluster states (the opener), which is built after the registry.
func (r *Registry) SetStates(f func(ctx context.Context, sess session.Session, clusterID string) string) {
	r.d.States = f
}

// List returns the session's sources: the Vaults first, then kubeconfig sources by label.
// It never fetches cluster configs or credentials; those are fetched when a cluster is opened.
func (r *Registry) List(ctx context.Context, sess session.Session) ([]Source, error) {
	vaults, err := r.vaultSources(ctx, sess)
	if err != nil {
		return nil, err
	}
	sources := append([]Source{}, vaults...)
	files, err := r.d.Credentials.loadKubeconfigs(ctx, sess)
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		src := Source{Type: SourceKubeconfig, Label: f.Label, Status: SourceOK, Clusters: make([]Entry, len(f.Contexts))}
		for i, cx := range f.Contexts {
			src.Clusters[i] = Entry{ID: cx.ID, Name: cx.Context, State: r.stateOf(ctx, sess, cx.ID, StateClosed), Server: cx.Server, Revision: cx.Revision}
		}
		sources = append(sources, src)
	}
	return sources, nil
}

// stateOf asks the live state provider; a closed cluster keeps the source-level fallback.
func (r *Registry) stateOf(ctx context.Context, sess session.Session, id, fallback string) string {
	if r.d.States == nil {
		return fallback
	}
	if st := r.d.States(ctx, sess, id); st != StateClosed {
		return st
	}
	return fallback
}

// vaultSources returns one source per Vault the session has a token of. The Vaults are asked side by side, so one
// that does not answer delays the list by one timeout at most.
func (r *Registry) vaultSources(ctx context.Context, sess session.Session) ([]Source, error) {
	vaults, err := r.d.Credentials.loadVaults(ctx, sess)
	if err != nil || len(vaults) == 0 {
		return nil, err
	}
	opened, err := r.d.Credentials.openedRoles(ctx, sess)
	if err != nil {
		return nil, err
	}
	chosen, err := r.d.Credentials.chosenRoles(ctx, sess)
	if err != nil {
		return nil, err
	}
	sources, errs := make([]Source, len(vaults)), make([]error, len(vaults))
	var wg sync.WaitGroup
	for i, v := range vaults {
		wg.Go(func() { sources[i], errs[i] = r.vaultSource(ctx, sess, v, opened, chosen) })
	}
	wg.Wait()
	return sources, errors.Join(errs...)
}

func (r *Registry) vaultSource(ctx context.Context, sess session.Session, v savedVault, opened, chosen map[string]string) (Source, error) {
	clusters, status, err := r.vaultClusters(ctx, sess, v)
	if err != nil {
		return Source{}, err
	}
	state := StateClosed
	if status == SourceExpired {
		state = StateDisconnected
	}
	prefix := r.d.Credentials.vaultPrefix(v.Cred.Address)
	src := Source{Type: SourceVault, Vault: v.ID, Label: vault.AddressLabel(v.Cred.Address), Status: status, Clusters: make([]Entry, len(clusters))}
	for i, cl := range clusters {
		id := prefix + cl.Name
		src.Clusters[i] = Entry{ID: id, Name: cl.Name, Roles: cl.Roles, State: r.stateOf(ctx, sess, id, state)}
		candidates := []string{chosen[id], opened[id]}
		if src.Clusters[i].State == StateOpen {
			candidates = []string{opened[id]}
		}
		for _, role := range candidates {
			if slices.Contains(cl.Roles, role) {
				src.Clusters[i].SelectedRole = role
				break
			}
		}
	}
	return src, nil
}

// vaultClusters returns the clusters a Vault token of the session reaches and the status of that source.
// Discovery is cached for 60 s; when the Vault cannot be asked, the last known clusters are returned.
func (r *Registry) vaultClusters(ctx context.Context, sess session.Session, v savedVault) (clusters []vault.Cluster, status string, err error) {
	last, _ := r.d.Cache.Last(sess.Hash, v.ID)
	if !v.Expires.IsZero() && !r.d.Credentials.d.Clock.Now().Before(v.Expires) {
		return last, SourceExpired, nil
	}
	if fresh, ok := r.d.Cache.Fresh(sess.Hash, v.ID); ok {
		return fresh, SourceOK, nil
	}
	// The monitor watches the operator's Vault, and the user expects it back as soon as that says so.
	monitored := v.Cred.Address == r.d.Vaults.Default()
	if !monitored && r.d.Cache.Down(sess.Hash, v.ID) {
		return last, SourceUnreachable, nil
	}
	discovered, err := vault.Discover(ctx, r.d.Vaults.API(v.Cred.Address), v.Cred.Token, r.d.Credentials.discoverOptions(v.Cred.VaultSettings))
	switch {
	case errors.Is(err, vault.ErrPermissionDenied):
		return last, SourceExpired, nil
	case errors.Is(err, vault.ErrUnreachable):
		r.d.Cache.PutDown(sess.Hash, v.ID)
		return last, SourceUnreachable, nil
	case err != nil && !monitored && ctx.Err() == nil:
		// Whatever a Vault of the user answers must not take the other clusters out of the list.
		r.d.Log.WarnContext(ctx, "discovering clusters", "error", err.Error())
		r.d.Cache.PutDown(sess.Hash, v.ID)
		return last, SourceUnreachable, nil
	case err != nil:
		return nil, "", fmt.Errorf("discovering clusters: %w", err)
	}
	r.d.Cache.Put(sess.Hash, v.ID, discovered)
	return discovered, SourceOK, nil
}

// Resolve finds a cluster of this session by ID. Anything that is not in the session, including
// another user's kubeconfig cluster, answers apperr.ErrClusterUnavailable.
func (r *Registry) Resolve(ctx context.Context, sess session.Session, id string) (Ref, error) {
	switch {
	case isVaultCluster(id):
		return r.resolveVault(ctx, sess, id)
	case strings.HasPrefix(id, kubeconfigClusterPrefix):
		return r.resolveKubeconfig(ctx, sess, id)
	}
	return Ref{}, apperr.ErrClusterUnavailable
}

func (r *Registry) resolveVault(ctx context.Context, sess session.Session, id string) (Ref, error) {
	vaults, err := r.d.Credentials.loadVaults(ctx, sess)
	if err != nil {
		return Ref{}, err
	}
	for _, v := range vaults {
		name, ok := strings.CutPrefix(id, r.d.Credentials.vaultPrefix(v.Cred.Address))
		if !ok {
			continue
		}
		clusters, _, err := r.vaultClusters(ctx, sess, v)
		if err != nil {
			return Ref{}, err
		}
		for _, cl := range clusters {
			if cl.Name == name {
				return Ref{ID: id, Source: SourceVault, Mount: cl.Mount, Roles: cl.Roles, VaultID: v.ID}, nil
			}
		}
	}
	return Ref{}, apperr.ErrClusterUnavailable
}

func (r *Registry) resolveKubeconfig(ctx context.Context, sess session.Session, id string) (Ref, error) {
	files, err := r.d.Credentials.loadKubeconfigs(ctx, sess)
	if err != nil {
		return Ref{}, err
	}
	for _, f := range files {
		for _, cx := range f.Contexts {
			if cx.ID == id {
				return Ref{ID: id, Source: SourceKubeconfig, Label: f.Label, Context: cx.Context}, nil
			}
		}
	}
	return Ref{}, apperr.ErrClusterUnavailable
}
