package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"github.com/kercylan98/vivid-console/gateway"
	"strings"
	"testing"
	"time"
)

func TestTransportObservationDeltasAndIdentity(t *testing.T) {
	now := time.Now().UnixMilli()
	nodes := []gateway.NodeDTO{{ID: "current", Address: "peer", Status: "UP", CreatedAt: now - 1000}, {ID: "old", Address: "peer", Status: "REMOVED", CreatedAt: now - 2000}}
	source := gateway.NodeDTO{ID: "observer", Name: "source"}
	encode := func(items []transportObservation) string { b, _ := json.Marshal(items); return string(b) }
	before := &agentTelemetryReply{BootID: "boot", TransportJSON: encode([]transportObservation{{Type: "RemotingConnectionFailedEvent", Peer: "peer", Count: 3, At: now - 1000}})}
	current := &agentTelemetryReply{BootID: "boot", TransportJSON: encode([]transportObservation{{Type: "RemotingConnectionFailedEvent", Peer: "peer", Count: 5, At: now, Error: "connection refused"}, {Type: "RemotingInboundConnectionEstablishedEvent", Peer: "peer", Count: 1, At: now}})}
	flows, events := transportDeltas(source, current, before, nodes, 2)
	if len(flows) != 1 || flows[0].ToNodeID != "current" || flows[0].Outcome != "failed" || flows[0].Count != 2 || flows[0].Rate != 1 || !flows[0].OneShot || len(events) != 2 {
		t.Fatalf("bad real deltas: %+v %+v", flows, events)
	}
	flows, events = transportDeltas(source, current, current, nodes, 2)
	if len(flows) != 0 || len(events) != 0 {
		t.Fatal("same counters replayed")
	}
	nodes = append(nodes, gateway.NodeDTO{ID: "ambiguous", Address: "peer", Status: "UP", CreatedAt: now - 1000})
	flows, events = transportDeltas(source, current, before, nodes, 2)
	if len(flows) != 0 || len(events) != 2 || events[0].TargetNode != "peer" {
		t.Fatal("ambiguous peer was invented")
	}
	current.TransportJSON = encode([]transportObservation{{Type: "RemotingConnectionFailedEvent", Peer: "peer", Count: 9, At: now - 60000}})
	flows, events = transportDeltas(source, current, nil, nodes, 2)
	if len(flows) != 0 || len(events) != 0 {
		t.Fatal("historic transport events replayed as current")
	}
}
func TestTransportRecorderBounded(t *testing.T) {
	a := &consoleAgentActor{}
	for i := 0; i < 100; i++ {
		a.recordTransport("RemotingConnectionFailedEvent", fmt.Sprint(i), errors.New(strings.Repeat("x", 400)))
	}
	if len(a.transport) != 48 {
		t.Fatal("unbounded transport keys")
	}
	a.recordTransport("RemotingConnectionFailedEvent", "latest", nil)
	a.recordTransport("RemotingConnectionFailedEvent", "latest", errors.New("timeout"))
	if a.transport["RemotingConnectionFailedEvent|latest"].Count != 2 {
		t.Fatal("missing cumulative count")
	}
	for _, item := range a.transport {
		if len(item.Error) > 240 {
			t.Fatal("unbounded diagnostics")
		}
	}
	var items []transportObservation
	if json.Unmarshal([]byte(a.transportJSON()), &items) != nil || len(items) != 48 {
		t.Fatal("invalid telemetry observations")
	}
}
