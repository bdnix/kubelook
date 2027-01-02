package cluster

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"k8s.io/client-go/rest"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/crypto"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/vault"
	"github.com/bdnix/kubelook/internal/version"
)

// StateOpen is the state of a cluster whose credentials are in use.
const StateOpen = "open"

// Errors of opening a cluster. Each carries the text the user sees.
var (
	errNoAPIConfig = &apperr.APIError{Status: http.StatusUnprocessableEntity, Code: "unprocessable",
		Message: "This cluster's Vault mount has no API server address or CA configured, so Kubelook can't open it."}
	errVaultDown = &apperr.APIError{Status: http.StatusServiceUnavailable, Code: "vault_unreachable",
		Message: "Vault is unreachable, so this cluster can't be opened right now"}
	errVaultTokenGone = &apperr.APIError{Status: http.StatusUnauthorized, Code: "unauthenticated",
		Message: "Vault no longer accepts your token. Paste a new Vault token in Settings to reconnect this cluster."}
)

// OpenState is what opening or inspecting a cluster reports.
type OpenState struct {
	State               string     `json:"state"`
	Server              string     `json:"server,omitempty"`
	Role                string     `json:"role,omitempty"`
	CredentialExpiresAt *time.Time `json:"credentialExpiresAt,omitempty"`
}

// OpenerDeps are the dependencies of Opener.
type OpenerDeps struct {
	Registry    *Registry
	Credentials *Credentials
	Sessions    *store.Sessions
	Sealer      *crypto.Sealer
	Vaults      *vault.Directory
	Clock       clock.Clock
	Config      *config.Config
	Audit       *audit.Recorder
	Closers     *session.Registry
	Log         *slog.Logger
	// BlockLocal refuses loopback, link-local and unspecified addresses as the server of a cluster in the kubeconfigs
	// of users and of the clusters of Vaults the operator did not choose (egress.blockLocalAddresses).
	BlockLocal bool
}

// source is where the credentials of a cluster come from.
type source interface {
	// open establishes the cluster and returns its first state.
	open(ctx context.Context, sess session.Session, ref Ref, role string) (*entry, error)
	// token returns a valid bearer token ("" when the cluster authenticates some other way).
	token(ctx context.Context, e *entry) (string, error)
	// restConfig returns the connection settings, without the token.
	restConfig(e *entry) (*rest.Config, error)
	// refused hears that the cluster did not accept the token, and reports whether the next one is another.
	refused(ctx context.Context, e *entry, token string) bool
}

// entry is one open cluster of one session on this replica. Fields are guarded by Opener.mu.
type entry struct {
	sess    session.Session
	ref     Ref
	src     source
	state   string
	role    string
	server  string
	expires time.Time
	vcred   vaultClusterCred // vault
	guarded bool             // vault: the server address goes through the egress guard
	// remintPausedUntil: while Vault is unreachable, no re-mint is tried before this time (vault)
	remintPausedUntil time.Time
	kube              *kubeState // kubeconfig
}

// Opener turns a cluster ID into working Kubernetes credentials.
type Opener struct {
	d      OpenerDeps
	vault  source
	kube   source
	mu     sync.Mutex
	open   map[string]*entry
	flight flights
	// roleChanged hears that an open cluster was opened with another role
	roleChanged func(sess session.Session, clusterID string)
	// reconnected hears that an open cluster has another server or other credentials, or is gone
	reconnected func(sess session.Session, clusterID string)
	following   sync.Mutex // one FollowKubeconfigs at a time
}

// NewOpener returns the opener.
func NewOpener(d OpenerDeps) *Opener {
	o := &Opener{d: d, open: map[string]*entry{}}
	o.vault = &vaultSource{o: o}
	o.kube = &kubeSource{o: o}
	return o
}

// OnRoleChange sets what to do when a session opens an open cluster with another role: what was read with the old one
// must go. It is called before the server starts.
func (o *Opener) OnRoleChange(f func(sess session.Session, clusterID string)) { o.roleChanged = f }

// OnReconnect sets what to do when the kubeconfig of an open cluster changed on this machine: clients of the old
// connection, and what was read with them, must go. It is called before the server starts.
func (o *Opener) OnReconnect(f func(sess session.Session, clusterID string)) { o.reconnected = f }

func entryKey(hash, id string) string { return hash + "\x00" + id }

func (o *Opener) sourceFor(ref Ref) source {
	if ref.Source == SourceVault {
		return o.vault
	}
	return o.kube
}

// snapshot describes e. Callers hold o.mu.
func (o *Opener) snapshot(e *entry) OpenState {
	st := OpenState{State: e.state, Server: e.server, Role: e.role}
	if !e.expires.IsZero() {
		exp := e.expires
		st.CredentialExpiresAt = &exp
	}
	return st
}

