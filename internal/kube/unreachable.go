package kube

import (
	"context"
	"crypto/tls"
	"errors"
	"net/http"
	"net/url"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/egress"
)

// unreachable turns the failure to get any answer from a cluster into an error that says so. explain adds the cause: on
// a server it stays in the log, because it would tell a user what listens at the addresses the server can reach.
func unreachable(err error, explain bool) error {
	var noAnswer *url.Error // every request of client-go that got no answer
	if err == nil || !errors.As(err, &noAnswer) || errors.Is(err, context.Canceled) {
		return err
	}
	if errors.Is(err, egress.ErrBlocked) {
		return egress.ErrBlocked
	}
	msg := "This cluster can't be reached."
	var cert *tls.CertificateVerificationError
	if errors.As(err, &cert) {
		msg = "The certificate of this cluster's API server isn't trusted."
	}
	if explain {
		msg += " " + noAnswer.Err.Error()
	}
	return &unreachableError{APIError: apperr.APIError{Status: http.StatusServiceUnavailable, Code: "cluster_unreachable", Message: msg}, cause: err}
}

// unreachableError keeps the cause for the log.
type unreachableError struct {
	apperr.APIError
	cause error
}

func (e *unreachableError) Error() string   { return e.Code + ": " + e.cause.Error() }
func (e *unreachableError) Unwrap() []error { return []error{&e.APIError, e.cause} }
