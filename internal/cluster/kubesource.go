package cluster

import (
	"context"
	"net/http"
	"net/url"

	"k8s.io/client-go/rest"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/egress"
	"github.com/bdnix/kubelook/internal/kubeconfig"
	"github.com/bdnix/kubelook/internal/session"
)

// kubeState is the in-memory state of an opened kubeconfig cluster.
type kubeState struct {
	file     *kubeconfig.File
	context  string
	revision int // of the context, in a kubeconfig of this machine
}

// kubeSource connects with the static credentials in an uploaded kubeconfig: a client certificate or a token.
type kubeSource struct{ o *Opener }

func (s *kubeSource) open(ctx context.Context, sess session.Session, ref Ref, _ string) (*entry, error) {
	files, err := s.o.d.Credentials.loadKubeconfigs(ctx, sess)
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		if f.Label != ref.Label {
			continue
		}
		cfg, err := f.RESTConfig(ref.Context)
		if err != nil {
			return nil, err
		}
		if err := egress.CheckURL(cfg.Host, s.o.d.BlockLocal); err != nil {
			return nil, err
		}
		return &entry{kube: &kubeState{file: f, context: ref.Context, revision: f.Revision(ref.Context)}, server: cfg.Host}, nil
	}
	return nil, apperr.ErrClusterUnavailable
}

func (s *kubeSource) restConfig(e *entry) (*rest.Config, error) {
	cfg, err := e.kube.file.RESTConfig(e.kube.context)
	if err != nil {
		return nil, err
	}
	return guardedRESTConfig(cfg, s.o.d.BlockLocal), nil
}

// guardedRESTConfig makes every connection of cfg go through the egress guard. The address comes from
// the user, so connections to local and link-local addresses are refused when they are made, whatever name they
// were reached by, and a proxy of the environment or of the kubeconfig cannot move them elsewhere. This covers
// the WebSocket exec dialer of client-go too, which dials through cfg.Dial.
func guardedRESTConfig(cfg *rest.Config, blocked bool) *rest.Config {
	if !blocked {
		return cfg
	}
	cfg.Dial = egress.DialContext(true)
	cfg.Proxy = func(*http.Request) (*url.URL, error) { return nil, nil } //nolint:nilnil // "no proxy" in net/http's convention
	return cfg
}

// token is empty: the static token or certificate of a kubeconfig travels in its REST configuration.
func (s *kubeSource) token(context.Context, *entry) (string, error) { return "", nil }

// refused is false: there is no other credential.
func (s *kubeSource) refused(context.Context, *entry, string) bool { return false }
