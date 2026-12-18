package main

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid-console/deploy/workload"
	"github.com/kercylan98/vivid-console/gateway"
	"github.com/kercylan98/vivid/pkg/bootstrap"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"github.com/kercylan98/vivid/pkg/log"
	"github.com/kercylan98/vivid/pkg/metrics"
)

// Exercise real TCP, replicated ownership, flow frames and loss of a majority together.
func TestLiveObservationAndClusterUniqueActor(t *testing.T) {
	addresses := []string{collectionTestAddress(t), collectionTestAddress(t), collectionTestAddress(t)}
	members := map[uint64]string{1: addresses[0], 2: addresses[1], 3: addresses[2]}
	var systems []vivid.ActorSystem
	var admins []*clusteradmin.Client
	stopped := make([]bool, 3)
	for i, address := range addresses {
		collector := metrics.NewDefaultMetrics()
		name := fmt.Sprintf("node-%d", i+1)
		opts := []vivid.ActorSystemClusterOption{
			vivid.WithActorSystemClusterName("live-observation-test"),
			vivid.WithActorSystemClusterBootstrap(i == 0),
			vivid.WithActorSystemClusterLaunchDelay(0),
			vivid.WithActorSystemClusterGracefulShutdownTimeout(20 * time.Millisecond),
			vivid.WithActorSystemClusterCoordinationMembers(members),
			vivid.WithActorSystemClusterCoordination(vivid.ClusterCoordinationOptions{NodeID: uint64(i + 1), Path: filepath.Join(t.TempDir(), "node.wal"), Create: true, HeartbeatInterval: 30 * time.Millisecond, ElectionMin: 150 * time.Millisecond, ElectionMax: 300 * time.Millisecond}),
			vivid.WithActorSystemClusterVirtualActors(vivid.VirtualActorRoutingOptions{}),
		}
		if i > 0 {
			opts = append(opts, vivid.WithActorSystemClusterSeeds(addresses[0]))
		}
		system := bootstrap.NewActorSystem(
			vivid.WithActorSystemLogger(log.NewSilentLogger()),
			vivid.WithActorSystemEnableMetrics(true), vivid.WithActorSystemMetrics(collector),
			vivid.WithActorSystemRemoting(address), vivid.WithActorSystemClusterOptions(opts...),
			vivid.WithActorSystemMessageRegister(vivid.MessageRegisterFN(func(reg vivid.MessageRegistry) {
				reg.RegisterMessage("telemetry.req", new(agentTelemetryReq))
				reg.RegisterMessage("telemetry.reply", new(agentTelemetryReply))
				reg.RegisterMessage("tick.req", new(workload.Request))
				reg.RegisterMessage("tick.reply", new(workload.Reply))
			})),
			vivid.WithActorSystemVirtualActor(vivid.NewVirtualActorKind[string]("counter"), func(string) (*workload.Actor, error) {
				return &workload.Actor{NodeName: name, Collector: collector}, nil
			}),
		)
		if err := system.Start(); err != nil {
			t.Fatal(err)
		}
		systems = append(systems, system)
		index := i
		t.Cleanup(func() {
			if !stopped[index] {
				_ = system.Stop(5 * time.Second)
			}
		})
		admin, err := clusteradmin.New(system)
		if err != nil {
			t.Fatal(err)
		}
		admins = append(admins, admin)
		if _, err := system.ActorOf(&consoleAgentActor{bootID: name, nodeName: name, coordNodeID: uint64(i + 1), hostsVirtual: true, collector: collector, admin: admin}, vivid.WithActorName("console-agent")); err != nil {
			t.Fatal(err)
		}
	}
	for _, admin := range admins {
		if err := admin.Ready(8 * time.Second).Wait(); err != nil {
			t.Fatal(err)
		}
	}
	deadline := time.Now().Add(8 * time.Second)
	var check clusteradmin.ShardCheck
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
		check, _ = admins[0].Check(ctx)
		cancel()
		if check.State == "available" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("majority never became available: %+v", check)
		}
		time.Sleep(30 * time.Millisecond)
	}
	coord := gateway.ReadCoordination(admins[0])
	applyQuorumCheck(&coord, check, 15000)
	if coord.QuorumHealthy == nil || !*coord.QuorumHealthy {
		t.Fatalf("missing check evidence: %+v", coord)
	}
	unknown := check
	unknown.State = "unknown"
	applyQuorumCheck(&coord, unknown, 15000)
	if coord.QuorumHealthy != nil {
		t.Fatal("unknown check must not report failure or success")
	}
	observer := gateway.NewObserverActor()
	observer.SkipRawPatch = true
	if _, err := systems[0].ActorOf(observer, vivid.WithActorName("console-observer")); err != nil {
		t.Fatal(err)
	}
	deadline = time.Now().Add(5 * time.Second)
	for {
		_, _, nodes, _ := observer.LatestState()
		if len(nodes) == 3 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("observer missing nodes")
		}
		time.Sleep(20 * time.Millisecond)
	}

	// Different callers use the same logical key. The framework must retain one owner/generation.
	type result struct {
		reply *workload.Reply
		err   error
	}
	replies := make(chan result, 12)
	var wait sync.WaitGroup
	for _, system := range systems {
		wait.Add(1)
		go func(system vivid.ActorSystem) {
			defer wait.Done()
			for range 4 {
				message, err := system.Ask(system.Cluster().VirtualRef("counter", "cluster-unique"), &workload.Request{Delta: 1}, 4*time.Second).Result()
				reply, _ := message.(*workload.Reply)
				replies <- result{reply, err}
			}
		}(system)
	}
	wait.Wait()
	close(replies)
	seen := map[uint64]bool{}
	var owner string
	var ownerInstance string
	var generation uint64
	for result := range replies {
		if result.err != nil || result.reply == nil {
			t.Fatalf("cross-node unique actor request: %v", result.err)
		}
		reply := result.reply
		if owner == "" {
			owner = reply.HostNode
			generation = reply.Generation
		}
		if reply.HostNode != owner || reply.Generation != generation || seen[reply.Total] {
			t.Fatalf("duplicate or divergent activation: %+v", reply)
		}
		if reply.HostInstance != "" {
			if ownerInstance != "" && ownerInstance != reply.HostInstance {
				t.Fatal("one activation reported different member identities")
			}
			ownerInstance = reply.HostInstance
		}
		seen[reply.Total] = true
	}
	if len(seen) != 12 || !seen[12] || ownerInstance == "" {
		t.Fatalf("expected one serialized counter through 12, got %v", seen)
	}
	for _, admin := range admins {
		own, err := admin.LookupOwnership("counter", "cluster-unique", time.Second).Result()
		if err != nil || !own.Exists || own.Generation != generation {
			t.Fatalf("inconsistent ownership: %+v %v", own, err)
		}
	}
	ag := newLiveAggregator("live-observation-test", "/console-agent", nil, members, []trackedActorSpec{{Kind: "counter", Name: "cluster-unique"}}, nil)
	ag.collection = collectionOptions{Telemetry: true, Workload: true, TelemetryInterval: time.Second}
	ag.businessReplies[ownerInstance] = 12
	ag.actorReplyOwners["counter/cluster-unique"] = ownerInstance
	ag.actorReplyGens["counter/cluster-unique"] = generation
	frames := observer.Subscribe()
	defer observer.Unsubscribe(frames)
	ag.pollDetails(systems[0], admins[0], observer)
	ag.pollAllPeers(systems[0], admins[0], observer)
	// 两个不同时间的计数才构成速率窗口；采集不再被慢查询隐式隔开。
	time.Sleep(25 * time.Millisecond)
	ag.pollAllPeers(systems[0], admins[0], observer)
	raw, ok := ag.cachedSnapshotJSON()
	if !ok || len(raw) == 0 {
		t.Fatal("no enriched cached snapshot")
	}
	var snapshot gateway.SnapshotResponse
	if err := json.Unmarshal(raw, &snapshot); err != nil {
		t.Fatal(err)
	}
	if len(snapshot.VirtualActors) != 1 || snapshot.VirtualActors[0].Status != "ACTIVE" || snapshot.VirtualActors[0].OwnerNodeID == nil || *snapshot.VirtualActors[0].OwnerNodeID != ownerInstance || snapshot.VirtualActors[0].Generation != generation {
		t.Fatalf("real active owner must map to the reply member, not the hosting session: %+v", snapshot.VirtualActors)
	}
	foundFlow := false
	for len(frames) > 0 {
		frame := <-frames
		if frame.Type != "edge_flow" {
			continue
		}
		if frame.Observation != "observed" {
			t.Fatalf("missing observed communication: %+v", frame)
		}
		for _, flow := range frame.Flows {
			if flow.FromNodeID == flow.ToNodeID || flow.Rate <= 0 {
				t.Fatalf("invalid flow: %+v", flow)
			}
			if flow.Kind != "telemetry" && flow.Kind != "business" && flow.Kind != "connection" {
				t.Fatalf("fabricated protocol traffic: %+v", flow)
			}
			if flow.Kind == "telemetry" {
				foundFlow = true
			}
		}
	}
	if !foundFlow {
		t.Fatal("actual cross-node telemetry replies did not produce flow frames")
	}
	ag.mu.RLock()
	for _, p := range ag.peers {
		if !p.rates.known {
			t.Errorf("second counter sample should have rates: node=%s boot=%s sampled=%d", p.reply.NodeName, p.reply.BootID, p.reply.SampledAt)
		}
	}
	ag.mu.RUnlock()

	// Stop followers while retaining the leader: leader identity is no longer enough for green.
	leader := -1
	for i, admin := range admins {
		status, err := admin.Status(time.Second).Result()
		if err == nil && status.Role == vivid.CoordinationLeader {
			leader = i
			break
		}
	}
	if leader < 0 {
		t.Fatal("no current leader")
	}
	for i, system := range systems {
		if i != leader {
			stopped[i] = system.Stop(500*time.Millisecond) == nil
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	failed, err := admins[leader].Check(ctx)
	cancel()
	if err == nil || failed.State != "unavailable" {
		t.Fatalf("lost majority should fail the actual read: %+v %v", failed, err)
	}
	applyQuorumCheck(&coord, failed, 15000)
	if coord.QuorumHealthy == nil || *coord.QuorumHealthy {
		t.Fatal("lost majority reported healthy")
	}
}
