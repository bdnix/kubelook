package cluster

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"k8s.io/client-go/rest"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/egress"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/vault"
)

// vaultClusterCred is the plaintext of the sealed cluster_cred session credential of a Vault cluster.
type vaultClusterCred struct {
	Host           string    `json:"host"`
	CACert         string    `json:"caCert"`
	Token          string    `json:"token"`
	ServiceAccount string    `json:"serviceAccount"`
	LeaseID        string    `json:"leaseId"`
	Role           string    `json:"role"`
	MintedAt       time.Time `json:"mintedAt"`
	ExpiresAt      time.Time `json:"expiresAt"`
}

// vaultSource mints short-lived service account tokens from Vault's Kubernetes secrets engine.
type vaultSource struct{ o *Opener }

// mapVaultError turns a Vault failure into the error the user sees.
func mapVaultError(err error) error {
	var re *vault.ResponseError
	switch {
	case errors.Is(err, vault.ErrUnreachable):
		return errVaultDown
	case errors.Is(err, vault.ErrPermissionDenied):
		return errVaultTokenGone
	case errors.As(err, &re) && (re.Status == http.StatusBadRequest || re.Status == http.StatusInternalServerError):
		return &apperr.APIError{Status: http.StatusUnprocessableEntity, Code: "unprocessable", Message: strings.Join(re.Messages, "; ")}
	}
	return fmt.Errorf("minting cluster credentials: %w", err)
}

func (s *vaultSource) chooseRole(ctx context.Context, sess session.Session, ref Ref, role string) (string, error) {
	if role != "" {
		if !slices.Contains(ref.Roles, role) {
			return "", fmt.Errorf("you are not allowed to use the role %q on this cluster: %w", role, apperr.ErrForbidden)
		}
		return role, nil
	}
	// What the user chose, here or in an earlier session, comes before the role this session last used.
	chosen, err := s.o.d.Credentials.chosenRoles(ctx, sess)
	if err != nil {
		return "", err
	}
	if slices.Contains(ref.Roles, chosen[ref.ID]) {
		return chosen[ref.ID], nil
	}
	if remembered, ok := s.rememberedRole(ctx, sess, ref.ID); ok && slices.Contains(ref.Roles, remembered) {
		return remembered, nil
	}
	if len(ref.Roles) == 0 {
		return "", fmt.Errorf("no role is available on this cluster: %w", apperr.ErrForbidden)
	}
	return ref.Roles[0], nil
}

func (s *vaultSource) rememberedRole(ctx context.Context, sess session.Session, id string) (string, bool) {
	row, err := s.o.d.Sessions.GetCredential(ctx, sess.Hash, kindClusterRole, id)
	if err != nil {
		return "", false
	}
	pt, err := s.o.d.Credentials.openSessionCredential(ctx, sess, row.Sealed)
	if err != nil {
		return "", false
	}
	return string(pt), true
}

func (s *vaultSource) open(ctx context.Context, sess session.Session, ref Ref, role string) (*entry, error) {
	o := s.o
	asked := role
	role, err := s.chooseRole(ctx, sess, ref, asked)
	if err != nil {
		return nil, err
	}
	saved, err := o.d.Credentials.getVault(ctx, sess, ref.VaultID)
	if err != nil {
		return nil, err
	}
	vc := saved.Cred
	guarded := o.d.BlockLocal && !o.d.Vaults.Trusted(vc.Address)
	cred, ok := s.stored(ctx, sess, ref.ID, role)
	if ok {
		if err := egress.CheckURL(cred.Host, guarded); err != nil {
			return nil, err
		}
	} else if cred, err = s.issue(ctx, sess, ref, role, vc, guarded); err != nil {
		return nil, err
	}
	// Only a role somebody asked for is their choice; the default is not. It is saved once the cluster opened with it.
	if asked != "" {
		if err := o.d.Credentials.d.Roles.Put(ctx, sess.UserID, ref.ID, role); err != nil {
			return nil, err
		}
	}
	return &entry{guarded: guarded, vcred: cred, role: role, server: cred.Host, expires: cred.ExpiresAt}, nil
}

