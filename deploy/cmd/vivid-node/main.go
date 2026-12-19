package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid-console/deploy/workload"
	"github.com/kercylan98/vivid-console/gateway"
	"github.com/kercylan98/vivid/pkg/bootstrap"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"github.com/kercylan98/vivid/pkg/metrics"
	"github.com/kercylan98/vivid/pkg/ves"
)

// --- Typed Vivid Remoting Messages (zero-reflection binary codec) ---

type agentTelemetryReq struct{}

func (*agentTelemetryReq) Encode(w *vivid.Writer, _ any) error { return w.WriteBool(true).Err() }
func (*agentTelemetryReq) Decode(r *vivid.Reader, _ any) error {
	var ok bool
	return r.ReadBool(&ok)
}

type agentTelemetryReply struct {
	GossipJSON                  string
	TransportJSON               string
	InstanceID                  string
	BootID                      string
	SampledAt                   int64
	BusinessObserved            bool
	BusinessRequestsTotal       uint64
	AdmissionRejectedTotal      uint64
	NodeName                    string
	CoordKind                   string
	CoordNodeID                 uint64
	HostsVirtual                bool
	AliveActors                 int64
	InternalActorProcessedTotal uint64
	EnvelopsSent                uint64
	EnvelopsRecv                uint64
	BytesSent                   uint64
	BytesRecv                   uint64
	PendingEnvelops             int64
	DeathLetters                uint64
	MailboxPaused               int64
	MemoryUsedMB                uint64
	InboundConns                uint64
	OutboundConns               uint64
}

func (*agentTelemetryReply) Encode(w *vivid.Writer, message any) error {
	m := message.(*agentTelemetryReply)
	return w.WriteString(m.GossipJSON).WriteString(m.TransportJSON).WriteString(m.InstanceID).WriteBool(m.BusinessObserved).WriteString(m.BootID).WriteInteger(m.SampledAt).WriteInteger(m.BusinessRequestsTotal).WriteInteger(m.AdmissionRejectedTotal).
		WriteString(m.NodeName).
		WriteString(m.CoordKind).
		WriteInteger(m.CoordNodeID).
		WriteBool(m.HostsVirtual).
		WriteInteger(m.AliveActors).
		WriteInteger(m.InternalActorProcessedTotal).
		WriteInteger(m.EnvelopsSent).
		WriteInteger(m.EnvelopsRecv).
		WriteInteger(m.BytesSent).
		WriteInteger(m.BytesRecv).
		WriteInteger(m.PendingEnvelops).
		WriteInteger(m.DeathLetters).
		WriteInteger(m.MailboxPaused).
		WriteInteger(m.MemoryUsedMB).
		WriteInteger(m.InboundConns).
		WriteInteger(m.OutboundConns).
		Err()
}

func (*agentTelemetryReply) Decode(r *vivid.Reader, message any) error {
	m := message.(*agentTelemetryReply)
	if err := r.ReadString(&m.GossipJSON); err != nil {
		return err
	}
	if err := r.ReadString(&m.TransportJSON); err != nil {
		return err
	}
	if err := r.ReadString(&m.InstanceID); err != nil {
		return err
	}
	if err := r.ReadBool(&m.BusinessObserved); err != nil {
		return err
	}
	if err := r.Read(&m.BootID, &m.SampledAt, &m.BusinessRequestsTotal, &m.AdmissionRejectedTotal); err != nil {
		return err
	}
	if err := r.ReadString(&m.NodeName); err != nil {
		return err
	}
	if err := r.ReadString(&m.CoordKind); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.CoordNodeID); err != nil {
		return err
	}
	if err := r.ReadBool(&m.HostsVirtual); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.AliveActors); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.InternalActorProcessedTotal); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.EnvelopsSent); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.EnvelopsRecv); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.BytesSent); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.BytesRecv); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.PendingEnvelops); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.DeathLetters); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.MailboxPaused); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.MemoryUsedMB); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.InboundConns); err != nil {
		return err
	}
	return r.ReadInteger(&m.OutboundConns)
}

type agentDrainReq struct{}

func (*agentDrainReq) Encode(w *vivid.Writer, _ any) error { return w.WriteBool(true).Err() }
func (*agentDrainReq) Decode(r *vivid.Reader, _ any) error {
	var ok bool
	return r.ReadBool(&ok)
}

type agentDrainReply struct {
	OK    bool
	Error string
}

func (*agentDrainReply) Encode(w *vivid.Writer, message any) error {
	m := message.(*agentDrainReply)
	return w.WriteBool(m.OK).WriteString(m.Error).Err()
}
func (*agentDrainReply) Decode(r *vivid.Reader, message any) error {
	m := message.(*agentDrainReply)
	if err := r.ReadBool(&m.OK); err != nil {
		return err
	}
	return r.ReadString(&m.Error)
}

// --- Local @console-agent Actor reachable via Vivid location-transparent Ask ---

type consoleAgentActor struct {
	gossip        map[string]gossipRecord
	gossipEnabled bool
	gossipAt      int64
	gossipDropped uint64
	transport     map[string]transportObservation
	instanceID    string
	bootID        string
	nodeName      string
	coordNodeID   uint64
	hostsVirtual  bool
	collector     *metrics.DefaultMetrics
	admin         *clusteradmin.Client
}

