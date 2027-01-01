// Package kubeconfig parses an uploaded kubeconfig and builds REST configurations from it.
// Only self-contained credentials are accepted: everything a connection needs must be inside
// the file as data, because Kubelook cannot read the user's files and runs no user-supplied programs.
package kubeconfig

import (
	"fmt"
	"sort"
	"strings"

	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"

	"github.com/bdnix/kubelook/internal/apperr"
)

const (
	// MaxBytes is the largest accepted kubeconfig.
	MaxBytes = 1 << 20
	// MaxLabelLength is the longest accepted label.
	MaxLabelLength = 63
)

// AuthKind says how a context's user authenticates.
type AuthKind string

// The supported ways to authenticate.
const (
	Certificate AuthKind = "certificate"
	Token       AuthKind = "token"
	None        AuthKind = "none"
	Plugin      AuthKind = "plugin" // only in the kubeconfigs of a Local
)

// ContextInfo describes one usable context.
type ContextInfo struct {
	ID      string // "k:<label>/<context>"
	Name    string // the cluster entry's name
	Context string
	User    string
	Server  string
	Auth    AuthKind
	// Revision changes whenever the context's server or credentials do (only in the kubeconfigs of a Local).
	Revision int
}

// File is a validated kubeconfig held in memory.
type File struct {
	Label    string
	Contexts []ContextInfo // sorted by context name
	raw      *clientcmdapi.Config
}

// UnsupportedError says which entry of the kubeconfig cannot be used, and why.
type UnsupportedError struct {
	Kind   string // "user" | "cluster"
	Entry  string
	Reason string
}

func (e *UnsupportedError) Error() string {
	return fmt.Sprintf("kubeconfig %s %q: %s", e.Kind, e.Entry, e.Reason)
}

// Is makes the error match apperr.ErrInvalid, so it is answered as a bad request.
func (e *UnsupportedError) Is(target error) bool { return target == apperr.ErrInvalid }

func pathError(kind, entry, field string) error {
	return &UnsupportedError{Kind: kind, Entry: entry, Reason: fmt.Sprintf("file path references are not supported (%s): embed the data in the file instead", field)}
}

// ValidateLabel checks a kubeconfig label: 1 to 63 characters, no "/".
func ValidateLabel(label string) error {
	if label == "" || len(label) > MaxLabelLength || strings.Contains(label, "/") {
		return fmt.Errorf("label must be 1 to %d characters without \"/\": %w", MaxLabelLength, apperr.ErrInvalid)
	}
	return nil
}

// Parse validates content and returns the File. The whole file is rejected when any user,
// cluster or context in it is unsupported: there is no partial load.
func Parse(label string, content []byte) (*File, error) {
	if err := ValidateLabel(label); err != nil {
		return nil, err
	}
	if len(content) > MaxBytes {
		return nil, fmt.Errorf("kubeconfig is larger than %d bytes: %w", MaxBytes, apperr.ErrTooLarge)
	}
	raw, err := clientcmd.Load(content)
	if err != nil {
		return nil, fmt.Errorf("not a valid kubeconfig: %w: %w", apperr.ErrInvalid, err)
	}
	if len(raw.Contexts) == 0 {
		return nil, fmt.Errorf("kubeconfig has no contexts: %w", apperr.ErrInvalid)
	}
	kinds := map[string]AuthKind{}
	for _, name := range sortedKeys(raw.AuthInfos) {
		kind, err := checkUser(name, raw.AuthInfos[name])
		if err != nil {
			return nil, err
		}
		kinds[name] = kind
	}
	for _, name := range sortedKeys(raw.Clusters) {
		if raw.Clusters[name].CertificateAuthority != "" {
			return nil, pathError("cluster", name, "certificate-authority")
		}
	}
	f := &File{Label: label, raw: raw}
	for _, name := range sortedKeys(raw.Contexts) {
		ctx := raw.Contexts[name]
		cl, ok := raw.Clusters[ctx.Cluster]
		if !ok {
			return nil, fmt.Errorf("context %q refers to cluster %q, which is not in the file: %w", name, ctx.Cluster, apperr.ErrInvalid)
		}
		if _, ok := raw.AuthInfos[ctx.AuthInfo]; !ok {
			return nil, fmt.Errorf("context %q refers to user %q, which is not in the file: %w", name, ctx.AuthInfo, apperr.ErrInvalid)
		}
		f.Contexts = append(f.Contexts, ContextInfo{
			ID: "k:" + label + "/" + name, Name: ctx.Cluster, Context: name, User: ctx.AuthInfo,
			Server: cl.Server, Auth: kinds[ctx.AuthInfo],
		})
	}
	return f, nil
}

// checkUser accepts a user whose credentials are all inline data and says how it authenticates.
func checkUser(name string, u *clientcmdapi.AuthInfo) (AuthKind, error) {
	if u.Exec != nil {
		return "", &UnsupportedError{Kind: "user", Entry: name, Reason: "exec credential plugins are not supported"}
	}
	for _, p := range []struct{ field, value string }{
		{"client-certificate", u.ClientCertificate},
		{"client-key", u.ClientKey},
		{"tokenFile", u.TokenFile},
	} {
		if p.value != "" {
			return "", pathError("user", name, p.field)
		}
	}
	if u.Username != "" || u.Password != "" {
		return "", &UnsupportedError{Kind: "user", Entry: name, Reason: "username/password authentication is not supported"}
	}
	if u.AuthProvider != nil {
		return "", &UnsupportedError{Kind: "user", Entry: name, Reason: "auth-provider credentials are not supported: use a client certificate or a token"}
	}
	switch {
	case u.Token != "":
		return Token, nil
	case len(u.ClientCertificateData) > 0:
		return Certificate, nil
	}
	return None, nil
}

// RESTConfig builds a client configuration for one context from the in-memory data. For an uploaded kubeconfig it
// never reads files or the environment.
func (f *File) RESTConfig(context string) (*rest.Config, error) {
	if _, ok := f.raw.Contexts[context]; !ok {
		return nil, fmt.Errorf("context %q: %w", context, apperr.ErrNotFound)
	}
	cfg, err := clientcmd.NewNonInteractiveClientConfig(*f.raw, context, &clientcmd.ConfigOverrides{}, nil).ClientConfig()
	if err != nil {
		return nil, fmt.Errorf("building client config for context %q: %w", context, err)
	}
	if cfg.ExecProvider != nil { // only from a Local: Parse refuses them
		// The terminal belongs to Kubelook, so a plugin cannot ask questions there. Most open a browser instead.
		cfg.ExecProvider.StdinUnavailable = true
		cfg.ExecProvider.StdinUnavailableMessage = "it asks for input: log in with it in a terminal first"
	}
	return cfg, nil
}

// Revision returns the revision of a context; 0 when there is no such context.
func (f *File) Revision(context string) int {
	for _, c := range f.Contexts {
		if c.Context == context {
			return c.Revision
		}
	}
	return 0
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}
