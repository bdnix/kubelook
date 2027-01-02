package config

import (
	"net/url"
	"os"
	"strings"
	"time"
)

// Local is what `kubelook local` adds to the configuration. No configuration file can set it: a server has none.
type Local struct {
	// UserName is what the interface calls the person whose machine this is.
	UserName string
	// KubeDir is the directory with their kubeconfigs, or one kubeconfig.
	KubeDir string
	// KubeFiles take the place of KubeDir: the files of KUBECONFIG.
	KubeFiles []string
}

// Source says where the kubeconfigs are read.
func (l Local) Source() string {
	if len(l.KubeFiles) > 0 {
		return strings.Join(l.KubeFiles, string(os.PathListSeparator))
	}
	return l.KubeDir
}

// localSession is how long a session lasts on a person's own machine: it ends when Kubelook is stopped.
const localSession = 365 * 24 * time.Hour

// LocalOptions are the inputs of NewLocal.
type LocalOptions struct {
	Local
	Address      string // host:port Kubelook listens on; the host is a loopback address
	DatabaseFile string
	Key          []byte
	VaultAddress string
	// HiddenTabTimeout is how long a hidden tab stays connected; 0 → the default.
	HiddenTabTimeout time.Duration
}

// NewLocal is the configuration of Kubelook on a person's own machine, for that person alone.
func NewLocal(o LocalOptions) (*Config, error) {
	on, off := true, false
	c := &Config{Local: &o.Local}
	c.Server.ListenAddress = o.Address
	c.Server.PublicURL = "http://" + o.Address
	c.Session.IdleTimeout, c.Session.MaxLifetime = Duration(localSession), Duration(localSession)
	c.Session.HiddenTabTimeout = Duration(o.HiddenTabTimeout)
	c.Vault.Address = o.VaultAddress
	c.Kubeconfig.Enabled = &off // their kubeconfigs are read where they are
	c.NodeShell.Enabled = &on   // with their own rights, as kubectl debug would
	c.Egress.BlockLocalAddresses = &off
	c.Audit.RetentionDays = 90
	c.EncryptionKey = o.Key
	c.DatabaseURL = (&url.URL{Scheme: "sqlite", Path: o.DatabaseFile}).String()
	c.applyDefaults()
	if err := c.validate(); err != nil {
		return nil, err
	}
	return c, nil
}