func (a *consoleAgentActor) OnReceive(ctx vivid.ActorContext) {
	switch message := ctx.Message().(type) {
	case *vivid.OnLaunch:
		ctx.EventStream().Subscribe(ctx, ves.ClusterGossipTrafficEvent{})
		ctx.EventStream().Subscribe(ctx, ves.ClusterMembersChangedEvent{})
		a.admin.Snapshot(time.Second).PipeTo(ctx.Ref().ToActorRefs())
		ctx.EventStream().Subscribe(ctx, ves.RemotingEnvelopSendFailedEvent{})
		ctx.EventStream().Subscribe(ctx, ves.RemotingInboundConnectionEstablishedEvent{})
		ctx.EventStream().Subscribe(ctx, ves.RemotingOutboundConnectionEstablishedEvent{})
		ctx.EventStream().Subscribe(ctx, ves.RemotingConnectionFailedEvent{})
		ctx.EventStream().Subscribe(ctx, ves.RemotingConnectionClosedEvent{})
	case *vivid.PipeResult:
		if snapshot, ok := message.Message.(vivid.ClusterSnapshot); ok && message.Error == nil {
			a.instanceID = snapshot.LocalID()
		}
	case ves.ClusterGossipTrafficEvent:
		a.recordGossip(message)
	case ves.ClusterMembersChangedEvent:
		a.instanceID = message.Snapshot.LocalID()
	case ves.RemotingInboundConnectionEstablishedEvent:
		a.recordTransport("RemotingInboundConnectionEstablishedEvent", message.PeerAddress, nil)
	case ves.RemotingOutboundConnectionEstablishedEvent:
		a.recordTransport("RemotingOutboundConnectionEstablishedEvent", message.Address, nil)
	case ves.RemotingConnectionFailedEvent:
		a.recordTransport("RemotingConnectionFailedEvent", message.Address, message.Error)
	case ves.RemotingConnectionClosedEvent:
		a.recordTransport("RemotingConnectionClosedEvent", message.Address, message.Error)
	case ves.RemotingEnvelopSendFailedEvent:
		a.recordTransport("RemotingEnvelopSendFailedEvent", message.TargetAddress, message.Error)
		if errors.Is(message.Error, vivid.ErrorRemotingPendingEnvelopsFull) || errors.Is(message.Error, vivid.ErrorRemotingTotalPendingEnvelopsFull) {
			a.collector.Counter(admissionRejectedCounter).Inc()
		}
	case *agentTelemetryReq:
		reply := metricSnapshotReply(a.collector)
		var mem runtime.MemStats
		runtime.ReadMemStats(&mem)

		coordKind := "worker"
		if a.coordNodeID > 0 {
			coordKind = "voter"
			if st, err := a.admin.Status(500 * time.Millisecond).Result(); err == nil {
				if st.Learner {
					coordKind = "learner"
				} else if st.Role == vivid.CoordinationLeader {
					coordKind = "leader"
				}
			}
		}

		reply.GossipJSON = a.gossipJSON()
		reply.TransportJSON = a.transportJSON()
		reply.InstanceID = a.instanceID
		reply.BootID, reply.NodeName, reply.CoordKind = a.bootID, a.nodeName, coordKind
		reply.CoordNodeID, reply.HostsVirtual = a.coordNodeID, a.hostsVirtual
		reply.MemoryUsedMB = mem.Alloc / (1024 * 1024)
		ctx.Reply(reply)

	case *agentDrainReq:
		// clusteradmin.DrainVirtualActors must be invoked outside Actor OnReceive.
		reply, err := ctx.Async().DeferReply(8 * time.Second)
		if err != nil {
			ctx.Reply(&agentDrainReply{OK: false, Error: err.Error()})
			return
		}
		go func() {
			err := a.admin.DrainVirtualActors(6 * time.Second)
			if err != nil {
				_ = reply.Reply(&agentDrainReply{OK: false, Error: err.Error()})
				return
			}
			_ = reply.Reply(&agentDrainReply{OK: true})
		}()
	}
}

// 聚合具有明确采样范围的节点观测，不由归属或成员关系推导流量。

type trackedActorSpec struct {
	Kind        string
	Name        string
	PreferredDC string
	Desc        string
}

type trackedStoreKey struct {
	Namespace string
	Key       string
}

type peerSample struct {
	reply     *agentTelemetryReply
	rttMs     int
	msgRate   int
	sentRate  int
	recvRate  int
	bytesRate int
	sampledAt time.Time
	rates     counterRates
}

type liveAggregator struct {
	snapshotMu          sync.Mutex
	coordination        gateway.CoordinationDTO
	previousCoord       *gateway.CoordinationDTO
	lastCoordTransition *gateway.CoordinationTransitionDTO
	actorPreviousOwners map[string]string
	actorPreviousGens   map[string]uint64
	flowObservation     string
	businessReplies     map[string]uint64
	ownershipChecked    map[string]bool
	flowSampledAt       time.Time
	collection          collectionOptions
	storeRecords        []gateway.StoreRecordDTO
	actorLastActive     map[string]int64
	mu                  sync.RWMutex
	clusterName         string
	agentPath           string
	seeds               map[string]bool
	coordMembers        map[uint64]string
	trackedActors       []trackedActorSpec
	actorMessages       map[string]int64
	actorOwners         map[string]string
	actorGens           map[string]uint64
	actorReplyOwners    map[string]string
	actorReplyGens      map[string]uint64
	actorVisited        map[string][]string
	trackedKeys         []trackedStoreKey
	peers               map[string]*peerSample
	metricsHist         []gateway.MetricSampleDTO
	cachedJSON          []byte
}

func (ag *liveAggregator) cachedSnapshotJSON() ([]byte, bool) {
	ag.mu.RLock()
	defer ag.mu.RUnlock()
	if len(ag.cachedJSON) == 0 {
		return nil, false
	}
	return ag.cachedJSON, true
}

