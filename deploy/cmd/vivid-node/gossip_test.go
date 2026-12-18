package main

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/kercylan98/vivid-console/gateway"
	"github.com/kercylan98/vivid/pkg/ves"
)

func TestGossipDeltasBaselineIdentityAndReceiveDedup(t *testing.T) {
	// 发送节点时钟落后网关两分钟；新鲜度按同一发送节点的采样时钟计算。
	now := time.Now().Add(-2 * time.Minute).UnixMilli()
	encode := func(records ...gossipRecord) string {
		b, _ := json.Marshal(gossipReport{Enabled: true, Records: records})
		return string(b)
	}
	record := gossipRecord{Peer: "peer", Direction: "dispatch", Transport: "remoting", Message: "ping", Purpose: "CYCLE_SYNC", Count: 5, FirstAt: now - 2000, At: now}
	source := gateway.NodeDTO{ID: "source"}
	nodes := []gateway.NodeDTO{{ID: "peer-current", Address: "peer", Status: "UP", CreatedAt: now - 5000}}
	before := &agentTelemetryReply{BootID: "boot", SampledAt: (now - 1000) * int64(time.Millisecond), GossipJSON: encode()}
	current := &agentTelemetryReply{BootID: "boot", SampledAt: now * int64(time.Millisecond), GossipJSON: encode(record)}
	if got := gossipDeltas(source, current, nil, nodes, 2); len(got) != 0 {
		t.Fatal("first sample replayed historical traffic")
	}
	prior := record
	prior.Count = 3
	prior.At = now - 1000
	before.GossipJSON = encode(prior)
	got := gossipDeltas(source, current, before, nodes, 2)
	if len(got) != 1 || got[0].Count != 2 || got[0].Rate != 1 || !got[0].DispatchOnly || !got[0].OneShot {
		t.Fatalf("bad deltas %+v", got)
	}
	if len(gossipDeltas(source, current, current, nodes, 2)) != 0 {
		t.Fatal("same batch replayed")
	}
	recv := record
	recv.Direction = "receive"
	current.GossipJSON = encode(recv)
	if len(gossipDeltas(source, current, before, nodes, 2)) != 0 {
		t.Fatal("receive duplicated sender animation")
	}
	record.Direction = "timeout"
	record.FirstAt = now
	record.Count = 1
	current.GossipJSON = encode(record)
	got = gossipDeltas(source, current, before, nodes, 2)
	if len(got) != 1 || got[0].Outcome != "failed" || got[0].DispatchOnly {
		t.Fatalf("bad timeout %+v", got)
	}
	nodes[0].CreatedAt = now - 100
	prior.Count = 5
	current.GossipJSON = encode(prior)
	if len(gossipDeltas(source, current, before, nodes, 2)) != 0 {
		t.Fatal("pre-restart count attributed to new instance")
	}
	nodes[0].CreatedAt = now - 5000
	nodes = append(nodes, gateway.NodeDTO{ID: "duplicate", Address: "peer", Status: "UP", CreatedAt: now - 5000})
	current.GossipJSON = encode(record)
	if len(gossipDeltas(source, current, before, nodes, 2)) != 0 {
		t.Fatal("ambiguous address attributed")
	}
}

func TestGossipRecorderBoundedAndBootIdentity(t *testing.T) {
	a := &consoleAgentActor{gossipEnabled: true, instanceID: "local"}
	now := time.Now()
	event := ves.ClusterGossipTrafficEvent{LocalID: "old", WindowEnd: now, Records: []ves.ClusterGossipTrafficRecord{{PeerAddress: "peer", Count: 1, FirstObservedAt: now, LastObservedAt: now}}}
	a.recordGossip(event)
	if len(a.gossip) != 0 {
		t.Fatal("old local incarnation accepted")
	}
	event.LocalID = "local"
	for i := 0; i < gossipRecordLimit+6; i++ {
		event.Records[0].PeerAddress = fmt.Sprint(i)
		a.recordGossip(event)
	}
	if len(a.gossip) != gossipRecordLimit || a.gossipDropped != 6 {
		t.Fatal("unbounded or silent dropped observations")
	}
	event.WindowEnd = now.Add(61 * time.Second)
	event.Records = nil
	a.recordGossip(event)
	if len(a.gossip) != 0 {
		t.Fatal("stale observations retained")
	}
	var report gossipReport
	if json.Unmarshal([]byte(a.gossipJSON()), &report) != nil || report.Dropped != 6 || !report.Enabled {
		t.Fatal("missing coverage")
	}
}
