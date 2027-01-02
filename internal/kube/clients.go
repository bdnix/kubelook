// Package kube talks to Kubernetes clusters with the credentials of one signed-in user: client
// factories, discovery, generic reads and permission checks. Nothing here is shared between users.
package kube

import (
	"context"
	"fmt"
	"net/http"
	"sync"
	"time"

	"k8s.io/client-go/discovery"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"

	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/session"
)

// partialTTL is how long a discovery result with a hole in it is reused: an aggregated API that did not answer may come
// back. A whole one is kept until Invalidate.
const partialTTL = 60 * time.Second

// Clients gives access to one cluster with one session's credentials.
type Clients interface {
	Dynamic(ctx context.Context, sess session.Session, clusterID string) (dynamic.Interface, error)
	Typed(ctx context.Context, sess session.Session, clusterID string) (kubernetes.Interface, error)
	Discovery(ctx context.Context, sess session.Session, clusterID string) (*Discovery, error)
	REST(ctx context.Context, sess session.Session, clusterID string) (*rest.Config, error)
}

// Invalidator is implemented by Clients that cache discovery.
type Invalidator interface {
	// Invalidate forces the next Discovery call to ask the cluster again (after a CRD changed).
	Invalidate(sess session.Session, clusterID string)
	// Reset drops the clients: the next call builds them from the connection settings of then.
	Reset(sess session.Session, clusterID string)
}

// ConfigSource provides REST configurations; the cluster opener implements it.
type ConfigSource interface {
	RESTConfig(ctx context.Context, sess session.Session, clusterID string) (*rest.Config, error)
}

// Built is what a REST configuration turns into.
type Built struct {
	Dynamic   dynamic.Interface
	Typed     kubernetes.Interface
	Discovery discovery.DiscoveryInterface
}

// Deps are the dependencies of the client factory.
type Deps struct {
	Config  ConfigSource
	Clock   clock.Clock
	Closers *session.Registry
	Build   func(*rest.Config) (Built, error) // nil → real client-go clients
	Observe Observer                          // nil → requests are not observed
	// WrapTransport wraps the transport of every cluster\'s client (tracing); nil → none. It runs inside Observe.
	WrapTransport func(http.RoundTripper) http.RoundTripper
	// BeforeUse is called each time a cluster is used (kubelook local: its kubeconfig may have changed); nil → nothing.
	BeforeUse func(ctx context.Context)
	// Explain tells the user why a cluster cannot be reached (kubelook local). A server keeps that in its log.
	Explain bool
}

type cached struct {
	cfg    *rest.Config
	built  Built
	disco  *Discovery
	discAt time.Time
	// discovering lets one caller ask the cluster what it serves, and stale counts the times the answer became old
	discovering sync.Mutex
	stale       int
}

type factory struct {
	d  Deps
	mu sync.Mutex
	m  map[string]*cached
	// drops counts the dropped clients, so that one built from settings read before a drop is not kept
	drops int
	// closing has the keys whose closer is registered with the session; it outlives a Reset
	closing map[string]bool
}

// NewClients returns the client factory.
func NewClients(d Deps) Clients {
	if d.Build == nil {
		d.Build = buildReal
	}
	return &factory{d: d, m: map[string]*cached{}, closing: map[string]bool{}}
}

func buildReal(cfg *rest.Config) (Built, error) {
	dyn, err := dynamic.NewForConfig(cfg)
	if err != nil {
		return Built{}, fmt.Errorf("building dynamic client: %w", err)
	}
	typed, err := kubernetes.NewForConfig(cfg)
	if err != nil {
		return Built{}, fmt.Errorf("building typed client: %w", err)
	}
	disc, err := discovery.NewDiscoveryClientForConfig(cfg)
	if err != nil {
		return Built{}, fmt.Errorf("building discovery client: %w", err)
	}
	return Built{Dynamic: dyn, Typed: typed, Discovery: disc}, nil
}

func key(sess session.Session, id string) string { return sess.Hash + "\x00" + id }