func newLiveAggregator(clusterName, agentPath string, seeds []string, coordMembers map[uint64]string, actors []trackedActorSpec, keys []trackedStoreKey) *liveAggregator {
	seedMap := make(map[string]bool, len(seeds))
	for _, s := range seeds {
		seedMap[s] = true
	}
	return &liveAggregator{
		businessReplies:     make(map[string]uint64),
		actorPreviousOwners: make(map[string]string),
		actorPreviousGens:   make(map[string]uint64),
		ownershipChecked:    make(map[string]bool),
		flowSampledAt:       time.Now(),
		clusterName:         clusterName,
		actorLastActive:     make(map[string]int64),
		agentPath:           agentPath,
		seeds:               seedMap,
		coordMembers:        coordMembers,
		trackedActors:       actors,
		actorMessages:       make(map[string]int64),
		actorOwners:         make(map[string]string),
		actorGens:           make(map[string]uint64),
		actorReplyOwners:    make(map[string]string),
		actorReplyGens:      make(map[string]uint64),
		actorVisited:        make(map[string][]string),
		trackedKeys:         keys,
		peers:               make(map[string]*peerSample),
		metricsHist:         make([]gateway.MetricSampleDTO, 0, 30),
	}
}

func (ag *liveAggregator) trackKey(ns, key string, deleted bool) {
	ag.mu.Lock()
	defer ag.mu.Unlock()
	if deleted {
		filtered := ag.trackedKeys[:0]
		for _, k := range ag.trackedKeys {
			if !(k.Namespace == ns && k.Key == key) {
				filtered = append(filtered, k)
			}
		}
		ag.trackedKeys = filtered
		return
	}
	for _, k := range ag.trackedKeys {
		if k.Namespace == ns && k.Key == key {
			return
		}
	}
	ag.trackedKeys = append(ag.trackedKeys, trackedStoreKey{Namespace: ns, Key: key})
}

func (ag *liveAggregator) pollAllPeers(system vivid.ActorSystem, admin *clusteradmin.Client, observer *gateway.ObserverActor) {
	_, _, baseNodes, _ := observer.LatestState()
	totalMsgRate := 0
	totalEnvRate := 0
	totalBytesRate := 0
	totalAlive := 0
	totalPending := 0
	totalBusiness, totalRejected := 0.0, 0.0
	totalDead, sampledNodes, rateNodes, expectedNodes := 0, 0, 0, 0
	var windowStart, windowEnd int64

	addrToNode := make(map[string]gateway.NodeDTO, len(baseNodes))
	for _, n := range baseNodes {
		addrToNode[n.ID] = n
	}

	type peerResult struct {
		node  gateway.NodeDTO
		reply *agentTelemetryReply
		rtt   int
		err   error
	}
	results := make(chan peerResult, len(baseNodes))
	for _, n := range baseNodes {
		if n.Status == "REMOVED" {
			continue
		}
		expectedNodes++
		go func(n gateway.NodeDTO) {
			result := peerResult{node: n}
			defer func() { results <- result }()
			ref, err := system.CreateRef(n.Address, ag.agentPath)
			if err != nil {
				return
			}
			start := time.Now()
			res, err := system.Ask(ref, &agentTelemetryReq{}, 1200*time.Millisecond).Result()
			result.err = err
			if err != nil {
				return
			}
			result.reply, _ = res.(*agentTelemetryReply)
			if result.reply != nil && result.reply.InstanceID != n.ID {
				result.reply = nil
			}
			result.rtt = max(1, int(time.Since(start).Milliseconds()))
		}(n)
	}
	flows := []gateway.EdgeFlowDelta{}
	localID, _, _, _ := observer.LatestState()
	ag.mu.Lock()
	flowStart := ag.flowSampledAt
	ag.flowSampledAt = time.Now()
	replies := ag.businessReplies
	ag.businessReplies = make(map[string]uint64)
	ag.mu.Unlock()
	seconds := max(0.001, time.Since(flowStart).Seconds())
	for range expectedNodes {
		result := <-results
		if result.reply == nil {
			if result.err != nil && result.node.ID != localID {
				flows = append(flows, gateway.EdgeFlowDelta{FromNodeID: localID, ToNodeID: result.node.ID, Kind: "telemetry", Rate: 1 / seconds, Label: "采集请求失败", Outcome: "failed", Count: 1, OneShot: true})
			}
			continue
		}
		n, reply, rtt := result.node, result.reply, result.rtt
		if n.ID != localID {
			// 真实 Ask 的请求与应答；不据此推断 Gossip / Raft 报文。
			flows = append(flows,
				gateway.EdgeFlowDelta{FromNodeID: localID, ToNodeID: n.ID, Kind: "telemetry", Rate: 1 / seconds, Label: "采集请求", Count: 1, Outcome: "ok"},
				gateway.EdgeFlowDelta{FromNodeID: n.ID, ToNodeID: localID, Kind: "telemetry", Rate: 1 / seconds, Label: "采集应答", Count: 1, Outcome: "ok"})
		}
		ag.mu.Lock()
		prev := ag.peers[n.ID]
		var prior *agentTelemetryReply
		if prev != nil {
			prior = prev.reply
		}
		flows = append(flows, gossipDeltas(n, reply, prior, baseNodes, seconds)...)
		observedFlows, transportEvents := transportDeltas(n, reply, prior, baseNodes, seconds)
		flows = append(flows, observedFlows...)
		for _, event := range transportEvents {
			observer.PublishFrame(gateway.StreamFrame{Type: "event", Event: &event})
		}
		rates := ratesBetween(prior, reply)
		msgRate, sentRate, recvRate, bytesRate := rates.internal, rates.sent, rates.received, rates.bytes
		sampledNodes++
		if rates.known {
			rateNodes++
			totalBusiness += rates.business
			totalRejected += rates.rejected
			totalDead += rates.deadLetters
			from, to := prior.SampledAt/int64(time.Millisecond), reply.SampledAt/int64(time.Millisecond)
			if windowStart == 0 || from < windowStart {
				windowStart = from
			}
			if to > windowEnd {
				windowEnd = to
			}
		}

		ag.peers[n.ID] = &peerSample{
			reply:     reply,
			rttMs:     rtt,
			msgRate:   msgRate,
			sentRate:  sentRate,
			recvRate:  recvRate,
			bytesRate: bytesRate,
			sampledAt: time.Now(),
			rates:     rates,
		}
		ag.mu.Unlock()

		totalMsgRate += msgRate
		totalEnvRate += sentRate
		totalBytesRate += bytesRate
		totalAlive += int(reply.AliveActors)
		totalPending += int(reply.PendingEnvelops)

	}

	// 成员保留期结束后同时回收按实例缓存，避免长期节点扰动导致缓存增长。
	ag.mu.Lock()
	for id := range ag.peers {
		if _, exists := addrToNode[id]; !exists {
			delete(ag.peers, id)
		}
	}
	ag.mu.Unlock()

	sample := gateway.MetricSampleDTO{
		Timestamp: time.Now().UnixMilli(),
		Source:    "node_counters", WindowStart: windowStart, WindowEnd: windowEnd, SampledNodes: sampledNodes, ExpectedNodes: expectedNodes, RateSampledNodes: rateNodes, BusinessScope: ag.businessScope(),
		InternalActorProcessedPerSec: totalMsgRate,
		RemotingEnvelopsPerSec:       totalEnvRate,
		RemotingBytesPerSec:          totalBytesRate,
		AliveActors:                  totalAlive,
		PendingEnvelops:              totalPending,
		DeathLettersDelta:            totalDead,
	}

	if rateNodes > 0 {
		if ag.collection.Workload {
			sample.BusinessRequestsPerSec = &totalBusiness
		}
		sample.AdmissionRejectedPerSec = &totalRejected
	}
	ag.mu.Lock()
	ag.metricsHist = append(ag.metricsHist, sample)
	if len(ag.metricsHist) > 30 {
		ag.metricsHist = ag.metricsHist[len(ag.metricsHist)-30:]
	}
	ag.mu.Unlock()

	observer.PublishFrame(gateway.StreamFrame{Type: "metrics", Sample: &sample})

	for _, n := range baseNodes {
		if count := replies[n.ID]; count > 0 && n.ID != localID {
			flows = append(flows,
				gateway.EdgeFlowDelta{FromNodeID: localID, ToNodeID: n.ID, Kind: "business", Rate: float64(count) / seconds, Label: "逻辑 Ask 请求", Count: count, Outcome: "ok"},
				gateway.EdgeFlowDelta{FromNodeID: n.ID, ToNodeID: localID, Kind: "business", Rate: float64(count) / seconds, Label: "探测应答", Count: count, Outcome: "ok"})
		}
	}
	observation := "no_observed_traffic"
	if sampledNodes == 0 {
		observation = "unknown"
	}
	if len(flows) > 0 {
		observation = "observed"
	}
	ag.mu.Lock()
	ag.flowObservation = observation
	ag.mu.Unlock()
	observer.PublishFrame(gateway.StreamFrame{Type: "edge_flow", Observation: observation, WindowMs: int(seconds * 1000), Flows: flows})
	ag.publishSnapshot(system, admin, observer)
}

