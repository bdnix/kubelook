package cluster

import (
	"sync"
	"time"

	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/vault"
)

// downTTL is how long a Vault that could not be reached is not asked again, unless the user says so. A Vault behind a
// closed VPN costs the whole request timeout per attempt, and the cluster list waits for every Vault.
const downTTL = 15 * time.Second

type cacheKey struct{ hash, vaultID string }

type cacheEntry struct {
	clusters   []vault.Cluster // of the last answer
	status     string          // "" → not asked yet
	downUntil  time.Time
	unregister func()
}

// DiscoveryCache keeps, per session and Vault, what the Vault last said. It is asked once; after that only when the user
// wants it, or uses the cluster list again a while after the Vault could not be reached. An entry is dropped when the
// session ends.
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

// Get returns the clusters of the Vault's last answer, and its status: SourceOK, SourceUnreachable, SourceExpired when it
// refused the token, or "" when it has to be asked.
func (c *DiscoveryCache) Get(hash, vaultID string) (clusters []vault.Cluster, status string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e := c.m[cacheKey{hash, vaultID}]
	if e.status == SourceUnreachable && !c.clock.Now().Before(e.downUntil) {
		return e.clusters, ""
	}
	return e.clusters, e.status
}

// Put stores the Vault's answer.
func (c *DiscoveryCache) Put(hash, vaultID string, clusters []vault.Cluster) {
	c.update(cacheKey{hash, vaultID}, func(e *cacheEntry) { e.clusters, e.status = clusters, SourceOK })
}

// PutDown remembers that the Vault could not be reached. The last known clusters stay.
func (c *DiscoveryCache) PutDown(hash, vaultID string) {
	c.update(cacheKey{hash, vaultID}, func(e *cacheEntry) {
		e.status, e.downUntil = SourceUnreachable, c.clock.Now().Add(downTTL)
	})
}

// PutRefused remembers that the Vault does not accept the token any more. The last known clusters stay.
func (c *DiscoveryCache) PutRefused(hash, vaultID string) {
	c.update(cacheKey{hash, vaultID}, func(e *cacheEntry) { e.status = SourceExpired })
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
