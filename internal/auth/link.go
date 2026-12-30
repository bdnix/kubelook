package auth

import (
	"fmt"
	"net/http"
	"net/url"
	"sync"

	"github.com/bdnix/kubelook/internal/audit"
)

// LinkProvider is the account provider of the person who runs Kubelook on their own machine.
const LinkProvider = "local"

// Link signs in whoever opens a link that Kubelook printed in the terminal it was started from (kubelook local). It
// takes the place of the providers. A link works once; making a new one ends the one before.
type Link struct {
	h    *Handlers
	name string

	mu     sync.Mutex
	secret string // of the one unused link; empty → none
}

// NewLink returns the sign-in for the person called name. h must have no providers.
func NewLink(h *Handlers, name string) *Link { return &Link{h: h, name: name} }

// Register adds the routes to mux.
func (l *Link) Register(mux *http.ServeMux) {
	l.h.Register(mux)
	mux.HandleFunc("GET /auth/local/open", l.open)
}

// New makes a link.
func (l *Link) New() (string, error) {
	secret, err := randomToken(l.h.d.Rand)
	if err != nil {
		return "", err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.secret = secret
	return l.h.d.PublicURL + "/auth/local/open?key=" + url.QueryEscape(secret), nil
}

func (l *Link) use(secret string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.secret == "" || !equal(secret, l.secret) {
		return false
	}
	l.secret = ""
	return true
}

func (l *Link) open(w http.ResponseWriter, r *http.Request) {
	ctx, h := r.Context(), l.h
	if !l.use(r.URL.Query().Get("key")) {
		// Opening the same link again in the browser that used it is fine.
		if _, err := h.d.Sessions.Load(ctx, r); err == nil {
			http.Redirect(w, r, "/", http.StatusFound)
			return
		}
		h.d.Log.WarnContext(ctx, "a sign-in link that was used already, or never valid, was opened")
		http.Redirect(w, r, "/?signin_error=link", http.StatusFound)
		return
	}
	if err := l.signIn(w, r); err != nil {
		h.d.Fail(w, r, err)
		return
	}
	http.Redirect(w, r, "/", http.StatusFound)
}

func (l *Link) signIn(w http.ResponseWriter, r *http.Request) error {
	ctx, h := r.Context(), l.h
	user, err := h.d.Users.Upsert(ctx, LinkProvider, LinkProvider, "", l.name)
	if err != nil {
		return fmt.Errorf("signing in: %w", err)
	}
	var id string
	if id, _, err = h.d.Sessions.Create(ctx, user.ID); err != nil {
		return fmt.Errorf("signing in: %w", err)
	}
	h.d.Sessions.SetCookie(w, id)
	h.record(audit.WithIdentity(ctx, audit.UserIdentity(user)), audit.Event{
		Verb: audit.VerbSignIn, Outcome: "success", Details: map[string]any{"provider": LinkProvider},
	})
	return nil
}
