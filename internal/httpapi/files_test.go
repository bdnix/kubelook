package httpapi_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/execs"
	"github.com/bdnix/kubelook/internal/files"
	"github.com/bdnix/kubelook/internal/httpapi"
	"github.com/bdnix/kubelook/internal/session"
	"github.com/bdnix/kubelook/internal/testutil"
)

// container answers the commands of the file browser.
type container func(ctx context.Context, argv []string, stdin io.Reader, stdout io.Writer) error

func (c container) Stream(ctx context.Context, _ session.Session, _ string, r execs.ExecRequest, s execs.StreamIO) error {
	return c(ctx, r.Command, s.Stdin, s.Stdout)
}

func withFiles(t *testing.T, c container) *credEnv {
	t.Helper()
	e := newCredEnv(t)
	n := 0
	e.deps.Files = files.NewBrowser(files.Deps{
		Executor: c, Clock: e.fake, Enabled: true, MaxTransferBytes: 100,
		Audit: audit.NewRecorder(e.db, e.fake, e.auditOut, func() string { n++; return fmt.Sprintf("f%d", n) }),
	})
	return e
}

const filesOf = "/api/v1/clusters/v:prod/files"

func inPod(path, query string) string {
	return filesOf + path + "?namespace=ns&pod=web-1&container=app" + query
}

