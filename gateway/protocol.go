// Package gateway provides a reference HTTP/WebSocket bridge implementing
// Vivid Admin Gateway Protocol v1 on top of github.com/kercylan98/vivid/pkg/clusteradmin.
package gateway

// ProtocolVersion matches src/services/gateway/protocol.ts.
const ProtocolVersion = "v1"

type AccessMode string

const (
	AccessModeAdmin    AccessMode = "admin"
	AccessModeReadOnly AccessMode = "readonly"
)

type HealthResponse struct {
	PublicRead  bool       `json:"publicRead"`
	Protocol    string     `json:"protocol"`
	ClusterName string     `json:"clusterName"`
	AccessMode  AccessMode `json:"accessMode"`
	LocalNodeID string     `json:"localNodeId"`
	Revision    uint64     `json:"revision"`
	UptimeSec   int64      `json:"uptimeSec"`
}

type AuthMeResponse struct {
	Authenticated bool       `json:"authenticated"`
	Username      string     `json:"username"`
	Role          Role       `json:"role"`
	AccessMode    AccessMode `json:"accessMode"`
	ClusterScopes []string   `json:"clusterScopes"`
}

type SnapshotResponse struct {
	LocalNodeID      string            `json:"localNodeId,omitempty"`
	Protocol         string            `json:"protocol"`
	ClusterName      string            `json:"clusterName"`
	SnapshotRevision uint64            `json:"snapshotRevision"`
	Nodes            []NodeDTO         `json:"nodes"`
	VirtualActors    []VirtualActorDTO `json:"virtualActors"`
	Coordination     CoordinationDTO   `json:"coordination"`
	StoreRecords     []StoreRecordDTO  `json:"storeRecords"`
	Events           []EventDTO        `json:"events"`
	MetricsHistory   []MetricSampleDTO `json:"metricsHistory"`
	Telemetry        *TelemetryDTO     `json:"telemetry,omitempty"`
}

// GossipObservationDTO 描述近期 Gossip 观测覆盖和有界缓冲的丢弃计数。
type GossipObservationDTO struct {
	EnabledNodes   int    `json:"enabledNodes"`
	ReportingNodes int    `json:"reportingNodes"`
	ExpectedNodes  int    `json:"expectedNodes"`
	Dropped        uint64 `json:"dropped"`
}

// TelemetryDTO 描述采集行为；未按边和协议埋点时，流量归因为 unknown。
type TelemetryDTO struct {
	Gossip                    *GossipObservationDTO `json:"gossip,omitempty"`
	Enabled                   bool                  `json:"enabled"`
	IntervalMs                int                   `json:"intervalMs"`
	DeploymentWorkloadEnabled bool                  `json:"deploymentWorkloadEnabled"`
	TrafficObservation        string                `json:"trafficObservation"`
}

type NodeRemotingDTO struct {
	InboundConnections  int   `json:"inboundConnections"`
	OutboundConnections int   `json:"outboundConnections"`
	EnvelopsSentPerSec  int   `json:"envelopsSentPerSec"`
	EnvelopsRecvPerSec  int   `json:"envelopsRecvPerSec"`
	PendingEnvelops     int   `json:"pendingEnvelops"`
	BytesSentTotal      int64 `json:"bytesSentTotal"`
	BytesRecvTotal      int64 `json:"bytesRecvTotal"`
	RTTMs               int   `json:"rttMs"`
	TLSEnabled          bool  `json:"tlsEnabled"`
}

type NodeRuntimeDTO struct {
	SampledAt                    int64    `json:"sampledAt"`
	WindowMs                     int64    `json:"windowMs"`
	RatesKnown                   bool     `json:"ratesKnown"`
	BusinessRequestsPerSec       *float64 `json:"businessRequestsPerSec"`
	BusinessScope                string   `json:"businessScope"`
	AdmissionRejectedPerSec      *float64 `json:"admissionRejectedPerSec"`
	AliveActors                  int      `json:"aliveActors"`
	InternalActorProcessedPerSec int      `json:"internalActorProcessedPerSec"`
	MailboxPausedCount           int      `json:"mailboxPausedCount"`
	DeathLettersTotal            int      `json:"deathLettersTotal"`
	CPUPercent                   *int     `json:"cpuPercent"` // nil 表示没有实际 CPU 采样
	MemoryUsedMB                 int      `json:"memoryUsedMB"`
	MemoryLimitMB                int      `json:"memoryLimitMB"`
}