// Open opens the cluster for the session. role matters for Vault clusters only: it is the
// user's choice from now on, in every session; empty means the chosen role or the cluster's default.
func (o *Opener) Open(ctx context.Context, sess session.Session, clusterID, role string) (OpenState, error) {
	key := entryKey(sess.Hash, clusterID)
	// A page opens a cluster with several requests at once, and they share one credential. Whoever came first may leave
	// before the others.
	err := o.flight.do("open\x00"+key+"\x00"+role, func() error { return o.openOnce(context.WithoutCancel(ctx), sess, clusterID, role) })
	if err != nil {
		return OpenState{}, err
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	e, ok := o.open[key]
	if !ok {
		return OpenState{}, apperr.ErrClusterUnavailable // the session ended meanwhile
	}
	return o.snapshot(e), nil
}

func (o *Opener) openOnce(ctx context.Context, sess session.Session, clusterID, role string) error {
	ref, err := o.d.Registry.Resolve(ctx, sess, clusterID)
	if err != nil {
		return err
	}
	src := o.sourceFor(ref)
	e, err := src.open(ctx, sess, ref, role)
	if err != nil {
		return err
	}
	e.src, e.sess, e.ref, e.state = src, sess, ref, StateOpen

	key := entryKey(sess.Hash, clusterID)
	o.mu.Lock()
	prev, existed := o.open[key]
	o.open[key] = e
	o.mu.Unlock()
	if !existed {
		// The closer drops the in-memory state when the session ends or the credential is removed.
		o.d.Closers.Register(sess.Hash, clusterID, func() error { o.drop(key); return nil })
	}
	if existed && prev.kube != nil && e.kube != nil && prev.kube.revision != e.kube.revision && o.reconnected != nil {
		o.reconnected(sess, clusterID)
	}
	if existed && prev.role != e.role && o.roleChanged != nil {
		o.roleChanged(sess, clusterID)
	}
	return nil
}

// FollowKubeconfigs brings the open clusters in line with the kubeconfigs on this machine: one whose server or
// credentials changed is opened again, and one that is gone is closed. It is called before a cluster is used or the
// clusters are listed, and looks at the files then; nothing watches them in between. A server has no such files.
func (o *Opener) FollowKubeconfigs(ctx context.Context) {
	local := o.d.Credentials.d.Local
	if local == nil {
		return
	}
	o.following.Lock()
	defer o.following.Unlock()
	now := map[string]int{}
	for _, f := range local.Files() {
		for _, c := range f.Contexts {
			now[c.ID] = c.Revision
		}
	}
	o.mu.Lock()
	var stale []*entry
	for _, e := range o.open {
		if e.kube != nil && e.kube.revision != now[e.ref.ID] {
			stale = append(stale, e)
		}
	}
	o.mu.Unlock()
	for _, e := range stale {
		id := e.ref.ID
		if now[id] != 0 {
			_, err := o.Open(ctx, e.sess, id, "")
			if err == nil {
				continue
			}
			o.d.Log.WarnContext(ctx, "opening a cluster whose kubeconfig changed", "cluster", id, "error", err.Error())
		}
		// The next request opens it again, if it can be, or hears why not.
		if err := o.d.Closers.CloseMatching(e.sess.Hash, func(name string) bool { return name == id }); err != nil {
			o.d.Log.WarnContext(ctx, "closing a cluster whose kubeconfig changed", "cluster", id, "error", err.Error())
		}
		if o.reconnected != nil {
			o.reconnected(e.sess, id)
		}
	}
}

func (o *Opener) drop(key string) {
	o.mu.Lock()
	delete(o.open, key)
	o.mu.Unlock()
}

// lookup returns the open entry; ok is false when this replica has none.
func (o *Opener) lookup(hash, id string) (*entry, bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	e, ok := o.open[entryKey(hash, id)]
	return e, ok
}

// ensure returns the open entry, opening the cluster with the remembered role when needed.
func (o *Opener) ensure(ctx context.Context, sess session.Session, id string) (*entry, error) {
	if e, ok := o.lookup(sess.Hash, id); ok && o.stateOf(e) == StateOpen {
		return e, nil
	}
	if _, err := o.Open(ctx, sess, id, ""); err != nil {
		return nil, err
	}
	e, ok := o.lookup(sess.Hash, id)
	if !ok {
		return nil, apperr.ErrClusterUnavailable
	}
	return e, nil
}

func (o *Opener) stateOf(e *entry) string {
	o.mu.Lock()
	defer o.mu.Unlock()
	return e.state
}

// Token returns a valid bearer token for the cluster, re-minting or refreshing it first when it is
// about to expire. Concurrent callers share one upstream call.
func (o *Opener) Token(ctx context.Context, sessHash, clusterID string) (string, error) {
	e, ok := o.lookup(sessHash, clusterID)
	if !ok {
		row, err := o.d.Sessions.Get(ctx, sessHash)
		if err != nil {
			return "", apperr.ErrClusterUnavailable
		}
		sess := session.Session{Hash: sessHash, UserID: row.UserID, CSRFToken: row.CSRFToken, CreatedAt: row.CreatedAt, ExpiresAt: row.ExpiresAt}
		if e, err = o.ensure(ctx, sess, clusterID); err != nil {
			return "", err
		}
	}
	return e.src.token(ctx, e)
}

// RESTConfig returns client settings for the cluster; the bearer token is attached per request.
func (o *Opener) RESTConfig(ctx context.Context, sess session.Session, clusterID string) (*rest.Config, error) {
	e, err := o.ensure(ctx, sess, clusterID)
	if err != nil {
		return nil, err
	}
	cfg, err := e.src.restConfig(e)
	if err != nil {
		return nil, err
	}
	cfg.QPS, cfg.Burst, cfg.Timeout = 50, 100, 0
	cfg.UserAgent = "kubelook/" + version.Version
	hash := sess.Hash
	cfg.Wrap(func(rt http.RoundTripper) http.RoundTripper {
		return roundTripperFunc(func(req *http.Request) (*http.Response, error) {
			tok, err := o.Token(req.Context(), hash, clusterID)
			if err != nil {
				return nil, err
			}
			if tok == "" {
				return rt.RoundTrip(req)
			}
			resp, err := rt.RoundTrip(withToken(req, tok))
			if err != nil || resp.StatusCode != http.StatusUnauthorized || !o.refused(req.Context(), hash, clusterID, tok) ||
				(req.Body != nil && req.Body != http.NoBody) { // a body can be sent once
				return resp, err
			}
			if tok, err = o.Token(req.Context(), hash, clusterID); err != nil {
				return resp, nil //nolint:nilerr // the cluster's own answer says what is wrong
			}
			_ = resp.Body.Close()
			return rt.RoundTrip(withToken(req, tok))
		})
	})
	return cfg, nil
}

func withToken(req *http.Request, token string) *http.Request {
	r := req.Clone(req.Context())
	r.Header.Set("Authorization", "Bearer "+token)
	return r
}

// refused hears that the cluster did not accept a token: it may end before its time, with the service account or with
// the Vault token it came from. It reports whether the next one is another.
func (o *Opener) refused(ctx context.Context, hash, clusterID, token string) bool {
	e, ok := o.lookup(hash, clusterID)
	return ok && e.src.refused(ctx, e, token)
}

type roundTripperFunc func(*http.Request) (*http.Response, error)

func (f roundTripperFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// State reports the state of the cluster for the session.
func (o *Opener) State(ctx context.Context, sess session.Session, clusterID string) OpenState {
	if e, ok := o.lookup(sess.Hash, clusterID); ok {
		o.mu.Lock()
		defer o.mu.Unlock()
		return o.snapshot(e)
	}
	if _, err := o.d.Sessions.GetCredential(ctx, sess.Hash, kindClusterCred, clusterID); err == nil {
		return OpenState{State: StateOpen}
	}
	return OpenState{State: StateClosed}
}

// StateOf is State reduced to the state name, for the cluster list.
func (o *Opener) StateOf(ctx context.Context, sess session.Session, clusterID string) string {
	return o.State(ctx, sess, clusterID).State
}

func (o *Opener) setDisconnected(e *entry) {
	o.mu.Lock()
	e.state = StateDisconnected
	o.mu.Unlock()
}

// flights is a minimal singleflight: callers with the same key share one call.
type flights struct {
	mu    sync.Mutex
	calls map[string]*call
}

type call struct {
	done chan struct{}
	err  error
}

func (f *flights) do(key string, fn func() error) error {
	f.mu.Lock()
	if f.calls == nil {
		f.calls = map[string]*call{}
	}
	if c, ok := f.calls[key]; ok {
		f.mu.Unlock()
		<-c.done
		return c.err
	}
	c := &call{done: make(chan struct{})}
	f.calls[key] = c
	f.mu.Unlock()

	c.err = fn()
	f.mu.Lock()
	delete(f.calls, key)
	f.mu.Unlock()
	close(c.done)
	return c.err
}

func (o *Opener) auditIssued(ctx context.Context, id, vaultAddress, mountPath, role, lease string) {
	err := o.d.Audit.Record(ctx, audit.Event{
		Cluster: id, Verb: audit.VerbVaultCredentialIssued, Outcome: "success",
		Details: map[string]any{"vault": vaultAddress, "path": mountPath, "leaseId": lease, "role": role},
	})
	if err != nil {
		o.d.Log.Warn("recording credential issue", "error", err.Error())
	}
}

func (o *Opener) sealSession(sess session.Session, plaintext []byte) (string, error) {
	sealed, err := o.d.Sealer.Seal(plaintext, crypto.AAD(crypto.PurposeSessionCredential, sess.Hash))
	if err != nil {
		return "", fmt.Errorf("sealing cluster credential: %w", err)
	}
	return sealed, nil
}
