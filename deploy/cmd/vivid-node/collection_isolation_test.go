package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid-console/gateway"
	"github.com/kercylan98/vivid/pkg/bootstrap"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"github.com/kercylan98/vivid/pkg/log"
	"github.com/kercylan98/vivid/pkg/metrics"
)

type blockedObservationStore struct {
	vivid.ClusterStore
	entered chan struct{}
	release chan struct{}
	once    sync.Once
}

func (s *blockedObservationStore) Get(ctx context.Context, _ string) (vivid.ClusterStoreRecord, error) {
	s.once.Do(func() { close(s.entered) })
	select {
	case <-s.release:
		return vivid.ClusterStoreRecord{}, nil
	case <-ctx.Done():
		return vivid.ClusterStoreRecord{}, ctx.Err()
	}
}

type slowObservationCluster struct {
	vivid.Cluster
	store vivid.ClusterStore
}

func (c slowObservationCluster) Store(string) vivid.ClusterStore { return c.store }

type slowObservationSystem struct {
	vivid.ActorSystem
	cluster vivid.Cluster
}

func (s slowObservationSystem) Cluster() vivid.Cluster { return s.cluster }

// 固定阻塞存储查询，同时通过真实 TCP 采集节点、通过真实 WebSocket 读取连续流帧。
func TestCollectionSlowDetailsDoNotStallLiveFlow(t *testing.T) {
	addresses := []string{collectionTestAddress(t), collectionTestAddress(t)}
	var systems []vivid.ActorSystem
	var admins []*clusteradmin.Client
	for i, address := range addresses {
		collector := metrics.NewDefaultMetrics()
		options := []vivid.ActorSystemClusterOption{
			vivid.WithActorSystemClusterName("collection-isolation"),
			vivid.WithActorSystemClusterBootstrap(i == 0),
			vivid.WithActorSystemClusterLaunchDelay(0),
			vivid.WithActorSystemClusterGracefulShutdownTimeout(20 * time.Millisecond),
		}
		if i > 0 {
			options = append(options, vivid.WithActorSystemClusterSeeds(addresses[0]))
		}
		system := bootstrap.NewActorSystem(vivid.WithActorSystemLogger(log.NewSilentLogger()),
			vivid.WithActorSystemRemoting(address), vivid.WithActorSystemClusterOptions(options...),
			vivid.WithActorSystemEnableMetrics(true), vivid.WithActorSystemMetrics(collector),
			vivid.WithActorSystemMessageRegister(vivid.MessageRegisterFN(func(reg vivid.MessageRegistry) {
				reg.RegisterMessage("telemetry.req", new(agentTelemetryReq))
				reg.RegisterMessage("telemetry.reply", new(agentTelemetryReply))
			})))
		if err := system.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := system.Stop(5 * time.Second); err != nil {
				t.Error(err)
			}
		})
		admin, err := clusteradmin.New(system)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := system.ActorOf(&consoleAgentActor{bootID: address, nodeName: address, collector: collector, admin: admin}, vivid.WithActorName("console-agent")); err != nil {
			t.Fatal(err)
		}
		systems, admins = append(systems, system), append(admins, admin)
	}
	observer := gateway.NewObserverActor()
	observer.SkipRawPatch = true
	if _, err := systems[0].ActorOf(observer); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		_, _, nodes, _ := observer.LatestState()
		ready := len(nodes) == 2
		for _, node := range nodes {
			ref, err := systems[0].CreateRef(node.Address, "/console-agent")
			if err != nil {
				t.Fatal(err)
			}
			value, err := systems[0].Ask(ref, &agentTelemetryReq{}, time.Second).Result()
			if err != nil {
				ready = false
				continue
			}
			reply, ok := value.(*agentTelemetryReply)
			ready = ready && ok && reply.InstanceID == node.ID
		}
		if ready {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("members and telemetry identities never became ready")
		}
		time.Sleep(10 * time.Millisecond)
	}

	server := httptest.NewServer(gateway.NewWebSocketHandler(observer, nil))
	defer server.Close()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	store := &blockedObservationStore{entered: make(chan struct{}), release: make(chan struct{})}
	system := slowObservationSystem{ActorSystem: systems[0], cluster: slowObservationCluster{Cluster: systems[0].Cluster(), store: store}}
	ag := newLiveAggregator("collection-isolation", "/console-agent", nil, nil, nil, []trackedStoreKey{{Namespace: "test", Key: "slow"}})
	ag.collection = collectionOptions{Telemetry: true, TelemetryInterval: 100 * time.Millisecond}
	detailsDone := make(chan struct{})
	go func() { defer close(detailsDone); ag.pollDetails(system, admins[0], observer) }()
	defer func() { close(store.release); <-detailsDone }()
	select {
	case <-store.entered:
	case <-time.After(time.Second):
		t.Fatal("slow detail query was not reached")
	}
	started := time.Now()
	for range 2 {
		ag.pollAllPeers(system, admins[0], observer)
	}
	_ = conn.SetReadDeadline(time.Now().Add(time.Second))
	flows := 0
	for flows < 2 {
		var frame gateway.StreamFrame
		if err := conn.ReadJSON(&frame); err != nil {
			t.Fatalf("live stream stopped behind a slow detail query: %v", err)
		}
		if frame.Type == "edge_flow" && frame.Observation == "observed" && len(frame.Flows) >= 2 {
			flows++
		}
	}
	if elapsed := time.Since(started); elapsed >= time.Second {
		t.Fatalf("two telemetry sweeps waited for slow details: %s", elapsed)
	}
	select {
	case <-detailsDone:
		t.Fatal("test did not retain a blocked detail query while sampling traffic")
	default:
	}
	raw, ok := ag.cachedSnapshotJSON()
	var snapshot gateway.SnapshotResponse
	if !ok || json.Unmarshal(raw, &snapshot) != nil || len(snapshot.Nodes) != 2 || len(snapshot.MetricsHistory) != 2 {
		t.Fatal("HTTP cache did not advance with the live stream")
	}
	if snapshot.Coordination.QuorumHealthy != nil {
		t.Fatal("traffic sampling cannot turn an unfinished quorum check green")
	}
	t.Logf("two real TCP telemetry sweeps and WS flow frames in %s while detail query remained blocked", time.Since(started))
}
