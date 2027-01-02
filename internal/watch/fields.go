package watch

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/bdnix/kubelook/internal/apperr"
)

// A view names the fields it reads, and its watch keeps and sends nothing else of an object. A field is a dotted path, in
// which a backslash escapes a dot of a key. It leads through arrays: "spec.containers.image" is the image of every
// container. A path that ends in "#" keeps the shape alone: every key or element, without its value.
const (
	maxFields    = 200
	maxFieldSize = 500
)

// alwaysKept is what every view needs to tell the objects apart and to open them.
var alwaysKept = []string{
	"apiVersion", "kind", "metadata.name", "metadata.namespace", "metadata.uid", "metadata.creationTimestamp", "metadata.deletionTimestamp",
}

// Fields is a set of fields in its one written form, so that two views which name the same ones share a watch. The empty
// value means the whole object.
type Fields string

// NewFields checks the paths.
func NewFields(paths []string) (Fields, error) {
	if len(paths) == 0 {
		return "", nil
	}
	if len(paths) > maxFields {
		return "", fmt.Errorf("a watch takes at most %d fields: %w", maxFields, apperr.ErrInvalid)
	}
	for _, p := range paths {
		if len(p) > maxFieldSize || slices.Contains(segments(strings.TrimSuffix(p, "#")), "") {
			return "", fmt.Errorf("%.80q is not a field: %w", p, apperr.ErrInvalid)
		}
	}
	all := slices.Concat(alwaysKept, paths)
	slices.Sort(all)
	b, err := json.Marshal(slices.Compact(all))
	return Fields(b), err
}

// segments splits a path at the dots that are not escaped.
func segments(path string) []string {
	out := []string{""}
	for i := 0; i < len(path); i++ {
		switch {
		case path[i] == '\\' && i+1 < len(path):
			i++
			out[len(out)-1] += string(path[i])
		case path[i] == '.':
			out = append(out, "")
		default:
			out[len(out)-1] += string(path[i])
		}
	}
	return out
}

// selection is the fields as a tree.
type selection struct {
	whole bool // the value with everything in it
	shape bool // every key or element, without its value
	keys  map[string]*selection
}

// selection returns nil for the whole object.
func (f Fields) selection() *selection {
	if f == "" {
		return nil
	}
	var paths []string
	_ = json.Unmarshal([]byte(f), &paths) // NewFields wrote it
	root := &selection{}
	for _, p := range paths {
		n := root
		p, shape := strings.CutSuffix(p, "#")
		for _, s := range segments(p) {
			if n.keys == nil {
				n.keys = map[string]*selection{}
			}
			if n.keys[s] == nil {
				n.keys[s] = &selection{}
			}
			n = n.keys[s]
		}
		n.shape = n.shape || shape
		n.whole = n.whole || !shape
	}
	return root
}

// of returns the selected part of a value. It reports false when there is none: the path leads into something that is
// neither an object nor an array.
func (n *selection) of(v any) (any, bool) {
	if n.whole {
		return v, true
	}
	switch v := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(n.keys))
		if n.shape {
			for k := range v {
				out[k] = nil
			}
		}
		for k, sub := range n.keys {
			if child, ok := v[k]; ok {
				if part, ok := sub.of(child); ok {
					out[k] = part
				}
			}
		}
		return out, true
	case []any:
		out := make([]any, len(v))
		if len(n.keys) > 0 {
			each := &selection{keys: n.keys} // the shape is that of the array
			for i, e := range v {
				out[i], _ = each.of(e) // nil keeps the place of what has no such field
			}
		}
		return out, true
	}
	return nil, false
}

// object returns the selected part of an object; the object itself without a selection.
func (n *selection) object(o map[string]any) map[string]any {
	if n == nil {
		return o
	}
	part, _ := n.of(o)
	return part.(map[string]any)
}
