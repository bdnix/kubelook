package vault

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/bdnix/kubelook/internal/apperr"
)

// maxAddressLength bounds an address a user may enter.
const maxAddressLength = 2048

func badAddress(msg string) error {
	return &apperr.APIError{Status: http.StatusBadRequest, Code: "bad_request", Message: msg}
}

// NormalizeAddress returns the one spelling of a Vault address: scheme and host in lower case, no default port, no
// trailing slash. An address without a scheme gets https, and the path of Vault's own web interface is cut off, so the
// address can be copied from a browser.
func NormalizeAddress(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", badAddress("Enter the address of your Vault.")
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || len(raw) > maxAddressLength || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return "", badAddress("This is not an address of a Vault. It looks like https://vault.example.org.")
	}
	if u.User != nil {
		return "", badAddress("The address of a Vault must not contain a user name or a password.")
	}
	host := strings.ToLower(u.Host)
	if p := u.Port(); p == "" || (u.Scheme == "https" && p == "443") || (u.Scheme == "http" && p == "80") {
		host = strings.TrimSuffix(host, ":"+p)
	}
	path := u.EscapedPath()
	if path == "/ui" || strings.HasPrefix(path, "/ui/") {
		path = ""
	}
	return u.Scheme + "://" + host + strings.TrimRight(path, "/"), nil
}

// AddressID identifies a Vault by its normalized address. It is safe in a URL and says nothing about the address.
func AddressID(address string) string {
	sum := sha256.Sum256([]byte(address))
	return hex.EncodeToString(sum[:5])
}

// AddressLabel is what people call the Vault at a normalized address: its host, with the port and path if it has any.
func AddressLabel(address string) string {
	_, rest, _ := strings.Cut(address, "://")
	return rest
}

// DirectoryConfig says which Vaults there are.
type DirectoryConfig struct {
	// Default is the operator's Vault (vault.address), empty → none.
	Default string
	// Allowed are further Vaults of the operator (vault.allowedAddresses). When there are any, users can use no others.
	Allowed []string
	// Operator connects to the operator's Vaults and User to every other one, whose address a user entered.
	Operator, User *http.Client
	// DefaultAPI is the client of the default Vault; nil → one like the others.
	DefaultAPI API
	// Wrap decorates the clients made for the other Vaults; nil → nothing.
	Wrap func(API) API
}

// Directory gives the client of each Vault and decides which addresses may be used.
type Directory struct {
	c       DirectoryConfig
	allowed map[string]bool
}

// NewDirectory returns the directory. It fails on an address that is not one.
func NewDirectory(c DirectoryConfig) (*Directory, error) {
	d := &Directory{c: c, allowed: map[string]bool{}}
	if c.Default != "" {
		def, err := NormalizeAddress(c.Default)
		if err != nil {
			return nil, fmt.Errorf("vault.address: %w", err)
		}
		d.c.Default = def
	}
	for _, a := range c.Allowed {
		n, err := NormalizeAddress(a)
		if err != nil {
			return nil, fmt.Errorf("vault.allowedAddresses: %w", err)
		}
		d.allowed[n] = true
	}
	return d, nil
}

// Default is the normalized address of the operator's Vault, or empty.
func (d *Directory) Default() string { return d.c.Default }

// Resolve returns the normalized address of the Vault a user means: the default one for an empty address. It refuses
// an address the operator does not allow.
func (d *Directory) Resolve(raw string) (string, error) {
	if strings.TrimSpace(raw) == "" && d.c.Default != "" {
		return d.c.Default, nil
	}
	address, err := NormalizeAddress(raw)
	if err != nil {
		return "", err
	}
	if len(d.allowed) > 0 && !d.Trusted(address) {
		return "", &apperr.APIError{Status: http.StatusForbidden, Code: "forbidden",
			Message: "This server doesn't allow the Vault at " + AddressLabel(address) + ". Ask whoever runs Kubelook to add it."}
	}
	return address, nil
}

// Trusted reports whether the operator chose this normalized address. Every other one comes from a user.
func (d *Directory) Trusted(address string) bool {
	return address != "" && (address == d.c.Default || d.allowed[address])
}

// API returns the client of the Vault at a normalized address.
func (d *Directory) API(address string) API {
	if address == d.c.Default && d.c.DefaultAPI != nil {
		return d.c.DefaultAPI
	}
	hc := d.c.User
	if d.Trusted(address) {
		hc = d.c.Operator
	}
	var api API = NewClient(address, hc)
	if d.c.Wrap != nil {
		api = d.c.Wrap(api)
	}
	return api
}