func TestFiles_ListReadSaveDelete(t *testing.T) {
	content := "hello"
	deleted := ""
	e := withFiles(t, func(_ context.Context, argv []string, stdin io.Reader, stdout io.Writer) error {
		switch argv[0] {
		case "ls":
			size := map[bool]string{true: "5", false: "6"}[content == "hello"]
			_, _ = io.WriteString(stdout, "-rw-r--r-- 1 root root "+size+" Nov 14 10:00 a.txt\n")
		case "head":
			_, _ = io.WriteString(stdout, content)
		case "tee":
			b, _ := io.ReadAll(stdin)
			content = string(b)
		case "rm":
			deleted = strings.Join(argv, " ")
		}
		return nil
	})
	rec := e.post(http.MethodGet, inPod("", "&path=/tmp"), "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), `"name":"a.txt"`)
	rec = e.post(http.MethodGet, inPod("/content", "&path=/tmp/a.txt"), "")
	assert.Contains(t, rec.Body.String(), `"data":"aGVsbG8="`)
	modified := "2026-11-14T10:00:00Z"
	assert.Contains(t, rec.Body.String(), modified)

	rec = e.post(http.MethodPut, inPod("/content", "&path=/tmp/a.txt&expectSize=5&expectModified="+modified), "hello!")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"stat":{"size":6,"modified":"`+modified+`"}}`, rec.Body.String())
	assert.Equal(t, "hello!", content, "as it was sent")
	rec = e.post(http.MethodPut, inPod("/content", "&path=/tmp/a.txt&expectSize=5&expectModified="+modified), "again")
	assert.Equal(t, http.StatusConflict, rec.Code)
	assert.Equal(t, http.StatusBadRequest, e.post(http.MethodPut, inPod("/content", "&path=/a&expectSize=x"), "").Code)
	assert.Equal(t, http.StatusRequestEntityTooLarge, e.post(http.MethodPut, inPod("/content", "&path=/a"), strings.Repeat("x", 101)).Code)

	assert.Equal(t, http.StatusOK, e.post(http.MethodDelete, inPod("", "&path=/tmp/d&recursive=true"), "").Code)
	assert.Equal(t, "rm -rf -- /tmp/d", deleted)
	assert.Equal(t, http.StatusBadRequest, e.post(http.MethodGet, filesOf+"?path=/", "").Code, "no pod")
}

func TestFiles_Upload(t *testing.T) {
	var got string
	e := withFiles(t, func(_ context.Context, argv []string, stdin io.Reader, _ io.Writer) error {
		if argv[0] == "tar" {
			return &execs.ExitError{Code: 127}
		}
		b, _ := io.ReadAll(stdin)
		got = strings.Join(argv, " ") + ": " + string(b)
		return nil
	})
	require.Equal(t, http.StatusOK, e.post(http.MethodPost, inPod("/upload", "&path=/tmp&name=a%20b"), "\x00raw").Code)
	assert.Equal(t, "tee -- /tmp/a b: \x00raw", got)
	assert.Equal(t, http.StatusRequestEntityTooLarge, e.post(http.MethodPost, inPod("/upload", "&path=/tmp&name=a"), strings.Repeat("x", 101)).Code)
	rec := e.post(http.MethodPost, inPod("/upload", "&path=/tmp"), "a tar")
	assert.Equal(t, http.StatusUnprocessableEntity, rec.Code)
	assert.Contains(t, rec.Body.String(), "no_tar")
}

// oneFile is a container with one file, whose content send writes.
func oneFile(send func(ctx context.Context, w io.Writer) error) container {
	return func(ctx context.Context, argv []string, _ io.Reader, w io.Writer) error {
		if argv[0] == "ls" {
			_, err := io.WriteString(w, "-rw-r--r-- 1 root root 3 Nov 14 10:00 x\n")
			return err
		}
		return send(ctx, w)
	}
}

func TestFiles_Download(t *testing.T) {
	e := withFiles(t, oneFile(func(_ context.Context, w io.Writer) error { _, err := w.Write([]byte("\x00\x01\x02")); return err }))
	rec := e.post(http.MethodGet, inPod("/download/check", "&path=/tmp/r%C3%A9sum%C3%A9"), "")
	assert.JSONEq(t, `{"name":"résumé"}`, rec.Body.String())
	rec = e.post(http.MethodGet, inPod("/download", "&path=/tmp/r%C3%A9sum%C3%A9"), "")
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, []byte{0, 1, 2}, rec.Body.Bytes())
	assert.Equal(t, "attachment; filename*=utf-8''r%C3%A9sum%C3%A9", rec.Header().Get("Content-Disposition"))
	assert.Equal(t, "application/octet-stream", rec.Header().Get("Content-Type"))
	assert.Equal(t, "nosniff", rec.Header().Get("X-Content-Type-Options"))

	refused := withFiles(t, oneFile(func(context.Context, io.Writer) error { return errors.New("secret detail") }))
	rec = refused.post(http.MethodGet, inPod("/download", "&path=/x"), "")
	assert.Equal(t, http.StatusInternalServerError, rec.Code)
	assert.Contains(t, rec.Body.String(), "The file operation failed.")
	assert.NotContains(t, rec.Body.String(), "secret detail")
	assert.Equal(t, http.StatusUnauthorized, refused.doWithSession(http.MethodGet, inPod("/download", "&path=/x"), "", "").Code)
}

func TestFiles_Download_ThatFailsHalfWay_IsCutOff(t *testing.T) {
	e := withFiles(t, oneFile(func(_ context.Context, w io.Writer) error {
		for range 20 {
			if _, err := w.Write(bytes.Repeat([]byte("x"), 10)); err != nil {
				return err // over the limit
			}
		}
		return nil
	}))
	srv := httptest.NewServer(httpapi.New(e.deps))
	t.Cleanup(srv.Close)
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+inPod("/download", "&path=/x"), nil)
	require.NoError(t, err)
	req.AddCookie(&http.Cookie{Name: "kubelook_session", Value: e.id})
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return // cut off before anything arrived
	}
	defer func() { _ = resp.Body.Close() }()
	_, err = io.ReadAll(resp.Body)
	assert.Error(t, err, "the browser must not take it for the whole file")
}

func TestFiles_ATransferEndsWithTheSession(t *testing.T) {
	started, ended := make(chan struct{}), make(chan error, 1)
	e := withFiles(t, oneFile(func(ctx context.Context, _ io.Writer) error {
		close(started)
		<-ctx.Done()
		ended <- ctx.Err()
		return ctx.Err()
	}))
	done := make(chan struct{})
	go func() { defer close(done); e.post(http.MethodGet, inPod("/download", "&path=/x"), "") }()
	testutil.Recv(t, started)
	require.NoError(t, e.deps.Sessions.End(t.Context(), session.Hash(e.id)))
	require.ErrorIs(t, testutil.Recv(t, ended), context.Canceled)
	testutil.Recv(t, done)
}