// pollDetails 的多数派、归属和存储查询独立于流量采集，慢查询不占用下一轮网络计数窗口。
func (ag *liveAggregator) pollDetails(system vivid.ActorSystem, admin *clusteradmin.Client, observer *gateway.ObserverActor) {
	_, _, baseNodes, _ := observer.LatestState()
	addrToNode := make(map[string]gateway.NodeDTO, len(baseNodes))
	for _, node := range baseNodes {
		addrToNode[node.ID] = node
	}
	// Launch bounded ownership reads together so idle actors cannot stall telemetry serially.
	type ownershipResult struct {
		spec trackedActorSpec
		own  vivid.VirtualActorOwnership
		err  error
	}
	ownerships := make(chan ownershipResult, len(ag.trackedActors))
	for _, spec := range ag.trackedActors {
		go func(spec trackedActorSpec) {
			own, err := admin.LookupOwnership(spec.Kind, spec.Name, 1200*time.Millisecond).Result()
			ownerships <- ownershipResult{spec, own, err}
		}(spec)
	}
	for range ag.trackedActors {
		result := <-ownerships
		spec, own, err := result.spec, result.own, result.err
		ag.mu.Lock()
		ag.ownershipChecked[spec.Kind+"/"+spec.Name] = err == nil
		ag.mu.Unlock()
		if err != nil {
			continue
		}
		if !own.Exists {
			ag.mu.Lock()
			delete(ag.actorOwners, spec.Kind+"/"+spec.Name)
			ag.mu.Unlock()
			continue
		}
		key := spec.Kind + "/" + spec.Name
		// OwnerInstanceID identifies a virtual hosting session, not a membership UUID.
		// Bind the committed generation to the member identified by a real workload reply.
		ag.mu.Lock()
		ownerNode, exists := addrToNode[ag.actorReplyOwners[key]]
		verified := exists && ownerNode.Status != "REMOVED" && ownerNode.Address == own.OwnerAddress && ag.actorReplyGens[key] == own.Generation
		if !verified {
			ag.ownershipChecked[key] = false
			delete(ag.actorOwners, key)
		}
		ag.mu.Unlock()
		if !verified {
			continue
		}
		ag.mu.Lock()
		prevOwner := ag.actorPreviousOwners[key]
		prevGen := ag.actorPreviousGens[key]
		ag.actorPreviousOwners[key] = ownerNode.ID
		ag.actorPreviousGens[key] = own.Generation
		ag.actorOwners[key] = ownerNode.ID
		ag.actorGens[key] = own.Generation
		visited := ag.actorVisited[key]
		foundDC := false
		for _, dc := range visited {
			if dc == ownerNode.DataCenter {
				foundDC = true
				break
			}
		}
		if !foundDC {
			ag.actorVisited[key] = append(visited, ownerNode.DataCenter)
		}
		ag.mu.Unlock()

		if prevOwner != "" && prevOwner != ownerNode.ID && own.Generation > prevGen {
			evt := gateway.EventDTO{
				ID:         fmt.Sprintf("va-mig-%d", time.Now().UnixNano()),
				Timestamp:  time.Now().UnixMilli(),
				Type:       "VirtualActorMigratedEvent",
				Severity:   "success",
				SourceNode: prevOwner,
				TargetNode: ownerNode.ID,
				Summary:    fmt.Sprintf("%s 跨节点接管至 %s (Gen %d → %d)", key, ownerNode.Name, prevGen, own.Generation),
				Detail:     "已观察到归属代次更新；未据此推断业务状态恢复或消息交付",
			}
			observer.PublishFrame(gateway.StreamFrame{Type: "event", Event: &evt})
			observer.PublishFrame(gateway.StreamFrame{Type: "edge_flow", Observation: "observed", Flows: []gateway.EdgeFlowDelta{{FromNodeID: prevOwner, ToNodeID: ownerNode.ID, Kind: "migration", Rate: 1, Label: fmt.Sprintf("归属切换 %s Gen %d→%d", key, prevGen, own.Generation), Outcome: "ok", Count: 1, OneShot: true}}})
		}
	}

	ag.collectStoreRecords(system)

	// Push fresh enriched nodes, coordination, virtual actors & shared-store records over WS
	// and refresh the O(1) pre-serialized HTTP snapshot cache so public reads never touch Raft.
	coord := gateway.ReadCoordination(admin)
	if event := ag.observeCoordination(&coord, baseNodes, time.Now().UnixMilli()); event != nil {
		observer.PublishFrame(gateway.StreamFrame{Type: "event", Event: event})
	}
	checkContext, cancelCheck := context.WithTimeout(context.Background(), 1200*time.Millisecond)
	check, _ := admin.Check(checkContext)
	cancelCheck()
	applyQuorumCheck(&coord, check, max(15000, 3*ag.collection.TelemetryInterval.Milliseconds()))
	ag.mu.Lock()
	ag.coordination = coord
	ag.mu.Unlock()
	ag.publishSnapshot(system, admin, observer)
}

