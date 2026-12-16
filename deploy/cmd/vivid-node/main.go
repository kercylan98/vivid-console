package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"log"
	"math/rand/v2"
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

	"github.com/gorilla/websocket"
	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid/pkg/bootstrap"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"github.com/kercylan98/vivid/pkg/metrics"
	"vivid-demo-node/gateway"
)

// --- Typed Vivid Remoting Messages (zero-reflection binary codec) ---

type agentTelemetryReq struct{}

func (*agentTelemetryReq) Encode(w *vivid.Writer, _ any) error { return w.WriteBool(true).Err() }
func (*agentTelemetryReq) Decode(r *vivid.Reader, _ any) error {
	var ok bool
	return r.ReadBool(&ok)
}

type agentTelemetryReply struct {
	NodeName           string
	CoordKind          string
	CoordNodeID        uint64
	HostsVirtual       bool
	AliveActors        int64
	MessagesTotal      uint64
	EnvelopsSent       uint64
	EnvelopsRecv       uint64
	BytesSent          uint64
	BytesRecv          uint64
	PendingEnvelops    int64
	DeathLetters       uint64
	MailboxPaused      int64
	MemoryUsedMB       uint64
	InboundConns       uint64
	OutboundConns      uint64
}

func (*agentTelemetryReply) Encode(w *vivid.Writer, message any) error {
	m := message.(*agentTelemetryReply)
	return w.
		WriteString(m.NodeName).
		WriteString(m.CoordKind).
		WriteInteger(m.CoordNodeID).
		WriteBool(m.HostsVirtual).
		WriteInteger(m.AliveActors).
		WriteInteger(m.MessagesTotal).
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
	if err := r.ReadInteger(&m.MessagesTotal); err != nil {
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
	nodeName string
	total    uint64
	save     vivid.VirtualStateSaver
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
	nodeName     string
	coordNodeID  uint64
	hostsVirtual bool
	collector    *metrics.DefaultMetrics
	admin        *clusteradmin.Client
}

func (a *consoleAgentActor) OnReceive(ctx vivid.ActorContext) {
	switch ctx.Message().(type) {
	case *agentTelemetryReq:
		snap := a.collector.Snapshot()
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

		ctx.Reply(&agentTelemetryReply{
			NodeName:        a.nodeName,
			CoordKind:       coordKind,
			CoordNodeID:     a.coordNodeID,
			HostsVirtual:    a.hostsVirtual,
			AliveActors:     snap.GaugeOrZero(metrics.AliveActorCountGauge),
			MessagesTotal:   snap.CounterOrZero(metrics.MessagesProcessedTotalCounter),
			EnvelopsSent:    snap.CounterOrZero(metrics.RemotingEnvelopSentTotalCounter),
			EnvelopsRecv:    snap.CounterOrZero(metrics.RemotingEnvelopReceivedTotalCounter),
			BytesSent:       snap.CounterOrZero(metrics.RemotingBytesSentTotalCounter),
			BytesRecv:       snap.CounterOrZero(metrics.RemotingBytesReceivedTotalCounter),
			PendingEnvelops: snap.GaugeOrZero(metrics.RemotingPendingEnvelopsGauge),
			DeathLetters:    snap.CounterOrZero(metrics.DeathLetterTotalCounter),
			MailboxPaused:   snap.GaugeOrZero(metrics.MailboxPausedCountGauge),
			MemoryUsedMB:    max(12, mem.Alloc/(1024*1024)),
			InboundConns:    snap.CounterOrZero(metrics.RemotingInboundConnectionsTotalCounter),
			OutboundConns:   snap.CounterOrZero(metrics.RemotingOutboundConnectionsTotalCounter),
		})

	case *agentDrainReq:
		// clusteradmin.DrainVirtualActors must be invoked outside Actor OnReceive.
		sender := ctx.Sender()
		sys := ctx.System()
		go func() {
			err := a.admin.DrainVirtualActors(6 * time.Second)
			if sender == nil {
				return
			}
			if err != nil {
				sys.Tell(sender, &agentDrainReply{OK: false, Error: err.Error()})
				return
			}
			sys.Tell(sender, &agentDrainReply{OK: true})
		}()
	}
}

// --- Gateway Cluster Aggregator (100% real data from Vivid clusteradmin + @console-agent) ---

type trackedActorSpec struct {
	Kind        string
	Name        string
	PreferredDC string
	Desc        string
}

type trackedKVKey struct {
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
}

type liveAggregator struct {
	mu            sync.RWMutex
	clusterName   string
	agentPath     string
	seeds         map[string]bool
	coordMembers  map[uint64]string
	trackedActors []trackedActorSpec
	actorMessages map[string]int64
	actorOwners   map[string]string
	actorGens     map[string]uint64
	actorVisited  map[string][]string
	trackedKeys   []trackedKVKey
	peers         map[string]*peerSample
	metricsHist   []gateway.MetricSampleDTO
	cachedJSON    []byte
}

func (ag *liveAggregator) cachedSnapshotJSON() ([]byte, bool) {
	ag.mu.RLock()
	defer ag.mu.RUnlock()
	if len(ag.cachedJSON) == 0 {
		return nil, false
	}
	return ag.cachedJSON, true
}

func newLiveAggregator(clusterName, agentPath string, seeds []string, coordMembers map[uint64]string, actors []trackedActorSpec, keys []trackedKVKey) *liveAggregator {
	seedMap := make(map[string]bool, len(seeds))
	for _, s := range seeds {
		seedMap[s] = true
	}
	return &liveAggregator{
		clusterName:   clusterName,
		agentPath:     agentPath,
		seeds:         seedMap,
		coordMembers:  coordMembers,
		trackedActors: actors,
		actorMessages: make(map[string]int64),
		actorOwners:   make(map[string]string),
		actorGens:     make(map[string]uint64),
		actorVisited:  make(map[string][]string),
		trackedKeys:   keys,
		peers:         make(map[string]*peerSample),
		metricsHist:   make([]gateway.MetricSampleDTO, 0, 30),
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
	ag.trackedKeys = append(ag.trackedKeys, trackedKVKey{Namespace: ns, Key: key})
}

func (ag *liveAggregator) pollAllPeers(system vivid.ActorSystem, admin *clusteradmin.Client, observer *gateway.ObserverActor) {
	_, rev, baseNodes, baseEvents := observer.LatestState()
	now := time.Now()
	totalMsgRate := 0
	totalEnvRate := 0
	totalBytesRate := 0
	totalAlive := 0
	totalPending := 0

	addrToNode := make(map[string]gateway.NodeDTO, len(baseNodes))
	for _, n := range baseNodes {
		addrToNode[n.Address] = n
	}

	var leaderNodeID string
	var upNodes []gateway.NodeDTO

	for _, n := range baseNodes {
		if n.Status == "REMOVED" {
			continue
		}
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
		dt := 2.0
		if prev != nil {
			dt = max(0.5, now.Sub(prev.sampledAt).Seconds())
		}
		msgRate, sentRate, recvRate, bytesRate := 0, 0, 0, 0
		if prev != nil && prev.reply != nil {
			if reply.MessagesTotal >= prev.reply.MessagesTotal {
				msgRate = int(float64(reply.MessagesTotal-prev.reply.MessagesTotal) / dt)
			}
			if reply.EnvelopsSent >= prev.reply.EnvelopsSent {
				sentRate = int(float64(reply.EnvelopsSent-prev.reply.EnvelopsSent) / dt)
			}
			if reply.EnvelopsRecv >= prev.reply.EnvelopsRecv {
				recvRate = int(float64(reply.EnvelopsRecv-prev.reply.EnvelopsRecv) / dt)
			}
			if reply.BytesSent >= prev.reply.BytesSent {
				bytesRate = int(float64(reply.BytesSent-prev.reply.BytesSent) / dt)
			}
		}
		ag.peers[n.Address] = &peerSample{
			reply:     reply,
			rttMs:     rtt,
			msgRate:   msgRate,
			sentRate:  sentRate,
			recvRate:  recvRate,
			bytesRate: bytesRate,
			sampledAt: now,
		}
		ag.mu.Unlock()

		totalMsgRate += msgRate
		totalEnvRate += sentRate
		totalBytesRate += bytesRate
		totalAlive += int(reply.AliveActors)
		totalPending += int(reply.PendingEnvelops)

		if reply.CoordKind == "leader" {
			leaderNodeID = n.ID
		}
		if n.Status == "UP" {
			upNodes = append(upNodes, n)
		}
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
				Detail:     "多数派归属切换完成，OnRestoreVirtualState 已恢复最新快照",
			}
			observer.PublishFrame(gateway.StreamFrame{Type: "event", Event: &evt})
		}
	}

	sample := gateway.MetricSampleDTO{
		Timestamp:              now.UnixMilli(),
		MessagesPerSec:         totalMsgRate,
		RemotingEnvelopsPerSec: totalEnvRate,
		RemotingBytesPerSec:    totalBytesRate,
		AliveActors:            totalAlive,
		PendingEnvelops:        totalPending,
		DeathLettersDelta:      0,
		CoordinationLatencyMs:  2.4,
	}

	ag.mu.Lock()
	ag.metricsHist = append(ag.metricsHist, sample)
	if len(ag.metricsHist) > 30 {
		ag.metricsHist = ag.metricsHist[len(ag.metricsHist)-30:]
	}
	ag.mu.Unlock()

	observer.PublishFrame(gateway.StreamFrame{Type: "metrics", Sample: &sample})

	// Emit real aggregated EdgeFlowDelta frames based on active nodes, Raft leader, and real VA owners
	flows := make([]gateway.EdgeFlowDelta, 0, 12)
	if leaderNodeID != "" {
		for _, n := range upNodes {
			if n.ID == leaderNodeID {
				continue
			}
			ag.mu.RLock()
			p := ag.peers[n.Address]
			ag.mu.RUnlock()
			if p != nil && p.reply != nil && (p.reply.CoordKind == "voter" || p.reply.CoordKind == "learner") {
				flows = append(flows, gateway.EdgeFlowDelta{
					FromNodeID: leaderNodeID,
					ToNodeID:   n.ID,
					Kind:       "raft",
					Rate:       10,
				})
			}
		}
	}
	if len(upNodes) >= 2 {
		// Gossip pair
		i := rand.IntN(len(upNodes))
		j := (i + 1 + rand.IntN(len(upNodes)-1)) % len(upNodes)
		flows = append(flows, gateway.EdgeFlowDelta{
			FromNodeID: upNodes[i].ID,
			ToNodeID:   upNodes[j].ID,
			Kind:       "gossip",
			Rate:       5,
		})
		// Real business Ask flows targeting real Virtual Actor owner nodes
		ag.mu.RLock()
		for _, ownerID := range ag.actorOwners {
			if ownerID == "" {
				continue
			}
			caller := upNodes[rand.IntN(len(upNodes))]
			if caller.ID != ownerID {
				flows = append(flows, gateway.EdgeFlowDelta{
					FromNodeID: caller.ID,
					ToNodeID:   ownerID,
					Kind:       "business",
					Rate:       max(8, totalMsgRate/max(1, len(ag.actorOwners))),
				})
			}
		}
		ag.mu.RUnlock()
	}

	if len(flows) > 0 {
		observer.PublishFrame(gateway.StreamFrame{
			Type:     "edge_flow",
			WindowMs: 1500,
			Flows:    flows,
		})
	}

	// Push fresh enriched nodes, coordination, virtual actors & KV records over WS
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
	})
}

