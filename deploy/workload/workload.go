// Package workload is an opt-in deployment probe application. It sends real
// VirtualRef requests and persists acknowledgements in Raft. Console never creates
// this load; normal SDK integrations need not import this deployment package.
package workload

import (
	"encoding/binary"
	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"github.com/kercylan98/vivid/pkg/metrics"
	"time"
)

const RequestsCounter = "deployment_probe_requests_total"
const Scope = "deployment.probe"

type Request struct {
	Delta uint64
}

func (*Request) Encode(w *vivid.Writer, message any) error {
	return w.WriteInteger(message.(*Request).Delta).Err()
}
func (*Request) Decode(r *vivid.Reader, message any) error {
	return r.ReadInteger(&message.(*Request).Delta)
}

type Reply struct {
	Total        uint64
	Generation   uint64
	HostNode     string
	HostInstance string
}

func (*Reply) Encode(w *vivid.Writer, message any) error {
	m := message.(*Reply)
	return w.WriteInteger(m.Total).WriteInteger(m.Generation).WriteString(m.HostNode).WriteString(m.HostInstance).Err()
}
func (*Reply) Decode(r *vivid.Reader, message any) error {
	m := message.(*Reply)
	if err := r.ReadInteger(&m.Total); err != nil {
		return err
	}
	if err := r.ReadInteger(&m.Generation); err != nil {
		return err
	}
	if err := r.ReadString(&m.HostNode); err != nil {
		return err
	}
	return r.ReadString(&m.HostInstance)
}

// --- Stateful Virtual Actor persisted to Vivid Raft WAL ---

type Actor struct {
	Collector  *metrics.DefaultMetrics
	NodeName   string
	instanceID string
	total      uint64
	save       vivid.VirtualStateSaver
}

func (e *Actor) OnRestoreVirtualState(data []byte, save vivid.VirtualStateSaver) error {
	if len(data) >= 8 {
		e.total = binary.LittleEndian.Uint64(data[:8])
	}
	e.save = save
	return nil
}

func (e *Actor) OnReceive(ctx vivid.ActorContext) {
	switch message := ctx.Message().(type) {
	case *vivid.OnLaunch:
		if admin, err := clusteradmin.New(ctx.System()); err == nil {
			admin.Snapshot(time.Second).PipeTo(ctx.Ref().ToActorRefs())
		}
		return
	case *vivid.PipeResult:
		if snapshot, ok := message.Message.(vivid.ClusterSnapshot); ok && message.Error == nil {
			e.instanceID = snapshot.LocalID()
		}
		return
	}

	msg, ok := ctx.Message().(*Request)
	if !ok {
		return
	}
	e.Collector.Counter(RequestsCounter).Inc()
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
	ctx.Reply(&Reply{
		Total:        nextTotal,
		Generation:   act.Generation,
		HostNode:     e.NodeName,
		HostInstance: e.instanceID,
	})
}
