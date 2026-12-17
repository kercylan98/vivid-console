package main

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/kercylan98/vivid-console/gateway"
)

// 只累计本节点真实收到的框架事件；有界保留最近的地址/事件组合。
type transportObservation struct {
	Type  string `json:"type"`
	Peer  string `json:"peer"`
	Count uint64 `json:"count"`
	At    int64  `json:"at"`
	Error string `json:"error,omitempty"`
}

func (a *consoleAgentActor) recordTransport(kind, peer string, err error) {
	if peer == "" {
		return
	}
	if a.transport == nil {
		a.transport = make(map[string]transportObservation)
	}
	key := kind + "|" + peer
	item, exists := a.transport[key]
	if !exists && len(a.transport) >= 48 {
		oldestKey := ""
		var oldest int64
		for k, value := range a.transport {
			if oldestKey == "" || value.At < oldest {
				oldestKey, oldest = k, value.At
			}
		}
		delete(a.transport, oldestKey)
	}
	item.Type, item.Peer, item.Count, item.At = kind, peer, item.Count+1, time.Now().UnixMilli()
	item.Error = ""
	if err != nil {
		item.Error = strings.Join(strings.Fields(err.Error()), " ")
		if len(item.Error) > 240 {
			item.Error = item.Error[:240]
		}
	}
	a.transport[key] = item
}

func (a *consoleAgentActor) transportJSON() string {
	observations := make([]transportObservation, 0, len(a.transport))
	for _, item := range a.transport {
		observations = append(observations, item)
	}
	data, _ := json.Marshal(observations)
	return string(data)
}

// 连接事件没有远端成员会话标识。只有地址在本次成员视图中唯一且时间匹配时才画边。
func observedPeer(nodes []gateway.NodeDTO, address string, at int64) (gateway.NodeDTO, bool) {
	var candidate gateway.NodeDTO
	matches := 0
	for _, node := range nodes {
		if node.Address == address && node.Status != "REMOVED" && node.CreatedAt <= at {
			candidate = node
			matches++
		}
	}
	return candidate, matches == 1
}

func transportDeltas(node gateway.NodeDTO, current, previous *agentTelemetryReply, nodes []gateway.NodeDTO, seconds float64) ([]gateway.EdgeFlowDelta, []gateway.EventDTO) {
	var items, before []transportObservation
	if json.Unmarshal([]byte(current.TransportJSON), &items) != nil {
		return nil, nil
	}
	if previous != nil && previous.BootID == current.BootID {
		_ = json.Unmarshal([]byte(previous.TransportJSON), &before)
	}
	previousCounts := make(map[string]uint64, len(before))
	for _, item := range before {
		previousCounts[item.Type+"|"+item.Peer] = item.Count
	}
	var flows []gateway.EdgeFlowDelta
	var events []gateway.EventDTO
	for _, item := range items {
		prior := previousCounts[item.Type+"|"+item.Peer]
		// 历史事件只用于计数基线，首次观测不重播很久以前的连接活动。
		if item.Count <= prior || item.At < time.Now().Add(-15*time.Second).UnixMilli() {
			continue
		}
		count := item.Count - prior
		label, outcome, severity := "连接建立", "ok", "success"
		switch item.Type {
		case "RemotingConnectionClosedEvent":
			label, outcome, severity = "连接断开", "closed", "warning"
		case "RemotingConnectionFailedEvent":
			label, outcome, severity = "连接失败", "failed", "error"
		case "RemotingEnvelopSendFailedEvent":
			label, outcome, severity = "发送失败", "failed", "error"
		case "RemotingInboundConnectionEstablishedEvent", "RemotingOutboundConnectionEstablishedEvent":
		default:
			continue
		}
		peer, known := observedPeer(nodes, item.Peer, item.At)
		target := item.Peer
		if known {
			target = peer.ID
		}
		detail := fmt.Sprintf("观测节点=%s · 远端=%s · 本窗口新增=%d · 来源=Vivid Remoting EventStream", node.ID, item.Peer, count)
		if item.Error != "" {
			detail += " · " + item.Error
		}
		events = append(events, gateway.EventDTO{ID: fmt.Sprintf("transport-%s-%s-%s-%d", current.BootID, item.Type, item.Peer, item.Count), Timestamp: item.At, Type: item.Type, Severity: severity, SourceNode: node.ID, TargetNode: target, Summary: fmt.Sprintf("%s → %s：%s ×%d", node.Name, item.Peer, label, count), Detail: detail})
		// 入站事件保留在事件列表；同一连接的出站观测负责方向动画，避免两端重复画边。
		if known && node.ID != peer.ID && item.Type != "RemotingInboundConnectionEstablishedEvent" {
			flows = append(flows, gateway.EdgeFlowDelta{FromNodeID: node.ID, ToNodeID: peer.ID, Kind: "connection", Rate: float64(count) / seconds, Label: label, Outcome: outcome, Count: count, OneShot: true})
		}
	}
	return flows, events
}
