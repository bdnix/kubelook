package cluster

import (
	"sync"
	"time"

	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/vault"
)

// discoveryTTL is how long a discovery result is reused (the spec's 60 s).
const discoveryTTL = 60 * time.Second

// downTTL is how long a Vault that could not be reached is not asked again. A Vault behind a closed VPN costs the
// whole request timeout per attempt, and the cluster list waits for every Vault.
const downTTL = 15 * time.Second

type cacheKey struct{ hash, vaultID string }

type cacheEntry struct {
	clusters   []vault.Cluster
	at         time.Time
	found      bool // clusters and at are of a successful discovery
	downUntil  time.Time
	unregister func()
}

// DiscoveryCache keeps, per session and Vault, the clusters Vault discovery last found. A result is fresh
// for 60 s and is kept after that as the "last known" answer for when Vault cannot be reached.
// An entry is dropped when the session ends.
type DiscoveryCache struct {
	clock    clock.Clock
	sessions *session.Registry

	mu sync.Mutex
	m  map[cacheKey]cacheEntry
}

// NewDiscoveryCache returns an empty cache. sessions (may be nil) is told to drop entries of ended sessions.
func NewDiscoveryCache(c clock.Clock, sessions *session.Registry) *DiscoveryCache {
	return &DiscoveryCache{clock: c, sessions: sessions, m: map[cacheKey]cacheEntry{}}
}

// Fresh returns the cached clusters when they are younger than 60 s.
func (c *DiscoveryCache) Fresh(hash, vaultID string) ([]vault.Cluster, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e := c.m[cacheKey{hash, vaultID}]
	if !e.found || c.clock.Now().Sub(e.at) >= discoveryTTL {
		return nil, false
	}
	return e.clusters, true
}

// Last returns the clusters of the last successful discovery, however old.
func (c *DiscoveryCache) Last(hash, vaultID string) ([]vault.Cluster, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e := c.m[cacheKey{hash, vaultID}]
	return e.clusters, e.found
}

// Down reports whether the Vault could not be reached a moment ago.
func (c *DiscoveryCache) Down(hash, vaultID string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.clock.Now().Before(c.m[cacheKey{hash, vaultID}].downUntil)
}

// Put stores a discovery result.
func (c *DiscoveryCache) Put(hash, vaultID string, clusters []vault.Cluster) {
	c.update(cacheKey{hash, vaultID}, func(e *cacheEntry) {
		e.clusters, e.at, e.found, e.downUntil = clusters, c.clock.Now(), true, time.Time{}
	})
}

// PutDown remembers that the Vault could not be reached. The last known clusters stay.
func (c *DiscoveryCache) PutDown(hash, vaultID string) {
	c.update(cacheKey{hash, vaultID}, func(e *cacheEntry) { e.downUntil = c.clock.Now().Add(downTTL) })
}

func (c *DiscoveryCache) update(k cacheKey, change func(*cacheEntry)) {
	c.mu.Lock()
	e, had := c.m[k]
	change(&e)
	c.m[k] = e
	c.mu.Unlock()
	if had || c.sessions == nil {
		return
	}
	// Registered outside the lock: for an already ended session the closer runs at once and takes the lock.
	unregister := c.sessions.Register(k.hash, "discovery-cache "+k.vaultID, func() error { c.drop(k); return nil })
	c.mu.Lock()
	if e, ok := c.m[k]; ok {
		e.unregister = unregister
		c.m[k] = e
	}
	c.mu.Unlock()
}

// Invalidate forgets the entry, including the last known clusters.
func (c *DiscoveryCache) Invalidate(hash, vaultID string) {
	k := cacheKey{hash, vaultID}
	c.mu.Lock()
	e, ok := c.m[k]
	delete(c.m, k)
	c.mu.Unlock()
	if ok && e.unregister != nil {
		e.unregister()
	}
}

func (c *DiscoveryCache) drop(k cacheKey) {
	c.mu.Lock()
	delete(c.m, k)
	c.mu.Unlock()
}

// Len returns the number of entries.
func (c *DiscoveryCache) Len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.m)
}
