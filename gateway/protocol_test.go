package gateway

import (
	"encoding/json"
	"testing"
)

func TestTelemetryUnknownFields(t *testing.T) {
	encoded, err := json.Marshal(MetricSampleDTO{Source: "node_counters", SampledNodes: 1, ExpectedNodes: 2})
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err = json.Unmarshal(encoded, &fields); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"businessRequestsPerSec", "admissionRejectedPerSec", "coordinationLatencyMs"} {
		if fields[name] != nil {
			t.Fatalf("unobserved %s must be null", name)
		}
	}
	if _, exists := fields["messagesPerSec"]; exists {
		t.Fatal("ambiguous old message rate exposed")
	}
	if fields["internalActorProcessedPerSec"] != float64(0) || fields["rateSampledNodes"] != float64(0) {
		t.Fatal("missing rate coverage")
	}
	frame, err := json.Marshal(StreamFrame{Type: "edge_flow", Observation: "unknown", Flows: []EdgeFlowDelta{}})
	if err != nil {
		t.Fatal(err)
	}
	var flow map[string]any
	if err = json.Unmarshal(frame, &flow); err != nil {
		t.Fatal(err)
	}
	if flow["observation"] != "unknown" {
		t.Fatal("missing traffic attribution state")
	}
}

// Missing runtime progress must not become a fabricated 0% countdown.
func TestUnobservedNodeProgressIsNull(t *testing.T) {
	encoded, err := json.Marshal(NodeDTO{})
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(encoded, &fields); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"drainProgress", "fenceProgress"} {
		value, exists := fields[key]
		if !exists || value != nil {
			t.Fatalf("unobserved %s must be explicit null, got %v", key, value)
		}
	}
}
