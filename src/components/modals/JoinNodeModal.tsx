import { useState, type FormEvent } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { STANDARD_NODE_PROFILES } from '@/config/node-presets';
import { useConsole } from '@/store/console-store';

export function JoinNodeModal() {
  const { joinNodeOpen, setJoinNodeOpen, activeCluster, joinNode } = useConsole();
  const [name, setName] = useState('worker-east-04');
  const [address, setAddress] = useState('10.16.1.44:9100');
  const [dataCenter, setDataCenter] = useState('dc-east');
  const [version, setVersion] = useState('dev');
  const [isSeed, setIsSeed] = useState(false);
  const [hostsVirtualActors, setHostsVirtualActors] = useState(true);

  const applyProfile = (profileId: string) => {
    const profile = STANDARD_NODE_PROFILES.find((p) => p.id === profileId);
    if (!profile) return;
    const rand = Math.floor(20 + Math.random() * 70);
    setName(`${profile.defaults.name.replace(/-\d+$/, '')}-${rand}`);
    setAddress(`10.16.${1 + (rand % 4)}.${rand}:9100`);
    setDataCenter(profile.defaults.dataCenter);
    setVersion(profile.defaults.version);
    setIsSeed(profile.defaults.isSeed);
    setHostsVirtualActors(profile.defaults.hostsVirtualActors);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !address.trim() || !dataCenter.trim()) return;
    joinNode({
      name: name.trim(),
      address: address.trim(),
      dataCenter: dataCenter.trim(),
      version: version.trim() || 'dev',
      isSeed,
      hostsVirtualActors,
    });
    setJoinNodeOpen(false);
  };

  return (
    <Modal
      open={joinNodeOpen}
      onClose={() => setJoinNodeOpen(false)}
      title={`加入新节点到 ${activeCluster.displayName}`}
      subtitle="节点将向现有 Seed 发起 Remoting 握手并进入 JOINING → UP 生命周期"
      footer={
        <>
          <Button variant="ghost" onClick={() => setJoinNodeOpen(false)}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="join-node-form">
            发起加入
          </Button>
        </>
      }
    >
      <form id="join-node-form" onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div>
          <div className="mb-1.5 font-medium" style={{ color: 'var(--text-secondary)' }}>
            快速节点配置模板
          </div>
          <div className="grid grid-cols-2 gap-2">
            {STANDARD_NODE_PROFILES.map((profile) => (
              <button
                key={profile.id}
                type="button"
                onClick={() => applyProfile(profile.id)}
                className="flex flex-col items-start gap-1 rounded-md border p-2.5 text-left transition-colors hover:brightness-110"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {profile.label}
                </span>
                <Badge tone="gold">{profile.badge}</Badge>
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="node-name" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
              节点名称 *
            </label>
            <input
              id="node-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="font-mono-tabular h-8 w-full rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
          <div>
            <label htmlFor="node-dc" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
              机房标识 (DataCenter) *
            </label>
            <input
              id="node-dc"
              required
              value={dataCenter}
              onChange={(e) => setDataCenter(e.target.value)}
              className="font-mono-tabular h-8 w-full rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="node-addr" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
              Remoting 广告地址 *
            </label>
            <input
              id="node-addr"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="host:port"
              className="font-mono-tabular h-8 w-full rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
          <div>
            <label htmlFor="node-ver" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
              Vivid 版本
            </label>
            <input
              id="node-ver"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              className="font-mono-tabular h-8 w-full rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-4 pt-1">
          <label className="inline-flex cursor-pointer items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <input
              type="checkbox"
              checked={hostsVirtualActors}
              onChange={(e) => setHostsVirtualActors(e.target.checked)}
            />
            <span>注册 VirtualActorProvider（允许托管虚拟 Actor）</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <input
              type="checkbox"
              checked={isSeed}
              onChange={(e) => setIsSeed(e.target.checked)}
            />
            <span>标记为集群 Seed 发现入口</span>
          </label>
        </div>
      </form>
    </Modal>
  );
}
