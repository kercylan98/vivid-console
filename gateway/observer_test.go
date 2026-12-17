package gateway

import (
	"fmt"
	"testing"
)

func TestPublishedEventsRetainedAndBounded(t *testing.T) {
	o := NewObserverActor()
	event := EventDTO{ID: "failure", Type: "RemotingConnectionFailedEvent", Summary: "connection refused"}
	o.PublishFrame(StreamFrame{Type: "event", Event: &event})
	o.PublishFrame(StreamFrame{Type: "event", Event: &event})
	_, _, _, events := o.LatestState()
	if len(events) != 1 || events[0].Summary != "connection refused" {
		t.Fatal("observed events missing from HTTP history or duplicated")
	}
	for i := 0; i < 100; i++ {
		event.ID = fmt.Sprint(i)
		o.PublishFrame(StreamFrame{Type: "event", Event: &event})
	}
	_, _, _, events = o.LatestState()
	if len(events) != 80 || events[0].ID != "99" {
		t.Fatal("unbounded event retention")
	}
}