// stored returns the credential the session has for the cluster and role, if it is good for a while. This replica may
// have got it before it restarted, or another one.
func (s *vaultSource) stored(ctx context.Context, sess session.Session, id, role string) (vaultClusterCred, bool) {
	row, err := s.o.d.Sessions.GetCredential(ctx, sess.Hash, kindClusterCred, id)
	if err != nil {
		return vaultClusterCred{}, false
	}
	pt, err := s.o.d.Credentials.openSessionCredential(ctx, sess, row.Sealed)
	if err != nil {
		return vaultClusterCred{}, false
	}
	var c vaultClusterCred
	if json.Unmarshal(pt, &c) != nil || c.Role != role || s.ending(c) {
		return vaultClusterCred{}, false
	}
	return c, true
}

// ending reports whether the credential is to be replaced before it is used again: vault.remintBefore its end. One that
// lasts no longer than that is replaced half way, not at every request.
func (s *vaultSource) ending(c vaultClusterCred) bool {
	margin := s.o.d.Config.Vault.RemintBefore.D()
	if whole := c.ExpiresAt.Sub(c.MintedAt); margin >= whole {
		margin = whole / 2
	}
	return c.ExpiresAt.Sub(s.o.d.Clock.Now()) <= margin
}

// issue gets the cluster's address and a credential from Vault and keeps them in the session.
func (s *vaultSource) issue(ctx context.Context, sess session.Session, ref Ref, role string, vc vaultCred, guarded bool) (vaultClusterCred, error) {
	o := s.o
	cc, err := o.d.Vaults.API(vc.Address).ClusterConfig(ctx, vc.Token, ref.Mount)
	if err != nil {
		return vaultClusterCred{}, mapVaultError(err)
	}
	if cc.Host == "" || cc.CACert == "" {
		return vaultClusterCred{}, errNoAPIConfig
	}
	if err := egress.CheckURL(cc.Host, guarded); err != nil {
		return vaultClusterCred{}, err
	}
	cred, err := s.mint(ctx, ref, role, vc, cc.Host, cc.CACert)
	if err != nil {
		return vaultClusterCred{}, err
	}
	if err := s.persist(ctx, sess, ref.ID, cred); err != nil {
		return vaultClusterCred{}, err
	}
	sealedRole, err := o.sealSession(sess, []byte(role))
	if err != nil {
		return vaultClusterCred{}, err
	}
	return cred, o.d.Sessions.PutCredential(ctx, sess.Hash, store.CredentialRow{Kind: kindClusterRole, Ref: ref.ID, Sealed: sealedRole}, o.d.Clock.Now())
}

// mint asks Vault for a new service account token and audits it.
func (s *vaultSource) mint(ctx context.Context, ref Ref, role string, vc vaultCred, host, ca string) (vaultClusterCred, error) {
	o := s.o
	cfg := o.d.Config.Vault
	c, err := o.d.Vaults.API(vc.Address).Creds(ctx, vc.Token, ref.Mount, role, vault.CredsRequest{
		Namespace: o.d.Credentials.credsNamespace(vc.VaultSettings), ClusterRoleBinding: cfg.ClusterRoleBinding(), TTL: cfg.TokenTTL.D(),
	})
	if err != nil {
		return vaultClusterCred{}, mapVaultError(err)
	}
	now := o.d.Clock.Now()
	lease := c.LeaseDuration
	if lease <= 0 {
		lease = cfg.TokenTTL.D()
	}
	o.auditIssued(ctx, ref.ID, vc.Address, ref.Mount+"/creds/"+role, role, c.LeaseID)
	return vaultClusterCred{
		Host: host, CACert: ca, Token: c.Token, ServiceAccount: c.ServiceAccount, LeaseID: c.LeaseID,
		Role: role, MintedAt: now.UTC(), ExpiresAt: now.Add(lease).UTC(),
	}, nil
}

func (s *vaultSource) persist(ctx context.Context, sess session.Session, id string, cred vaultClusterCred) error {
	b, err := json.Marshal(cred)
	if err != nil {
		return fmt.Errorf("encoding cluster credential: %w", err)
	}
	sealed, err := s.o.sealSession(sess, b)
	if err != nil {
		return err
	}
	return s.o.d.Sessions.PutCredential(ctx, sess.Hash, store.CredentialRow{Kind: kindClusterCred, Ref: id, Sealed: sealed, ExpiresAt: cred.ExpiresAt}, s.o.d.Clock.Now())
}

