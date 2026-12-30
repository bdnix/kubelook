package cluster

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"k8s.io/apimachinery/pkg/util/validation"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/vault"
)

// VaultSettings say which Vault a token is for and, when that Vault is not set up like the operator's, how it differs.
type VaultSettings struct {
	Address        string   `json:"address"`
	Roles          []string `json:"roles,omitempty"`
	MountPrefix    string   `json:"mountPrefix,omitempty"`
	CredsNamespace string   `json:"credsNamespace,omitempty"`
}

// vaultRoleName is what Vault accepts as the name of a role.
var vaultRoleName = regexp.MustCompile(`^\w([\w.-]*\w)?$`)

const maxVaultRoles = 50

func badRequest(msg string) error {
	return &apperr.APIError{Status: http.StatusBadRequest, Code: "bad_request", Message: msg}
}

// checkSettings returns the settings in their one spelling, with the address resolved and permitted.
func (c *Credentials) checkSettings(in VaultSettings) (VaultSettings, error) {
	address, err := c.d.Vaults.Resolve(in.Address)
	if err != nil {
		return VaultSettings{}, err
	}
	out := VaultSettings{Address: address, CredsNamespace: strings.TrimSpace(in.CredsNamespace)}
	for _, r := range in.Roles {
		if r = strings.TrimSpace(r); r == "" || slices.Contains(out.Roles, r) {
			continue
		}
		if !vaultRoleName.MatchString(r) {
			return VaultSettings{}, badRequest(fmt.Sprintf("%q is not the name of a Vault role.", r))
		}
		out.Roles = append(out.Roles, r)
	}
	if len(out.Roles) > maxVaultRoles {
		return VaultSettings{}, badRequest(fmt.Sprintf("Enter at most %d roles.", maxVaultRoles))
	}
	if p := strings.Trim(strings.TrimSpace(in.MountPrefix), "/"); p != "" {
		out.MountPrefix = p + "/"
	}
	if out.CredsNamespace != "" && len(validation.IsDNS1123Label(out.CredsNamespace)) > 0 {
		return VaultSettings{}, badRequest(fmt.Sprintf("%q is not the name of a namespace.", out.CredsNamespace))
	}
	return out, nil
}

// discoverOptions are how to find the clusters of a Vault: as the user entered it, else as the operator configured it.
// Roles are looked up unless somebody named them for exactly this Vault.
func (c *Credentials) discoverOptions(s VaultSettings) vault.DiscoverOptions {
	cfg := c.d.Config.Vault
	o := vault.DiscoverOptions{Prefix: cfg.KubernetesMountPrefix, Roles: cfg.CandidateRoles}
	if s.MountPrefix != "" {
		o.Prefix = s.MountPrefix
	}
	if len(s.Roles) > 0 {
		o.Roles = s.Roles
		return o
	}
	o.LookupRoles = len(cfg.CandidateRoles) == 0 || s.Address != c.d.Vaults.Default()
	return o
}

func (c *Credentials) credsNamespace(s VaultSettings) string {
	if s.CredsNamespace != "" {
		return s.CredsNamespace
	}
	return c.d.Config.Vault.CredsNamespace
}

// vaultPrefix starts the ID of every cluster of the Vault: "v:" for the operator's, so its links are readable, and
// "v-<id>:" for any other.
func (c *Credentials) vaultPrefix(address string) string {
	if address == c.d.Vaults.Default() {
		return vaultClusterPrefix
	}
	return otherVaultPrefix + vault.AddressID(address) + ":"
}

func isVaultCluster(id string) bool {
	return strings.HasPrefix(id, vaultClusterPrefix) || strings.HasPrefix(id, otherVaultPrefix)
}

// savedVault is a Vault credential of a session with its ID and the expiry stored with it (zero: none).
type savedVault struct {
	ID      string
	Cred    vaultCred
	Expires time.Time
}

// loadVaults returns the session's Vault credentials: the operator's Vault first, then by label. One whose address
// the operator no longer allows is left out, so its token goes nowhere.
func (c *Credentials) loadVaults(ctx context.Context, sess session.Session) ([]savedVault, error) {
	rows, err := c.d.Sessions.ListCredentials(ctx, sess.Hash, kindVaultToken)
	if err != nil {
		return nil, err
	}
	out := make([]savedVault, 0, len(rows))
	for _, r := range rows {
		pt, err := c.openSessionCredential(ctx, sess, r.Sealed)
		if err != nil {
			return nil, err
		}
		var vc vaultCred
		if err := json.Unmarshal(pt, &vc); err != nil {
			return nil, fmt.Errorf("decoding vault credential: %w", err)
		}
		if a, err := c.d.Vaults.Resolve(vc.Address); err != nil || a != vc.Address {
			continue
		}
		out = append(out, savedVault{ID: r.Ref, Cred: vc, Expires: r.ExpiresAt})
	}
	def := c.d.Vaults.Default()
	slices.SortFunc(out, func(a, b savedVault) int {
		if (a.Cred.Address == def) != (b.Cred.Address == def) {
			if a.Cred.Address == def {
				return -1
			}
			return 1
		}
		return strings.Compare(vault.AddressLabel(a.Cred.Address), vault.AddressLabel(b.Cred.Address))
	})
	return out, nil
}

// getVault returns the session's credential of one Vault.
func (c *Credentials) getVault(ctx context.Context, sess session.Session, id string) (savedVault, error) {
	all, err := c.loadVaults(ctx, sess)
	if err != nil {
		return savedVault{}, err
	}
	for _, v := range all {
		if v.ID == id {
			return v, nil
		}
	}
	return savedVault{}, errNoVaultToken
}

// VaultIdentities returns who the session is in each of its Vaults, for audit records.
func (c *Credentials) VaultIdentities(ctx context.Context, sess session.Session) []audit.VaultIdentity {
	all, err := c.loadVaults(ctx, sess)
	if err != nil {
		if !errors.Is(err, errKeyChanged) {
			c.d.Log.Warn("reading vault identities", "error", err.Error())
		}
		return nil
	}
	out := make([]audit.VaultIdentity, len(all))
	for i, v := range all {
		out[i] = audit.VaultIdentity{
			ClusterPrefix: c.vaultPrefix(v.Cred.Address), EntityID: v.Cred.EntityID, DisplayName: v.Cred.DisplayName,
		}
	}
	return out
}
