package jobs_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"

	"github.com/bdnix/kubelook/internal/jobs"
	"github.com/bdnix/kubelook/internal/store"
	"github.com/bdnix/kubelook/internal/testutil"
)

// A replica busy classifying a dead replica's job (Handler.Recover can take long against a slow cluster) keeps
// renewing the leases of the jobs it runs, so no other replica takes over a job that is still running.
func TestLease_ASlowRecovery_DoesNotLetAnotherReplicaTakeOverARunningJob(t *testing.T) {
	w := newWorld(t)
	h1, started, release := blocking("bulk")
	entered, finish := make(chan struct{}, 1), make(chan struct{})
	h1.recover = func(ctx context.Context, _ *jobs.Job) (jobs.Status, string, []string) {
		entered <- struct{}{}
		select {
		case <-finish:
		case <-ctx.Done():
		}
		return jobs.Interrupted, "classified", nil
	}
	r1 := w.runner(t, "r1", h1)
	w.orphan(t, "orphan", store.JobRunning, "h1")
	w.start(t, r1, 0)
	id := w.submit(t, r1, "bulk", nil) // lease until t0+30s
	testutil.Recv(t, started)
	w.pass(t, "renew", 10*time.Second, 1) // t0+10s: lease until t0+40s

	w.clock.Advance(5 * time.Second) // t0+15s: r1 steals the orphan and its Recover hangs
	testutil.Recv(t, entered)

	// r2 starts now, with passes of its own: its scans come at t0+30s and t0+45s.
	classified := make(chan string, 4)
	h2 := &fakeHandler{typ: "bulk", recover: func(_ context.Context, j *jobs.Job) (jobs.Status, string, []string) {
		classified <- j.ID
		return jobs.Interrupted, "classified", nil
	}}
	d := w.deps("r2")
	passes2 := make(chan string, 64)
	d.OnPass = func(p string) { passes2 <- p }
	r2 := w.runnerWith(t, d, h2)
	w.start(t, r2, 2)

	// r1 keeps renewing at t0+20s, 30s and 40s, while its Recover is still busy.
	for _, step := range []time.Duration{5 * time.Second, 10 * time.Second, 10 * time.Second} {
		w.pass(t, "renew", step, 1)
	}
	w.clock.Advance(5 * time.Second) // t0+45s: past the lease r1 held at t0+15s; r2 scans
	for scans := 0; scans < 2; {
		if testutil.Recv(t, passes2) == "scan" {
			scans++
		}
	}

	got := w.row(t, id)
	assert.Equal(t, store.JobRunning, got.Status)
	assert.Equal(t, "r1", got.LeaseOwner)
	// r2 may classify the orphan (r1's claim on it lapsed at t0+45s too), never r1's running job.
	for len(classified) > 0 {
		assert.NotEqual(t, id, <-classified, "r2 classified a job that r1 is still running")
	}

	close(finish)
	close(release)
	r1.Wait()
}
