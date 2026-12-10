package ws_test

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bdnix/kubelook/internal/ws"
)

type fakeChannel struct{ closed int }

func (f *fakeChannel) Handle(context.Context, string, json.RawMessage) error { return nil }
func (f *fakeChannel) Close()                                                { f.closed++ }

func types(c *ws.Conn) []string {
	var out []string
	for _, m := range c.Pending() {
		out = append(out, fmt.Sprintf("%v:%v", m["ch"], m["t"]))
	}
	return out
}

func TestConn_Send_FullQueueOfMustDeliverFrames_SlowConsumerClosesTheChannel(t *testing.T) {
	c := ws.DetachedConn(3)
	chn := &fakeChannel{}
	c.AddChannel(1, chn)
	require.NoError(t, c.Send(1, "a", nil))
	require.NoError(t, c.Send(1, "b", nil))
	require.NoError(t, c.Send(1, "c", nil))
	err := c.Send(1, "d", nil)
	require.ErrorIs(t, err, ws.ErrSlowConsumer)
	assert.Equal(t, 1, chn.closed)
	assert.Equal(t, []string{"1:a", "1:b", "1:c", "1:closed"}, types(c), "the closed frame goes through despite the full queue")
	last := c.Pending()[3]
	assert.Equal(t, "slow_consumer", last["d"].(map[string]any)["reason"])

	// the channel is gone: closing it again does nothing
	c.CloseChannel(1, "again")
	assert.Equal(t, 1, chn.closed)
	assert.Len(t, c.Pending(), 4)
}

func TestConn_SendLatest_ReplacesTheQueuedFrameOfTheSameChannelInPlace(t *testing.T) {
	c := ws.DetachedConn(3)
	require.NoError(t, c.SendLatest(1, "g1", nil))
	require.NoError(t, c.SendLatest(2, "h1", nil))
	require.NoError(t, c.SendLatest(1, "g2", nil)) // replaces g1, keeps its place
	assert.Equal(t, []string{"1:g2", "2:h1"}, types(c))
	assert.Equal(t, 1, c.Dropped(1), "the replaced frame counts as dropped")
	assert.Equal(t, 0, c.Dropped(2))
}

func TestConn_SendLatest_FullQueueWithNothingToReplace_SlowConsumerClosesTheChannel(t *testing.T) {
	c := ws.DetachedConn(2)
	chn := &fakeChannel{}
	c.AddChannel(1, chn)
	require.NoError(t, c.Send(2, "a", nil))
	require.NoError(t, c.Send(2, "b", nil))
	err := c.SendLatest(1, "g1", nil)
	require.ErrorIs(t, err, ws.ErrSlowConsumer, "the newest frame is never dropped silently")
	assert.Equal(t, 1, chn.closed)
	assert.Equal(t, []string{"2:a", "2:b", "1:closed"}, types(c))
}

func TestConn_SendLatest_FullQueue_TheNewestFrameStillReplacesTheQueuedOne(t *testing.T) {
	c := ws.DetachedConn(2)
	require.NoError(t, c.SendLatest(1, "g1", nil))
	require.NoError(t, c.Send(2, "a", nil))
	require.NoError(t, c.SendLatest(1, "g2", nil))
	assert.Equal(t, []string{"1:g2", "2:a"}, types(c))
}

func TestConn_Send_FullQueue_NeverEvictsTheLatestFrameOfAnotherChannel(t *testing.T) {
	c := ws.DetachedConn(2)
	require.NoError(t, c.SendLatest(1, "g1", nil))
	require.NoError(t, c.Send(2, "a", nil))
	require.ErrorIs(t, c.Send(2, "b", nil), ws.ErrSlowConsumer)
	assert.Equal(t, "1:g1", types(c)[0], "the map's newest graph is still queued")
	assert.Equal(t, 0, c.Dropped(1))
}

type dropCounter struct{ byChannel map[string]int }

func (d *dropCounter) WSDropped(channel string, n int) { d.byChannel[channel] += n }

func TestConn_Dropped_FramesAreReportedByChannelKind(t *testing.T) {
	m := &dropCounter{byChannel: map[string]int{}}
	c := ws.DetachedConnWithMetrics(2, m)
	c.SetKind(1, "map")
	require.NoError(t, c.SendLatest(1, "g1", nil))
	require.NoError(t, c.SendLatest(1, "g2", nil)) // replaces g1
	require.NoError(t, c.SendLatest(9, "z1", nil)) // a channel without a kind
	require.NoError(t, c.SendLatest(9, "z2", nil)) // replaces z1

	assert.Equal(t, map[string]int{"map": 1, "": 1}, m.byChannel)
}

func TestConn_Open_FramesHeldWhileOpeningOverflowTheQueue_SlowConsumerClosesTheChannel(t *testing.T) {
	c := ws.DetachedConn(3)
	chn := &fakeChannel{}
	m := ws.NewMux(ws.Deps{})
	m.Register("flood.open", func(_ context.Context, c *ws.Conn, ch int, _ json.RawMessage) (ws.Channel, error) {
		for _, t := range []string{"a", "b", "c", "d"} {
			_ = c.Send(ch, t, nil) // held until the channel is announced
		}
		return chn, nil
	})
	c.Open(m, ws.In{Op: "flood.open", Ch: 1})
	assert.Equal(t, []string{"1:opened", "1:a", "1:b", "1:closed"}, types(c))
	assert.Equal(t, "slow_consumer", c.Pending()[3]["d"].(map[string]any)["reason"])
	assert.Equal(t, 1, chn.closed)
}
