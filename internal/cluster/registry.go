package cluster

import (
	"context"
	"errors"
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
type Registry struct {
	d      RegistryDeps
	flight flights
	// follow brings the open clusters in line with the kubeconfigs of this machine
	follow func(ctx context.Context)
}

// NewRegistry returns the cluster registry.
func NewRegistry(d RegistryDeps) *Registry { return &Registry{d: d} }

// SetStates installs the provider of live cluster states (the opener), which is built after the registry.
func (r *Registry) SetStates(f func(ctx context.Context, sess session.Session, clusterID string) string) {
	r.d.States = f
}

// BeforeList installs what must be up to date before the clusters are listed. It is called before the server starts.
func (r *Registry) BeforeList(f func(ctx context.Context)) { r.follow = f }

// List returns the session's sources: the Vaults first, then kubeconfig sources by label.
// A Vault is asked only when it was not before. It never fetches cluster configs or credentials; those are fetched when a
// cluster is opened.
func (r *Registry) List(ctx context.Context, sess session.Session) ([]Source, error) {
	return r.list(ctx, sess, false)
}

// Refresh is List after asking every Vault again: the user wants to know.
func (r *Registry) Refresh(ctx context.Context, sess session.Session) ([]Source, error) {
	return r.list(ctx, sess, true)
}

func (r *Registry) list(ctx context.Context, sess session.Session, ask bool) ([]Source, error) {
	if r.follow != nil {
		r.follow(ctx)
	}
	vaults, err := r.vaultSources(ctx, sess, ask)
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
func (r *Registry) vaultSources(ctx context.Context, sess session.Session, ask bool) ([]Source, error) {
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
	sources := make([]Source, len(vaults))
	var wg sync.WaitGroup
	for i, v := range vaults {
		wg.Go(func() { sources[i] = r.vaultSource(ctx, sess, v, ask, opened, chosen) })
	}
	wg.Wait()
	return sources, nil
}

func (r *Registry) vaultSource(ctx context.Context, sess session.Session, v savedVault, ask bool, opened, chosen map[string]string) Source {
	clusters, status := r.vaultClusters(ctx, sess, v, ask)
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
	return src
}

// vaultClusters returns the clusters a Vault token of the session reaches and the status of that source: what the Vault
// last said, unless it has to be asked or ask says so. When it cannot answer, the last known clusters are returned.
func (r *Registry) vaultClusters(ctx context.Context, sess session.Session, v savedVault, ask bool) (clusters []vault.Cluster, status string) {
	clusters, status = r.d.Cache.Get(sess.Hash, v.ID)
	if !v.Expires.IsZero() && !r.d.Credentials.d.Clock.Now().Before(v.Expires) {
		return clusters, SourceExpired
	}
	if status != "" && !ask {
		return clusters, status
	}
	// A page asks several times at once. Whoever asks first may leave before the answer is there.
	_ = r.flight.do(sess.Hash+"\x00"+v.ID, func() error { r.discover(context.WithoutCancel(ctx), sess, v); return nil })
	if clusters, status = r.d.Cache.Get(sess.Hash, v.ID); status == "" {
		status = SourceUnreachable
	}
	return clusters, status
}

// discover asks the Vault and remembers what it says.
func (r *Registry) discover(ctx context.Context, sess session.Session, v savedVault) {
	found, err := vault.Discover(ctx, r.d.Vaults.API(v.Cred.Address), v.Cred.Token, r.d.Credentials.discoverOptions(v.Cred.VaultSettings))
	switch {
	case err == nil:
		r.d.Cache.Put(sess.Hash, v.ID, found)
	case errors.Is(err, vault.ErrPermissionDenied):
		r.d.Cache.PutRefused(sess.Hash, v.ID)
	default:
		if !errors.Is(err, vault.ErrUnreachable) {
			// Whatever a Vault answers must not take the other clusters out of the list.
			r.d.Log.WarnContext(ctx, "discovering clusters", "error", err.Error())
		}
		r.d.Cache.PutDown(sess.Hash, v.ID)
	}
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
		clusters, _ := r.vaultClusters(ctx, sess, v, false)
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
