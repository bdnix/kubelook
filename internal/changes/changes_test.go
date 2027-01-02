package changes_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	k8swatch "k8s.io/apimachinery/pkg/watch"
	"k8s.io/client-go/metadata"
	metafake "k8s.io/client-go/metadata/fake"
	"k8s.io/client-go/rest"
	clienttesting "k8s.io/client-go/testing"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/changes"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/testutil"
	"github.com/bdnix/kubelook/internal/testutil/fakekube"
	"github.com/bdnix/kubelook/internal/ws"
)

var (
	t0      = time.Date(2027, 1, 2, 12, 0, 0, 0, time.UTC)
	sess    = session.Session{Hash: "a", UserID: "u1"}
	secrets = schema.GroupVersionResource{Version: "v1", Resource: "secrets"}
	crds    = schema.GroupVersionResource{Group: "apiextensions.k8s.io", Version: "v1", Resource: "customresourcedefinitions"}
)

type frame struct {
	typ string
	d   map[string]string
}

type sink struct {
	frames chan frame
	closed chan string
}

func (s *sink) Send(_ int, typ string, d any) error {
	m, _ := d.(map[string]string)
	s.frames <- frame{typ, m}
	return nil
}
func (s *sink) CloseChannel(_ int, reason string) { s.closed <- reason }

type env struct {
	t      *testing.T
	client *metafake.FakeMetadataClient
	kube   *invalidated
	clock  *clock.Fake
	sink   *sink
	deps   changes.Deps
}

// invalidated hears that what the cluster serves changed.
type invalidated struct {
	*fakekube.Clients
	n chan string
}

func (i *invalidated) Invalidate(_ session.Session, cluster string) { i.n <- cluster }

func (i *invalidated) REST(_ context.Context, _ session.Session, cluster string) (*rest.Config, error) {
	if cluster != "c" {
		return nil, apperr.ErrClusterUnavailable
	}
	return &rest.Config{}, nil
}

func object(kind, name string, labels map[string]string) *metav1.PartialObjectMetadata {
	o := &metav1.PartialObjectMetadata{ObjectMeta: metav1.ObjectMeta{Name: name, Labels: labels}}
	switch kind {
	case "Secret":
		o.TypeMeta, o.Namespace = metav1.TypeMeta{APIVersion: "v1", Kind: kind}, "ns"
	default:
		o.TypeMeta = metav1.TypeMeta{APIVersion: "apiextensions.k8s.io/v1", Kind: kind}
	}
	return o
}

func release(name string) *metav1.PartialObjectMetadata {
	return object("Secret", name, map[string]string{"owner": "helm"})
}

func newEnv(t *testing.T, objects ...runtime.Object) *env {
	t.Helper()
	scheme := metafake.NewTestScheme()
	require.NoError(t, metav1.AddMetaToScheme(scheme))
	e := &env{
		t: t, client: metafake.NewSimpleMetadataClient(scheme, objects...), clock: clock.NewFake(t0),
		kube: &invalidated{Clients: fakekube.New(), n: make(chan string, 8)}, sink: &sink{frames: make(chan frame, 8), closed: make(chan string, 2)},
	}
	e.deps = changes.Deps{Clients: e.kube, Clock: e.clock, Build: func(*rest.Config) (metadata.Interface, error) { return e.client, nil }}
	return e
}

// open opens the channel and waits until n watches have started.
func (e *env) open(what string, n int) ws.Channel {
	e.t.Helper()
	started := make(chan struct{}, 8)
	e.client.PrependWatchReactor("*", func(a clienttesting.Action) (bool, k8swatch.Interface, error) {
		w, err := e.client.Tracker().Watch(a.GetResource(), a.GetNamespace())
		started <- struct{}{}
		return true, w, err
	})
	raw, _ := json.Marshal(map[string]string{"cluster": "c", "what": what})
	ch, err := changes.Open(e.t.Context(), e.deps, e.sink, sess, 1, raw)
	require.NoError(e.t, err)
	e.t.Cleanup(ch.Close)
	for range n {
		testutil.Recv(e.t, started)
	}
	return ch
}

