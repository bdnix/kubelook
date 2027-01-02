package files

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/execs"
	"github.com/bdnix/kubelook/internal/kube"
	"github.com/bdnix/kubelook/internal/session"
)

// Deps are the dependencies of the file browser.
type Deps struct {
	Executor         execs.Executor
	Clock            clock.Clock
	Audit            *audit.Recorder
	Enabled          bool
	MaxTransferBytes int64
}

// Target is the container whose files are browsed.
type Target struct{ Cluster, Namespace, Pod, Container string }

// Browser works on the files of containers. Every call stands alone: nothing is kept between two of them.
type Browser struct{ d Deps }

// NewBrowser returns the file browser.
func NewBrowser(d Deps) *Browser { return &Browser{d: d} }

// MaxTransferBytes is the size of the largest file or archive that is sent or received.
func (b *Browser) MaxTransferBytes() int64 { return b.d.MaxTransferBytes }

// container is one call on one container.
type container struct {
	d    Deps
	sess session.Session
	t    Target
}

func (b *Browser) on(sess session.Session, t Target) (*container, error) {
	if !b.d.Enabled {
		return nil, fmt.Errorf("the file browser is not enabled: %w", apperr.ErrNotFound)
	}
	if t.Cluster == "" || t.Namespace == "" || t.Pod == "" {
		return nil, fmt.Errorf("the files need a cluster, a namespace and a pod: %w", apperr.ErrInvalid)
	}
	return &container{d: b.d, sess: sess, t: t}, nil
}

var errNotRecorded = apperr.ErrNotRecorded

// problem is an error that the user reads, with the code the browser knows it by.
func problem(code, message string) *apperr.APIError {
	return &apperr.APIError{Status: http.StatusUnprocessableEntity, Code: code, Message: message}
}

var errFailed = &apperr.APIError{Status: http.StatusInternalServerError, Code: "internal", Message: "The file operation failed."}

// explain makes an error of a command fit for the user. What is not meant for them says only that it failed.
func explain(err error) error {
	var cmd *commandError
	var api *apperr.APIError
	switch {
	case err == nil, errors.As(err, &api):
		return err
	case errors.Is(err, ErrUnsafeArchive):
		return problem("unsafe_archive", err.Error())
	case errors.Is(err, ErrNoUtilities):
		return problem("no_utilities", ErrNoUtilities.Error())
	case errors.Is(err, ErrNoTar):
		return problem("no_tar", ErrNoTar.Error())
	case errors.As(err, &cmd):
		return problem("command_failed", cmd.msg)
	}
	for _, known := range []error{apperr.ErrConflict, apperr.ErrNotFound, apperr.ErrInvalid, apperr.ErrTooLarge, apperr.ErrForbidden} {
		if errors.Is(err, known) {
			return err
		}
	}
	return fmt.Errorf("%w: %w", errFailed, err) // the cause is for the log
}

var errConflict = kube.Mapped("The file changed in the container after you opened it.", apperr.ErrConflict)

// audited records the action as requested, runs it and records the outcome. No record, no action. It returns only after
// the outcome is recorded, so a client that has the answer can rely on the trail.
func (c *container) audited(ctx context.Context, verb, p string, fn func(*audit.Pending) error) error {
	pending, err := c.d.Audit.Begin(ctx, audit.Event{
		Cluster: c.t.Cluster, Namespace: c.t.Namespace, Verb: verb, ResourceKind: "pods", ResourceName: c.t.Pod,
		Details: map[string]any{"container": c.t.Container, "path": p},
	})
	if err != nil {
		return errNotRecorded
	}
	err = fn(pending)
	pending.Done(context.WithoutCancel(ctx), err)
	return explain(err)
}

// Listing is a directory. Skipped counts the lines of ls that could not be read.
type Listing struct {
	Entries []Entry `json:"entries"`
	Skipped int     `json:"skipped"`
}

// List lists a directory.
func (b *Browser) List(ctx context.Context, sess session.Session, t Target, dir string) (Listing, error) {
	c, err := b.on(sess, t)
	if err != nil {
		return Listing{}, err
	}
	p, err := cleanPath(dir)
	if err != nil {
		return Listing{}, err
	}
	out, err := c.runCapture(ctx, listArgv(p), listLimit, nil)
	if err != nil {
		return Listing{}, explain(err)
	}
	entries, skipped := parseListing(out, c.d.Clock.Now())
	return Listing{Entries: entries, Skipped: skipped}, nil
}

