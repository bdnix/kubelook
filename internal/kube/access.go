package kube

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	authv1 "k8s.io/api/authorization/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/session"
)

const (
	accessTTL = 60 * time.Second
	// MaxChecks is the most checks one request may carry.
	MaxChecks = 100
	// maxCachedChecks bounds the memory of the check cache; a full cache is emptied.
	maxCachedChecks = 20000
	// parallelChecks is how many questions are put to the cluster at the same time.
	parallelChecks = 10
)

// Check asks whether the user may do something.
type Check struct {
	Verb        string `json:"verb"`
	Group       string `json:"group"`
	Resource    string `json:"resource"`
	Subresource string `json:"subresource,omitempty"`
	Namespace   string `json:"namespace,omitempty"`
	Name        string `json:"name,omitempty"`
}

// Result is the answer to one Check.
type Result struct {
	Allowed bool   `json:"allowed"`
	Reason  string `json:"reason,omitempty"`
}

type cacheKey struct {
	hash, cluster string
	check         Check
}

type cacheVal struct {
	res Result
	at  time.Time
}

// Access answers permission questions for the UI. SelfSubjectRulesReview is a first pass that can
// only say yes; SelfSubjectAccessReview decides everything else. Mutations are never pre-checked
// by the server: the API server is the authority.
type Access struct {
	clients Clients
	clock   clock.Clock
	closers *session.Registry

	mu       sync.Mutex
	cache    map[cacheKey]cacheVal
	sessions map[string]bool
}

// NewAccess returns the access checker. closers may be nil.
func NewAccess(c Clients, clk clock.Clock, closers *session.Registry) *Access {
	return &Access{clients: c, clock: clk, closers: closers, cache: map[cacheKey]cacheVal{}, sessions: map[string]bool{}}
}

func (c Check) resourceName() string {
	if c.Subresource != "" {
		return c.Resource + "/" + c.Subresource
	}
	return c.Resource
}

func (a *Access) cached(k cacheKey) (Result, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	v, ok := a.cache[k]
	if !ok || a.clock.Now().Sub(v.at) >= accessTTL {
		delete(a.cache, k)
		return Result{}, false
	}
	return v.res, true
}

func (a *Access) store(k cacheKey, r Result) {
	a.mu.Lock()
	if len(a.cache) >= maxCachedChecks {
		clear(a.cache)
	}
	a.cache[k] = cacheVal{r, a.clock.Now()}
	first := !a.sessions[k.hash]
	a.sessions[k.hash] = true
	a.mu.Unlock()
	if first && a.closers != nil {
		a.closers.Register(k.hash, "access-cache", func() error { a.forget(k.hash); return nil })
	}
}

// Forget drops what is known about the session on a cluster: it was opened with another role.
func (a *Access) Forget(sess session.Session, clusterID string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for k := range a.cache {
		if k.hash == sess.Hash && k.cluster == clusterID {
			delete(a.cache, k)
		}
	}
}

func (a *Access) forget(hash string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.sessions, hash)
	for k := range a.cache {
		if k.hash == hash {
			delete(a.cache, k)
		}
	}
}

// everything is the broad question: a cluster administrator needs no other.
var everything = Check{Verb: "*", Group: "*", Resource: "*"}

// Can reports whether the session's user may do what the check describes, and why not.
func (a *Access) Can(ctx context.Context, sess session.Session, clusterID string, c Check) (bool, string, error) {
	r, err := a.CanAll(ctx, sess, clusterID, []Check{c})
	if err != nil {
		return false, "", err
	}
	return r[0].Allowed, r[0].Reason, nil
}

