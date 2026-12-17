package main

import (
	"context"
	"encoding/binary"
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
	"syscall"
	"time"

	"github.com/kercylan98/vivid"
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
	BootID                      string
	SampledAt                   int64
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
	return w.WriteString(m.BootID).WriteInteger(m.SampledAt).WriteInteger(m.BusinessRequestsTotal).WriteInteger(m.AdmissionRejectedTotal).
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

type virtualTickMsg struct {
	Delta uint64
}

func (*virtualTickMsg) Encode(w *vivid.Writer, message any) error {
	return w.WriteInteger(message.(*virtualTickMsg).Delta).Err()
}
func (*virtualTickMsg) Decode(r *vivid.Reader, message any) error {
	return r.ReadInteger(&message.(*virtualTickMsg).Delta)
}

type virtualTickReply struct {
	Total      uint64
	Generation uint64
	HostNode   string
}

func (*virtualTickReply) Encode(w *vivid.Writer, message any) error {
	m := message.(*virtualTickReply)
	return w.WriteInteger(m.Total).WriteInteger(m.Generation).WriteString(m.HostNode).Err()
}
func (*virtualTickReply) Decode(r *vivid.Reader, message any) error {
	m := message.(*virtualTickReply)
	if err := r.ReadInteger(&m.Total); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.Generation); err != nil {
		return err
	}
	return r.ReadString(&m.HostNode)
}

// --- Stateful Virtual Actor persisted to Vivid Raft WAL ---

type statefulEntity struct {
	collector *metrics.DefaultMetrics
	nodeName  string
	total     uint64
	save      vivid.VirtualStateSaver
}

func (e *statefulEntity) OnRestoreVirtualState(data []byte, save vivid.VirtualStateSaver) error {
	if len(data) >= 8 {
		e.total = binary.LittleEndian.Uint64(data[:8])
	}
	e.save = save
	return nil
}

func (e *statefulEntity) OnReceive(ctx vivid.ActorContext) {
	msg, ok := ctx.Message().(*virtualTickMsg)
	if !ok {
		return
	}
	e.collector.Counter(demoRequestsCounter).Inc()
	nextTotal := e.total + msg.Delta
	if e.save != nil {
		buf := make([]byte, 16)
		binary.LittleEndian.PutUint64(buf[:8], nextTotal)
		binary.LittleEndian.PutUint64(buf[8:], uint64(time.Now().Unix()))
		if err := e.save(buf); err != nil {
			ctx.Reply(err)
			return
		}
	}
	e.total = nextTotal
	act, _ := ctx.VirtualActivation()
	ctx.Reply(&virtualTickReply{
		Total:      nextTotal,
		Generation: act.Generation,
		HostNode:   e.nodeName,
	})
}

// --- Local @console-agent Actor reachable via Vivid location-transparent Ask ---

type consoleAgentActor struct {
	bootID       string
	nodeName     string
	coordNodeID  uint64
	hostsVirtual bool
	collector    *metrics.DefaultMetrics
	admin        *clusteradmin.Client
}

