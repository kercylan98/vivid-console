package main

import (
	"context"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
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

func TestCollectionOptionsAndWindow(t *testing.T) {
	options, err := readCollectionOptions(func(string) string { return "" })
	if err != nil || !options.Telemetry || options.Workload {
		t.Fatalf("unexpected defaults: %+v %v", options, err)
	}
	for _, value := range []string{"bad", "0s", "99ms", "2m"} {
		_, err = readCollectionOptions(func(name string) string {
			if name == "VIVID_TELEMETRY_INTERVAL" {
				return value
			}
			return ""
		})
		if err == nil {
			t.Fatalf("accepted invalid interval %q", value)
		}
	}
	if _, err = readCollectionOptions(func(name string) string {
		if name == "VIVID_DEPLOYMENT_WORKLOAD_ENABLED" {
			return "perhaps"
		}
		return ""
	}); err == nil {
		t.Fatal("accepted invalid switch")
	}
	previous := &agentTelemetryReply{BootID: "one", SampledAt: int64(time.Second), InternalActorProcessedTotal: 20, BusinessRequestsTotal: 1, EnvelopsSent: 4}
	current := &agentTelemetryReply{BootID: "one", SampledAt: int64(3 * time.Second), InternalActorProcessedTotal: 40, BusinessRequestsTotal: 3, EnvelopsSent: 8}
	rate := ratesBetween(previous, current)
	if !rate.known || rate.windowMs != 2000 || rate.internal != 10 || rate.business != 1 || rate.sent != 2 {
		t.Fatalf("incorrect window: %+v", rate)
	}
	if ratesBetween(nil, current).known {
		t.Fatal("first sample invented a rate")
	}
	current.BootID = "two"
	if ratesBetween(previous, current).known {
		t.Fatal("restart reused old sample")
	}
	current.BootID = "one"
	current.EnvelopsSent = 1
	if ratesBetween(previous, current).known {
		t.Fatal("counter reset invented a rate")
	}
}

func TestCollectionLoopDisabledAndCancellation(t *testing.T) {
	var calls atomic.Int64
	runCollectionLoop(context.Background(), false, time.Millisecond, func() { calls.Add(1) })
	if calls.Load() != 0 {
		t.Fatal("disabled collection ran")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	runCollectionLoop(ctx, true, time.Millisecond, func() { calls.Add(1) })
	if calls.Load() != 0 {
		t.Fatal("cancelled collection ran")
	}
}

type collectionModeResult struct {
	Mode                string                    `json:"mode"`
	Seconds             float64                   `json:"seconds"`
	TelemetryIntervalMs int64                     `json:"telemetry_interval_ms"`
	WorkloadIntervalMs  int64                     `json:"probe_interval_ms"`
	Polls               int64                     `json:"polls"`
	ProbeConfirmed      int64                     `json:"probe_confirmed"`
	ProbeUnknown        int64                     `json:"probe_unknown"`
	ProbeErrors         []string                  `json:"probe_errors"`
	NodesBefore         []*agentTelemetryReply    `json:"nodes_before"`
	NodesAfter          []*agentTelemetryReply    `json:"nodes_after"`
	Samples             []gateway.MetricSampleDTO `json:"samples"`
}

// TestCollectionModes 显式运行本机 TCP 对照；固定两节点，不将采集产生的消息计为业务。
func TestCollectionModes(t *testing.T) {
	output := os.Getenv("VIVID_CONSOLE_COLLECTION_REPORT")
	if output == "" {
		t.Skip("set VIVID_CONSOLE_COLLECTION_REPORT for the three-mode TCP comparison")
	}
	var results []collectionModeResult
	for _, mode := range []struct {
		name             string
		telemetry, probe bool
	}{{"idle-no-collection", false, false}, {"idle-collection", true, false}, {"probe-collection", true, true}} {
		t.Run(mode.name, func(t *testing.T) {
			addresses := []string{collectionTestAddress(t), collectionTestAddress(t)}
			collectors := []*metrics.DefaultMetrics{metrics.NewDefaultMetrics(), metrics.NewDefaultMetrics()}
			var systems []vivid.ActorSystem
			var admins []*clusteradmin.Client
			register := vivid.WithActorSystemMessageRegister(vivid.MessageRegisterFN(func(reg vivid.MessageRegistry) {
				reg.RegisterMessage("agent.req", new(agentTelemetryReq))
				reg.RegisterMessage("agent.reply", new(agentTelemetryReply))
				reg.RegisterMessage("probe.req", new(workload.Request))
				reg.RegisterMessage("probe.reply", new(workload.Reply))
			}))
			for index, address := range addresses {
				opts := []vivid.ActorSystemClusterOption{vivid.WithActorSystemClusterName("collection-modes"), vivid.WithActorSystemClusterBootstrap(index == 0), vivid.WithActorSystemClusterLaunchDelay(0), vivid.WithActorSystemClusterCoordinationMembers(map[uint64]string{1: addresses[0]}), vivid.WithActorSystemClusterVirtualActors(vivid.VirtualActorRoutingOptions{})}
				if index == 0 {
					opts = append(opts, vivid.WithActorSystemClusterCoordination(vivid.ClusterCoordinationOptions{NodeID: 1, Path: filepath.Join(t.TempDir(), "node.wal"), Create: true}))
				} else {
					opts = append(opts, vivid.WithActorSystemClusterSeeds(addresses[0]))
				}
				collector := collectors[index]
				system := bootstrap.NewActorSystem(register, vivid.WithActorSystemLogger(log.NewSilentLogger()), vivid.WithActorSystemEnableMetrics(true), vivid.WithActorSystemMetrics(collector), vivid.WithActorSystemRemoting(address), vivid.WithActorSystemClusterOptions(opts...), vivid.WithActorSystemVirtualActor(vivid.NewVirtualActorKind[string]("counter"), func(string) (*workload.Actor, error) {
					return &workload.Actor{NodeName: address, Collector: collector}, nil
				}))
				if err := system.Start(); err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = system.Stop(5 * time.Second) })
				admin, err := clusteradmin.New(system)
				if err != nil {
					t.Fatal(err)
				}
				_, err = system.ActorOf(&consoleAgentActor{bootID: address, nodeName: address, collector: collector, admin: admin}, vivid.WithActorName("console-agent"))
				if err != nil {
					t.Fatal(err)
				}
				systems = append(systems, system)
				admins = append(admins, admin)
			}
			if err := admins[1].Ready(5 * time.Second).Wait(); err != nil {
				t.Fatal(err)
			}
			readyDeadline := time.Now().Add(5 * time.Second)
			for {
				status, err := admins[0].Status(time.Second).Result()
				if err == nil && status.Role == vivid.CoordinationLeader {
					break
				}
				if time.Now().After(readyDeadline) {
					t.Fatal("control group did not elect a leader")
				}
				time.Sleep(10 * time.Millisecond)
			}
			observer := gateway.NewObserverActor()
			observer.SkipRawPatch = true
			if _, err := systems[0].ActorOf(observer, vivid.WithActorName("console-observer")); err != nil {
				t.Fatal(err)
			}
			deadline := time.Now().Add(5 * time.Second)
			for {
				_, _, nodes, _ := observer.LatestState()
				if len(nodes) >= 2 {
					break
				}
				if time.Now().After(deadline) {
					t.Fatal("observer did not see both nodes")
				}
				time.Sleep(10 * time.Millisecond)
			}
			ag := newLiveAggregator("collection-modes", "/console-agent", nil, nil, nil, nil)
			ag.collection = collectionOptions{Telemetry: mode.telemetry, Workload: mode.probe, TelemetryInterval: 400 * time.Millisecond, WorkloadInterval: 200 * time.Millisecond}
			result := collectionModeResult{Mode: mode.name, TelemetryIntervalMs: 400, WorkloadIntervalMs: 200}
			for _, collector := range collectors {
				result.NodesBefore = append(result.NodesBefore, metricSnapshotReply(collector))
			}
			ctx, cancel := context.WithCancel(context.Background())
			var wait sync.WaitGroup
			wait.Add(2)
			var polls, confirmed, unknown atomic.Int64
			var errorsMu sync.Mutex
			go func() {
				defer wait.Done()
				runCollectionLoop(ctx, mode.telemetry, ag.collection.TelemetryInterval, func() { polls.Add(1); ag.pollAllPeers(systems[0], admins[0], observer) })
			}()
			go func() {
				defer wait.Done()
				runCollectionLoop(ctx, mode.probe, ag.collection.WorkloadInterval, func() {
					_, err := systems[0].Ask(systems[0].Cluster().VirtualRef("counter", "probe"), &workload.Request{Delta: 1}, time.Second).Result()
					if err != nil {
						unknown.Add(1)
						errorsMu.Lock()
						result.ProbeErrors = append(result.ProbeErrors, err.Error())
						errorsMu.Unlock()
					} else {
						confirmed.Add(1)
					}
				})
			}()
			started := time.Now()
			time.Sleep(3 * time.Second)
			cancel()
			wait.Wait()
			result.Seconds = time.Since(started).Seconds()
			result.Polls = polls.Load()
			result.ProbeConfirmed = confirmed.Load()
			result.ProbeUnknown = unknown.Load()
			for _, collector := range collectors {
				result.NodesAfter = append(result.NodesAfter, metricSnapshotReply(collector))
			}
			ag.mu.RLock()
			result.Samples = append([]gateway.MetricSampleDTO{}, ag.metricsHist...)
			ag.mu.RUnlock()
			business := uint64(0)
			for index := range collectors {
				business += result.NodesAfter[index].BusinessRequestsTotal - result.NodesBefore[index].BusinessRequestsTotal
			}
			if !mode.probe && business != 0 {
				t.Fatalf("idle mode processed business: %d", business)
			}
			if mode.probe && (business == 0 || result.ProbeConfirmed == 0 || result.ProbeUnknown != 0) {
				t.Fatalf("probe did not complete: %+v", result)
			}
			if !mode.telemetry && (result.Polls != 0 || len(result.Samples) != 0) {
				t.Fatal("disabled telemetry produced samples")
			}
			if mode.telemetry && (result.Polls < 2 || len(result.Samples) < 2) {
				t.Fatal("telemetry did not collect")
			}
			for _, sample := range result.Samples {
				if sample.CoordinationLatencyMs != nil {
					t.Fatal("invented latency")
				}
				if !mode.probe && sample.BusinessRequestsPerSec != nil && *sample.BusinessRequestsPerSec != 0 {
					t.Fatal("runtime work mislabeled as business")
				}
			}
			results = append(results, result)
		})
	}
	data, err := json.MarshalIndent(map[string]any{"scope": "two ActorSystems in one process, real local TCP/WAL; collector windows 400ms, probe 200ms; three-second bounded checks, not capacity measurements", "modes": results}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(output, data, 0600); err != nil {
		t.Fatal(err)
	}
}

func collectionTestAddress(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := listener.Addr().String()
	_ = listener.Close()
	return address
}
