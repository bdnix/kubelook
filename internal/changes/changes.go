// Package changes tells the browser that something in the cluster changed which it cannot watch as a list: the Helm
// releases, whose Secrets never leave the server, and what the cluster's API serves. It says only that there is a change;
// the browser then reads what it shows again. Only the metadata of the objects is watched.
package changes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	k8swatch "k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/metadata"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/cache"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/kube"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/ws"
)

// What a browser can ask to hear about.
const (
	// Helm is the releases: Helm keeps each revision in a Secret.
	Helm = "helm"
	// API is what the cluster serves: custom kinds and aggregated APIs come and go.
	API = "api"
)

// settle is how long a change waits for others: an upgrade writes several Secrets, and a new kind is served a moment
// after its definition is there.
var settle = map[string]time.Duration{Helm: 250 * time.Millisecond, API: time.Second}

type source struct {
	gvr    schema.GroupVersionResource
	labels string
}

var sources = map[string][]source{
	Helm: {{gvr: schema.GroupVersionResource{Version: "v1", Resource: "secrets"}, labels: "owner=helm"}},
	API: {
		{gvr: schema.GroupVersionResource{Group: "apiextensions.k8s.io", Version: "v1", Resource: "customresourcedefinitions"}},
		{gvr: schema.GroupVersionResource{Group: "apiregistration.k8s.io", Version: "v1", Resource: "apiservices"}},
	},
}

// Guard says whether the server refuses new work (the memory guard).
type Guard interface{ Busy() bool }

// Refusals counts the requests refused because the server was busy.
type Refusals interface{ Refused(kind string) }

// Sink is where a channel sends frames; *ws.Conn implements it.
type Sink interface {
	Send(ch int, typ string, d any) error
	CloseChannel(ch int, reason string)
}

// Deps are the dependencies of the channel.
type Deps struct {
	Clients  kube.Clients
	Clock    clock.Clock
	Guard    Guard    // nil → never refuses
	Refusals Refusals // nil → refusals are not counted
	// Build makes the client that reads metadata; nil → the real one.
	Build func(*rest.Config) (metadata.Interface, error)
}

type openRequest struct {
	Cluster string `json:"cluster"`
	What    string `json:"what"`
}

// NewFactory returns the "changes.open" factory for the WebSocket mux.
func NewFactory(d Deps) ws.Factory {
	return func(ctx context.Context, c *ws.Conn, ch int, raw json.RawMessage) (ws.Channel, error) {
		return open(ctx, d, c, c.Session(), ch, raw)
	}
}

func open(ctx context.Context, d Deps, sink Sink, sess session.Session, ch int, raw json.RawMessage) (ws.Channel, error) {
	var req openRequest
	if err := json.Unmarshal(raw, &req); err != nil || req.Cluster == "" || sources[req.What] == nil {
		return nil, fmt.Errorf("changes.open needs a cluster, and helm or api: %w", apperr.ErrInvalid)
	}
	if d.Guard != nil && d.Guard.Busy() {
		if d.Refusals != nil {
			d.Refusals.Refused("watch")
		}
		return nil, apperr.ErrServerBusy
	}
	if d.Build == nil {
		d.Build = metadata.NewForConfig
	}
	cfg, err := d.Clients.REST(ctx, sess, req.Cluster)
	if err != nil {
		return nil, err
	}
	client, err := d.Build(cfg)
	if err != nil {
		return nil, fmt.Errorf("building the metadata client: %w", err)
	}
	runCtx, cancel := context.WithCancel(ctx)
	c := &channel{d: d, sink: sink, sess: sess, ch: ch, req: req, cancel: cancel}
	c.watching = len(sources[req.What])
	for _, s := range sources[req.What] {
		if err := c.watch(runCtx, client, s); err != nil {
			c.Close()
			return nil, err
		}
	}
	return c, nil
}

