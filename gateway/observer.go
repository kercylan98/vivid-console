package gateway

import (
	"fmt"
	"sync"
	"time"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"github.com/kercylan98/vivid/pkg/ves"
)

// ObserverActor subscribes to Vivid's local EventStream (ClusterMembersChangedEvent &
// ClusterReachabilityChangedEvent) and maintains the latest monotonic ClusterSnapshot
// per LocalID, following docs/cluster/events/events.mdx.
type ObserverActor struct {
	mu           sync.RWMutex
	localID      string
	revision     uint64
	snapshot     vivid.ClusterSnapshot
	events       []EventDTO
	subscribers  map[chan StreamFrame]struct{}
	eventSeq     uint64
	SkipRawPatch bool
}

func NewObserverActor() *ObserverActor {
	return &ObserverActor{
		events:      make([]EventDTO, 0, 80),
		subscribers: make(map[chan StreamFrame]struct{}),
	}
}

func (o *ObserverActor) OnReceive(ctx vivid.ActorContext) {
	switch msg := ctx.Message().(type) {
	case *vivid.OnLaunch:
		// Subscribe before querying initial snapshot per Vivid event-ordering contract.
		ctx.EventStream().Subscribe(ctx, ves.ClusterMembersChangedEvent{})
		ctx.EventStream().Subscribe(ctx, ves.ClusterReachabilityChangedEvent{})
		admin, err := clusteradmin.New(ctx.System())
		if err != nil {
			return
		}
		admin.Snapshot(2 * time.Second).PipeTo(ctx.Ref().ToActorRefs())

	case *vivid.PipeResult:
		if msg.Error != nil {
			return
		}
		if snap, ok := msg.Message.(vivid.ClusterSnapshot); ok {
			o.acceptSnapshot(snap, "", "")
		}

	case ves.ClusterMembersChangedEvent:
		o.acceptSnapshot(
			msg.Snapshot,
			"ClusterMembersChangedEvent",
			fmt.Sprintf("成员视图更新至 Rev #%d（当前保留 %d 条记录）", msg.Snapshot.Revision(), msg.Snapshot.Len()),
		)

	case ves.ClusterReachabilityChangedEvent:
		o.acceptSnapshot(
			msg.Snapshot,
			"ClusterReachabilityChangedEvent",
			fmt.Sprintf("本地直接往返探测更新（Rev #%d）", msg.Snapshot.Revision()),
		)
	}
}

func (o *ObserverActor) acceptSnapshot(snap vivid.ClusterSnapshot, eventType, summary string) {
	if snap == nil {
		return
	}

	o.mu.Lock()
	defer o.mu.Unlock()

	if o.localID != snap.LocalID() {
		o.localID = snap.LocalID()
		o.revision = snap.Revision()
		o.snapshot = snap
	} else if snap.Revision() > o.revision {
		o.revision = snap.Revision()
		o.snapshot = snap
	} else {
		return
	}

	if !o.SkipRawPatch {
		nodes := mapSnapshotMembers(snap)
		o.broadcastLocked(StreamFrame{
			Type:     "snapshot_patch",
			Revision: o.revision,
			Nodes:    nodes,
		})
	}

	if eventType != "" {
		o.eventSeq++
		evt := EventDTO{
			ID:        fmt.Sprintf("evt-%d-%d", time.Now().UnixMilli(), o.eventSeq),
			Timestamp: time.Now().UnixMilli(),
			Type:      eventType,
			Severity:  "info",
			Summary:   summary,
			Detail:    fmt.Sprintf("LocalID=%s · Revision=%d", o.localID, o.revision),
		}
		o.events = append([]EventDTO{evt}, o.events...)
		if len(o.events) > 80 {
			o.events = o.events[:80]
		}
		o.broadcastLocked(StreamFrame{Type: "event", Event: &evt})
	}
}

func (o *ObserverActor) Subscribe() chan StreamFrame {
	ch := make(chan StreamFrame, 64)
	o.mu.Lock()
	o.subscribers[ch] = struct{}{}
	o.mu.Unlock()
	return ch
}

func (o *ObserverActor) Unsubscribe(ch chan StreamFrame) {
	o.mu.Lock()
	delete(o.subscribers, ch)
	close(ch)
	o.mu.Unlock()
}

func (o *ObserverActor) PublishFrame(frame StreamFrame) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.broadcastLocked(frame)
}

func (o *ObserverActor) broadcastLocked(frame StreamFrame) {
	for ch := range o.subscribers {
		select {
		case ch <- frame:
		default:
			// Slow consumer: drop frame rather than blocking Vivid's EventStream mailbox.
		}
	}
}

func (o *ObserverActor) LatestState() (localID string, rev uint64, nodes []NodeDTO, events []EventDTO) {
	o.mu.RLock()
	defer o.mu.RUnlock()
	if o.snapshot != nil {
		nodes = mapSnapshotMembers(o.snapshot)
	} else {
		nodes = []NodeDTO{}
	}
	eventsCopy := make([]EventDTO, len(o.events))
	copy(eventsCopy, o.events)
	return o.localID, o.revision, nodes, eventsCopy
}

func mapSnapshotMembers(snap vivid.ClusterSnapshot) []NodeDTO {
	members := snap.Members()
	out := make([]NodeDTO, 0, len(members))
	for _, m := range members {
		dc := m.DataCenter
		if dc == "" {
			dc = "default"
		}
		out = append(out, NodeDTO{
			ID:                 m.ID,
			Name:               m.Address,
			Address:            m.Address,
			DataCenter:         dc,
			Version:            "dev",
			Status:             m.Status.String(),
			Reachability:       m.Reachability.String(),
			Revision:           m.Revision,
			CoordinationKind:   "worker",
			HostsVirtualActors: true,
			CreatedAt:          m.CreatedAt.UnixMilli(),
		})
	}
	return out
}