func (e *env) quiet() {
	e.t.Helper()
	select {
	case f := <-e.sink.frames:
		e.t.Fatalf("nothing should be sent, got %s", f.typ)
	default:
	}
}

func TestHelm_SaysOnceThatReleasesChanged(t *testing.T) {
	e := newEnv(t, release("first"))
	e.open(changes.Helm, 1)
	for _, a := range e.client.Actions() {
		if l, ok := a.(clienttesting.ListAction); ok {
			assert.Equal(t, "owner=helm", l.GetListRestrictions().Labels.String())
		}
	}
	e.quiet() // what is there already is no change

	require.NoError(t, e.client.Tracker().Create(secrets, release("second"), "ns"))
	e.clock.BlockUntil(1)
	require.NoError(t, e.client.Tracker().Delete(secrets, "ns", "first"))
	e.clock.Advance(250 * time.Millisecond)
	assert.Equal(t, "changed", testutil.Recv(t, e.sink.frames).typ)
}

func TestAPI_InvalidatesWhatTheClusterServes_ThenSaysSo(t *testing.T) {
	e := newEnv(t)
	e.open(changes.API, 2)
	require.NoError(t, e.client.Tracker().Create(crds, object("CustomResourceDefinition", "widgets.example.com", nil), ""))
	e.clock.BlockUntil(1)
	e.clock.Advance(time.Second)
	assert.Equal(t, "changed", testutil.Recv(t, e.sink.frames).typ)
	assert.Equal(t, "c", testutil.Recv(t, e.kube.n))
}

func TestAClosedChannelSaysNothing(t *testing.T) {
	e := newEnv(t)
	ch := e.open(changes.Helm, 1)
	require.NoError(t, e.client.Tracker().Create(secrets, release("first"), "ns"))
	e.clock.BlockUntil(1)
	ch.Close()
	ch.Close()
	e.clock.Advance(time.Hour)
	e.quiet()
	assert.ErrorIs(t, ch.Handle(t.Context(), "changes.nope", nil), apperr.ErrInvalid)
}

func TestWithoutTheRightToWatch(t *testing.T) {
	forbid := func(e *env, resource string) {
		e.client.PrependReactor("list", resource, func(a clienttesting.Action) (bool, runtime.Object, error) {
			return true, nil, apierrors.NewForbidden(a.GetResource().GroupResource(), "", nil)
		})
	}
	e := newEnv(t)
	forbid(e, "*")
	e.open(changes.Helm, 0)
	f := testutil.Recv(t, e.sink.frames)
	assert.Equal(t, "error", f.typ)
	assert.Equal(t, "forbidden", f.d["code"])
	assert.Equal(t, "error", testutil.Recv(t, e.sink.closed))

	// One of two sources is enough.
	e = newEnv(t)
	forbid(e, "apiservices")
	e.open(changes.API, 1)
	require.NoError(t, e.client.Tracker().Create(crds, object("CustomResourceDefinition", "widgets.example.com", nil), ""))
	e.clock.BlockUntil(1)
	e.clock.Advance(time.Second)
	assert.Equal(t, "changed", testutil.Recv(t, e.sink.frames).typ)
}

type busy struct{ refused []string }

func (*busy) Busy() bool            { return true }
func (b *busy) Refused(kind string) { b.refused = append(b.refused, kind) }

func TestOpen_Refuses(t *testing.T) {
	e := newEnv(t)
	open := func(raw string) error {
		_, err := changes.Open(t.Context(), e.deps, e.sink, sess, 1, json.RawMessage(raw))
		return err
	}
	for _, raw := range []string{`"x"`, `{"what":"helm"}`, `{"cluster":"c","what":"pods"}`} {
		require.ErrorIs(t, open(raw), apperr.ErrInvalid, raw)
	}
	require.ErrorIs(t, open(`{"cluster":"none","what":"helm"}`), apperr.ErrClusterUnavailable)
	b := &busy{}
	e.deps.Guard, e.deps.Refusals = b, b
	require.ErrorIs(t, open(`{"cluster":"c","what":"helm"}`), apperr.ErrServerBusy)
	assert.Equal(t, []string{"watch"}, b.refused)
}
