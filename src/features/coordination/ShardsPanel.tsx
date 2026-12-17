import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Activity, LocateFixed, RefreshCw, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Panel } from '@/components/ui/Panel';
import { liveGatewayAdapter } from '@/services/gateway/live-adapter';
import { useAuth } from '@/store/auth-store';
import { useConsole } from '@/store/console-store';
import type { ShardAction, ShardActionBody, ShardCheck, ShardDescriptor, ShardDetail, ShardDirectory, ShardRequestMetrics } from '@/types/shards';
import { formatBytes } from '@/utils/format';

const field: CSSProperties = { background: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' };
const inputClass = 'h-8 min-w-0 rounded-md border px-2 text-xs outline-none';
const phases = ['等待接纳', '等待追平', '联合变更', '已完成', '意图过期', '已取消'];
const time = (value?: string) => value ? new Date(value).toLocaleTimeString() : '尚未采样';
const message = (value: unknown) => value instanceof Error ? value.message : String(value);

function numberID(raw: string): number {
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value <= 0) throw new Error('节点编号须为可精确表示的正整数');
  return value;
}
function IDs(raw: string): number[] { return raw.trim() ? raw.split(',').map((id) => numberID(id.trim())) : []; }

export function ShardsPanel() {
  const { activeCluster, isReadOnly } = useConsole();
  const { can, recordAudit } = useAuth();
  const [directory, setDirectory] = useState<ShardDirectory | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<ShardDetail | null>(null);
  const [check, setCheck] = useState<ShardCheck | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [locating, setLocating] = useState(false);
  const [routeType, setRouteType] = useState<'actor' | 'store'>('actor');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [routeResult, setRouteResult] = useState<ShardDescriptor | null>(null);
  const [action, setAction] = useState<ShardAction>('prepare');
  const [node, setNode] = useState('');
  const [address, setAddress] = useState('');
  const [dataCenter, setDataCenter] = useState('');
  const [old, setOld] = useState('');
  const [voters, setVoters] = useState('');
  const [learners, setLearners] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [cancelReplacement, setCancelReplacement] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [result, setResult] = useState('');
  const [unknown, setUnknown] = useState(false);
  const [progressRead, setProgressRead] = useState(false);
  const [plan, setPlan] = useState('');
  const [retirement, setRetirement] = useState('');
  const generation = useRef(0);
  const live = activeCluster.gateway.mode === 'live';
  const writable = live && !isReadOnly && can('coord:promote', activeCluster.name);
  const descriptor = directory?.shards.find((item) => item.ID === selected);
  const pendingKey = `vivid.shard.pending:${activeCluster.gateway.endpointUrl}:${activeCluster.name}:${descriptor?.Group ?? selected}`;

  // 切换集群使所有在途结果失效，不能把另一个集群的观测发布到当前页面。
  useEffect(() => {
    const current = ++generation.current;
    setDirectory(null); setSelected(null); setDetail(null); setCheck(null); setError(''); setResult(''); setRouteResult(null); setUnknown(false); setExecuting(false); setChecking(false); setLocating(false); setPlan(''); setRetirement('');
    if (!live) return;
    setLoading(true);
    void liveGatewayAdapter.fetchShards(activeCluster).then((data) => {
      if (generation.current !== current) return;
      const shards = data.shards ?? [];
      setDirectory({ ...data, shards }); setSelected(shards.find((item) => item.Local)?.ID ?? shards[0]?.ID ?? null);
    }).catch((err) => { if (generation.current === current) setError(message(err)); })
      .finally(() => { if (generation.current === current) setLoading(false); });
    return () => { generation.current++; };
    // 只有连接身份改变才重新建立目录，普通遥测更新不触发强一致检查。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCluster.id, activeCluster.gateway.endpointUrl, activeCluster.gateway.authToken, live]);

  async function refresh(id = selected) {
    if (id === null) return;
    const current = generation.current;
    setLoading(true); setError('');
    try {
      const data = await liveGatewayAdapter.observeShard(activeCluster, id);
      if (generation.current !== current) return;
      setDetail(data);
      setVoters(data.configuration.Stable?.Voters?.join(',') ?? '');
      setLearners(data.configuration.Stable?.Learners?.join(',') ?? '');
    } catch (err) { if (generation.current === current) { setDetail(null); setError(message(err)); } }
    finally { if (generation.current === current) setLoading(false); }
  }

  useEffect(() => {
    setDetail(null); setCheck(null); setResult(''); setConfirmed(false); setCancelReplacement(false); setExecuting(false); setChecking(false); setLocating(false); setProgressRead(false); setPlan('');
    try { setUnknown(window.sessionStorage.getItem(pendingKey) === 'unknown'); } catch { setUnknown(false); }
    if (selected !== null && live) { generation.current++; void refresh(selected); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  async function checkQuorum() {
    if (selected === null) return;
    const current = generation.current;
    setChecking(true); setCheck(null);
    try {
      const response = await liveGatewayAdapter.checkShard(activeCluster, selected);
      if (generation.current !== current) return;
      setCheck(response.check);
      if (response.error) setError(response.error);
    } catch (err) { if (generation.current === current) setError(message(err)); }
    finally { if (generation.current === current) setChecking(false); }
  }

  async function locate(event: FormEvent) {
    event.preventDefault(); setLocating(true); setError(''); setRouteResult(null);
    const current = generation.current;
    try {
      const target = await liveGatewayAdapter.locateShard(activeCluster, routeType, first, second);
      if (generation.current !== current) return;
      setRouteResult(target); setSelected(target.ID);
    } catch (err) { if (generation.current === current) setError(message(err)); }
    finally { if (generation.current === current) setLocating(false); }
  }

  async function execute() {
    if (selected === null || !writable || !confirmed || unknown) return;
    const current = generation.current;
    setExecuting(true); setResult('');
    try {
      let body: ShardActionBody;
      switch (action) {
        case 'prepare': body = { nodeId: numberID(node), address, dataCenter }; break;
        case 'add': body = { nodeId: numberID(node) }; break;
        case 'replace': {
          const revision = detail?.configuration.Replacement?.Revision ?? 0;
          if (!Number.isSafeInteger(revision)) throw new Error('意图版本超出当前浏览器精确整数范围，请使用 Go 运维工具');
          body = cancelReplacement ? { cancel: true, expectedRevision: revision } : { oldId: numberID(old), learnerId: numberID(node), expectedRevision: revision };
          break;
        }
        case 'change': {
          const version = detail?.configuration.Stable?.Version;
          if (!version || !Number.isSafeInteger(version)) throw new Error('须先取得有效的当前配置版本');
          body = { expectedVersion: version, voters: IDs(voters), learners: IDs(learners) }; break;
        }
      }
      if (!descriptor) throw new Error('须先取得当前分片目录');
      body.group = descriptor.Group;
      recordAudit(`shard.${action}`, `${activeCluster.name}/shard-${selected}`, 'allowed', '单次发送；结果及阶段见分片运维，不记录引导凭据');
      // 发送前记下待核对状态，切片或卸载组件不能丢失在途写入的不确定性。
      try { window.sessionStorage.setItem(pendingKey, 'unknown'); } catch { /* 当前组件仍保持禁止重发。 */ }
      const response = await liveGatewayAdapter.shardAction(activeCluster, selected, action, body);
      try { window.sessionStorage.removeItem(pendingKey); } catch { /* 已知响应仍可显示；保守保留持久化标记。 */ }
      if (generation.current !== current) return;
      setResult(`请求已接纳；异步操作须查询进度。\n${JSON.stringify(response.result, null, 2)}`);
      setConfirmed(false);
    } catch (err) {
      const text = message(err);
      if (!text.includes('未知')) {
        try { window.sessionStorage.removeItem(pendingKey); } catch { /* 保守保留持久化标记。 */ }
      }
      if (generation.current !== current) return;
      if (text.includes('未知')) {
        setUnknown(true); setProgressRead(false);
        try { window.sessionStorage.setItem(pendingKey,'unknown'); } catch { /* 当前组件仍保持禁止重发。 */ }
      }
      setResult(text);
      recordAudit(`shard.${action}.result`, `${activeCluster.name}/shard-${selected}`, 'denied', text);
    } finally { if (generation.current === current) setExecuting(false); }
  }

  async function queryProgress() {
    if (selected === null) return;
    const current = generation.current;
    try {
      const progress = node ? await liveGatewayAdapter.shardNode(activeCluster, selected, numberID(node)) : null;
      const data = await liveGatewayAdapter.observeShard(activeCluster, selected);
      if (generation.current !== current) return;
      setDetail(data); setProgressRead(!data.configurationError);
      setResult(progress ? `成员准备进度（只读）：\n${JSON.stringify(progress, null, 2)}` : '已重新读取配置；未知请求不得在未核对阶段与版本前重发。');
    } catch (err) { if (generation.current === current) setResult(message(err)); }
  }

  async function queryPlan() {
    if (selected === null) return;
    const current = generation.current;
    setPlan('查询中');
    try {
      const data = await liveGatewayAdapter.migrationPlan(activeCluster, selected, numberID(old), numberID(node));
      if (generation.current === current) setPlan(JSON.stringify(data, null, 2));
    } catch (err) { if (generation.current === current) setPlan(message(err)); }
  }

  async function queryRetirement() {
    const current = generation.current;
    setRetirement('查询中');
    try {
      const data = await liveGatewayAdapter.retirement(activeCluster);
      if (generation.current === current) setRetirement(JSON.stringify(data, null, 2));
    } catch (err) { if (generation.current === current) setRetirement(message(err)); }
  }

  const observed = detail?.observation;
  const replacement = detail?.configuration.Replacement;
  return <Panel title="业务数据分片" subtitle="独立 Raft 组 · 本网关本地采样 · 业务使用方式保持不变" bodyClassName="space-y-4 p-4" actions={<Badge tone={live ? 'gold' : 'joining'}>{live ? 'LIVE / 本地观察' : 'SIMULATION / 无真实分片数据'}</Badge>}>
    {!live ? <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>仿真视图不提供真实分片容量、复制或多数派证据。连接启用分片的真实节点网关后，可查看逐片观测及执行运维。</p> : <>
      {error && <div role="alert" className="rounded-md border p-3 text-xs" style={{ borderColor: 'var(--status-error)', color: 'var(--status-error)' }}>{error}。未取得观测不表示健康，也不表示数据丢失。</div>}
      <form onSubmit={locate} className="flex flex-wrap gap-2">
        <select aria-label="定位类型" className={inputClass} style={field} value={routeType} onChange={(e) => { setRouteType(e.target.value as 'actor' | 'store'); setRouteResult(null); }}><option value="actor">Actor 身份</option><option value="store">存储键</option></select>
        <input aria-label={routeType === 'actor' ? 'Actor kind' : 'namespace'} className={`${inputClass} flex-1`} style={field} placeholder={routeType === 'actor' ? 'kind' : 'namespace'} value={first} onChange={(e) => setFirst(e.target.value)} required />
        <input aria-label={routeType === 'actor' ? 'Actor name' : 'key'} className={`${inputClass} flex-1`} style={field} placeholder={routeType === 'actor' ? 'name' : 'key'} value={second} onChange={(e) => setSecond(e.target.value)} required />
        <Button type="submit" disabled={locating || !first || !second} icon={<LocateFixed className="size-3.5" />}>只读定位</Button>
      </form>
      {routeResult && <p className="break-all text-xs" style={{ color: 'var(--brand-gold)' }}>定位结果：分片 {routeResult.ID} · {routeResult.Group}。固定映射结果不创建 Actor、不读取业务值。</p>}
      <div className="space-y-2 text-xs"><Button onClick={() => void queryRetirement()}>只读检查本网关节点退出条件</Button><p style={{ color: 'var(--text-muted)' }}>汇总本机副本与虚拟 Actor 排空状态；检查不会排空或停止节点，也不授予后续关机权限。</p>{retirement && <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all">{retirement}</pre>}</div>
      <div className="flex flex-wrap gap-2">
        {directory?.shards.map((item) => <button type="button" key={item.ID} onClick={() => setSelected(item.ID)} className="rounded-lg border px-3 py-2 text-left text-xs" style={{ ...field, borderColor: selected === item.ID ? 'var(--brand-gold)' : 'var(--border-subtle)' }}>
          <strong>分片 {item.ID}</strong> <span className="ml-2" style={{ color: 'var(--text-muted)' }}>{item.Local ? '本地副本' : '本地未托管'}</span>
          <div className="mt-1" style={{ color: 'var(--text-muted)' }}>{item.PrimaryDataCenter || '跨地域多数派'} · 最少 {item.MinDataCenters || '不限'} 地域</div>
        </button>)}
        {directory?.shards.length === 0 && <p className="text-xs">当前集群未启用数据分片。上方控制组视图不代表业务分片。</p>}
      </div>
      {selected !== null && <>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="break-all" style={{ color: 'var(--text-muted)' }}>组 {descriptor?.Group} · 采样 {time(observed?.ObservedAt)}</span>
          <div className="flex gap-2"><Button disabled={loading || executing} onClick={() => void refresh()} icon={<RefreshCw className="size-3.5" />}>{loading ? '读取中' : '刷新本地观察'}</Button><Button disabled={checking} onClick={() => void checkQuorum()} icon={<ShieldCheck className="size-3.5" />}>{checking ? '检查中' : '检查当前多数派'}</Button></div>
        </div>
        <div className="rounded-md border p-3 text-xs" style={field}>
          <Badge tone={!check || check.State === 'unknown' ? 'gold' : check.State === 'available' ? 'up' : 'error'}>{!check ? '多数派尚未检查' : check.State === 'available' ? '本次一致性读取成功' : check.State === 'unavailable' ? '本次一致性操作不可用' : '本次结果未知'}</Badge>
          <p className="mt-2">{check ? `${time(check.CheckedAt)} · term ${check.Term} / index ${check.Index} · ${check.Error || '仅表示该次读取已完成，不授予后续写入权限'}` : '已知 Leader、Gossip 可达和本地样本都不能代替多数派确认；点击检查只读取所选分片。'}</p>
        </div>
        {observed && <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <Stat label="Leader / 任期" value={`${observed.Status.Leader || '未知'} / ${observed.Status.Term}`} />
            <Stat label="Commit / Applied" value={`${observed.Status.Commit} / ${observed.Status.Applied}`} />
            <Stat label="队列 / 在途读写" value={`${observed.QueuedOperations} / ${observed.PendingReads}+${observed.PendingExecutions}`} />
            <Stat label="稳定配置 / 阶段" value={`v${observed.Status.ConfigurationVersion} · ${observed.Status.Joint ? '联合变更' : '稳定'}`} />
          </div>
          {observed.Error && <p className="text-xs" style={{ color: 'var(--status-error)' }}>{observed.Error}</p>}
          <div className="grid gap-3 md:grid-cols-2"><Capacity label="共享存储" used={observed.Capacity.SharedBytes} limit={observed.Capacity.Limits.Bytes} entries={`${observed.Capacity.SharedEntries} / ${observed.Capacity.Limits.Entries} 条`} /><Stat label="协调及 Actor 状态用量" value={`${formatBytes(observed.Capacity.CoordinationBytes)} · ${observed.Capacity.CoordinationEntries} 条`} /></div>
          <div className="overflow-x-auto rounded-md border" style={{ borderColor: 'var(--border-subtle)' }}><table className="w-full text-left text-xs"><thead style={{ background: 'var(--bg-elevated)', color: 'var(--text-muted)' }}><tr>{['当前副本', '地域', '角色', '复制 Match', '状态'].map((title) => <th key={title} className="p-2 font-medium">{title}</th>)}</tr></thead><tbody>{observed.Replicas.map((replica) => <tr key={replica.ID} className="border-t" style={{ borderColor: 'var(--border-subtle)' }}><td className="p-2">#{replica.ID} · {replica.Address}</td><td className="p-2">{replica.DataCenter || '未声明'}</td><td className="p-2">{replica.Voter ? 'Voter' : replica.Learner ? 'Learner' : '未知'}{replica.OutgoingVoter ? ' / 退出投票组' : ''}</td><td className="p-2">{replica.MatchKnown ? replica.Match : '未观测'}</td><td className="p-2">{replica.Bootstrapping ? '引导中' : replica.SnapshotRequired ? '需要快照' : '本地复制观察'}</td></tr>)}</tbody></table></div>
          <div className="grid gap-2 lg:grid-cols-3"><Requests label="一致性读取" metrics={observed.Requests.Read} /><Requests label="写入" metrics={observed.Requests.Write} /><Requests label="执行复核" metrics={observed.Requests.Validate} /></div>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>容量、队列及复制进度是采样完成点的本地观察。请求统计属于本副本本次运行，耗时为已完成请求累计；无样本时不推断延迟，不提供 P99。各片共享物理 CPU、磁盘与网络。</p>
        </>}
        <div className="space-y-3 rounded-lg border p-3" style={field}>
          <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-xs">分片 {selected} 运维</strong><Badge tone={unknown ? 'error' : 'gold'}>{unknown ? '结果未知 · 禁止重发' : replacement ? phases[replacement.Phase] ?? '未知阶段' : '无替换意图'}</Badge></div>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>只发送到当前网关本地副本，不自动寻找 Leader。准备 → 按返回凭据启动目标 → 接纳 → 变更投票角色。替换提交后通过配置阶段观察完成情况。</p>
          {detail?.configurationError && <p className="text-xs" style={{ color: 'var(--status-error)' }}>配置未知：{detail.configurationError}</p>}
          {replacement && <p className="text-xs">旧节点 {replacement.OldID} → 新节点 {replacement.LearnerID} · 意图版本 {replacement.Revision}</p>}
          <div className="flex flex-wrap gap-2"><select aria-label="管理动作" value={action} onChange={(e) => { setAction(e.target.value as ShardAction); setConfirmed(false); setCancelReplacement(false); }} className={inputClass} style={field}><option value="prepare">准备新成员</option><option value="add">接纳为 Learner</option><option value="change">变更完整角色配置</option><option value="replace">声明成员替换</option></select>
            {action !== 'change' && !cancelReplacement && <input aria-label="目标节点编号" className={inputClass} style={field} placeholder="目标节点 ID" value={node} onChange={(e) => { setNode(e.target.value); setConfirmed(false); }} />}
            {action === 'prepare' && <input aria-label="目标广告地址" className={`${inputClass} flex-1`} style={field} placeholder="允许清单中的 host:port" value={address} onChange={(e) => { setAddress(e.target.value); setConfirmed(false); }} />}
            {action === 'prepare' && <input aria-label="目标地域" className={inputClass} style={field} placeholder="新节点地域，如 west" value={dataCenter} onChange={(e) => { setDataCenter(e.target.value); setConfirmed(false); }} />}
            {action === 'replace' && !cancelReplacement && <input aria-label="被替换节点编号" className={inputClass} style={field} placeholder="旧节点 ID" value={old} onChange={(e) => { setOld(e.target.value); setConfirmed(false); }} />}
            {action === 'change' && <><input aria-label="目标投票节点列表" className={`${inputClass} flex-1`} style={field} placeholder="Voters，如 1,2,3" value={voters} onChange={(e) => { setVoters(e.target.value); setConfirmed(false); }} /><input aria-label="目标非投票节点列表" className={`${inputClass} flex-1`} style={field} placeholder="Learners，如 4" value={learners} onChange={(e) => { setLearners(e.target.value); setConfirmed(false); }} /></>}
          </div>
          {action === 'replace' && replacement && <label className="flex gap-2 text-xs"><input type="checkbox" checked={cancelReplacement} onChange={(e) => { setCancelReplacement(e.target.checked); setConfirmed(false); }} />取消当前替换意图（版本 {replacement.Revision}，进入联合阶段后可能拒绝）</label>}
          <label className="flex items-start gap-2 text-xs"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} disabled={!writable || unknown} />确认在 {activeCluster.name} / 分片 {selected} 执行上述 {action}；当前配置 v{detail?.configuration.Stable?.Version ?? '未知'}，{action === 'replace' && cancelReplacement ? `取消替换意图 v${replacement?.Revision ?? '未知'}` : action === 'change' ? `目标投票 ${voters || '空'} / 非投票 ${learners || '空'}` : `目标节点 ${node || '未填写'}${address ? ` / ${address}` : ''}${old ? `，替换旧节点 ${old}` : ''}`}。不会自动重发。</label>
          <div className="flex flex-wrap gap-2"><Button variant="warning" disabled={!writable || !descriptor?.Local || !confirmed || executing || unknown || !detail || !!detail.configurationError} onClick={() => void execute()}>{executing ? '请求执行中' : '发送一次管理请求'}</Button><Button disabled={executing || loading} onClick={() => void queryProgress()}>只读查询配置与准备进度</Button></div>
          {action === 'replace' && <div className="space-y-2 text-xs"><Button disabled={!old || !node} onClick={() => void queryPlan()}>查看上述源节点到目标的迁移计划</Button><p style={{ color: 'var(--text-muted)' }}>计划列出下一步与阻塞原因，只读查询不声明替换、不启动目标、不接纳成员。</p>{plan && <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all">{plan}</pre>}</div>}
          {!directory?.auditConfigured && <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>网关未配置服务端持久化审计回调；浏览器操作记录不能代替服务端审计。</p>}
          {unknown && <div className="space-y-2 text-xs" style={{ color: 'var(--status-error)' }}><p>本次结果不确定。先查询节点准备和配置阶段核对，不自动解锁或重新执行；刷新、切片和重新打开页面均不会解除本会话的待核对标记。</p><Button disabled={!progressRead} onClick={() => { try { window.sessionStorage.removeItem(pendingKey); } catch { /* 当前组件解除标记。 */ } setUnknown(false); setConfirmed(false); }}>我已核对读取结果，结束此次未知请求跟踪</Button></div>}
          {result && <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-md border p-3 text-xs" style={field}>{result}</pre>}
        </div>
      </>}
    </>}
  </Panel>;
}

function Stat({ label, value }: { label: string; value: string }) { return <div className="rounded-md border p-3 text-xs" style={field}><div style={{ color: 'var(--text-muted)' }}>{label}</div><div className="mt-1 font-mono-tabular">{value}</div></div>; }
function Capacity({ label, used, limit, entries }: { label: string; used: number; limit: number; entries: string }) { return <div className="rounded-md border p-3 text-xs" style={field}><div>{label} · {formatBytes(used)} / {formatBytes(limit)} · {entries}</div><div className="mt-2 h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--bg-surface)' }}><div className="h-full" style={{ width: `${limit > 0 ? Math.min(100, used / limit * 100) : 0}%`, background: 'var(--brand-gold)' }} /></div></div>; }
function Requests({ label, metrics }: { label: string; metrics: ShardRequestMetrics }) {
  const reasons = [['冲突', metrics.Conflict], ['非 Leader', metrics.NotLeader], ['容量/额度', metrics.Capacity], ['超时', metrics.Timeout], ['未知', metrics.Unknown], ['无效', metrics.Invalid], ['不可用', metrics.Unavailable]] as const;
  return <div className="rounded-md border p-3 text-xs" style={field}><div className="flex items-center gap-1.5 font-medium"><Activity className="size-3.5" />{label}</div><p className="my-2">完成 {metrics.Completed} · 成功 {metrics.Succeeded}</p><p>均值 / 最大：{metrics.Completed ? `${(metrics.Duration / metrics.Completed / 1e6).toFixed(2)} / ${(metrics.MaxDuration / 1e6).toFixed(2)} ms` : '暂无样本'}</p><div className="mt-2 flex flex-wrap gap-x-3 gap-y-1" style={{ color: 'var(--text-muted)' }}>{reasons.map(([reason, count]) => <span key={reason}>{reason} {count}</span>)}</div></div>;
}