func (c *container) stat(ctx context.Context, p string) (Stat, Entry, error) {
	out, err := c.runCapture(ctx, statArgv(p), 64<<10, nil)
	if err != nil {
		return Stat{}, Entry{}, err
	}
	e, ok := parseLine(firstLine(out), c.d.Clock.Now())
	if !ok {
		return Stat{}, Entry{}, fmt.Errorf("the file's details could not be read: %w", apperr.ErrInvalid)
	}
	return Stat{Size: e.Size, Modified: e.Modified}, e, nil
}

// Content is a file as the editor loads it: the start of one that is long, and nothing of one that is not text.
type Content struct {
	Data      []byte `json:"data"`
	Binary    bool   `json:"binary"`
	Truncated bool   `json:"truncated"`
	Stat      Stat   `json:"stat"`
}

// Read reads a file for the editor.
func (b *Browser) Read(ctx context.Context, sess session.Session, t Target, file string) (content Content, err error) {
	c, err := b.on(sess, t)
	if err != nil {
		return Content{}, err
	}
	p, err := cleanPath(file)
	if err != nil {
		return Content{}, err
	}
	err = c.audited(ctx, audit.VerbFileView, p, func(pending *audit.Pending) error {
		st, entry, err := c.stat(ctx, p)
		if err != nil {
			return err
		}
		if entry.Type == "dir" {
			return fmt.Errorf("%s is a directory: %w", p, apperr.ErrInvalid)
		}
		pending.Annotate("size", st.Size)
		out := &capWriter{limit: ReadLimit + 1}
		if err := c.command(ctx, readArgv(p), nil, out); err != nil {
			return err
		}
		data := out.buf.Bytes()
		content = Content{Data: data[:min(len(data), ReadLimit)], Truncated: len(data) > ReadLimit, Stat: st}
		if bytes.IndexByte(data[:min(len(data), binaryProbe)], 0) >= 0 {
			content.Binary, content.Data = true, []byte{}
		}
		return nil
	})
	return content, err
}

// Save writes a file. expect is what it was when the editor opened it, nil for a new one: a file that changed since is
// left alone.
func (b *Browser) Save(ctx context.Context, sess session.Session, t Target, file string, data []byte, expect *Stat) (fresh Stat, err error) {
	c, err := b.on(sess, t)
	if err != nil {
		return Stat{}, err
	}
	p, err := cleanPath(file)
	if err != nil {
		return Stat{}, err
	}
	if err := c.fits(len(data)); err != nil {
		return Stat{}, err
	}
	err = c.audited(ctx, audit.VerbFileSave, p, func(pending *audit.Pending) error {
		pending.Annotate("size", len(data))
		st, _, statErr := c.stat(ctx, p)
		switch {
		case statErr == nil && (expect == nil || *expect != st):
			return errConflict
		case statErr != nil && !errors.Is(statErr, apperr.ErrNotFound):
			return statErr
		case statErr != nil && expect != nil:
			return errConflict // it was there when the editor opened it
		}
		if err := c.command(ctx, saveArgv(p), bytes.NewReader(data), io.Discard); err != nil {
			return err
		}
		fresh, _, err = c.stat(ctx, p)
		return err
	})
	return fresh, err
}

func (c *container) fits(size int) error {
	if int64(size) > c.d.MaxTransferBytes {
		return TooLarge(c.d.MaxTransferBytes)
	}
	return nil
}

// TooLarge is the answer to a transfer over the limit.
func TooLarge(limit int64) error {
	return fmt.Errorf("the transfer is larger than the limit of %d bytes: %w", limit, apperr.ErrTooLarge)
}

// Delete removes a file, or a directory with everything in it when recursive is set.
func (b *Browser) Delete(ctx context.Context, sess session.Session, t Target, file string, recursive bool) error {
	c, err := b.on(sess, t)
	if err != nil {
		return err
	}
	p, err := cleanPath(file)
	if err != nil {
		return err
	}
	argv, err := deleteArgv(p, recursive)
	if err != nil {
		return err
	}
	return c.audited(ctx, audit.VerbFileDelete, p, func(*audit.Pending) error { return c.command(ctx, argv, nil, io.Discard) })
}

// hasTar reports whether tar exists in the container.
func (c *container) hasTar(ctx context.Context) bool {
	_, code, err := c.run(ctx, tarProbeArgv, nil, io.Discard)
	return err == nil && code == 0
}

