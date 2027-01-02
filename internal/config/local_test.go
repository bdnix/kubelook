package config_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/config"
)

func TestNewLocal(t *testing.T) {
	o := config.LocalOptions{
		Local: config.Local{UserName: "Ada", KubeDir: "/home/ada/.kube"}, Address: "127.0.0.1:7654",
		DatabaseFile: "/home/ada/Library/Application Support/kubelook/kubelook.db", Key: make([]byte, 32), VaultAddress: "https://vault.example.org",
	}
	c, err := config.NewLocal(o)
	require.NoError(t, err)
	assert.Equal(t, "http://127.0.0.1:7654", c.Server.PublicURL)
	assert.False(t, c.CookieSecure())
	assert.Equal(t, "sqlite:///home/ada/Library/Application%20Support/kubelook/kubelook.db", c.DatabaseURL)
	assert.Equal(t, "https://vault.example.org", c.Vault.Address)
	assert.False(t, c.Kubeconfig.IsEnabled())
	assert.True(t, c.NodeShell.IsEnabled())
	assert.False(t, c.Egress.Blocks(), "their clusters may be on this computer")
	assert.Equal(t, 4, c.Helm.Version, "the defaults apply")
	assert.Empty(t, c.Warnings())
	assert.Equal(t, 3*time.Minute, c.Session.HiddenTabTimeout.D())
	require.NotNil(t, c.Local)
	assert.Equal(t, "/home/ada/.kube", c.Local.Source())
	c.Local.KubeFiles = []string{"/a", "/b"}
	assert.Equal(t, "/a:/b", c.Local.Source())

	o.HiddenTabTimeout = time.Hour
	c, err = config.NewLocal(o)
	require.NoError(t, err)
	assert.Equal(t, time.Hour, c.Session.HiddenTabTimeout.D())

	o.Key = nil
	_, err = config.NewLocal(o)
	require.Error(t, err)
}
