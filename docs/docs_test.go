// Package docs_test checks that the documentation keeps up with the code: every setting the program reads is
// documented somewhere, and every relative link in the Markdown leads to a file. It does not depend on how the
// documents are organised, so moving or splitting them needs no change here.
package docs_test

import (
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/config"
)

const root = ".."

// markdown is every Markdown file of the repository outside dependencies and the archived plans.
func markdown(t *testing.T) []string {
	t.Helper()
	var files []string
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			switch d.Name() {
			case "node_modules", ".git", "plans", "dist", "coverage":
				return filepath.SkipDir
			}
			return nil
		}
		if strings.HasSuffix(path, ".md") {
			files = append(files, path)
		}
		return nil
	})
	require.NoError(t, err)
	require.NotEmpty(t, files)
	return files
}

// documentation is the text of the documents an operator reads: docs/ and the READMEs.
func documentation(t *testing.T) string {
	t.Helper()
	var b strings.Builder
	for _, f := range markdown(t) {
		if strings.HasPrefix(f, filepath.Join(root, "docs")) || filepath.Base(f) == "README.md" {
			data, err := os.ReadFile(f)
			require.NoError(t, err)
			b.Write(data)
		}
	}
	return b.String()
}

// keysOf lists the dotted keys of the configuration file: the leaves of the structure, with a slice or a map of
// plain values counted as one key and the module switches written as modules.<name>.enabled.
func keysOf(t reflect.Type, prefix string) []string {
	var out []string
	for i := 0; i < t.NumField(); i++ {
		f := t.Field(i)
		name := strings.Split(f.Tag.Get("json"), ",")[0]
		if name == "-" || (name == "" && !f.Anonymous) {
			continue
		}
		key := prefix
		if name != "" {
			key = prefix + name
		}
		switch {
		case f.Anonymous && name == "": // an embedded struct (Toggle) is flattened
			out = append(out, keysOf(f.Type, prefix)...)
		case f.Type.Kind() == reflect.Map && f.Type.Elem() == reflect.TypeOf(config.Module{}):
			out = append(out, key+".<name>.enabled")
		case f.Type.Kind() == reflect.Struct && f.Type != reflect.TypeOf(config.Duration(0)):
			out = append(out, keysOf(f.Type, key+".")...)
		default:
			out = append(out, key)
		}
	}
	return out
}

func TestEveryConfigurationKeyIsDocumented(t *testing.T) {
	keys := keysOf(reflect.TypeOf(config.Config{}), "")
	// The list is not empty by accident: these keys exist, and none of the secrets or internals is in it.
	for _, want := range []string{"server.publicURL", "vault.candidateRoles", "fileBrowser.maxTransferBytes",
		"modules.<name>.enabled", "egress.blockLocalAddresses"} {
		require.Contains(t, keys, want)
	}
	require.NotContains(t, keys, "EncryptionKey")

	docs := documentation(t)
	for _, k := range keys {
		assert.Contains(t, docs, "`"+k+"`", "the configuration key %s is not documented", k)
	}
}

var variable = regexp.MustCompile(`KUBELOOK_[A-Z_]+`)

// TestEveryEnvironmentVariableIsDocumented covers the variables the program reads, not those of the test-support
// packages.
func TestEveryEnvironmentVariableIsDocumented(t *testing.T) {
	vars := map[string]bool{}
	for _, dir := range []string{"cmd", "internal"} {
		err := filepath.WalkDir(filepath.Join(root, dir), func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() && (d.Name() == "testutil" || d.Name() == "storetest") {
				return filepath.SkipDir
			}
			if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
				return nil
			}
			data, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			for _, v := range variable.FindAllString(string(data), -1) {
				vars[v] = true
			}
			return nil
		})
		require.NoError(t, err)
	}
	require.Contains(t, vars, "KUBELOOK_DATABASE_URL")

	docs := documentation(t)
	names := make([]string, 0, len(vars))
	for v := range vars {
		names = append(names, v)
	}
	sort.Strings(names)
	for _, v := range names {
		assert.Contains(t, docs, "`"+v+"`", "the environment variable %s is not documented", v)
	}
}

var (
	link  = regexp.MustCompile(`(?:\]\(|src(?:set)?=")([^)\s"]+)`)
	fence = regexp.MustCompile("(?ms)^```.*?^```")
)

// TestEveryRelativeLinkLeadsToAFile covers Markdown links and the pictures of HTML in it. It ignores links inside code fences, which are examples.
func TestEveryRelativeLinkLeadsToAFile(t *testing.T) {
	for _, f := range markdown(t) {
		data, err := os.ReadFile(f)
		require.NoError(t, err)
		text := fence.ReplaceAllString(string(data), "")
		for _, m := range link.FindAllStringSubmatch(text, -1) {
			target := m[1]
			if strings.Contains(target, "://") || strings.HasPrefix(target, "#") || strings.HasPrefix(target, "mailto:") {
				continue
			}
			path := strings.SplitN(target, "#", 2)[0]
			_, err := os.Stat(filepath.Join(filepath.Dir(f), path))
			assert.NoError(t, err, "%s links to %s, which does not exist", f, target)
		}
	}
}

var (
	published = regexp.MustCompile(`(?:releases/download/v|charts/kubelook --version )(\d[\w.-]*)`)
	archive   = regexp.MustCompile(`kubelook-(darwin|linux|windows)-(amd64|arm64)(\.tar\.gz|\.zip)`)
)

// TestTheDownloadCommandsNameTheCurrentRelease: release-please changes VERSION and these commands together, between its
// comments (release-please-config.json).
func TestTheDownloadCommandsNameTheCurrentRelease(t *testing.T) {
	version, err := os.ReadFile(filepath.Join(root, "VERSION"))
	require.NoError(t, err)
	for _, f := range []string{"README.md", "docs/local.md"} {
		data, err := os.ReadFile(filepath.Join(root, f))
		require.NoError(t, err)
		found := published.FindAllStringSubmatch(string(data), -1)
		assert.NotEmpty(t, found, f)
		for _, m := range found {
			assert.Equal(t, strings.TrimSpace(string(version)), m[1], "%s: %s", f, m[0])
		}
	}
}

// TestEveryDocumentedArchiveIsBuilt compares the archives the documents name with the systems the pipeline builds for.
func TestEveryDocumentedArchiveIsBuilt(t *testing.T) {
	ci, err := os.ReadFile(filepath.Join(root, ".github/workflows/ci.yml"))
	require.NoError(t, err)
	targets := regexp.MustCompile(`for target in ([\w -]+); do`).FindStringSubmatch(string(ci))
	require.NotNil(t, targets)
	built := []string{}
	for _, system := range strings.Fields(targets[1]) {
		ext := ".tar.gz"
		if strings.HasPrefix(system, "windows-") {
			ext = ".zip"
		}
		built = append(built, "kubelook-"+system+ext)
	}
	assert.Subset(t, built, archive.FindAllString(documentation(t), -1))
	local, err := os.ReadFile("local.md")
	require.NoError(t, err)
	for _, name := range built {
		assert.Contains(t, string(local), "`"+name+"`", "docs/local.md lists every archive")
	}
}
