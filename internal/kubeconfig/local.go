package kubeconfig

import (
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"time"

	"k8s.io/client-go/tools/clientcmd"
	clientcmdapi "k8s.io/client-go/tools/clientcmd/api"
)

// Local reads the kubeconfigs of the person who runs Kubelook on their own machine (kubelook local). Unlike an uploaded
// kubeconfig, these may name files and run credential plugins, as kubectl does: they are that person's own files and
// programs. A server never has one.
type Local struct {
	dir   string   // every kubeconfig directly in it, or one file
	files []string // instead of dir: files that are one configuration together, as in KUBECONFIG
	log   *slog.Logger

	mu    sync.Mutex
	stamp []fileStamp
	last  []*File
	// reads counts how often the files were read, and known has what each context was and the read that found it so.
	reads int
	known map[string]knownContext
}

type knownContext struct {
	parts    contextParts
	revision int
}

type fileStamp struct {
	path string
	size int64
	mod  time.Time
}

// mergedLabel names the configuration that several files of KUBECONFIG are together.
const mergedLabel = "KUBECONFIG"

// NewLocal reads the kubeconfigs in dir (or the one file dir names). files, when there are any, take its place: together
// they are one configuration, by the rules kubectl has for KUBECONFIG.
func NewLocal(dir string, files []string, log *slog.Logger) *Local {
	return &Local{dir: dir, files: files, log: log, known: map[string]knownContext{}}
}

// Files returns the kubeconfigs as they are on disk now, "config" first, then by name. What is not a kubeconfig is
// skipped, and so is a context that an earlier file has in the same form: people keep copies of their kubeconfig. The
// files are read only when one of them changed since the last time.
func (l *Local) Files() []*File {
	l.mu.Lock()
	defer l.mu.Unlock()
	stamp := l.look()
	if l.last == nil || !slices.Equal(stamp, l.stamp) {
		l.stamp, l.last = stamp, l.read(stamp)
		l.number()
	}
	return l.last
}

// number gives the contexts just read their revisions: the one they had, unless the connection is another.
func (l *Local) number() {
	l.reads++
	for _, f := range l.last {
		for i := range f.Contexts {
			c := &f.Contexts[i]
			parts := partsOf(f.raw, *c)
			k, ok := l.known[c.ID]
			if !ok || !reflect.DeepEqual(k.parts, parts) {
				k = knownContext{parts, l.reads}
				l.known[c.ID] = k
			}
			c.Revision = k.revision
		}
	}
}

// look lists the files to read, with what tells whether they changed.
func (l *Local) look() []fileStamp {
	stamps := []fileStamp{}
	add := func(path string) {
		// Stat follows links: people link their kubeconfigs from elsewhere.
		if st, err := os.Stat(path); err == nil && st.Mode().IsRegular() && st.Size() <= MaxBytes {
			stamps = append(stamps, fileStamp{path, st.Size(), st.ModTime()})
		}
	}
	if len(l.files) > 0 {
		for _, f := range l.files {
			add(f)
		}
		return stamps
	}
	if st, err := os.Stat(l.dir); err == nil && !st.IsDir() {
		add(l.dir)
		return stamps
	}
	entries, err := os.ReadDir(l.dir)
	if err != nil {
		return stamps // no such directory: no kubeconfigs
	}
	slices.SortFunc(entries, func(a, b fs.DirEntry) int {
		if (a.Name() == "config") != (b.Name() == "config") {
			if a.Name() == "config" {
				return -1
			}
			return 1
		}
		return strings.Compare(a.Name(), b.Name())
	})
	for _, e := range entries {
		if !e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
			add(filepath.Join(l.dir, e.Name()))
		}
	}
	return stamps
}

func (l *Local) read(stamps []fileStamp) []*File {
	files := []*File{}
	if len(l.files) > 1 {
		paths := make([]string, len(stamps))
		for i, s := range stamps {
			paths[i] = s.path
		}
		raw, err := (&clientcmd.ClientConfigLoadingRules{Precedence: paths}).Load()
		if err != nil {
			l.log.Warn("reading the files of KUBECONFIG", "error", err.Error())
			return files
		}
		if f := localFile(mergedLabel, raw); len(f.Contexts) > 0 {
			files = append(files, f)
		}
		return files
	}
	seen := map[string]contextParts{}
	for _, s := range stamps {
		raw, err := clientcmd.LoadFromFile(s.path)
		if err != nil {
			l.log.Info("skipping a file that is not a kubeconfig", "path", s.path) // not the error: it may quote the file
			continue
		}
		if err := clientcmd.ResolveLocalPaths(raw); err != nil {
			l.log.Warn("resolving the paths in a kubeconfig", "path", s.path, "error", err.Error())
			continue
		}
		f := localFile(filepath.Base(s.path), raw)
		f.Contexts = slices.DeleteFunc(f.Contexts, func(c ContextInfo) bool {
			p := partsOf(raw, c)
			if prev, ok := seen[c.Context]; ok && reflect.DeepEqual(prev, p) {
				return true
			}
			seen[c.Context] = p
			return false
		})
		if len(f.Contexts) > 0 {
			files = append(files, f)
		}
	}
	return files
}

// contextParts is what makes a context what it is, wherever it is written.
type contextParts struct {
	cluster clientcmdapi.Cluster
	user    clientcmdapi.AuthInfo
}

func partsOf(raw *clientcmdapi.Config, c ContextInfo) contextParts {
	// Copies: making a REST configuration writes to the plugin settings of the original.
	p := contextParts{cluster: *raw.Clusters[c.Name].DeepCopy(), user: *raw.AuthInfos[c.User].DeepCopy()}
	p.cluster.LocationOfOrigin, p.user.LocationOfOrigin = "", ""
	p.cluster.Extensions, p.user.Extensions = nil, nil // notes of other programs, such as when minikube wrote them
	return p
}

// localFile lists the contexts that can be used. One that refers to something that is not there is left out.
func localFile(label string, raw *clientcmdapi.Config) *File {
	f := &File{Label: label, raw: raw}
	for _, name := range sortedKeys(raw.Contexts) {
		ctx := raw.Contexts[name]
		cl, u := raw.Clusters[ctx.Cluster], raw.AuthInfos[ctx.AuthInfo]
		if cl == nil || u == nil {
			continue
		}
		f.Contexts = append(f.Contexts, ContextInfo{
			ID: fmt.Sprintf("k:%s/%s", label, name), Name: ctx.Cluster, Context: name, User: ctx.AuthInfo, Server: cl.Server, Auth: localAuth(u),
		})
	}
	return f
}

func localAuth(u *clientcmdapi.AuthInfo) AuthKind {
	switch {
	case u.Exec != nil:
		return Plugin
	case u.Token != "" || u.TokenFile != "":
		return Token
	case u.ClientCertificate != "" || len(u.ClientCertificateData) > 0:
		return Certificate
	}
	return None
}
