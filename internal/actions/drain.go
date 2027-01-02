package actions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"sort"
	"sync"
	"time"

	corev1 "k8s.io/api/core/v1"
	policyv1 "k8s.io/api/policy/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/fields"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/validation"
	"k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/kubernetes"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/kube"
	"github.com/bdnix/kubelook/internal/runs"
	"github.com/bdnix/kubelook/internal/session"
)

// evictionRetry is how long to wait before asking again after a PodDisruptionBudget refused an eviction.
const evictionRetry = 5 * time.Second

const mirrorPodAnnotation = "kubernetes.io/config.mirror"

// podFilter says whether a drain evicts the pod and, if not, why. It follows `kubectl drain
// --ignore-daemonsets --delete-emptydir-data`: pods with emptyDir volumes are evicted too.
func podFilter(p *corev1.Pod) (evict bool, reason string) {
	for _, o := range p.OwnerReferences {
		if o.Kind == "DaemonSet" {
			return false, "managed by a DaemonSet"
		}
	}
	if _, ok := p.Annotations[mirrorPodAnnotation]; ok {
		return false, "a mirror pod of a static pod"
	}
	if p.Status.Phase == corev1.PodSucceeded || p.Status.Phase == corev1.PodFailed {
		return false, "already finished"
	}
	return true, ""
}

// Drainer drains nodes with the user's own credentials. It is built on the typed client and the clock
// only; nothing from kubectl is used.
type Drainer struct{ d Deps }

// NewDrainer returns a Drainer.
func NewDrainer(d Deps) *Drainer { return &Drainer{d: d} }

// Drain cordons the node, evicts its pods and waits until each is gone. An eviction that a
// PodDisruptionBudget refuses is retried every five seconds until the context ends. The drain is audited as
// one action; report receives "Evicted n of m pods".
func (dr *Drainer) Drain(ctx context.Context, sess session.Session, clusterID, node string, report func(runs.Progress)) error {
	typed, err := dr.d.Clients.Typed(ctx, sess, clusterID)
	if err != nil {
		return err
	}
	if _, err := typed.CoreV1().Nodes().Get(ctx, node, metav1.GetOptions{}); err != nil {
		return kube.MapError(err)
	}
	p, err := dr.d.Audit.Begin(ctx, audit.Event{Cluster: clusterID, Verb: audit.VerbDrain, ResourceKind: "nodes", ResourceName: node})
	if err != nil {
		return apperr.ErrNotRecorded
	}
	err = dr.drain(ctx, typed, node, report)
	p.Done(context.WithoutCancel(ctx), err)
	return err
}

func (dr *Drainer) drain(ctx context.Context, typed kubernetes.Interface, node string, report func(runs.Progress)) error {
	if _, err := typed.CoreV1().Nodes().Patch(ctx, node, types.MergePatchType, []byte(`{"spec":{"unschedulable":true}}`), metav1.PatchOptions{FieldManager: kube.FieldManager}); err != nil {
		return kube.MapError(err)
	}
	victims, rv, err := evictable(ctx, typed, node)
	if err != nil {
		return err
	}
	if len(victims) == 0 {
		report(runs.Progress{Text: "No pods to evict"})
		return nil
	}
	ctx, cancel := context.WithCancelCause(ctx)
	var wg sync.WaitGroup
	defer wg.Wait()
	defer cancel(nil) // first, so that the evictions end when the watch fails
	evict := func() {
		for i := range victims {
			pod := &victims[i]
			wg.Go(func() {
				if err := dr.evict(ctx, typed, pod); err != nil {
					cancel(err)
				}
			})
		}
	}
	if err := waitGone(ctx, typed, node, victims, rv, evict, report); err != nil {
		if cause := context.Cause(ctx); cause != nil && !errors.Is(cause, context.Canceled) {
			return cause // what an eviction failed with
		}
		return err
	}
	return nil
}

func onNode(node string) string { return fields.OneTermEqualSelector("spec.nodeName", node).String() }

// evictable lists the pods a drain of the node evicts, sorted by namespace and name, and the version of the list.
func evictable(ctx context.Context, typed kubernetes.Interface, node string) (out []corev1.Pod, rv string, err error) {
	list, err := typed.CoreV1().Pods("").List(ctx, metav1.ListOptions{FieldSelector: onNode(node)})
	if err != nil {
		return nil, "", kube.MapError(err)
	}
	for i := range list.Items {
		p := &list.Items[i]
		if p.Spec.NodeName != node {
			continue
		}
		if ok, _ := podFilter(p); ok {
			out = append(out, *p)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Namespace != out[j].Namespace {
			return out[i].Namespace < out[j].Namespace
		}
		return out[i].Name < out[j].Name
	})
	return out, list.ResourceVersion, nil
}