type NodeDTO struct {
	ID                 string          `json:"id"`
	Name               string          `json:"name"`
	Address            string          `json:"address"`
	DataCenter         string          `json:"dataCenter"`
	Version            string          `json:"version"`
	IsSeed             bool            `json:"isSeed"`
	Status             string          `json:"status"`
	Reachability       string          `json:"reachability"`
	Revision           uint64          `json:"revision"`
	CoordinationKind   string          `json:"coordinationKind"`
	CoordinationNodeID *uint64         `json:"coordinationNodeId,omitempty"`
	HostsVirtualActors bool            `json:"hostsVirtualActors"`
	DrainProgress      *float64        `json:"drainProgress"`
	FenceProgress      *float64        `json:"fenceProgress"`
	CreatedAt          int64           `json:"createdAt"`
	Remoting           NodeRemotingDTO `json:"remoting"`
	Runtime            NodeRuntimeDTO  `json:"runtime"`
}

type VirtualActorDTO struct {
	StateObserved       bool     `json:"stateObserved"`
	ID                  string   `json:"id"`
	Kind                string   `json:"kind"`
	Name                string   `json:"name"`
	Status              string   `json:"status"`
	OwnerNodeID         *string  `json:"ownerNodeId"`
	Generation          uint64   `json:"generation"`
	SnapshotBytes       int      `json:"snapshotBytes"`
	MessageCount        int64    `json:"messageCount"`
	PreferredDataCenter string   `json:"preferredDataCenter,omitempty"`
	VisitedDataCenters  []string `json:"visitedDataCenters"`
	StateSummary        string   `json:"stateSummary"`
	LastActiveAt        int64    `json:"lastActiveAt"`
}

type CoordinationMemberDTO struct {
	NodeID     uint64  `json:"nodeId"`
	Address    string  `json:"address"`
	DataCenter string  `json:"dataCenter"`
	Role       string  `json:"role"`
	IsVoter    bool    `json:"isVoter"`
	MatchIndex *uint64 `json:"matchIndex"`
	Online     *bool   `json:"online"`
}

type CoordinationTransitionDTO struct {
	PreviousTerm         uint64 `json:"previousTerm"`
	Term                 uint64 `json:"term"`
	PreviousLeaderNodeID uint64 `json:"previousLeaderNodeId"`
	LeaderNodeID         uint64 `json:"leaderNodeId"`
	PreviousRole         string `json:"previousRole"`
	Role                 string `json:"role"`
	ObservedAt           int64  `json:"observedAt"`
}

type CoordinationDTO struct {
	LocalNodeID          uint64                     `json:"localNodeId"`
	LocalRole            string                     `json:"localRole"`
	LastTransition       *CoordinationTransitionDTO `json:"lastTransition,omitempty"`
	Enabled              bool                       `json:"enabled"`
	Term                 uint64                     `json:"term"`
	LeaderNodeID         uint64                     `json:"leaderNodeId"`
	CommitIndex          uint64                     `json:"commitIndex"`
	AppliedIndex         uint64                     `json:"appliedIndex"`
	ConfigurationVersion uint64                     `json:"configurationVersion"`
	Joint                bool                       `json:"joint"`
	QuorumCheck          *QuorumCheckDTO            `json:"quorumCheck,omitempty"`
	QuorumHealthy        *bool                      `json:"quorumHealthy"` // nil 表示未取得多数派可用性的独立证据
	HeartbeatIntervalMs  *int                       `json:"heartbeatIntervalMs"`
	ElectionMinMs        *int                       `json:"electionMinMs"`
	ElectionMaxMs        *int                       `json:"electionMaxMs"`
	Members              []CoordinationMemberDTO    `json:"members"`
	Replacement          any                        `json:"replacement"`
}

