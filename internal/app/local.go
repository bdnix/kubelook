package app

import (
	"bufio"
	"context"
	"crypto/rand"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"runtime"
	"strconv"
	"syscall"

	"github.com/bdnix/kubelook/internal/audit"
	"github.com/bdnix/kubelook/internal/clock"
	"github.com/bdnix/kubelook/internal/config"
	"github.com/bdnix/kubelook/internal/kubeconfig"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/version"
)

// localPort is fixed because a browser keeps the saved copies of Vault tokens per address.
const localPort = 7654

// localHost is the address and not the name localhost: a cookie of 127.0.0.1 is not sent to the development servers
// people open as localhost.
const localHost = "127.0.0.1"

// windowsAddressInUse is WSAEADDRINUSE, which Windows answers in place of EADDRINUSE. No other system has an error 10048.
const windowsAddressInUse = syscall.Errno(10048)

// LocalOptions are the inputs of Local.
type LocalOptions struct {
	KubeDir      string   // directory with kubeconfigs, or one kubeconfig
	KubeFiles    []string // take the place of KubeDir
	VaultAddress string
	Port         int    // 0 → any free one
	DataDir      string // the key, the database and the log
	UserName     string
	Stdin        io.Reader // each line asks for a new link
	Stdout       io.Writer
	// OpenBrowser shows the link; nil → nothing does.
	OpenBrowser func(link string) error
	// OnReady is called once the server is accepting connections (tests).
	OnReady func(Ready)
}

// localKeyBytes is the size of the encryption key.
const localKeyBytes = 32

const localUsage = `usage: kubelook local [flags]

Runs Kubelook on this computer, for you alone, and opens it in your browser.

`

// local is the command `kubelook local`.
func local(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer, getenv func(string) string) int {
	o := LocalOptions{Stdin: stdin, Stdout: stdout, UserName: userName(getenv)}
	fl := flag.NewFlagSet("local", flag.ContinueOnError)
	fl.SetOutput(stderr)
	fl.Usage = func() {
		_, _ = fmt.Fprint(stderr, localUsage)
		fl.PrintDefaults()
	}
	noBrowser := fl.Bool("no-browser", false, "only print the link")
	fl.StringVar(&o.KubeDir, "kube-dir", "", "`directory` with your kubeconfigs, or one kubeconfig (default: the files in $KUBECONFIG, or ~/.kube)")
	fl.StringVar(&o.VaultAddress, "vault-url", getenv("VAULT_ADDR"), "`address` to fill in when you add a Vault token (default: $VAULT_ADDR)")
	fl.IntVar(&o.Port, "port", localPort, "port to listen on, on this computer only")
	fl.StringVar(&o.DataDir, "data-dir", "", "`directory` for Kubelook's key, database and log (default: kubelook in your configuration directory)")
	switch err := fl.Parse(args); {
	case errors.Is(err, flag.ErrHelp):
		return 0
	case err != nil:
		return 2
	case fl.NArg() > 0:
		_, _ = fmt.Fprintf(stderr, "local: unexpected argument %q\n", fl.Arg(0))
		return 2
	}
	if !*noBrowser {
		o.OpenBrowser = browserOpener(ctx, runtime.GOOS, getenv)
	}
	if err := o.complete(getenv); err != nil {
		_, _ = fmt.Fprintf(stderr, "local: %v\n", err)
		return 1
	}
	if err := Local(ctx, o); err != nil {
		_, _ = fmt.Fprintf(stderr, "local: %v\n", err)
		return 1
	}
	return 0
}

// complete fills in the directories that were not given.
func (o *LocalOptions) complete(getenv func(string) string) error {
	if o.KubeDir != "" {
		if _, err := os.Stat(o.KubeDir); err != nil {
			return fmt.Errorf("--kube-dir: %w", err)
		}
	} else {
		o.KubeFiles = filepath.SplitList(getenv("KUBECONFIG"))
		home, err := os.UserHomeDir()
		if err != nil {
			return err
		}
		o.KubeDir = filepath.Join(home, ".kube")
	}
	if o.DataDir == "" {
		dir, err := os.UserConfigDir()
		if err != nil {
			return err
		}
		o.DataDir = filepath.Join(dir, "kubelook")
	}
	var err error
	o.DataDir, err = filepath.Abs(o.DataDir) // the database is named by a URL, which has no relative path
	return err
}

func userName(getenv func(string) string) string {
	if u, err := user.Current(); err == nil {
		if u.Name != "" {
			return u.Name
		}
		return u.Username
	}
	if n := getenv("USER"); n != "" {
		return n
	}
	return "You"
}

// browserOpener returns what opens a link in the browser of the desktop, or nil when there is none.
func browserOpener(ctx context.Context, goos string, getenv func(string) string) func(string) error {
	command := []string{"xdg-open"}
	switch {
	case goos == "darwin":
		command = []string{"open"}
	case goos == "windows":
		command = []string{"rundll32", "url.dll,FileProtocolHandler"}
	case getenv("DISPLAY") == "" && getenv("WAYLAND_DISPLAY") == "":
		return nil // no desktop: xdg-open could start a text browser in this terminal
	}
	return func(link string) error {
		cmd := exec.CommandContext(context.WithoutCancel(ctx), command[0], append(command[1:], link)...) //nolint:gosec // a fixed program with our own link
		if err := cmd.Start(); err != nil {
			return err
		}
		go func() { _ = cmd.Wait() }()
		return nil
	}
}

