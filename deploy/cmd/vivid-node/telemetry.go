package main

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid-console/deploy/workload"
	"github.com/kercylan98/vivid-console/gateway"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"github.com/kercylan98/vivid/pkg/metrics"
)

const (
	probeRequestsCounter     = workload.RequestsCounter
	admissionRejectedCounter = "console_admission_rejected_total"
	probeBusinessScope       = workload.Scope
)

type collectionOptions struct {
	Telemetry, Workload                 bool
	TelemetryInterval, WorkloadInterval time.Duration
}

func readCollectionOptions(getenv func(string) string) (collectionOptions, error) {
	options := collectionOptions{Telemetry: true, TelemetryInterval: 1600 * time.Millisecond, WorkloadInterval: 900 * time.Millisecond}
	for name, target := range map[string]*bool{"VIVID_TELEMETRY_ENABLED": &options.Telemetry, "VIVID_DEPLOYMENT_WORKLOAD_ENABLED": &options.Workload} {
		if value := strings.TrimSpace(getenv(name)); value != "" {
			parsed, err := strconv.ParseBool(value)
			if err != nil {
				return options, fmt.Errorf("invalid %s: %w", name, err)
			}
			*target = parsed
		}
	}
	for name, target := range map[string]*time.Duration{"VIVID_TELEMETRY_INTERVAL": &options.TelemetryInterval, "VIVID_DEPLOYMENT_WORKLOAD_INTERVAL": &options.WorkloadInterval} {
		if value := strings.TrimSpace(getenv(name)); value != "" {
			parsed, err := time.ParseDuration(value)
			if err != nil || parsed < 100*time.Millisecond || parsed > time.Minute {
				return options, fmt.Errorf("invalid %s: require duration 100ms..1m", name)
			}
			*target = parsed
		}
	}
	return options, nil
}

// runCollectionLoop 无重叠执行；慢采集会延长实际窗口，禁用时不创建 ticker。
func runCollectionLoop(ctx context.Context, enabled bool, interval time.Duration, run func()) {
	if !enabled {
		return
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if ctx.Err() != nil {
				return
			}
			run()
		}
	}
}

func (o collectionOptions) observation() *gateway.TelemetryDTO {
	return &gateway.TelemetryDTO{Enabled: o.Telemetry, IntervalMs: int(o.TelemetryInterval.Milliseconds()), DeploymentWorkloadEnabled: o.Workload, TrafficObservation: "unknown"}
}

type counterRates struct {
	known                                        bool
	windowMs                                     int64
	internal, sent, received, bytes, deadLetters int
	business, rejected                           float64
}

// 节点本次与上次报告使用同一节点时钟；首次、计数回退或重启没有速率依据。
func ratesBetween(previous, current *agentTelemetryReply) counterRates {
	if previous == nil || current == nil || previous.BootID != current.BootID || current.SampledAt <= previous.SampledAt {
		return counterRates{}
	}
	before := []uint64{previous.InternalActorProcessedTotal, previous.EnvelopsSent, previous.EnvelopsRecv, previous.BytesSent, previous.BusinessRequestsTotal, previous.AdmissionRejectedTotal, previous.DeathLetters}
	after := []uint64{current.InternalActorProcessedTotal, current.EnvelopsSent, current.EnvelopsRecv, current.BytesSent, current.BusinessRequestsTotal, current.AdmissionRejectedTotal, current.DeathLetters}
	for i := range before {
		if after[i] < before[i] {
			return counterRates{}
		}
	}
	seconds := float64(current.SampledAt-previous.SampledAt) / float64(time.Second)
	rate := func(i int) float64 { return float64(after[i]-before[i]) / seconds }
	return counterRates{known: true, windowMs: (current.SampledAt - previous.SampledAt) / int64(time.Millisecond), internal: int(rate(0)), sent: int(rate(1)), received: int(rate(2)), bytes: int(rate(3)), business: rate(4), rejected: rate(5), deadLetters: int(after[6] - before[6])}
}

func metricSnapshotReply(collector *metrics.DefaultMetrics) *agentTelemetryReply {
	snap := collector.Snapshot()
	_, businessObserved := snap.Counter(probeRequestsCounter)
	return &agentTelemetryReply{SampledAt: time.Now().UnixNano(), BusinessObserved: businessObserved,
		InternalActorProcessedTotal: snap.CounterOrZero(metrics.MessagesProcessedTotalCounter),
		BusinessRequestsTotal:       snap.CounterOrZero(probeRequestsCounter),
		AdmissionRejectedTotal:      snap.CounterOrZero(admissionRejectedCounter),
		EnvelopsSent:                snap.CounterOrZero(metrics.RemotingEnvelopSentTotalCounter), EnvelopsRecv: snap.CounterOrZero(metrics.RemotingEnvelopReceivedTotalCounter),
		BytesSent: snap.CounterOrZero(metrics.RemotingBytesSentTotalCounter), BytesRecv: snap.CounterOrZero(metrics.RemotingBytesReceivedTotalCounter),
		AliveActors: snap.GaugeOrZero(metrics.AliveActorCountGauge), PendingEnvelops: snap.GaugeOrZero(metrics.RemotingPendingEnvelopsGauge),
		DeathLetters: snap.CounterOrZero(metrics.DeathLetterTotalCounter), MailboxPaused: snap.GaugeOrZero(metrics.MailboxPausedCountGauge),
		InboundConns: snap.CounterOrZero(metrics.RemotingInboundConnectionsTotalCounter), OutboundConns: snap.CounterOrZero(metrics.RemotingOutboundConnectionsTotalCounter)}
}

func (ag *liveAggregator) collectStoreRecords(system vivid.ActorSystem) {
	ag.mu.RLock()
	keys := append([]trackedStoreKey(nil), ag.trackedKeys...)
	ag.mu.RUnlock()
	records := make([]gateway.StoreRecordDTO, 0, len(keys))
	ctx, cancel := context.WithTimeout(context.Background(), 1500*time.Millisecond)
	defer cancel()
	for _, key := range keys {
		record, err := system.Cluster().Store(key.Namespace).Get(ctx, key.Key)
		if err != nil || !record.Exists {
			continue
		}
		records = append(records, gateway.StoreRecordDTO{Namespace: key.Namespace, Key: key.Key, Value: string(record.Value), Revision: record.Revision.String(), SizeBytes: len(record.Value), UpdatedAt: time.Now().UnixMilli()})
	}
	ag.mu.Lock()
	ag.storeRecords = records
	ag.mu.Unlock()
}

// Keep unknown and failed checks distinct; a leader alone is not quorum evidence.
func applyQuorumCheck(coord *gateway.CoordinationDTO, check clusteradmin.ShardCheck, validForMs int64) {
	coord.QuorumCheck = &gateway.QuorumCheckDTO{State: check.State, CheckedAt: check.CheckedAt.UnixMilli(), ValidForMs: validForMs, Term: check.Term, Index: check.Index, Error: check.Error}
	coord.QuorumHealthy = nil
	if check.State == "available" && check.Term == coord.Term {
		healthy := true
		coord.QuorumHealthy = &healthy
	} else if check.State == "unavailable" {
		healthy := false
		coord.QuorumHealthy = &healthy
	}
}

func (ag *liveAggregator) businessScope() string {
	if ag.collection.Workload {
		return workload.Scope
	}
	return ""
}