func (s *vaultSource) current(e *entry) vaultClusterCred {
	s.o.mu.Lock()
	defer s.o.mu.Unlock()
	return e.vcred
}

// refusedAfter is how old a credential must be before a refusal replaces it. A cluster that refuses a new one would
// refuse the next one too, and Vault would be asked at every request.
const refusedAfter = time.Minute

func (s *vaultSource) refused(ctx context.Context, e *entry, token string) bool {
	now := s.o.d.Clock.Now()
	s.o.mu.Lock()
	if e.vcred.Token != token {
		s.o.mu.Unlock()
		return true // replaced meanwhile
	}
	if now.Sub(e.vcred.MintedAt) < refusedAfter {
		s.o.mu.Unlock()
		return false
	}
	e.vcred.ExpiresAt = now
	s.o.mu.Unlock()
	if err := s.o.d.Sessions.DeleteCredential(ctx, e.sess.Hash, kindClusterCred, e.ref.ID); err != nil && !errors.Is(err, store.ErrNotFound) {
		s.o.d.Log.WarnContext(ctx, "forgetting a refused credential", "cluster", e.ref.ID, "error", err.Error())
	}
	return true
}

func (s *vaultSource) token(ctx context.Context, e *entry) (string, error) {
	o := s.o
	cred := s.current(e)
	now := o.d.Clock.Now()
	if !s.ending(cred) {
		return cred.Token, nil
	}
	if now.Before(cred.ExpiresAt) && now.Before(s.pausedUntil(e)) {
		return cred.Token, nil // Vault was down a moment ago: keep using the valid credential, do not wait for it again
	}
	err := o.flight.do(entryKey(e.sess.Hash, e.ref.ID), func() error { return s.remint(context.WithoutCancel(ctx), e) })
	if err != nil {
		if errors.Is(err, errVaultDown) && o.d.Clock.Now().Before(cred.ExpiresAt) {
			s.pause(e)
			return cred.Token, nil // Vault is down but the credential still works
		}
		return "", err
	}
	return s.current(e).Token, nil
}

// remintPause is how long a still-valid credential is used without asking Vault again after Vault was
// unreachable. A hung Vault costs the whole request timeout per attempt, and one page makes several calls.
const remintPause = 30 * time.Second

func (s *vaultSource) pausedUntil(e *entry) time.Time {
	s.o.mu.Lock()
	defer s.o.mu.Unlock()
	return e.remintPausedUntil
}

func (s *vaultSource) pause(e *entry) {
	s.o.mu.Lock()
	defer s.o.mu.Unlock()
	e.remintPausedUntil = s.o.d.Clock.Now().Add(remintPause)
}

func (s *vaultSource) remint(ctx context.Context, e *entry) error {
	o := s.o
	cur := s.current(e)
	if !s.ending(cur) {
		return nil // another caller got there first
	}
	if c, ok := s.stored(ctx, e.sess, e.ref.ID, cur.Role); ok {
		s.use(e, c) // another replica did
		return nil
	}
	saved, err := o.d.Credentials.getVault(ctx, e.sess, e.ref.VaultID)
	if err != nil {
		return err
	}
	cred, err := s.mint(ctx, e.ref, cur.Role, saved.Cred, cur.Host, cur.CACert)
	if errors.Is(err, errVaultTokenGone) {
		o.setDisconnected(e)
	}
	if err != nil {
		return err
	}
	if err := s.persist(ctx, e.sess, e.ref.ID, cred); err != nil {
		return err
	}
	s.use(e, cred)
	return nil
}

func (s *vaultSource) use(e *entry, c vaultClusterCred) {
	s.o.mu.Lock()
	defer s.o.mu.Unlock()
	e.vcred, e.expires = c, c.ExpiresAt
}

func (s *vaultSource) restConfig(e *entry) (*rest.Config, error) {
	c := s.current(e)
	cfg := &rest.Config{Host: c.Host, TLSClientConfig: rest.TLSClientConfig{CAData: []byte(c.CACert)}}
	return guardedRESTConfig(cfg, e.guarded), nil
}