// QuorumCheckDTO is evidence for one bounded majority read, never a lease.
type QuorumCheckDTO struct {
	State      string `json:"state"`
	CheckedAt  int64  `json:"checkedAt"`
	ValidForMs int64  `json:"validForMs"`
	Term       uint64 `json:"term"`
	Index      uint64 `json:"index"`
	Error      string `json:"error,omitempty"`
}

type StoreRecordDTO struct {
	Namespace string `json:"namespace"`
	Key       string `json:"key"`
	Value     string `json:"value"`
	Revision  string `json:"revision"` // 完整存储版本文本，不能截成日志位置或 JavaScript 数字
	SizeBytes int    `json:"sizeBytes"`
	UpdatedAt int64  `json:"updatedAt"`
}

type EventDTO struct {
	ID         string `json:"id"`
	Timestamp  int64  `json:"timestamp"`
	Type       string `json:"type"`
	Severity   string `json:"severity"`
	SourceNode string `json:"sourceNode,omitempty"`
	TargetNode string `json:"targetNode,omitempty"`
	Summary    string `json:"summary"`
	Detail     string `json:"detail"`
}

type MetricSampleDTO struct {
	Source                       string   `json:"source"`
	WindowStart                  int64    `json:"windowStart"`
	WindowEnd                    int64    `json:"windowEnd"`
	SampledNodes                 int      `json:"sampledNodes"`
	ExpectedNodes                int      `json:"expectedNodes"`
	RateSampledNodes             int      `json:"rateSampledNodes"`
	BusinessRequestsPerSec       *float64 `json:"businessRequestsPerSec"`
	BusinessScope                string   `json:"businessScope"`
	AdmissionRejectedPerSec      *float64 `json:"admissionRejectedPerSec"`
	Timestamp                    int64    `json:"timestamp"`
	InternalActorProcessedPerSec int      `json:"internalActorProcessedPerSec"`
	RemotingEnvelopsPerSec       int      `json:"remotingEnvelopsPerSec"`
	RemotingBytesPerSec          int      `json:"remotingBytesPerSec"`
	AliveActors                  int      `json:"aliveActors"`
	PendingEnvelops              int      `json:"pendingEnvelops"`
	DeathLettersDelta            int      `json:"deathLettersDelta"`
	CoordinationLatencyMs        *float64 `json:"coordinationLatencyMs"`
}

type EdgeFlowDelta struct {
	Label        string  `json:"label,omitempty"`
	Outcome      string  `json:"outcome,omitempty"` // ok | failed | closed
	Count        uint64  `json:"count,omitempty"`
	DispatchOnly bool    `json:"dispatchOnly,omitempty"`
	OneShot      bool    `json:"oneShot,omitempty"`
	FromNodeID   string  `json:"fromNodeId"`
	ToNodeID     string  `json:"toNodeId"`
	Kind         string  `json:"kind"` // telemetry | connection | gossip | raft | business | migration | fence
	Rate         float64 `json:"rate"`
	BytesPerSec  int     `json:"bytesPerSec,omitempty"`
}

type StreamFrame struct {
	LocalNodeID   string            `json:"localNodeId,omitempty"`
	Telemetry     *TelemetryDTO     `json:"telemetry,omitempty"`
	Observation   string            `json:"observation,omitempty"`
	Type          string            `json:"type"` // snapshot_patch | event | edge_flow | va_flight | metrics | ping
	Revision      uint64            `json:"revision,omitempty"`
	Nodes         []NodeDTO         `json:"nodes,omitempty"`
	VirtualActors []VirtualActorDTO `json:"virtualActors,omitempty"`
	Coordination  *CoordinationDTO  `json:"coordination,omitempty"`
	StoreRecords  []StoreRecordDTO  `json:"storeRecords,omitempty"`
	Event         *EventDTO         `json:"event,omitempty"`
	WindowMs      int               `json:"windowMs,omitempty"`
	Flows         []EdgeFlowDelta   `json:"flows,omitempty"`
	Sample        *MetricSampleDTO  `json:"sample,omitempty"`
	Timestamp     int64             `json:"ts,omitempty"`
}