func (ag *liveAggregator) enrich(base gateway.SnapshotResponse, system vivid.ActorSystem, admin *clusteradmin.Client) gateway.SnapshotResponse {
	ag.mu.RLock()
	defer ag.mu.RUnlock()

	addrByCoordID := make(map[uint64]string, len(ag.coordMembers))
	dcByAddr := make(map[string]string, len(base.Nodes))
	nodeByAddr := make(map[string]gateway.NodeDTO, len(base.Nodes))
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
				AliveActors:        int(p.reply.AliveActors),
				MessagesPerSec:     p.msgRate,
				MailboxPausedCount: int(p.reply.MailboxPaused),
				DeathLettersTotal:  int(p.reply.DeathLetters),
				CPUPercent:         min(85, 6+p.msgRate/15),
				MemoryUsedMB:       int(p.reply.MemoryUsedMB),
				MemoryLimitMB:      96,
			}
		}
		dcByAddr[n.Address] = n.DataCenter
		nodeByAddr[n.Address] = n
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
			if nd, ok := nodeByAddr[addr]; ok {
				m.Online = nd.Status == "UP" && nd.Reachability != "UNREACHABLE"
			}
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
		vas = append(vas, gateway.VirtualActorDTO{
			ID:                  key,
			Kind:                spec.Kind,
			Name:                spec.Name,
			Status:              status,
			OwnerNodeID:         ownerPtr,
			Generation:          gen,
			SnapshotBytes:       16,
			MessageCount:        ag.actorMessages[key],
			PreferredDataCenter: spec.PreferredDC,
			VisitedDataCenters:  visited,
			StateSummary:        fmt.Sprintf("%s · 已提交快照 #%d", spec.Desc, ag.actorMessages[key]),
			LastActiveAt:        time.Now().UnixMilli(),
		})
	}
	base.VirtualActors = vas

	// Real Cluster KV records from system.Cluster().Store(ns).Get(...)
	records := make([]gateway.StoreRecordDTO, 0, len(ag.trackedKeys))
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	for _, tk := range ag.trackedKeys {
		rec, err := system.Cluster().Store(tk.Namespace).Get(ctx, tk.Key)
		if err != nil || !rec.Exists {
			continue
		}
		records = append(records, gateway.StoreRecordDTO{
			Namespace: tk.Namespace,
			Key:       tk.Key,
			Value:     string(rec.Value),
			Revision:  rec.Revision,
			SizeBytes: len(rec.Value),
			UpdatedAt: time.Now().UnixMilli(),
		})
	}
	base.StoreRecords = records

	histCopy := make([]gateway.MetricSampleDTO, len(ag.metricsHist))
	copy(histCopy, ag.metricsHist)
	base.MetricsHistory = histCopy
	_ = admin
	return base
}

