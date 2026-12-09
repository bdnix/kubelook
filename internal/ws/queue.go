package ws

import (
	"container/list"
	"context"
	"sync"
)

// item is one outbound frame. A latest frame carries the whole state of its channel, so a newer one replaces it.
type item struct {
	ch     int
	latest bool
	data   []byte
}

// queue is the bounded outbound queue of a connection. Pushing never blocks.
type queue struct {
	mu     sync.Mutex
	cap    int
	items  *list.List
	drops  map[int]int
	closed bool
	wake   chan struct{}
	onDrop func(ch int) // called for every dropped frame; must not block; nil → ignored
}

func newQueue(capacity int) *queue {
	return &queue{cap: capacity, items: list.New(), drops: map[int]int{}, wake: make(chan struct{}, 1)}
}

func (q *queue) signal() {
	select {
	case q.wake <- struct{}{}:
	default:
	}
}

// dropOne counts a dropped frame of channel ch. Callers hold q.mu.
func (q *queue) dropOne(ch int) {
	q.drops[ch]++
	if q.onDrop != nil {
		q.onDrop(ch)
	}
}

// push adds a frame that must be delivered. When the queue is full it returns ErrSlowConsumer.
func (q *queue) push(it item) error {
	q.mu.Lock()
	defer q.mu.Unlock()
	return q.pushLocked(it)
}

func (q *queue) pushLocked(it item) error {
	if q.closed {
		return ErrClosed
	}
	if q.items.Len() >= q.cap {
		return ErrSlowConsumer
	}
	q.items.PushBack(it)
	q.signal()
	return nil
}

// pushLatest adds a latest frame. A latest frame of the same channel still queued is replaced in place and counted as
// dropped; otherwise the frame is pushed as one that must be delivered.
func (q *queue) pushLatest(it item) error {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.closed {
		return ErrClosed
	}
	for e := q.items.Front(); e != nil; e = e.Next() {
		if queued := e.Value.(item); queued.latest && queued.ch == it.ch {
			e.Value = it
			q.dropOne(it.ch)
			return nil
		}
	}
	return q.pushLocked(it)
}

// pushForce adds a control frame regardless of capacity.
func (q *queue) pushForce(it item) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.closed {
		return
	}
	q.items.PushBack(it)
	q.signal()
}

// dropped returns how many frames of the channel were dropped.
func (q *queue) dropped(ch int) int {
	q.mu.Lock()
	defer q.mu.Unlock()
	return q.drops[ch]
}

// close stops the queue: next returns false from now on and pushes are refused.
func (q *queue) close() {
	q.mu.Lock()
	q.closed = true
	q.mu.Unlock()
	q.signal()
}

// next blocks for the next frame. It returns false when the queue is closed or ctx is done.
func (q *queue) next(ctx context.Context) (item, bool) {
	for {
		q.mu.Lock()
		if q.closed {
			q.mu.Unlock()
			return item{}, false
		}
		if e := q.items.Front(); e != nil {
			q.items.Remove(e)
			q.mu.Unlock()
			return e.Value.(item), true
		}
		q.mu.Unlock()
		select {
		case <-q.wake:
		case <-ctx.Done():
			return item{}, false
		}
	}
}

func (q *queue) len() int {
	q.mu.Lock()
	defer q.mu.Unlock()
	return q.items.Len()
}