// Download is what a download will be.
type Download struct {
	Name string `json:"name"` // of the file the browser saves
	tar  bool
	path string
}

// CheckDownload says what a download of the file or directory will be, or why there can be none: once the browser saves a
// file, it has no way to show an error.
func (b *Browser) CheckDownload(ctx context.Context, sess session.Session, t Target, file string) (Download, error) {
	c, err := b.on(sess, t)
	if err != nil {
		return Download{}, err
	}
	dl, err := c.plan(ctx, file)
	return dl, explain(err)
}

func (c *container) plan(ctx context.Context, file string) (Download, error) {
	p, err := cleanPath(file)
	if err != nil {
		return Download{}, err
	}
	_, entry, err := c.stat(ctx, p)
	switch {
	case err != nil:
		return Download{}, err
	case entry.Type != "dir":
		if entry.Size > c.d.MaxTransferBytes {
			return Download{}, TooLarge(c.d.MaxTransferBytes)
		}
		return Download{Name: path.Base(p), path: p}, nil
	case p == "/":
		return Download{}, fmt.Errorf("the root directory cannot be downloaded: %w", apperr.ErrInvalid)
	case !c.hasTar(ctx):
		return Download{}, ErrNoTar
	}
	return Download{Name: path.Base(p) + ".tar", tar: true, path: p}, nil
}

// Download writes a file, or a directory as a tar archive, to what start returns. start is called once it is known that
// there is something to send. An error after that means that what was written is not complete, or not safe.
func (b *Browser) Download(ctx context.Context, sess session.Session, t Target, file string, start func(Download) io.Writer) error {
	c, err := b.on(sess, t)
	if err != nil {
		return err
	}
	p, err := cleanPath(file)
	if err != nil {
		return err
	}
	return c.audited(ctx, audit.VerbFileDownload, p, func(pending *audit.Pending) error {
		dl, err := c.plan(ctx, p)
		if err != nil {
			return err
		}
		out := &limitedWriter{start: func() io.Writer { return start(dl) }, limit: c.d.MaxTransferBytes}
		argv := catArgv(p)
		var dst io.Writer = out
		var guard *tarGuard
		ctx, cancel := context.WithCancel(ctx)
		defer cancel()
		if dl.tar {
			argv = tarCreateArgv(path.Dir(p), path.Base(p))
			guard = newTarGuard(path.Base(p), cancel)
			dst = io.MultiWriter(out, guard)
		}
		runErr := c.command(ctx, argv, nil, dst)
		if guard != nil {
			if verdict := guard.Wait(); verdict != nil {
				return verdict
			}
		}
		if out.over {
			return TooLarge(out.limit)
		}
		if runErr != nil {
			return runErr
		}
		out.begin() // an empty file is a file
		pending.Annotate("size", out.total)
		return nil
	})
}

// Upload puts a file into a directory. Without a name the data is a tar archive, which is extracted there.
func (b *Browser) Upload(ctx context.Context, sess session.Session, t Target, dir, name string, data []byte) error {
	c, err := b.on(sess, t)
	if err != nil {
		return err
	}
	p, err := cleanPath(dir)
	if err != nil {
		return err
	}
	target := p
	if name != "" {
		if err := leafName(name); err != nil {
			return err
		}
		target = path.Join(p, name)
	}
	if err := c.fits(len(data)); err != nil {
		return err
	}
	return c.audited(ctx, audit.VerbFileUpload, target, func(pending *audit.Pending) error {
		pending.Annotate("size", len(data))
		argv, stdin, err := c.uploadCommand(ctx, p, name, data)
		if err != nil {
			return err
		}
		return c.command(ctx, argv, bytes.NewReader(stdin), io.Discard)
	})
}

// uploadCommand decides how the bytes reach the container: a tar made by the browser is validated and extracted; a
// single file goes in a tar made here when tar exists, else straight through tee.
func (c *container) uploadCommand(ctx context.Context, dir, name string, data []byte) (argv []string, stdin []byte, err error) {
	hasTar := c.hasTar(ctx)
	switch {
	case name == "" && !hasTar:
		return nil, nil, ErrNoTar
	case name == "":
		return tarExtractArgv(dir), data, checkTar(bytes.NewReader(data), "")
	case hasTar:
		archive, err := singleFileTar(name, data)
		return tarExtractArgv(dir), archive, err
	}
	return saveArgv(path.Join(dir, name)), data, nil
}
