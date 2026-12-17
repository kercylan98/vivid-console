package main

import (
	"github.com/kercylan98/vivid-console/gateway"
	"strings"
	"testing"
)

func TestCoordinationTransitionsUseObservedTermsAndMemberIdentity(t *testing.T) {
	ag := newLiveAggregator("test", "", nil, map[uint64]string{1: "east", 2: "west"}, nil, nil)
	nodes := []gateway.NodeDTO{{ID: "old-west", Address: "west", Status: "REMOVED"}, {ID: "east-instance", Address: "east", Status: "UP"}, {ID: "west-instance", Address: "west", Status: "UP"}}
	first := gateway.CoordinationDTO{Enabled: true, Term: 1, LeaderNodeID: 1, LocalNodeID: 1, LocalRole: "LEADER"}
	if event := ag.observeCoordination(&first, nodes, 1000); event != nil || first.LastTransition != nil {
		t.Fatal("baseline must not invent an election")
	}
	failed := gateway.CoordinationDTO{}
	if event := ag.observeCoordination(&failed, nodes, 1100); event != nil {
		t.Fatal("failed Status must not invent a transition")
	}
	unknown := gateway.CoordinationDTO{Enabled: true, Term: 2, LocalNodeID: 1, LocalRole: "CANDIDATE"}
	event := ag.observeCoordination(&unknown, nodes, 1200)
	if event == nil || event.Severity != "warning" || event.SourceNode != "east-instance" || event.TargetNode != "east-instance" || !strings.Contains(event.Summary, "未知") {
		t.Fatalf("unknown leader must be explicit: %+v", event)
	}
	next := gateway.CoordinationDTO{Enabled: true, Term: 2, LeaderNodeID: 2, LocalNodeID: 1, LocalRole: "FOLLOWER"}
	event = ag.observeCoordination(&next, nodes, 1300)
	if event == nil || event.TargetNode != "west-instance" || next.LastTransition.PreviousLeaderNodeID != 0 || next.LastTransition.Term != 2 {
		t.Fatalf("bad transition: %+v %+v", event, next)
	}
	if event = ag.observeCoordination(&next, nodes, 1400); event != nil || next.LastTransition.ObservedAt != 1300 {
		t.Fatal("same observation must preserve latest transition without replay")
	}
	// A same-term Leader switch is still an observed change, not a fabricated vote.
	next.LeaderNodeID = 1
	event = ag.observeCoordination(&next, nodes, 1500)
	if event == nil || event.SourceNode != "west-instance" || event.TargetNode != "east-instance" {
		t.Fatalf("bad same-term change: %+v", event)
	}
}