// publishSnapshot 只读取已采集的结果，不发起网络或共识请求。
func (ag *liveAggregator) publishSnapshot(system vivid.ActorSystem, admin *clusteradmin.Client, observer *gateway.ObserverActor) {
	// 两个采集循环共享发布顺序，较早构造的快照不能覆盖较新的缓存。
	ag.snapshotMu.Lock()
	defer ag.snapshotMu.Unlock()
	localID, rev, baseNodes, baseEvents := observer.LatestState()
	ag.mu.RLock()
	coord := ag.coordination
	coord.Members = append([]gateway.CoordinationMemberDTO{}, coord.Members...)
	ag.mu.RUnlock()
	enriched := ag.enrich(gateway.SnapshotResponse{
		LocalNodeID:      localID,
		Protocol:         gateway.ProtocolVersion,
		ClusterName:      ag.clusterName,
		SnapshotRevision: rev,
		Nodes:            baseNodes,
		Coordination:     coord,
		Events:           baseEvents,
	}, system, admin)
	if raw, err := json.Marshal(enriched); err == nil {
		ag.mu.Lock()
		ag.cachedJSON = raw
		ag.mu.Unlock()
	}
	observer.PublishFrame(gateway.StreamFrame{
		Type:          "snapshot_patch",
		LocalNodeID:   localID,
		Revision:      rev,
		Nodes:         enriched.Nodes,
		VirtualActors: enriched.VirtualActors,
		Coordination:  &enriched.Coordination,
		StoreRecords:  enriched.StoreRecords,
		Telemetry:     enriched.Telemetry,
	})
}