func (dr *Drainer) evict(ctx context.Context, typed kubernetes.Interface, pod *corev1.Pod) error {
	for {
		err := typed.CoreV1().Pods(pod.Namespace).EvictV1(ctx, &policyv1.Eviction{ObjectMeta: metav1.ObjectMeta{Name: pod.Name, Namespace: pod.Namespace}})
		switch {
		case err == nil, apierrors.IsNotFound(err):
			return nil
		case apierrors.HasStatusCause(err, corev1.NamespaceTerminatingCause):
			return nil // refused, but the pod is deleted with its namespace: the caller waits until it is gone
		case !apierrors.IsTooManyRequests(err):
			return kube.MapError(err)
		}
		// a PodDisruptionBudget refuses for now: ask again later
		t := dr.d.Clock.NewTimer(evictionRetry)
		select {
		case <-ctx.Done():
			t.Stop()
			return ctx.Err()
		case <-t.C():
		}
	}
}

// waitGone calls begin once it hears of the node's pods, and returns when every one of the victims is deleted. One watch of the node's pods, from the version they were listed
// at, tells of all of them. A pod is known by its UID: one with the same name in its place is another. When the watch ends
// early the pods are listed again.
func waitGone(ctx context.Context, typed kubernetes.Interface, node string, victims []corev1.Pod, rv string, begin func(), report func(runs.Progress)) error {
	total := len(victims)
	left := make(map[types.UID]bool, total)
	for _, p := range victims {
		left[p.UID] = true
	}
	tell := func() {
		done := total - len(left)
		report(runs.Progress{Done: done, Total: total, Text: fmt.Sprintf("Evicted %d of %d pods", done, total)})
	}
	tell()
	for len(left) > 0 {
		w, err := typed.CoreV1().Pods("").Watch(ctx, metav1.ListOptions{FieldSelector: onNode(node), ResourceVersion: rv})
		switch {
		case apierrors.IsGone(err) || apierrors.IsResourceExpired(err): // too much happened since: list again below
		case err != nil:
			return kube.MapError(err)
		default:
			if begin != nil {
				begin()
				begin = nil
			}
			hearDeleted(ctx, w, left, tell)
			w.Stop()
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if len(left) == 0 {
			return nil
		}
		list, err := typed.CoreV1().Pods("").List(ctx, metav1.ListOptions{FieldSelector: onNode(node)})
		if err != nil {
			return kube.MapError(err)
		}
		rv = list.ResourceVersion
		there := map[types.UID]bool{}
		for i := range list.Items {
			there[list.Items[i].UID] = true
		}
		before := len(left)
		maps.DeleteFunc(left, func(uid types.UID, _ bool) bool { return !there[uid] })
		if len(left) != before {
			tell()
		}
	}
	return nil
}

// hearDeleted takes the pods that are deleted out of left, until none is left or the watch ends.
func hearDeleted(ctx context.Context, w watch.Interface, left map[types.UID]bool, tell func()) {
	for {
		var ev watch.Event
		select {
		case <-ctx.Done():
			return
		case e, ok := <-w.ResultChan():
			if !ok || e.Type == watch.Error {
				return
			}
			ev = e
		}
		p, ok := ev.Object.(*corev1.Pod)
		if !ok || ev.Type != watch.Deleted || !left[p.UID] {
			continue
		}
		delete(left, p.UID)
		tell()
		if len(left) == 0 {
			return
		}
	}
}

type drainParams struct {
	Node string `json:"node"`
}

type drainHandler struct {
	d  Deps
	dr *Drainer
}

// NewDrainHandler returns the handler of runs of type "drain": params {"node": name}.
func NewDrainHandler(d Deps) runs.Handler { return &drainHandler{d: d, dr: NewDrainer(d)} }

func (h *drainHandler) Type() string { return "drain" }

func decodeDrain(r *runs.Run) (drainParams, error) {
	var p drainParams
	if err := json.Unmarshal(r.Params, &p); err != nil || len(validation.IsDNS1123Subdomain(p.Node)) > 0 {
		return p, fmt.Errorf("a drain needs the name of a node: %w", apperr.ErrInvalid)
	}
	return p, nil
}

// Check implements runs.Handler.
func (h *drainHandler) Check(ctx context.Context, r *runs.Run) error {
	if _, err := decodeDrain(r); err != nil {
		return err
	}
	_, err := h.d.Clients.Discovery(ctx, r.Session, r.Cluster)
	return err
}

func (h *drainHandler) Run(ctx context.Context, r *runs.Run, report func(runs.Progress)) error {
	p, err := decodeDrain(r)
	if err != nil {
		return err
	}
	return h.dr.Drain(ctx, r.Session, r.Cluster, p.Node, report)
}
