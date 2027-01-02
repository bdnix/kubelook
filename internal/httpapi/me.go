package httpapi

import (
	"net/http"
	"slices"
	"time"

	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/vault"
)

type meUser struct {
	ID       string `json:"id"`
	Provider string `json:"provider"`
	Email    string `json:"email"`
	Name     string `json:"name"`
}

type meFeatures struct {
	Kubeconfig  bool              `json:"kubeconfig"`
	FileBrowser bool              `json:"fileBrowser"`
	NodeShell   bool              `json:"nodeShell"`
	HelmVersion int               `json:"helmVersion"`
	Modules     map[string]string `json:"modules"` // module name → "auto" | "false"
}

type meLimits struct {
	FileTransferBytes   int64 `json:"fileTransferBytes"`
	LogsHistoryMaxLines int   `json:"logsHistoryMaxLines"`
	LogsLiveBufferLines int   `json:"logsLiveBufferLines"`
	// VaultExpiryWarningSeconds is how long before expiry the UI starts warning about the Vault token.
	VaultExpiryWarningSeconds int `json:"vaultExpiryWarningSeconds"`
	// SessionIdleSeconds is how long the user may do nothing; absent on their own computer, where it does not matter.
	SessionIdleSeconds int `json:"sessionIdleSeconds,omitempty"`
}

// meVault is what the form for a Vault token starts with.
type meVault struct {
	ID      string `json:"id"`      // of the operator's Vault, as in the cluster list, or empty
	Address string `json:"address"` // the operator's Vault, or empty
	// AllowedAddresses are all the Vaults that may be used; empty → any.
	AllowedAddresses []string `json:"allowedAddresses"`
	MountPrefix      string   `json:"mountPrefix"`
	CredsNamespace   string   `json:"credsNamespace"`
}

// meLocal is there when Kubelook runs on the user's own machine (kubelook local).
type meLocal struct {
	Kubeconfigs string `json:"kubeconfigs"` // where they are read
}

type meResponse struct {
	User              meUser         `json:"user"`
	CSRFToken         string         `json:"csrfToken"`
	Settings          store.Settings `json:"settings"`
	MaintenanceBanner string         `json:"maintenanceBanner"`
	Features          meFeatures     `json:"features"`
	Limits            meLimits       `json:"limits"`
	Vault             meVault        `json:"vault"`
	KeyID             string         `json:"keyId"`
	Local             *meLocal       `json:"local,omitempty"`
	// SessionExpiresAt is when the user has to sign in again; absent on their own computer, where nobody does.
	SessionExpiresAt *time.Time `json:"sessionExpiresAt,omitempty"`
}

// me describes the session: who is signed in, the CSRF token, the user's settings and what the server offers.
func (d Deps) me(w http.ResponseWriter, r *http.Request) {
	s, ok := session.FromContext(r.Context())
	if !ok || d.Users == nil {
		writeError(w, r, d.Log, ErrUnauthenticated)
		return
	}
	u, err := d.Users.Get(r.Context(), s.UserID)
	if err != nil {
		writeError(w, r, d.Log, err)
		return
	}
	settings, err := d.Users.GetSettings(r.Context(), u.ID)
	if err != nil {
		writeError(w, r, d.Log, err)
		return
	}
	c := d.Config
	modules := make(map[string]string, len(c.Modules))
	for name, m := range c.Modules {
		modules[name] = m.Enabled
	}
	var local *meLocal
	expires, idle := &s.ExpiresAt, int(c.Session.IdleTimeout.D().Seconds())
	if c.Local != nil {
		local, expires, idle = &meLocal{Kubeconfigs: c.Local.Source()}, nil, 0
	}
	writeJSON(w, http.StatusOK, meResponse{
		Local:             local,
		SessionExpiresAt:  expires,
		User:              meUser{ID: u.ID, Provider: u.Provider, Email: u.Email, Name: u.Name},
		CSRFToken:         s.CSRFToken,
		Settings:          settings,
		MaintenanceBanner: c.Maintenance.Banner,
		Features: meFeatures{
			Kubeconfig: c.Kubeconfig.IsEnabled(), FileBrowser: c.FileBrowser.IsEnabled(), NodeShell: c.NodeShell.IsEnabled(),
			HelmVersion: c.Helm.Version, Modules: modules,
		},
		Limits: meLimits{
			FileTransferBytes: c.FileBrowser.MaxTransferBytes, LogsHistoryMaxLines: c.Logs.HistoryMaxLines,
			LogsLiveBufferLines: c.Logs.LiveBufferLines, VaultExpiryWarningSeconds: int(c.Vault.ExpiryWarning.D().Seconds()),
			SessionIdleSeconds: idle,
		},
		Vault: meVault{
			ID: vaultID(c.Vault.Address), Address: c.Vault.Address, AllowedAddresses: allowedVaults(c.Vault),
			MountPrefix: c.Vault.KubernetesMountPrefix, CredsNamespace: c.Vault.CredsNamespace,
		},
		KeyID: d.KeyID,
	})
}

// allowedVaults lists every Vault that may be used, or none when any may.
func allowedVaults(c config.Vault) []string {
	if len(c.AllowedAddresses) == 0 {
		return []string{}
	}
	all := slices.Clone(c.AllowedAddresses)
	if c.Address != "" && !slices.Contains(all, c.Address) {
		all = append([]string{c.Address}, all...)
	}
	return all
}

func vaultID(address string) string {
	n, err := vault.NormalizeAddress(address)
	if err != nil {
		return "" // no address: the configuration refuses a wrong one
	}
	return vault.AddressID(n)
}