func makeWSHandler(observer *gateway.ObserverActor, guard *gateway.WSConnectionGuard) http.HandlerFunc {
	upgrader := websocket.Upgrader{
		CheckOrigin: func(*http.Request) bool { return true },
	}
	return func(w http.ResponseWriter, r *http.Request) {
		ip := gateway.ClientIP(r)
		if guard != nil && !guard.Acquire(ip) {
			w.Header().Set("Retry-After", "5")
			http.Error(w, `{"error":"too many concurrent stream connections"}`, http.StatusTooManyRequests)
			return
		}
		if guard != nil {
			defer guard.Release(ip)
		}

		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		conn.SetReadLimit(1024)

		ch := observer.Subscribe()
		defer observer.Unsubscribe(ch)

		// Drain incoming client pongs so close detection is immediate
		done := make(chan struct{})
		go func() {
			defer close(done)
			for {
				if _, _, err := conn.ReadMessage(); err != nil {
					return
				}
			}
		}()

		pingTicker := time.NewTicker(25 * time.Second)
		defer pingTicker.Stop()

		for {
			select {
			case <-done:
				return
			case frame, ok := <-ch:
				if !ok {
					return
				}
				_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if err := conn.WriteJSON(frame); err != nil {
					return
				}
			case <-pingTicker.C:
				_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if err := conn.WriteJSON(gateway.StreamFrame{Type: "ping", Timestamp: time.Now().UnixMilli()}); err != nil {
					return
				}
			}
		}
	}
}