// Local runs Kubelook on this computer, for the person who started it, until ctx is done.
func Local(ctx context.Context, o LocalOptions) error {
	if err := os.MkdirAll(o.DataDir, 0o700); err != nil {
		return fmt.Errorf("creating the data directory: %w", err)
	}
	key, err := localKey(filepath.Join(o.DataDir, "key"))
	if err != nil {
		return err
	}
	ln, err := (&net.ListenConfig{}).Listen(ctx, "tcp", net.JoinHostPort(localHost, strconv.Itoa(o.Port)))
	if errors.Is(err, syscall.EADDRINUSE) || errors.Is(err, windowsAddressInUse) {
		return fmt.Errorf("port %d is in use. Is Kubelook running already? Otherwise choose another one with --port", o.Port)
	}
	if err != nil {
		return fmt.Errorf("listening on this computer: %w", err)
	}
	defer func() { _ = ln.Close() }() // Serve closes it too, once it runs
	cfg, err := config.NewLocal(config.LocalOptions{
		Local:   config.Local{UserName: o.UserName, KubeDir: o.KubeDir, KubeFiles: o.KubeFiles},
		Address: ln.Addr().String(), DatabaseFile: filepath.Join(o.DataDir, "kubelook.db"), Key: key, VaultAddress: o.VaultAddress,
	})
	if err != nil {
		return err
	}
	logPath := filepath.Join(o.DataDir, "kubelook.log")
	logFile, err := os.OpenFile(logPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600) //nolint:gosec // in the user's own data directory
	if err != nil {
		return fmt.Errorf("creating the log: %w", err)
	}
	defer func() { _ = logFile.Close() }()
	return Serve(ctx, cfg, ServeOptions{Listener: ln, Stdout: logFile, OnReady: func(r Ready) {
		o.announce(r, logPath)
		if o.OnReady != nil {
			o.OnReady(r)
		}
	}})
}

// announce prints the link, shows it in the browser, and prints a new one for every line of input.
func (o LocalOptions) announce(r Ready, logPath string) {
	say := func(format string, a ...any) { _, _ = fmt.Fprintf(o.Stdout, format, a...) }
	link, err := r.NewLink()
	if err != nil {
		say("%v\n", err)
		return
	}
	say("Kubelook %s runs on this computer, for you alone:\n\n  %s\n\n", version.Version, link)
	say("Kubeconfigs  %s\nLog          %s\n\n", r.Kubeconfigs, logPath)
	say("The link works once. Press Enter for a new one, Ctrl+C to stop.\n")
	if o.OpenBrowser != nil {
		if err := o.OpenBrowser(link); err != nil {
			say("Your browser could not be opened, so open the link yourself.\n")
		}
	}
	if o.Stdin == nil {
		return
	}
	go func() {
		for in := bufio.NewScanner(o.Stdin); in.Scan(); {
			if link, err := r.NewLink(); err == nil {
				say("\n  %s\n\n", link)
			}
		}
	}()
}

// localKey reads the encryption key, and makes one the first time.
func localKey(path string) ([]byte, error) {
	key, err := os.ReadFile(path) //nolint:gosec // in the user's own data directory
	if errors.Is(err, fs.ErrNotExist) {
		key = make([]byte, localKeyBytes)
		if _, err := rand.Read(key); err != nil {
			return nil, fmt.Errorf("making a key: %w", err)
		}
		if err := os.WriteFile(path, key, 0o600); err != nil {
			return nil, fmt.Errorf("saving the key: %w", err)
		}
		return key, nil
	}
	if err != nil {
		return nil, fmt.Errorf("reading the key: %w", err)
	}
	if len(key) != localKeyBytes {
		return nil, fmt.Errorf("%s is not a key of Kubelook. Remove it to start with a new one; saved Vault tokens must then be entered again", path)
	}
	return key, nil
}

// onlyHost answers only requests made to the address in publicURL. A page of another site that has its own name point at
// this computer (DNS rebinding) sends that name. localhost is sent on to the address.
func onlyHost(publicURL *url.URL, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Host {
		case publicURL.Host:
			next.ServeHTTP(w, r)
		case "localhost:" + publicURL.Port():
			http.Redirect(w, r, publicURL.String()+r.URL.RequestURI(), http.StatusTemporaryRedirect) //nolint:gosec // to this server itself
		default:
			http.Error(w, "Open Kubelook at "+publicURL.String(), http.StatusMisdirectedRequest)
		}
	})
}

// newLocalKubeconfigs reads the kubeconfigs of the configuration's local part.
func newLocalKubeconfigs(cfg *config.Config, log *slog.Logger) *kubeconfig.Local {
	if cfg.Local == nil {
		return nil
	}
	return kubeconfig.NewLocal(cfg.Local.KubeDir, cfg.Local.KubeFiles, log)
}

var errNotLoopback = errors.New("kubelook local listens on this computer's loopback address only")

func checkLoopback(a net.Addr) error {
	if t, ok := a.(*net.TCPAddr); !ok || !t.IP.IsLoopback() {
		return errNotLoopback
	}
	return nil
}

// tidyLocal ends the sessions of earlier runs, with the credentials in them, and drops old audit records: nothing else
// looks after the database on a person's own machine.
func tidyLocal(ctx context.Context, cfg *config.Config, db *store.DB, c clock.Clock) error {
	if _, err := store.NewSessions(db).DeleteExpired(ctx, c.Now().Add(2*cfg.Session.MaxLifetime.D()), 0); err != nil {
		return fmt.Errorf("ending old sessions: %w", err)
	}
	_, err := audit.Cleanup(ctx, db, c, cfg.Audit.RetentionDays)
	return err
}
