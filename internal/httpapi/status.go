package httpapi

import (
	"context"
	"net/http"

	"github.com/bdnix/kubelook/internal/vault"
)

// status answers GET /api/v1/status: what the server knows about the services it depends on.
func (d Deps) status(w http.ResponseWriter, r *http.Request) {
	answer := map[string]any{"vault": d.vaultStatus()}
	if d.Config.Local != nil && d.Opener != nil {
		answer["kubeconfigs"] = d.followKubeconfigs(r) // the browser reads the clusters again when this changes
	}
	writeJSON(w, http.StatusOK, answer)
}

// followKubeconfigs puts changes of the kubeconfigs on this machine into use (kubelook local) and returns their version.
// It is not cut short with the request: every session's clusters follow.
func (d Deps) followKubeconfigs(r *http.Request) int {
	return d.Opener.FollowKubeconfigs(context.WithoutCancel(r.Context()))
}

func (d Deps) vaultStatus() vault.Status {
	if d.VaultMonitor == nil {
		return vault.Status{Reachable: true}
	}
	return d.VaultMonitor.Status()
}
