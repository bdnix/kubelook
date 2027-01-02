package files

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/bdnix/kubelook/internal/apperr"
	"github.com/bdnix/kubelook/internal/execs"
)

var (
	// ErrNoUtilities means the container lacks the commands the browser needs.
	ErrNoUtilities = errors.New("This container has no shell utilities; the file browser can't work here.") //nolint:revive,staticcheck // shown to the user
	// ErrNoTar means directories cannot be transferred.
	ErrNoTar = errors.New("This container has no tar; only single files can be transferred.") //nolint:revive,staticcheck // shown to the user
)

// commandError is a command that ran and failed; its message is what the command printed on stderr.
type commandError struct{ msg string }

func (e *commandError) Error() string { return e.msg }

// capWriter keeps at most `limit` bytes and remembers whether more arrived.
type capWriter struct {
	buf   bytes.Buffer
	limit int
	over  bool
}

func (w *capWriter) Write(p []byte) (int, error) {
	if room := w.limit - w.buf.Len(); room > 0 {
		w.buf.Write(p[:min(len(p), room)])
	}
	if w.buf.Len() >= w.limit && len(p) > 0 {
		w.over = true
	}
	return len(p), nil
}

// strictWriter fails once more than `limit` bytes were written, so the command is stopped.
type strictWriter struct {
	buf   bytes.Buffer
	limit int
}

func (w *strictWriter) Write(p []byte) (int, error) {
	if w.buf.Len()+len(p) > w.limit {
		return 0, fmt.Errorf("the output is larger than %d bytes: %w", w.limit, apperr.ErrTooLarge)
	}
	return w.buf.Write(p)
}

// run executes one command without a TTY. It returns what the command wrote to stderr (capped) and its exit
// code. A command that cannot be started because the utility is missing is ErrNoUtilities.
func (c *container) run(ctx context.Context, argv []string, stdin io.Reader, stdout io.Writer) (stderr string, code int, err error) {
	errBuf := &capWriter{limit: stderrLimit}
	err = c.d.Executor.Stream(ctx, c.sess, c.t.Cluster,
		execs.ExecRequest{Namespace: c.t.Namespace, Pod: c.t.Pod, Container: c.t.Container, Command: argv, Stdin: stdin != nil},
		execs.StreamIO{Stdin: stdin, Stdout: stdout, Stderr: errBuf})
	text := strings.TrimSpace(errBuf.buf.String())
	var exit *execs.ExitError
	switch {
	case err == nil:
		return text, 0, nil
	case errors.As(err, &exit):
		if exit.Code == 126 || exit.Code == 127 {
			return text, exit.Code, ErrNoUtilities
		}
		return text, exit.Code, nil
	case strings.Contains(err.Error(), "executable file not found") || strings.Contains(err.Error(), "no such file or directory"):
		return text, 127, ErrNoUtilities
	}
	return text, -1, err
}

// check turns a failed command into an error: the files that are missing or forbidden get their own kinds.
func check(stderr string, code int) error {
	if code == 0 {
		return nil
	}
	lower := strings.ToLower(stderr)
	switch {
	case strings.Contains(lower, "no such file"):
		return fmt.Errorf("%s: %w", firstLine(stderr), apperr.ErrNotFound)
	case strings.Contains(lower, "permission denied"), strings.Contains(lower, "read-only file system"):
		return fmt.Errorf("%s: %w", firstLine(stderr), apperr.ErrForbidden)
	case strings.Contains(lower, "is a directory"), strings.Contains(lower, "not a directory"):
		return fmt.Errorf("%s: %w", firstLine(stderr), apperr.ErrInvalid)
	}
	if stderr == "" {
		stderr = fmt.Sprintf("The command failed with exit code %d.", code)
	}
	return &commandError{msg: stderr}
}

func firstLine(s string) string {
	line, _, _ := strings.Cut(s, "\n")
	return line
}

// command runs a command and turns its failure into an error.
func (c *container) command(ctx context.Context, argv []string, stdin io.Reader, stdout io.Writer) error {
	stderr, code, err := c.run(ctx, argv, stdin, stdout)
	if err != nil {
		return err
	}
	return check(stderr, code)
}

// runCapture runs a command whose whole output is wanted, up to `limit` bytes.
func (c *container) runCapture(ctx context.Context, argv []string, limit int, stdin io.Reader) (string, error) {
	out := &strictWriter{limit: limit}
	if err := c.command(ctx, argv, stdin, out); err != nil {
		return "", err
	}
	return out.buf.String(), nil
}

// limitedWriter passes on what it is given, to a writer it gets with the first byte. Past `limit` it fails, which stops the
// command.
type limitedWriter struct {
	start func() io.Writer
	limit int64

	to    io.Writer
	total int64
	over  bool
}

func (w *limitedWriter) begin() {
	if w.to == nil {
		w.to = w.start()
	}
}

func (w *limitedWriter) Write(p []byte) (int, error) {
	if len(p) == 0 {
		return 0, nil
	}
	if w.total+int64(len(p)) > w.limit {
		w.over = true
		return 0, TooLarge(w.limit)
	}
	w.begin()
	n, err := w.to.Write(p)
	w.total += int64(n)
	return n, err
}
