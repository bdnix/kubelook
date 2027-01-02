package httpapi_test

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/httpapi"
)

func TestCompress(t *testing.T) {
	long := strings.Repeat("kubelook ", 1000)
	answer := func(contentType string, status int, body string) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if contentType != "" {
				w.Header().Set("Content-Type", contentType)
			}
			w.WriteHeader(status)
			for part := range strings.SplitAfterSeq(body, " ") { // in many writes
				_, _ = io.WriteString(w, part)
			}
		})
	}
	for name, c := range map[string]struct {
		accept, method, ranges, contentType, body string
		status                                    int
		want                                      bool
	}{
		"JSON":                     {accept: "br, gzip", contentType: "application/json", body: long, want: true},
		"a script":                 {accept: "gzip;q=0.5", contentType: "text/javascript; charset=utf-8", body: long, want: true},
		"short":                    {accept: "gzip", contentType: "application/json", body: "{}"},
		"empty":                    {accept: "gzip", contentType: "application/json"},
		"a download":               {accept: "gzip", contentType: "application/octet-stream", body: long},
		"an error":                 {accept: "gzip", contentType: "application/json", body: long, status: 500},
		"part of a file":           {accept: "gzip", ranges: "bytes=0-1", contentType: "text/css", body: long},
		"a browser that refuses":   {accept: "gzip;q=0", contentType: "application/json", body: long},
		"a browser without":        {accept: "br", contentType: "application/json", body: long},
		"only the head of a reply": {accept: "gzip", method: http.MethodHead, contentType: "application/json", body: long},
	} {
		t.Run(name, func(t *testing.T) {
			if c.status == 0 {
				c.status = http.StatusOK
			}
			if c.method == "" {
				c.method = http.MethodGet
			}
			req := httptest.NewRequest(c.method, "/", nil)
			req.Header.Set("Accept-Encoding", c.accept)
			req.Header.Set("Range", c.ranges)
			rec := httptest.NewRecorder()
			httpapi.Compress(answer(c.contentType, c.status, c.body)).ServeHTTP(rec, req)
			assert.Equal(t, c.status, rec.Code)
			if !c.want {
				assert.Empty(t, rec.Header().Get("Content-Encoding"))
				assert.Equal(t, c.body, rec.Body.String())
				return
			}
			assert.Equal(t, "gzip", rec.Header().Get("Content-Encoding"))
			assert.Equal(t, "Accept-Encoding", rec.Header().Get("Vary"))
			assert.Less(t, rec.Body.Len(), len(c.body)/10)
			zr, err := gzip.NewReader(rec.Body)
			require.NoError(t, err)
			got, err := io.ReadAll(zr)
			require.NoError(t, err)
			assert.Equal(t, c.body, string(got))
		})
	}
}

func TestCompress_FindsTheTypeOfWhatHasNone_AndAnswersNothingWithNothing(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec := httptest.NewRecorder()
	httpapi.Compress(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, strings.Repeat("plain text ", 200))
	})).ServeHTTP(rec, req)
	assert.Equal(t, "gzip", rec.Header().Get("Content-Encoding"))
	assert.Equal(t, "text/plain; charset=utf-8", rec.Header().Get("Content-Type"))

	rec = httptest.NewRecorder()
	httpapi.Compress(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) })).ServeHTTP(rec, req)
	assert.Equal(t, http.StatusNoContent, rec.Code)
	assert.Empty(t, rec.Header().Get("Content-Encoding"))
}