func (a *consoleAgentActor) OnReceive(ctx vivid.ActorContext) {
	switch message := ctx.Message().(type) {
	case *vivid.OnLaunch:
		ctx.EventStream().Subscribe(ctx, ves.RemotingEnvelopSendFailedEvent{})
	case ves.RemotingEnvelopSendFailedEvent:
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
	collection      collectionOptions
	storeRecords    []gateway.StoreRecordDTO
	actorLastActive map[string]int64
	mu              sync.RWMutex
	clusterName     string
	agentPath       string
	seeds           map[string]bool
	coordMembers    map[uint64]string
	trackedActors   []trackedActorSpec
	actorMessages   map[string]int64
	actorOwners     map[string]string
	actorGens       map[string]uint64
	actorVisited    map[string][]string
	trackedKeys     []trackedStoreKey
	peers           map[string]*peerSample
	metricsHist     []gateway.MetricSampleDTO
	cachedJSON      []byte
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
		clusterName:     clusterName,
		actorLastActive: make(map[string]int64),
		agentPath:       agentPath,
		seeds:           seedMap,
		coordMembers:    coordMembers,
		trackedActors:   actors,
		actorMessages:   make(map[string]int64),
		actorOwners:     make(map[string]string),
		actorGens:       make(map[string]uint64),
		actorVisited:    make(map[string][]string),
		trackedKeys:     keys,
		peers:           make(map[string]*peerSample),
		metricsHist:     make([]gateway.MetricSampleDTO, 0, 30),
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
	_, rev, baseNodes, baseEvents := observer.LatestState()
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
		addrToNode[n.Address] = n
	}

	for _, n := range baseNodes {
		if n.Status == "REMOVED" {
			continue
		}
		expectedNodes++
		ref, err := system.CreateRef(n.Address, ag.agentPath)
		if err != nil {
			continue
		}
		start := time.Now()
		res, err := system.Ask(ref, &agentTelemetryReq{}, 1200*time.Millisecond).Result()
		if err != nil {
			continue
		}
		rtt := max(1, int(time.Since(start).Milliseconds()))
		reply, ok := res.(*agentTelemetryReply)
		if !ok {
			continue
		}

		ag.mu.Lock()
		prev := ag.peers[n.Address]
		var prior *agentTelemetryReply
		if prev != nil {
			prior = prev.reply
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

		ag.peers[n.Address] = &peerSample{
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

	// Query real Virtual Actor ownership via Raft majority LookupOwnership
	for _, spec := range ag.trackedActors {
		own, err := admin.LookupOwnership(spec.Kind, spec.Name, 1200*time.Millisecond).Result()
		if err != nil || !own.Exists {
			continue
		}
		key := spec.Kind + "/" + spec.Name
		ownerNode, exists := addrToNode[own.OwnerAddress]
		if !exists {
			continue
		}
		ag.mu.Lock()
		prevOwner := ag.actorOwners[key]
		prevGen := ag.actorGens[key]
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
				TargetNode: ownerNode.Name,
				Summary:    fmt.Sprintf("%s 跨节点接管至 %s (Gen %d → %d)", key, ownerNode.Name, prevGen, own.Generation),
				Detail:     "已观察到归属代次更新；未据此推断业务状态恢复或消息交付",
			}
			observer.PublishFrame(gateway.StreamFrame{Type: "event", Event: &evt})
		}
	}

	sample := gateway.MetricSampleDTO{
		Timestamp: time.Now().UnixMilli(),
		Source:    "node_counters", WindowStart: windowStart, WindowEnd: windowEnd, SampledNodes: sampledNodes, ExpectedNodes: expectedNodes, RateSampledNodes: rateNodes, BusinessScope: demoBusinessScope,
		InternalActorProcessedPerSec: totalMsgRate,
		RemotingEnvelopsPerSec:       totalEnvRate,
		RemotingBytesPerSec:          totalBytesRate,
		AliveActors:                  totalAlive,
		PendingEnvelops:              totalPending,
		DeathLettersDelta:            totalDead,
	}

	if rateNodes > 0 {
		sample.BusinessRequestsPerSec = &totalBusiness
		sample.AdmissionRejectedPerSec = &totalRejected
	}
	ag.mu.Lock()
	ag.metricsHist = append(ag.metricsHist, sample)
	if len(ag.metricsHist) > 30 {
		ag.metricsHist = ag.metricsHist[len(ag.metricsHist)-30:]
	}
	ag.mu.Unlock()

	observer.PublishFrame(gateway.StreamFrame{Type: "metrics", Sample: &sample})

	// 无按边、按协议的计数依据时发布未知，不能从成员和归属推导通信。
	observer.PublishFrame(gateway.StreamFrame{Type: "edge_flow", Observation: "unknown", Flows: []gateway.EdgeFlowDelta{}})
	ag.collectStoreRecords(system)

	// Push fresh enriched nodes, coordination, virtual actors & shared-store records over WS
	// and refresh the O(1) pre-serialized HTTP snapshot cache so public reads never touch Raft.
	coord := gateway.ReadCoordination(admin)
	enriched := ag.enrich(gateway.SnapshotResponse{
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
		Revision:      rev,
		Nodes:         enriched.Nodes,
		VirtualActors: enriched.VirtualActors,
		Coordination:  &enriched.Coordination,
		StoreRecords:  enriched.StoreRecords,
		Telemetry:     ag.collection.observation(),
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
		if p := ag.peers[n.Address]; p != nil && p.reply != nil {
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
				SampledAt: p.reply.SampledAt / int64(time.Millisecond), WindowMs: p.rates.windowMs, RatesKnown: p.rates.known, BusinessScope: demoBusinessScope,
				AliveActors:                  int(p.reply.AliveActors),
				InternalActorProcessedPerSec: p.msgRate,
				MailboxPausedCount:           int(p.reply.MailboxPaused),
				DeathLettersTotal:            int(p.reply.DeathLetters),
				MemoryUsedMB:                 int(p.reply.MemoryUsedMB),
			}
			if p.rates.known {
				business, rejected := p.rates.business, p.rates.rejected
				n.Runtime.BusinessRequestsPerSec = &business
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
			summary = fmt.Sprintf("演示请求已确认累计值 %d，非通用消息计数", ag.actorMessages[key])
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

	clusterOpts := []vivid.ActorSystemClusterOption{
		vivid.WithActorSystemClusterName(clusterName),
		vivid.WithActorSystemClusterDataCenter(dc),
		vivid.WithActorSystemClusterBootstrap(isBootstrap),
	}
	if len(seeds) > 0 {
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterSeeds(seeds...))
	}
	if len(coordMembers) > 0 {
		preferredDCs := map[string]string{
			"counter": "dc-east",
			"order":   "dc-east",
			"room":    "dc-west",
			"session": "dc-west",
		}
		if strings.Contains(clusterName, "edge") {
			preferredDCs = map[string]string{
				"counter": "dc-ap",
				"session": "dc-ap",
				"room":    "dc-eu",
			}
		}
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterCoordinationMembers(coordMembers))
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterVirtualActors(vivid.VirtualActorRoutingOptions{
			PreferredDataCenters: preferredDCs,
			RebalanceInterval:    20 * time.Second,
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
		reg.RegisterMessage("virtual.tick.req", new(virtualTickMsg))
		reg.RegisterMessage("virtual.tick.reply", new(virtualTickReply))
	}))

	sysOpts := []vivid.ActorSystemOption{
		register,
		vivid.WithActorSystemEnableMetrics(true),
		vivid.WithActorSystemMetrics(collector),
		vivid.WithActorSystemRemoting(bindAddr, advertiseAddr),
		vivid.WithActorSystemClusterOptions(clusterOpts...),
	}

	if hostVirtual {
		for _, kind := range []string{"counter", "order", "room", "session"} {
			sysOpts = append(sysOpts, vivid.WithActorSystemVirtualActorProvider(kind,
				vivid.VirtualActorProviderFN(func(_, _ string) vivid.Actor {
					return &statefulEntity{nodeName: nodeName, collector: collector}
				}),
			))
		}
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
		nodeName:     nodeName,
		bootID:       fmt.Sprintf("%s-%d", nodeName, time.Now().UnixNano()),
		coordNodeID:  coordNodeID,
		hostsVirtual: hostVirtual,
		collector:    collector,
		admin:        admin,
	}
	agentRef, err := system.ActorOf(agent, vivid.WithActorName("console-agent"))
	if err != nil {
		log.Fatalf("spawn console-agent failed: %v", err)
	}
	agentPath := agentRef.GetPath()
	log.Printf("[%s] console-agent registered at %s", clusterName, agentPath)

	// Define real Virtual Actors & initial shared-store keys for this cluster
	trackedActors := defaultActorsForCluster(clusterName)
	trackedKeys := []trackedStoreKey{
		{Namespace: "cluster", Key: "topology/manifest"},
		{Namespace: "rooms", Key: "lobby-01/state"},
		{Namespace: "config", Key: "rebalance/policy"},
	}

	// Background real Vivid Ask traffic against Virtual Actors (runs on gateway / bootstrap node)
	if !collection.Demo {
		trackedActors = nil
		trackedKeys = nil
	}
	ag := newLiveAggregator(clusterName, agentPath, seeds, coordMembers, trackedActors, trackedKeys)
	ag.collection = collection

	if gwAddr := os.Getenv("VIVID_GATEWAY_ADDR"); gwAddr != "" {
		observer := gateway.NewObserverActor()
		observer.SkipRawPatch = true
		if _, err := system.ActorOf(observer, vivid.WithActorName("console-observer")); err != nil {
			log.Fatalf("spawn observer failed: %v", err)
		}

		// 演示业务和主动观测分别启用；演示写入默认关闭。
		if collection.Demo {
			go seedSharedStoreRecords(runContext, system, clusterName, dc)
		}
		idx := 0
		go runCollectionLoop(runContext, collection.Demo, collection.DemoInterval, func() {
			spec := trackedActors[idx%len(trackedActors)]
			idx++
			ref := system.Cluster().VirtualRef(spec.Kind, spec.Name)
			if result, err := system.Ask(ref, &virtualTickMsg{Delta: 1}, 2*time.Second).Result(); err == nil {
				if reply, ok := result.(*virtualTickReply); ok {
					ag.mu.Lock()
					key := spec.Kind + "/" + spec.Name
					ag.actorMessages[key] = int64(reply.Total)
					ag.actorLastActive[key] = time.Now().UnixMilli()
					ag.mu.Unlock()
				}
			}
		})
		go runCollectionLoop(runContext, collection.Telemetry, collection.TelemetryInterval, func() { ag.pollAllPeers(system, admin, observer) })
		log.Printf("[%s] telemetry=%t interval=%s demo_traffic=%t demo_interval=%s", clusterName, collection.Telemetry, collection.TelemetryInterval, collection.Demo, collection.DemoInterval)

		mode := gateway.AccessModeReadOnly
		if strings.EqualFold(os.Getenv("VIVID_GATEWAY_MODE"), "admin") {
			mode = gateway.AccessModeAdmin
		}
		tokens := map[string]gateway.Principal{}
		if adminTok := os.Getenv("VIVID_GATEWAY_ADMIN_TOKEN"); adminTok != "" {
			tokens[adminTok] = gateway.Principal{
				Username:      "kercylan",
				Role:          gateway.RoleSuperAdmin,
				ClusterScopes: []string{"*"},
			}
		}

		wsGuard := gateway.NewWSConnectionGuard(64, 4)

		handler := gateway.NewHandler(gateway.Config{
			ClusterName:        clusterName,
			System:             system,
			Admin:              admin,
			Observer:           observer,
			AccessMode:         mode,
			Tokens:             tokens,
			AllowAnonymousRead: true,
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
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	sig := <-sigCh
	cancelRun()
	log.Printf("[%s] received %s, draining virtual actors...", nodeName, sig)
	_ = admin.DrainVirtualActors(6 * time.Second)
}

func defaultActorsForCluster(clusterName string) []trackedActorSpec {
	if strings.Contains(clusterName, "edge") {
		return []trackedActorSpec{
			{Kind: "counter", Name: "edge-sync", PreferredDC: "dc-ap", Desc: "跨区域一致性计数"},
			{Kind: "session", Name: "ap-gateway", PreferredDC: "dc-ap", Desc: "亚太边缘会话路由"},
			{Kind: "room", Name: "eu-relay", PreferredDC: "dc-eu", Desc: "欧洲节点中继状态机"},
		}
	}
	return []trackedActorSpec{
		{Kind: "counter", Name: "global-01", PreferredDC: "dc-east", Desc: "Raft 快照保护全局计数器"},
		{Kind: "order", Name: "shard-01", PreferredDC: "dc-east", Desc: "幂等订单状态机"},
		{Kind: "room", Name: "lobby-01", PreferredDC: "dc-west", Desc: "实时房间路由实体"},
		{Kind: "session", Name: "gateway-01", PreferredDC: "dc-west", Desc: "位置透明会话聚合器"},
	}
}

func seedSharedStoreRecords(ctx context.Context, system vivid.ActorSystem, clusterName, dc string) {
	select {
	case <-ctx.Done():
		return
	case <-time.After(5 * time.Second):
	}
	seeds := []struct{ ns, key, val string }{
		{"cluster", "topology/manifest", fmt.Sprintf(`{"cluster":"%s","bootstrapDc":"%s","engine":"vivid-dev"}`, clusterName, dc)},
		{"rooms", "lobby-01/state", `{"status":"active","protocol":"vivid-remoting"}`},
		{"config", "rebalance/policy", `{"interval":"20s","quorum":"raft"}`},
	}
	for _, item := range seeds {
		ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
		_, _ = system.Cluster().Store(item.ns).Create(ctx, item.key, []byte(item.val))
		cancel()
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