func (f *factory) get(ctx context.Context, sess session.Session, id string) (*cached, error) {
	if f.d.BeforeUse != nil {
		f.d.BeforeUse(ctx)
	}
	k := key(sess, id)
	for {
		f.mu.Lock()
		c, ok := f.m[k]
		drops := f.drops
		f.mu.Unlock()
		if ok {
			return c, nil
		}
		c, err := f.build(ctx, sess, id)
		if err != nil {
			return nil, err
		}
		f.mu.Lock()
		if other, ok := f.m[k]; ok {
			f.mu.Unlock()
			return other, nil // another caller built it first
		}
		if f.drops != drops {
			f.mu.Unlock()
			continue // the settings may have changed since they were read
		}
		f.m[k] = c
		register := f.d.Closers != nil && !f.closing[k]
		if register {
			f.closing[k] = true
		}
		f.mu.Unlock()
		if register {
			// Registered outside the lock: for an ended session the closer runs at once and takes it.
			f.d.Closers.Register(sess.Hash, id, func() error { f.close(k); return nil })
		}
		return c, nil
	}
}

func (f *factory) build(ctx context.Context, sess session.Session, id string) (*cached, error) {
	cfg, err := f.d.Config.RESTConfig(ctx, sess, id)
	if err != nil {
		return nil, err
	}
	if f.d.WrapTransport != nil || f.d.Observe != nil {
		cfg = rest.CopyConfig(cfg)
		if f.d.WrapTransport != nil {
			cfg.Wrap(f.d.WrapTransport)
		}
		if f.d.Observe != nil {
			observeConfig(cfg, f.d.Clock, f.d.Observe)
		}
	}
	built, err := f.d.Build(cfg)
	if err != nil {
		return nil, err
	}
	return &cached{cfg: cfg, built: built}, nil
}

func (f *factory) close(k string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.closing, k)
	f.drop(k)
}

// drop forgets the clients. Callers hold f.mu.
func (f *factory) drop(k string) {
	delete(f.m, k)
	f.drops++
}

// Len returns the number of cached clients (for tests and metrics).
func (f *factory) Len() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.m)
}

func (f *factory) Dynamic(ctx context.Context, sess session.Session, id string) (dynamic.Interface, error) {
	c, err := f.get(ctx, sess, id)
	if err != nil {
		return nil, err
	}
	return c.built.Dynamic, nil
}

func (f *factory) Typed(ctx context.Context, sess session.Session, id string) (kubernetes.Interface, error) {
	c, err := f.get(ctx, sess, id)
	if err != nil {
		return nil, err
	}
	return c.built.Typed, nil
}

func (f *factory) REST(ctx context.Context, sess session.Session, id string) (*rest.Config, error) {
	c, err := f.get(ctx, sess, id)
	if err != nil {
		return nil, err
	}
	return rest.CopyConfig(c.cfg), nil
}

func (f *factory) Discovery(ctx context.Context, sess session.Session, id string) (*Discovery, error) {
	c, err := f.get(ctx, sess, id)
	if err != nil {
		return nil, err
	}
	if d, _ := f.known(c); d != nil {
		return d, nil
	}
	c.discovering.Lock()
	defer c.discovering.Unlock()
	d, stale := f.known(c)
	if d != nil {
		return d, nil // another caller has just asked
	}
	if d, err = BuildDiscovery(c.built.Discovery); err != nil {
		return nil, unreachable(err, f.d.Explain)
	}
	f.mu.Lock()
	if c.stale == stale { // else it changed while the cluster answered: the next caller asks again
		c.disco, c.discAt = d, f.d.Clock.Now()
	}
	f.mu.Unlock()
	return d, nil
}

// Reset implements Invalidator.
func (f *factory) Reset(sess session.Session, id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.drop(key(sess, id))
}

// Invalidate implements Invalidator.
func (f *factory) Invalidate(sess session.Session, id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if c, ok := f.m[key(sess, id)]; ok {
		c.disco = nil
		c.stale++
	}
}

// known returns what the cluster is known to serve, nil when it has to be asked.
func (f *factory) known(c *cached) (d *Discovery, stale int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if c.disco != nil && c.disco.Partial && f.d.Clock.Now().Sub(c.discAt) >= partialTTL {
		c.disco = nil
	}
	return c.disco, c.stale
}

// renewAfter is the age from which Renew drops what the cluster is known to serve: the requests of a page that is being
// loaded share one answer.
const renewAfter = 10 * time.Second

// Renewer is implemented by Clients that keep what a cluster serves.
type Renewer interface {
	// Renew makes the next Discovery call ask the cluster again, unless it was asked just now.
	Renew(sess session.Session, clusterID string)
}

// Renew implements Renewer.
func (f *factory) Renew(sess session.Session, id string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if c, ok := f.m[key(sess, id)]; ok && f.d.Clock.Now().Sub(c.discAt) >= renewAfter {
		c.disco = nil
	}
}
