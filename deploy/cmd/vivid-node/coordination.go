package main

import (
	"fmt"
	"github.com/kercylan98/vivid-console/gateway"
)

// Observe only successful local Status samples. Neither a term change nor a
// known leader proves quorum; no vote traffic is inferred between samples.
func (ag *liveAggregator) observeCoordination(current *gateway.CoordinationDTO, nodes []gateway.NodeDTO, now int64) *gateway.EventDTO {
	ag.mu.Lock()
	defer ag.mu.Unlock()
	if !current.Enabled {
		return nil
	}
	previous := ag.previousCoord
	copy := *current
	copy.LastTransition = nil
	ag.previousCoord = &copy
	current.LastTransition = ag.lastCoordTransition
	if previous == nil || (previous.Term == current.Term && previous.LeaderNodeID == current.LeaderNodeID && previous.LocalRole == current.LocalRole) {
		return nil
	}
	transition := &gateway.CoordinationTransitionDTO{PreviousTerm: previous.Term, Term: current.Term, PreviousLeaderNodeID: previous.LeaderNodeID, LeaderNodeID: current.LeaderNodeID, PreviousRole: previous.LocalRole, Role: current.LocalRole, ObservedAt: now}
	ag.lastCoordTransition = transition
	current.LastTransition = transition
	memberID := func(id uint64) string {
		if id == 0 {
			return ""
		}
		address := ag.coordMembers[id]
		for _, node := range nodes {
			if node.Address == address && node.Status != "REMOVED" {
				return node.ID
			}
		}
		return ""
	}
	leader := func(id uint64) string {
		if id == 0 {
			return "未知"
		}
		return fmt.Sprintf("NodeID %d", id)
	}
	severity := "info"
	if current.LeaderNodeID == 0 || current.LocalRole == "CANDIDATE" {
		severity = "warning"
	} else if current.LeaderNodeID != previous.LeaderNodeID {
		severity = "success"
	}
	target := memberID(current.LeaderNodeID)
	if target == "" {
		target = memberID(current.LocalNodeID)
	}
	return &gateway.EventDTO{ID: fmt.Sprintf("coord-%d", now), Timestamp: now, Type: "CoordinationRoleChangedEvent", Severity: severity, SourceNode: memberID(previous.LeaderNodeID), TargetNode: target,
		Summary: fmt.Sprintf("协调观测：Term %d → %d · Leader %s → %s", previous.Term, current.Term, leader(previous.LeaderNodeID), leader(current.LeaderNodeID)),
		Detail:  fmt.Sprintf("观测节点 NodeID %d，本地角色 %s → %s。采样间的投票过程未观测；Leader 未知不等同于多数派不可用。", current.LocalNodeID, previous.LocalRole, current.LocalRole)}
}
