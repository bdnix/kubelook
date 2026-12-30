package kube_test

import (
	"context"
	"crypto/x509"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"k8s.io/client-go/rest"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/egress"
	"github.com/bdnix/kubelook/internal/kube"
	"github.com/bdnix/kubelook/internal/session"
)

func discoverOnce(t *testing.T, cfg *rest.Config, explain bool) error {
	t.Helper()
	c := kube.NewClients(kube.Deps{Config: fixedConfig{cfg}, Clock: clock.NewFake(time.Unix(0, 0)), Closers: session.NewRegistry(), Explain: explain})
	_, err := c.Discovery(t.Context(), session.Session{Hash: "h"}, "k:a/b")
	return err
}

func TestDiscovery_NoAnswer_SaysThatTheClusterCannotBeReached(t *testing.T) {
	gone := httptest.NewServer(nil)
	gone.Close()
	untrusted := httptest.NewTLSServer(http.NotFoundHandler())
	t.Cleanup(untrusted.Close)

	var ae *apperr.APIError
	err := discoverOnce(t, &rest.Config{Host: gone.URL}, false)
	require.ErrorAs(t, err, &ae)
	assert.Equal(t, http.StatusServiceUnavailable, ae.Status)
	assert.Equal(t, "cluster_unreachable", ae.Code)
	assert.Equal(t, "This cluster can't be reached.", ae.Message, "a server does not say what is behind an address")
	assert.Contains(t, err.Error(), "connection refused", "the log has the cause")

	require.ErrorAs(t, discoverOnce(t, &rest.Config{Host: gone.URL}, true), &ae)
	assert.Contains(t, ae.Message, "connection refused")

	require.ErrorAs(t, discoverOnce(t, &rest.Config{Host: untrusted.URL}, false), &ae)
	assert.Contains(t, ae.Message, "certificate of this cluster's API server isn't trusted")

	err = discoverOnce(t, &rest.Config{Host: gone.URL, Dial: egress.DialContext(true)}, true)
	require.ErrorIs(t, err, egress.ErrBlocked)

	ca := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: untrusted.Certificate().Raw})
	require.True(t, x509.NewCertPool().AppendCertsFromPEM(ca))
	err = discoverOnce(t, &rest.Config{Host: untrusted.URL, TLSClientConfig: rest.TLSClientConfig{CAData: ca}}, false)
	require.Error(t, err)
	assert.NotErrorAs(t, err, &ae, "an answer, whatever it says, is not an outage")
}

type fixedConfig struct{ cfg *rest.Config }

func (f fixedConfig) RESTConfig(context.Context, session.Session, string) (*rest.Config, error) {
	return rest.CopyConfig(f.cfg), nil
}