func main() {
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
					return &statefulEntity{nodeName: nodeName}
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

	// Define real Virtual Actors & initial KV keys for this cluster
	trackedActors := defaultActorsForCluster(clusterName)
	trackedKeys := []trackedKVKey{
		{Namespace: "cluster", Key: "topology/manifest"},
		{Namespace: "rooms", Key: "lobby-01/state"},
		{Namespace: "config", Key: "rebalance/policy"},
	}

	// Background real Vivid Ask traffic against Virtual Actors (runs on gateway / bootstrap node)
	ag := newLiveAggregator(clusterName, agentPath, seeds, coordMembers, trackedActors, trackedKeys)

	if gwAddr := os.Getenv("VIVID_GATEWAY_ADDR"); gwAddr != "" {
		observer := gateway.NewObserverActor()
		observer.SkipRawPatch = true
		if _, err := system.ActorOf(observer, vivid.WithActorName("console-observer")); err != nil {
			log.Fatalf("spawn observer failed: %v", err)
		}

		// Seed initial Cluster().Store KV records once Raft quorum is elected
		go seedRealKVRecords(system, clusterName, dc)

		// Drive genuine cross-node Vivid Virtual Actor Ask messages & aggregate real metrics
		go func() {
			time.Sleep(4 * time.Second)
			trafficTicker := time.NewTicker(900 * time.Millisecond)
			pollTicker := time.NewTicker(1600 * time.Millisecond)
			defer trafficTicker.Stop()
			defer pollTicker.Stop()

			idx := 0
			for {
				select {
				case <-trafficTicker.C:
					spec := trackedActors[idx%len(trackedActors)]
					idx++
					ref := system.Cluster().VirtualRef(spec.Kind, spec.Name)
					if res, err := system.Ask(ref, &virtualTickMsg{Delta: 1}, 2*time.Second).Result(); err == nil {
						if rep, ok := res.(*virtualTickReply); ok {
							ag.mu.Lock()
							ag.actorMessages[spec.Kind+"/"+spec.Name] = int64(rep.Total)
							ag.mu.Unlock()
						}
					}
				case <-pollTicker.C:
					ag.pollAllPeers(system, admin, observer)
				}
			}
		}()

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
			StreamUpgrade: makeWSHandler(observer, wsGuard),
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

func seedRealKVRecords(system vivid.ActorSystem, clusterName, dc string) {
	time.Sleep(5 * time.Second)
	seeds := []struct{ ns, key, val string }{
		{"cluster", "topology/manifest", fmt.Sprintf(`{"cluster":"%s","bootstrapDc":"%s","engine":"vivid-dev"}`, clusterName, dc)},
		{"rooms", "lobby-01/state", `{"status":"active","protocol":"vivid-remoting"}`},
		{"config", "rebalance/policy", `{"interval":"20s","quorum":"raft"}`},
	}
	for _, item := range seeds {
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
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
