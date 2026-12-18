package main

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/kercylan98/vivid-console/gateway"
	"github.com/kercylan98/vivid/pkg/ves"
)

const gossipRecordLimit = 256

type gossipRecord struct {
	Peer      string `json:"peer"`
	Direction string `json:"direction"`
	Transport string `json:"transport"`
	Message   string `json:"message"`
	Purpose   string `json:"purpose"`
	Count     uint64 `json:"count"`
	FirstAt   int64  `json:"firstAt"`
	At        int64  `json:"at"`
}
type gossipReport struct {
	Enabled     bool           `json:"enabled"`
	LastBatchAt int64          `json:"lastBatchAt"`
	Dropped     uint64         `json:"dropped"`
	Records     []gossipRecord `json:"records"`
}

func gossipKey(r gossipRecord) string {
	return strings.Join([]string{r.Peer, r.Direction, r.Transport, r.Message, r.Purpose}, "|")
}

func (a *consoleAgentActor) recordGossip(event ves.ClusterGossipTrafficEvent) {
	if !a.gossipEnabled || a.instanceID == "" || event.LocalID != a.instanceID {
		return
	}
	a.gossipAt = event.WindowEnd.UnixMilli()
	a.gossipDropped += event.Dropped
	if a.gossip == nil {
		a.gossip = make(map[string]gossipRecord)
	}
	for _, item := range event.Records {
		if item.Count == 0 || item.PeerAddress == "" {
			continue
		}
		record := gossipRecord{Peer: item.PeerAddress, Direction: item.Direction, Transport: item.Transport, Message: item.Message, Purpose: item.Purpose, FirstAt: item.FirstObservedAt.UnixMilli(), At: item.LastObservedAt.UnixMilli()}
		key := gossipKey(record)
		old, exists := a.gossip[key]
		if !exists && len(a.gossip) >= gossipRecordLimit {
			// 明确计入舍弃，不将缓存淘汰后的累积值当作连续计数。
			a.gossipDropped += item.Count
			continue
		}
		if exists {
			record.FirstAt = old.FirstAt
		}
		record.Count = old.Count + item.Count
		a.gossip[key] = record
	}
	for key, record := range a.gossip {
		if record.At < a.gossipAt-60000 {
			delete(a.gossip, key)
		}
	}
}
func (a *consoleAgentActor) gossipJSON() string {
	report := gossipReport{Enabled: a.gossipEnabled, LastBatchAt: a.gossipAt, Dropped: a.gossipDropped, Records: make([]gossipRecord, 0, len(a.gossip))}
	for _, record := range a.gossip {
		report.Records = append(report.Records, record)
	}
	data, _ := json.Marshal(report)
	return string(data)
}

func gossipDeltas(node gateway.NodeDTO, current, previous *agentTelemetryReply, nodes []gateway.NodeDTO, seconds float64) []gateway.EdgeFlowDelta {
	if previous == nil || previous.BootID != current.BootID || seconds <= 0 {
		return nil
	}
	var report, before gossipReport
	if json.Unmarshal([]byte(current.GossipJSON), &report) != nil || !report.Enabled || json.Unmarshal([]byte(previous.GossipJSON), &before) != nil {
		return nil
	}
	prior := make(map[string]gossipRecord, len(before.Records))
	for _, record := range before.Records {
		prior[gossipKey(record)] = record
	}
	var flows []gateway.EdgeFlowDelta
	for _, record := range report.Records {
		old, known := prior[gossipKey(record)]
		count := record.Count
		if known {
			if record.Count <= old.Count {
				continue
			}
			count -= old.Count
		} else if record.FirstAt <= previous.SampledAt/int64(time.Millisecond) {
			continue
		}
		if age := current.SampledAt/int64(time.Millisecond) - record.At; age < 0 || age > 10000 {
			continue
		}
		// receive 用于观测覆盖和计数；由发送方 dispatch 画一次，避免重复归因。
		if record.Direction != "dispatch" && record.Direction != "timeout" {
			continue
		}
		observedFrom := record.FirstAt
		if known {
			observedFrom = previous.SampledAt / int64(time.Millisecond)
		}
		peer, matched := observedPeer(nodes, record.Peer, observedFrom)
		if !matched || peer.ID == node.ID {
			continue
		}
		purpose := map[string]string{"JOIN_CLUSTER": "加入", "CYCLE_SYNC": "同步", "DISCOVER_NEW_NODE": "发现", "REMOVE_NODE": "移除", "CRITICAL_STATE_CHANGE": "状态变更"}[record.Purpose]
		message := map[string]string{"membership_request": "核实请求", "membership_response": "核实应答"}[record.Message]
		if message == "" {
			message = strings.ToUpper(record.Message)
		}
		label := strings.TrimSpace("Gossip " + purpose + " " + message)
		outcome := "ok"
		if record.Direction == "timeout" {
			label, outcome = "Gossip 探测超时", "failed"
		} else {
			label += " · 发送"
		}
		label += " · " + record.Transport
		flows = append(flows, gateway.EdgeFlowDelta{FromNodeID: node.ID, ToNodeID: peer.ID, Kind: "gossip", Rate: float64(count) / seconds, Count: count, Label: label, Outcome: outcome, OneShot: true, DispatchOnly: record.Direction == "dispatch"})
	}
	return flows
}