func (ag *liveAggregator) enrich(base gateway.SnapshotResponse, system vivid.ActorSystem, admin *clusteradmin.Client) gateway.SnapshotResponse {
	ag.mu.RLock()
	defer ag.mu.RUnlock()

	addrByCoordID := make(map[uint64]string, len(ag.coordMembers))
	dcByAddr := make(map[string]string, len(base.Nodes))
	for id, addr := range ag.coordMembers {
		addrByCoordID[id] = addr
	}

	enrichedNodes := make([]gateway.NodeDTO, 0, len(base.Nodes))
	for _, n := range base.Nodes {
		n.IsSeed = ag.seeds[n.Address]
		if p := ag.peers[n.ID]; p != nil && p.reply != nil {
			n.Name = p.reply.NodeName
			n.CoordinationKind = p.reply.CoordKind
			if p.reply.CoordNodeID > 0 {
				cid := p.reply.CoordNodeID
				n.CoordinationNodeID = &cid
			}
			n.HostsVirtualActors = p.reply.HostsVirtual
			n.Remoting = gateway.NodeRemotingDTO{
				InboundConnections:  int(p.reply.InboundConns),
				OutboundConnections: int(p.reply.OutboundConns),
				EnvelopsSentPerSec:  p.sentRate,
				EnvelopsRecvPerSec:  p.recvRate,
				PendingEnvelops:     int(p.reply.PendingEnvelops),
				BytesSentTotal:      int64(p.reply.BytesSent),
				BytesRecvTotal:      int64(p.reply.BytesRecv),
				RTTMs:               p.rttMs,
				TLSEnabled:          false,
			}
			n.Runtime = gateway.NodeRuntimeDTO{
				SampledAt: p.reply.SampledAt / int64(time.Millisecond), WindowMs: p.rates.windowMs, RatesKnown: p.rates.known, BusinessScope: ag.businessScope(),
				AliveActors:                  int(p.reply.AliveActors),
				InternalActorProcessedPerSec: p.msgRate,
				MailboxPausedCount:           int(p.reply.MailboxPaused),
				DeathLettersTotal:            int(p.reply.DeathLetters),
				MemoryUsedMB:                 int(p.reply.MemoryUsedMB),
			}
			if p.rates.known {
				business, rejected := p.rates.business, p.rates.rejected
				if p.reply.BusinessObserved {
					n.Runtime.BusinessRequestsPerSec = &business
				}
				n.Runtime.AdmissionRejectedPerSec = &rejected
			}
		}
		dcByAddr[n.Address] = n.DataCenter
		enrichedNodes = append(enrichedNodes, n)
	}
	sort.Slice(enrichedNodes, func(i, j int) bool { return enrichedNodes[i].Name < enrichedNodes[j].Name })
	base.Nodes = enrichedNodes

	// Fill real Coordination addresses & DataCenters
	for i := range base.Coordination.Members {
		m := &base.Coordination.Members[i]
		if addr := addrByCoordID[m.NodeID]; addr != "" {
			m.Address = addr
			m.DataCenter = dcByAddr[addr]
			// Gossip 可达性不能代替协调副本的在线或复制确认。
		}
	}

	// Real Virtual Actors from LookupOwnership cache
	vas := make([]gateway.VirtualActorDTO, 0, len(ag.trackedActors))
	for _, spec := range ag.trackedActors {
		key := spec.Kind + "/" + spec.Name
		ownerID := ag.actorOwners[key]
		gen := ag.actorGens[key]
		status := "PASSIVATED"
		ownershipKnown := ag.ownershipChecked[key]
		if !ownershipKnown {
			status = "UNKNOWN"
			ownerID = ""
		}
		var ownerPtr *string
		if ownerID != "" {
			status = "ACTIVE"
			cp := ownerID
			ownerPtr = &cp
		}
		visited := append([]string(nil), ag.actorVisited[key]...)
		_, stateObserved := ag.actorMessages[key]
		snapshotBytes := 0
		summary := "仅观测归属；业务状态未采集"
		if stateObserved {
			snapshotBytes = 16
			summary = fmt.Sprintf("部署探测已确认累计值 %d（deployment.probe）", ag.actorMessages[key])
		}
		vas = append(vas, gateway.VirtualActorDTO{
			StateObserved:       stateObserved,
			ID:                  key,
			Kind:                spec.Kind,
			Name:                spec.Name,
			Status:              status,
			OwnerNodeID:         ownerPtr,
			Generation:          gen,
			SnapshotBytes:       snapshotBytes,
			MessageCount:        ag.actorMessages[key],
			PreferredDataCenter: spec.PreferredDC,
			VisitedDataCenters:  visited,
			StateSummary:        summary,
			LastActiveAt:        ag.actorLastActive[key],
		})
	}
	base.VirtualActors = vas

	base.StoreRecords = append([]gateway.StoreRecordDTO{}, ag.storeRecords...)
	base.Telemetry = ag.collection.observation()
	base.Telemetry.Gossip = &gateway.GossipObservationDTO{ExpectedNodes: len(base.Nodes)}
	for _, node := range base.Nodes {
		sample := ag.peers[node.ID]
		if sample == nil || sample.reply == nil {
			continue
		}
		var report gossipReport
		if json.Unmarshal([]byte(sample.reply.GossipJSON), &report) == nil && report.Enabled && time.Since(sample.sampledAt) < max(10*time.Second, 3*ag.collection.TelemetryInterval) {
			base.Telemetry.Gossip.EnabledNodes++
			if age := sample.reply.SampledAt/int64(time.Millisecond) - report.LastBatchAt; report.LastBatchAt > 0 && age >= 0 && age <= max(10*time.Second, 3*ag.collection.TelemetryInterval).Milliseconds() {
				base.Telemetry.Gossip.ReportingNodes++
			}
			base.Telemetry.Gossip.Dropped += report.Dropped
		}
	}
	base.Telemetry.TrafficObservation = ag.flowObservation
	if base.Telemetry.TrafficObservation == "" {
		base.Telemetry.TrafficObservation = "unknown"
	}

	histCopy := make([]gateway.MetricSampleDTO, len(ag.metricsHist))
	copy(histCopy, ag.metricsHist)
	base.MetricsHistory = histCopy
	_ = admin
	return base
}

