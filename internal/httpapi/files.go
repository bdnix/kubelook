package httpapi

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"

	"github.com/bdnix/kubelook/internal/files"
	"github.com/bdnix/kubelook/internal/session"
)

// registerFiles mounts the file browser. Each call names the container and the path in its query, and file contents travel
// as they are: a transfer is an ordinary request, which does not need the tab that started it to be connected.
func (d Deps) registerFiles(mux *http.ServeMux) {
	if d.Files == nil {
		return
	}
	const base = "/api/v1/clusters/{cluster}/files"
	mux.HandleFunc("GET "+base, d.files(func(ctx context.Context, c filesCall) (any, error) {
		return d.Files.List(ctx, c.sess, c.target, c.path)
	}))
	mux.HandleFunc("GET "+base+"/content", d.files(func(ctx context.Context, c filesCall) (any, error) {
		return d.Files.Read(ctx, c.sess, c.target, c.path)
	}))
	mux.HandleFunc("PUT "+base+"/content", d.files(func(ctx context.Context, c filesCall) (any, error) {
		expect, err := expected(c.r)
		if err != nil {
			return nil, err
		}
		data, err := d.fileBody(c)
		if err != nil {
			return nil, err
		}
		stat, err := d.Files.Save(ctx, c.sess, c.target, c.path, data, expect)
		return map[string]any{"stat": stat}, err
	}))
	mux.HandleFunc("DELETE "+base, d.files(func(ctx context.Context, c filesCall) (any, error) {
		return struct{}{}, d.Files.Delete(ctx, c.sess, c.target, c.path, c.r.URL.Query().Get("recursive") == "true")
	}))
	mux.HandleFunc("POST "+base+"/upload", d.files(func(ctx context.Context, c filesCall) (any, error) {
		data, err := d.fileBody(c)
		if err != nil {
			return nil, err
		}
		return struct{}{}, d.Files.Upload(ctx, c.sess, c.target, c.path, c.r.URL.Query().Get("name"), data)
	}))
	mux.HandleFunc("GET "+base+"/download/check", d.files(func(ctx context.Context, c filesCall) (any, error) {
		return d.Files.CheckDownload(ctx, c.sess, c.target, c.path)
	}))
	mux.HandleFunc("GET "+base+"/download", d.downloadFile)
}

// filesCall is one request of the file browser.
type filesCall struct {
	w      http.ResponseWriter
	r      *http.Request
	sess   session.Session
	target files.Target
	path   string
}

// filesRequest reads what every request has. The context it returns ends with the session: a transfer is a stream like a log.
func (d Deps) filesRequest(w http.ResponseWriter, r *http.Request) (c filesCall, ctx context.Context, done func(), ok bool) {
	s, ok := d.sessionOrFail(w, r)
	if !ok {
		return c, nil, nil, false
	}
	q := r.URL.Query()
	c = filesCall{w: w, r: r, sess: s, path: q.Get("path"), target: files.Target{
		Cluster: r.PathValue("cluster"), Namespace: q.Get("namespace"), Pod: q.Get("pod"), Container: q.Get("container"),
	}}
	ctx, cancel := context.WithCancel(r.Context())
	done = cancel
	if d.Sessions != nil {
		unregister := d.Sessions.Registry().Register(s.Hash, session.Streams, func() error { cancel(); return nil })
		done = func() { unregister(); cancel() }
	}
	return c, ctx, done, true
}

func (d Deps) files(fn func(context.Context, filesCall) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, ctx, done, ok := d.filesRequest(w, r)
		if !ok {
			return
		}
		defer done()
		v, err := fn(ctx, c)
		d.writeResult(w, r, v, err)
	}
}

// fileBody reads the contents of a file from the body.
func (d Deps) fileBody(c filesCall) ([]byte, error) {
	limit := d.Files.MaxTransferBytes()
	b, err := io.ReadAll(http.MaxBytesReader(c.w, c.r.Body, limit))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		return nil, files.TooLarge(limit)
	}
	if err != nil {
		return nil, fmt.Errorf("reading the file: %w: %w", ErrInvalid, err)
	}
	return b, nil
}

// expected reads what the file was when the editor opened it; nil for a new file.
func expected(r *http.Request) (*files.Stat, error) {
	q := r.URL.Query()
	if !q.Has("expectSize") {
		return nil, nil //nolint:nilnil // a new file is a normal case
	}
	size, err := strconv.ParseInt(q.Get("expectSize"), 10, 64)
	if err != nil {
		return nil, fmt.Errorf("expectSize must be a number: %w", ErrInvalid)
	}
	return &files.Stat{Size: size, Modified: q.Get("expectModified")}, nil
}

// downloadFile sends a file, or a directory as a tar archive, for the browser to save.
func (d Deps) downloadFile(w http.ResponseWriter, r *http.Request) {
	c, ctx, done, ok := d.filesRequest(w, r)
	if !ok {
		return
	}
	defer done()
	started := false
	err := d.Files.Download(ctx, c.sess, c.target, c.path, func(dl files.Download) io.Writer {
		started = true
		h := w.Header()
		h.Set("Content-Type", "application/octet-stream")
		h.Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": dl.Name}))
		h.Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)
		return w
	})
	switch {
	case err != nil && started:
		// Part of it is on its way. Cutting the connection is the only way to tell the browser that it is no good.
		panic(http.ErrAbortHandler)
	case err != nil:
		writeError(w, r, d.Log, err)
	}
}