// CanAll answers the checks in order. It asks the cluster as little as it can: first whether the user may do everything,
// then once per namespace for the rules there, and only for what is still open one question each, several at a time.
func (a *Access) CanAll(ctx context.Context, sess session.Session, clusterID string, checks []Check) ([]Result, error) {
	if len(checks) > MaxChecks {
		return nil, fmt.Errorf("at most %d checks per request: %w", MaxChecks, apperr.ErrInvalid)
	}
	out := make([]Result, len(checks))
	var left []int
	all, _ := a.cached(cacheKey{sess.Hash, clusterID, everything})
	for i, c := range checks {
		if all.Allowed {
			out[i] = Result{Allowed: true}
			continue
		}
		r, ok := a.cached(cacheKey{sess.Hash, clusterID, c})
		if out[i] = r; !ok {
			left = append(left, i)
		}
	}
	if len(left) == 0 {
		return out, nil
	}
	typed, err := a.clients.Typed(ctx, sess, clusterID)
	if err != nil {
		return nil, err
	}
	q := &questions{a: a, typed: typed, sess: sess, cluster: clusterID}
	// One question is as cheap as the broad one.
	if len(left) > 1 {
		if all, err := q.ask(ctx, everything); err != nil {
			return nil, err
		} else if all.Allowed {
			for _, i := range left {
				out[i] = Result{Allowed: true}
			}
			return out, nil
		}
	}
	errs := make([]error, len(checks))
	turns := make(chan struct{}, parallelChecks)
	var wg sync.WaitGroup
	for _, i := range left {
		turns <- struct{}{}
		wg.Go(func() {
			defer func() { <-turns }()
			out[i], errs[i] = q.answer(ctx, checks[i])
		})
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}

// questions asks the cluster for one call of CanAll.
type questions struct {
	a       *Access
	typed   kubernetes.Interface
	sess    session.Session
	cluster string

	mu    sync.Mutex
	rules map[string]func() []authv1.ResourceRule // by namespace
}

// rulesIn returns the rules of a namespace, asked for once. None when the cluster does not say: that is not an error,
// because the access review decides.
func (q *questions) rulesIn(ctx context.Context, namespace string) []authv1.ResourceRule {
	q.mu.Lock()
	if q.rules == nil {
		q.rules = map[string]func() []authv1.ResourceRule{}
	}
	rules, ok := q.rules[namespace]
	if !ok {
		rules = sync.OnceValue(func() []authv1.ResourceRule {
			rev, err := q.typed.AuthorizationV1().SelfSubjectRulesReviews().Create(ctx,
				&authv1.SelfSubjectRulesReview{Spec: authv1.SelfSubjectRulesReviewSpec{Namespace: namespace}}, metav1.CreateOptions{})
			if err != nil {
				return nil
			}
			return rev.Status.ResourceRules
		})
		q.rules[namespace] = rules
	}
	q.mu.Unlock()
	return rules()
}

func (q *questions) answer(ctx context.Context, c Check) (Result, error) {
	if c.Namespace != "" && slices.ContainsFunc(q.rulesIn(ctx, c.Namespace), func(r authv1.ResourceRule) bool { return ruleAllows(r, c) }) {
		res := Result{Allowed: true}
		q.a.store(cacheKey{q.sess.Hash, q.cluster, c}, res)
		return res, nil
	}
	return q.ask(ctx, c)
}

// ask lets the cluster decide.
func (q *questions) ask(ctx context.Context, c Check) (Result, error) {
	k := cacheKey{q.sess.Hash, q.cluster, c}
	if r, ok := q.a.cached(k); ok {
		return r, nil
	}
	rev, err := q.typed.AuthorizationV1().SelfSubjectAccessReviews().Create(ctx, &authv1.SelfSubjectAccessReview{
		Spec: authv1.SelfSubjectAccessReviewSpec{ResourceAttributes: &authv1.ResourceAttributes{
			Namespace: c.Namespace, Verb: c.Verb, Group: c.Group, Resource: c.Resource, Subresource: c.Subresource, Name: c.Name,
		}},
	}, metav1.CreateOptions{})
	if err != nil {
		return Result{}, MapError(err)
	}
	res := Result{Allowed: rev.Status.Allowed}
	if !res.Allowed {
		res.Reason = fmt.Sprintf("missing permission: %s %s", c.Verb, c.resourceName())
	}
	q.a.store(k, res)
	return res, nil
}

// ruleAllows reports whether one RBAC rule grants the check.
func ruleAllows(rule authv1.ResourceRule, c Check) bool {
	if !matchesAny(rule.Verbs, c.Verb) || !matchesAny(rule.APIGroups, c.Group) {
		return false
	}
	ok := false
	for _, r := range rule.Resources {
		if resourceMatches(r, c) {
			ok = true
			break
		}
	}
	if !ok {
		return false
	}
	if len(rule.ResourceNames) > 0 {
		return c.Name != "" && slices.Contains(rule.ResourceNames, c.Name)
	}
	return true
}

func matchesAny(list []string, want string) bool {
	return slices.Contains(list, "*") || slices.Contains(list, want)
}

// resourceMatches follows Kubernetes' rule matching for "pods", "pods/exec", "*", "*/exec" and "pods/*".
func resourceMatches(rule string, c Check) bool {
	full := c.resourceName()
	switch {
	case rule == "*", rule == full:
		return true
	case c.Subresource != "" && rule == "*/"+c.Subresource:
		return true
	case c.Subresource != "" && strings.HasSuffix(rule, "/*") && strings.TrimSuffix(rule, "/*") == c.Resource:
		return true
	}
	return false
}
