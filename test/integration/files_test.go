//go:build integration

package integration

import (
	"archive/tar"
	"bytes"
	"encoding/json"
	"io"
	"maps"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/test/integration/it"
)

// fileSession is the file browser on one container.
type fileSession struct {
	t     *testing.T
	c     *it.Client
	query string
}

func openFiles(t *testing.T, sub string) *fileSession {
	t.Helper()
	c := devopsClient(t, sub)
	return &fileSession{t: t, c: c, query: url.Values{"namespace": {"demo"}, "pod": {podOf(t, "alpha", "shell")}}.Encode()}
}

// call sends a request for a path in the container and returns the status and the body.
func (f *fileSession) call(method, what, path string, extra url.Values, body []byte) (int, []byte) {
	f.t.Helper()
	extra = maps.Clone(extra)
	if extra == nil {
		extra = url.Values{}
	}
	extra.Set("path", path)
	return f.c.Do(method, "/api/v1/clusters/v:alpha/files"+what+"?"+f.query+"&"+extra.Encode(), body, map[string]string{"Content-Type": "application/octet-stream"})
}

func TestFiles_ListSaveReadAndAStaleSaveConflicts(t *testing.T) {
	f := openFiles(t, "files-basic")

	status, out := f.call(http.MethodGet, "", "/etc", nil, nil)
	require.Equal(t, http.StatusOK, status, "%s", out)
	assert.Contains(t, string(out), "passwd")

	status, out = f.call(http.MethodPut, "/content", "/tmp/a.txt", nil, []byte("hello"))
	require.Equal(t, http.StatusOK, status, "%s", out)
	status, out = f.call(http.MethodGet, "/content", "/tmp/a.txt", nil, nil)
	require.Equal(t, http.StatusOK, status, "%s", out)
	var read struct {
		Data []byte
		Stat struct {
			Size     int64
			Modified string
		}
	}
	require.NoError(t, json.Unmarshal(out, &read))
	assert.Equal(t, "hello", string(read.Data))

	// the file is changed behind the editor's back, then saved with the old stat
	stale := url.Values{"expectSize": {strconv.FormatInt(read.Stat.Size, 10)}, "expectModified": {read.Stat.Modified}}
	status, out = f.call(http.MethodPut, "/content", "/tmp/a.txt", stale, []byte("changed elsewhere!"))
	require.Equal(t, http.StatusOK, status, "%s", out)
	status, out = f.call(http.MethodPut, "/content", "/tmp/a.txt", stale, []byte("mine"))
	assert.Equal(t, http.StatusConflict, status, "%s", out)
}

func TestFiles_ANameWithShellSyntaxIsCreatedLiterally(t *testing.T) {
	f := openFiles(t, "files-literal")
	status, out := f.call(http.MethodPut, "/content", "/tmp/$(touch pwned)", nil, []byte("x"))
	require.Equal(t, http.StatusOK, status, "%s", out)
	_, out = f.call(http.MethodGet, "", "/tmp", nil, nil)
	assert.Contains(t, string(out), "$(touch pwned)")
	assert.NotContains(t, string(out), `"name":"pwned"`)
}

func tarOf(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	for name, body := range files {
		require.NoError(t, tw.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(body)), Typeflag: tar.TypeReg}))
		_, err := tw.Write([]byte(body))
		require.NoError(t, err)
	}
	require.NoError(t, tw.Close())
	return buf.Bytes()
}

func TestFiles_UploadATarAndDownloadTheDirectoryAsATar(t *testing.T) {
	f := openFiles(t, "files-transfer")
	status, out := f.call(http.MethodPost, "/upload", "/tmp", nil, tarOf(t, map[string]string{"up/one.txt": "1", "up/two.txt": "2"}))
	require.Equal(t, http.StatusOK, status, "%s", out)
	status, out = f.call(http.MethodGet, "/download/check", "/tmp/up", nil, nil)
	require.Equal(t, http.StatusOK, status, "%s", out)
	assert.JSONEq(t, `{"name":"up.tar"}`, string(out))
	status, archive := f.call(http.MethodGet, "/download", "/tmp/up", nil, nil)
	require.Equal(t, http.StatusOK, status, "%s", archive)
	found := map[string]bool{}
	tr := tar.NewReader(bytes.NewReader(archive))
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		require.NoError(t, err)
		found[strings.TrimPrefix(h.Name, "./")] = true
	}
	assert.True(t, found["one.txt"] || found["up/one.txt"], "one.txt is in the archive: %v", found)
	assert.True(t, found["two.txt"] || found["up/two.txt"], "two.txt is in the archive: %v", found)
}

func TestFiles_AnUploadOverTheLimitIsTooLarge(t *testing.T) {
	f := openFiles(t, "files-large")
	status, out := f.call(http.MethodPost, "/upload", "/tmp", url.Values{"name": {"big.bin"}}, bytes.Repeat([]byte("x"), 2<<20)) // the configured limit is 1 MiB
	require.Equal(t, http.StatusRequestEntityTooLarge, status, "an oversized upload must be refused")
	assert.Contains(t, string(out), "too_large")
}