// channel is what one tab wants to hear about one cluster.
type channel struct {
	d      Deps
	sink   Sink
	sess   session.Session
	ch     int
	req    openRequest
	cancel context.CancelFunc
	wg     sync.WaitGroup

	mu       sync.Mutex
	timer    clock.Timer // set while a change waits
	watching int         // the sources that the user may watch
	closed   bool
}

func (c *channel) watch(ctx context.Context, client metadata.Interface, s source) error {
	ctx, stop := context.WithCancel(ctx)
	res := client.Resource(s.gvr)
	informer := cache.NewSharedIndexInformer(cache.ToListWatcherWithWatchListSemantics(&cache.ListWatch{
		ListWithContextFunc: func(ctx context.Context, o metav1.ListOptions) (runtime.Object, error) {
			o.LabelSelector = s.labels
			return res.List(ctx, o)
		},
		WatchFuncWithContext: func(ctx context.Context, o metav1.ListOptions) (k8swatch.Interface, error) {
			o.LabelSelector = s.labels
			return res.Watch(ctx, o)
		},
	}, client), &metav1.PartialObjectMetadata{}, 0, cache.Indexers{})
	// Only what tells one version of an object from the next is kept.
	_ = informer.SetTransform(func(o any) (any, error) {
		if m, ok := o.(*metav1.PartialObjectMetadata); ok {
			m.ObjectMeta = metav1.ObjectMeta{Name: m.Name, Namespace: m.Namespace, UID: m.UID, ResourceVersion: m.ResourceVersion}
		}
		return o, nil
	})
	_ = informer.SetWatchErrorHandlerWithContext(func(_ context.Context, _ *cache.Reflector, err error) {
		// Everything else is tried again, with growing pauses.
		if mapped := kube.MapError(err); errors.Is(mapped, apperr.ErrForbidden) || errors.Is(mapped, apperr.ErrNotFound) {
			stop()
			c.refused(mapped)
		}
	})
	if _, err := informer.AddEventHandler(cache.ResourceEventHandlerDetailedFuncs{
		AddFunc: func(_ any, first bool) {
			if !first {
				c.changed()
			}
		},
		UpdateFunc: func(any, any) { c.changed() },
		DeleteFunc: func(any) { c.changed() },
	}); err != nil {
		stop()
		return fmt.Errorf("watching %s: %w", s.gvr.Resource, err)
	}
	c.wg.Go(func() {
		defer stop()
		informer.RunWithContext(ctx)
	})
	return nil
}

// changed tells the browser, a moment later and once for everything until then.
func (c *channel) changed() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed || c.timer != nil {
		return
	}
	c.timer = c.d.Clock.AfterFunc(settle[c.req.What], func() {
		c.mu.Lock()
		c.timer = nil
		closed := c.closed
		c.mu.Unlock()
		if closed {
			return
		}
		if inv, ok := c.d.Clients.(kube.Invalidator); ok && c.req.What == API {
			inv.Invalidate(c.sess, c.req.Cluster)
		}
		_ = c.sink.Send(c.ch, "changed", map[string]any{})
	})
}

// refused hears that the user may not watch one of the sources. Without any the channel ends, and the browser knows that
// what it shows does not change by itself.
func (c *channel) refused(err error) {
	c.mu.Lock()
	c.watching--
	over := c.watching == 0 && !c.closed
	c.mu.Unlock()
	if !over {
		return
	}
	_ = c.sink.Send(c.ch, ws.TypeError, ws.ErrorBody(err))
	go c.sink.CloseChannel(c.ch, "error") // it calls Close, which waits for the watch that is asking
}

// Handle refuses every op: the channel is driven by the cluster.
func (c *channel) Handle(_ context.Context, op string, _ json.RawMessage) error {
	return fmt.Errorf("a channel of changes takes no op %q: %w", op, apperr.ErrInvalid)
}

// Close stops watching.
func (c *channel) Close() {
	c.mu.Lock()
	c.closed = true
	if c.timer != nil {
		c.timer.Stop()
	}
	c.mu.Unlock()
	c.cancel()
	c.wg.Wait()
}
