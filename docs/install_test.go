package docs_test

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fakeCurl answers a URL with the file <URL>.body in $SITE, and fails as curl -f does when there is none.
const fakeCurl = `#!/bin/sh
out=/dev/stdout
while [ $# -gt 1 ]; do
  if [ "$1" = -o ]; then out="$2"; shift; fi
  shift
done
file="$SITE/${1#https://}.body"
[ -f "$file" ] || { echo "curl: 404 $1" >&2; exit 22; }
cat "$file" > "$out"
`

// TestInstallScript runs install.sh with a curl that serves made-up releases.
func TestInstallScript(t *testing.T) {
	name := "kubelook-" + runtime.GOOS + "-" + runtime.GOARCH + ".tar.gz"
	download := "github.com/bdnix/kubelook/releases/download/"
	api := "api.github.com/repos/bdnix/kubelook/"
	link := func(version string) string {
		return fmt.Sprintf("\"browser_download_url\": \"https://%s%s/%s\"\n", download, version, name)
	}
	program := func(version string) string {
		var b bytes.Buffer
		gz := gzip.NewWriter(&b)
		tw := tar.NewWriter(gz)
		body := "#!/bin/sh\necho " + version + "\n"
		require.NoError(t, tw.WriteHeader(&tar.Header{Name: "kubelook", Mode: 0o755, Size: int64(len(body))}))
		_, err := tw.Write([]byte(body))
		require.NoError(t, err)
		require.NoError(t, tw.Close())
		require.NoError(t, gz.Close())
		return b.String()
	}
	site := map[string]string{}
	for _, v := range []string{"v0.9.0-rc.1", "v0.9.0-rc.2", "v1.0.0"} {
		p := program(v)
		site[download+v+"/"+name] = p
		site[download+v+"/checksums.txt"] = fmt.Sprintf("%x  %s\n", sha256.Sum256([]byte(p)), name)
	}
	// The newest release, rc.3, has no files.
	site[api+"releases"] = "\"tag_name\": \"v0.9.0-rc.3\"\n" + link("v0.9.0-rc.2") + link("v0.9.0-rc.1")

	for _, tc := range []struct {
		name    string
		change  map[string]string
		version string
		want    string // "" → the script fails and installs nothing
		says    string
	}{
		{name: "only candidates: the newest with an archive", want: "v0.9.0-rc.2"},
		{name: "a final version comes before candidates", change: map[string]string{api + "releases/latest": link("v1.0.0")}, want: "v1.0.0"},
		{name: "the version asked for", version: "0.9.0-rc.1", want: "v0.9.0-rc.1"},
		{name: "a version that does not exist", version: "7.0.0", says: "could not download"},
		{name: "no release has an archive", change: map[string]string{api + "releases": "[]"}, says: "found no release"},
		{name: "another file than the checksum's", change: map[string]string{download + "v0.9.0-rc.2/" + name: program("bad")}, says: "checksum"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			write := func(path, content string, mode os.FileMode) {
				require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o700))
				require.NoError(t, os.WriteFile(path, []byte(content), mode))
			}
			for _, files := range []map[string]string{site, tc.change} {
				for path, content := range files {
					write(filepath.Join(dir, "site", path+".body"), content, 0o600)
				}
			}
			write(filepath.Join(dir, "bin", "curl"), fakeCurl, 0o700)
			cmd := exec.CommandContext(t.Context(), "sh", filepath.Join(root, "install.sh"))
			cmd.Env = []string{
				"PATH=" + filepath.Join(dir, "bin") + ":" + os.Getenv("PATH"), "HOME=" + dir,
				"SITE=" + filepath.Join(dir, "site"), "KUBELOOK_VERSION=" + tc.version,
			}
			out, err := cmd.CombinedOutput()
			installed := filepath.Join(dir, ".local", "bin", "kubelook")
			if tc.want == "" {
				require.Error(t, err)
				assert.Contains(t, string(out), tc.says)
				assert.NoFileExists(t, installed)
				return
			}
			require.NoError(t, err, string(out))
			assert.Contains(t, string(out), "Installed kubelook "+tc.want)
			got, err := exec.CommandContext(t.Context(), installed).Output() //nolint:gosec // the program made above
			require.NoError(t, err)
			assert.Equal(t, tc.want+"\n", string(got))
		})
	}
}