func main() {
	collection, err := readCollectionOptions(os.Getenv)
	if err != nil {
		log.Fatal(err)
	}
	runContext, cancelRun := context.WithCancel(context.Background())
	defer cancelRun()

	clusterName := envOr("VIVID_CLUSTER_NAME", "vivid-primary")
	nodeName := envOr("VIVID_NODE_NAME", "node-01")
	dc := envOr("VIVID_DC", "dc-east")
	bindAddr := envOr("VIVID_BIND_ADDR", "0.0.0.0:9100")
	advertiseAddr := envOr("VIVID_ADVERTISE_ADDR", "127.0.0.1:9100")
	isBootstrap := os.Getenv("VIVID_BOOTSTRAP") == "true"
	hostVirtual := os.Getenv("VIVID_HOST_VIRTUAL_ACTORS") != "false"
	seeds := parseCSV(os.Getenv("VIVID_SEEDS"))
	coordMembers := parseCoordMembers(os.Getenv("VIVID_COORD_MEMBERS"))

	collector := metrics.NewDefaultMetrics()
	if collection.Workload {
		collector.Counter(workload.RequestsCounter).Add(0)
	}

	clusterOpts := []vivid.ActorSystemClusterOption{
		vivid.WithActorSystemClusterName(clusterName),
		vivid.WithActorSystemClusterGossipTrafficObservation(collection.Telemetry),
		vivid.WithActorSystemClusterDataCenter(dc),
		vivid.WithActorSystemClusterBootstrap(isBootstrap),
	}
	if len(seeds) > 0 {
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterSeeds(seeds...))
	}
	if len(coordMembers) > 0 {
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterCoordinationMembers(coordMembers))
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterVirtualActorRouting(vivid.VirtualActorRoutingOptions{
			RebalanceInterval: 20 * time.Second,
		}))
	}
	// 分片声明沿用 Vivid 原生选项，不由 Console 推导投票权或改写持久化目录。
	if raw := os.Getenv("VIVID_SHARDING_OPTIONS"); raw != "" {
		var sharding vivid.ClusterShardingOptions
		decoder := json.NewDecoder(strings.NewReader(raw))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&sharding); err != nil {
			log.Fatalf("invalid VIVID_SHARDING_OPTIONS: %v", err)
		}
		if decoder.Decode(new(any)) != io.EOF {
			log.Fatal("invalid VIVID_SHARDING_OPTIONS: one JSON object required")
		}
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterSharding(sharding))
	}

	var coordNodeID uint64
	if rawID := os.Getenv("VIVID_COORD_NODE_ID"); rawID != "" {
		id, err := strconv.ParseUint(rawID, 10, 64)
		if err != nil {
			log.Fatalf("invalid VIVID_COORD_NODE_ID: %v", err)
		}
		coordNodeID = id
		walPath := envOr("VIVID_WAL_PATH", "/data/node.wal")
		_, statErr := os.Stat(walPath)
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterCoordination(vivid.ClusterCoordinationOptions{
			NodeID: id,
			Path:   walPath,
			Create: os.IsNotExist(statErr),
		}))
	}

	register := vivid.WithActorSystemMessageRegister(vivid.MessageRegisterFN(func(reg vivid.MessageRegistry) {
		reg.RegisterMessage("agent.telemetry.req", new(agentTelemetryReq))
		reg.RegisterMessage("agent.telemetry.reply", new(agentTelemetryReply))
		reg.RegisterMessage("agent.drain.req", new(agentDrainReq))
		reg.RegisterMessage("agent.drain.reply", new(agentDrainReply))
		reg.RegisterMessage("deployment.probe.req", new(workload.Request))
		reg.RegisterMessage("deployment.probe.reply", new(workload.Reply))
	}))

	sysOpts := []vivid.ActorSystemOption{
		register,
		vivid.WithActorSystemEnableMetrics(true),
		vivid.WithActorSystemMetrics(collector),
		vivid.WithActorSystemRemoting(bindAddr, advertiseAddr),
		vivid.WithActorSystemClusterOptions(clusterOpts...),
	}

	probeKind := vivid.NewVirtualActorKind[string]("deployment-probe")
	if hostVirtual && collection.Workload {
		sysOpts = append(sysOpts, vivid.WithActorSystemVirtualActor(probeKind,
			func(string) (*workload.Actor, error) {
				return &workload.Actor{NodeName: nodeName, Collector: collector}, nil
			},
		))
	}

	system := bootstrap.NewActorSystem(sysOpts...)
	if err := system.Start(); err != nil {
		log.Fatalf("vivid start failed: %v", err)
	}
	defer func() { _ = system.Stop(8 * time.Second) }()

	admin, err := clusteradmin.New(system)
	if err != nil {
		log.Fatalf("clusteradmin init failed: %v", err)
	}

	// Register local @console-agent actor on every node for real cross-node telemetry & remote drain
	agent := &consoleAgentActor{
		gossipEnabled: collection.Telemetry,
		nodeName:      nodeName,
		bootID:        fmt.Sprintf("%s-%d", nodeName, time.Now().UnixNano()),
		coordNodeID:   coordNodeID,
		hostsVirtual:  hostVirtual,
		collector:     collector,
		admin:         admin,
	}
	agentRef, err := system.ActorOf(agent, vivid.WithActorName("console-agent"))
	if err != nil {
		log.Fatalf("spawn console-agent failed: %v", err)
	}
	agentPath := agentRef.GetPath()
	log.Printf("[%s] console-agent registered at %s", clusterName, agentPath)

	// Track only the explicitly enabled deployment application identities.
	trackedActors := deploymentProbeActors(clusterName)
	var trackedKeys []trackedStoreKey
	if !collection.Workload {
		trackedActors = nil
	}

	ag := newLiveAggregator(clusterName, agentPath, seeds, coordMembers, trackedActors, trackedKeys)
	ag.collection = collection

	if gwAddr := os.Getenv("VIVID_GATEWAY_ADDR"); gwAddr != "" {
		observer := gateway.NewObserverActor()
		observer.SkipRawPatch = true
		if _, err := system.ActorOf(observer, vivid.WithActorName("console-observer")); err != nil {
			log.Fatalf("spawn observer failed: %v", err)
		}

		// Optional application traffic lives in deploy/workload; all observations remain real.
		idx := 0
		go runCollectionLoop(runContext, collection.Workload, collection.WorkloadInterval, func() {
			spec := trackedActors[idx%len(trackedActors)]
			idx++
			ref, err := probeKind.Ref(spec.Name)
			if err != nil {
				log.Printf("[%s] invalid deployment probe identity %q: %v", clusterName, spec.Name, err)
				return
			}
			if result, err := system.Ask(ref, &workload.Request{Delta: 1}, 2*time.Second).Result(); err == nil {
				if reply, ok := result.(*workload.Reply); ok {
					ag.mu.Lock()
					key := spec.Kind + "/" + spec.Name
					if reply.HostInstance != "" {
						ag.businessReplies[reply.HostInstance]++
						ag.actorReplyOwners[key] = reply.HostInstance
						ag.actorReplyGens[key] = reply.Generation
					}
					ag.actorMessages[key] = int64(reply.Total)
					ag.actorLastActive[key] = time.Now().UnixMilli()
					ag.mu.Unlock()
				}
			}
		})
		go runCollectionLoop(runContext, collection.Telemetry, collection.TelemetryInterval, func() { ag.pollAllPeers(system, admin, observer) })
		go runCollectionLoop(runContext, collection.Telemetry, collection.TelemetryInterval, func() { ag.pollDetails(system, admin, observer) })
		log.Printf("[%s] telemetry=%t interval=%s deployment_workload=%t workload_interval=%s", clusterName, collection.Telemetry, collection.TelemetryInterval, collection.Workload, collection.WorkloadInterval)

		mode := gateway.AccessModeReadOnly
		if strings.EqualFold(os.Getenv("VIVID_GATEWAY_MODE"), "admin") {
			mode = gateway.AccessModeAdmin
		}
		tokens, err := readGatewayTokens(os.Getenv("VIVID_GATEWAY_TOKENS_FILE"))
		if err != nil {
			log.Fatalf("gateway credentials: %v", err)
		}
		if raw := os.Getenv("VIVID_GATEWAY_MODE"); raw != "" && raw != "admin" && raw != "readonly" {
			log.Fatal("VIVID_GATEWAY_MODE must be readonly or admin")
		}
		if adminTok := os.Getenv("VIVID_GATEWAY_ADMIN_TOKEN"); adminTok != "" {
			tokens[adminTok] = gateway.Principal{
				Username:      "admin-token",
				Role:          gateway.RoleSuperAdmin,
				ClusterScopes: []string{clusterName},
			}
		}

		if mode == gateway.AccessModeAdmin && len(tokens) == 0 {
			log.Fatal("admin gateway requires configured credentials")
		}

		wsGuard := gateway.NewWSConnectionGuard(64, 4)

		handler := gateway.NewHandler(gateway.Config{
			ClusterName:        clusterName,
			System:             system,
			Admin:              admin,
			Observer:           observer,
			AccessMode:         mode,
			Tokens:             tokens,
			AllowAnonymousRead: mode == gateway.AccessModeReadOnly,
			AllowOrigin:        "*",
			RateLimiter:        gateway.NewIPRateLimiter(12, 24, 2048),
			CachedSnapshot:     ag.cachedSnapshotJSON,
			SnapshotEnricher: func(base gateway.SnapshotResponse) gateway.SnapshotResponse {
				return ag.enrich(base, system, admin)
			},
			OnStoreMutated: ag.trackKey,
			ShardNodes:     parseCoordMembers(os.Getenv("VIVID_SHARD_ADMISSION_NODES")),
			OnShardAction: func(audit gateway.ShardActionAudit) {
				// 默认写至节点日志，持久化和集中收集由部署方负责；不记录引导凭据。
				log.Printf("shard_action cluster=%q user=%q shard=%d action=%q outcome=%q", audit.Cluster, audit.Username, audit.Shard, audit.Action, audit.Outcome)
			},
			RemoteDrain: func(ctx context.Context, targetNodeID string) error {
				_, _, nodes, _ := observer.LatestState()
				for _, n := range nodes {
					if n.ID == targetNodeID {
						ref, err := system.CreateRef(n.Address, agentPath)
						if err != nil {
							return err
						}
						_, err = system.Ask(ref, &agentDrainReq{}, 8*time.Second).Result()
						return err
					}
				}
				return fmt.Errorf("node %s not found in snapshot", targetNodeID)
			},
			StreamUpgrade: gateway.NewWebSocketHandler(observer, wsGuard),
		})

		srv := &http.Server{
			Addr:              gwAddr,
			Handler:           handler,
			ReadHeaderTimeout: 5 * time.Second,
			IdleTimeout:       30 * time.Second,
			MaxHeaderBytes:    8192,
		}
		go func() {
			log.Printf("[%s] Vivid Console Gateway listening on %s (mode=%s, ws_cap=64, snapshot_cache=on)", clusterName, gwAddr, mode)
			if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
				log.Printf("gateway stopped: %v", err)
			}
		}()
	}

	log.Printf("[%s] Vivid node %s (%s) ready at %s", clusterName, nodeName, dc, advertiseAddr)
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, nodeSignals()...)
	defer signal.Stop(sigCh)
	for sig := range sigCh {
		if isDrainSignal(sig) {
			// Host-only operation. Drain is one-way; controller restarts this host afterwards.
			err := admin.DrainVirtualActors(6 * time.Second)
			log.Printf("[%s] host-requested virtual actor drain completed: %v", nodeName, err)
			continue
		}
		cancelRun()
		log.Printf("[%s] received %s, draining virtual actors...", nodeName, sig)
		_ = admin.DrainVirtualActors(6 * time.Second)
		return
	}
}

func deploymentProbeActors(clusterName string) []trackedActorSpec {
	return []trackedActorSpec{
		{Kind: "deployment-probe", Name: "cluster", Desc: "集群唯一部署探测 Actor"},
		{Kind: "deployment-probe", Name: "region-a", Desc: "部署探测 Actor A"},
		{Kind: "deployment-probe", Name: "region-b", Desc: "部署探测 Actor B"},
	}
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func parseCSV(raw string) []string {
	var out []string
	for _, part := range strings.Split(raw, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func parseCoordMembers(raw string) map[uint64]string {
	out := make(map[uint64]string)
	for _, item := range parseCSV(raw) {
		k, v, ok := strings.Cut(item, "=")
		if !ok {
			continue
		}
		id, err := strconv.ParseUint(strings.TrimSpace(k), 10, 64)
		if err != nil {
			continue
		}
		out[id] = strings.TrimSpace(v)
	}
	return out
}
