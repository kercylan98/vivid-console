import { ClusterStorePanel } from './ClusterStorePanel';
import { QuorumPanel } from './QuorumPanel';
import { ShardsPanel } from './ShardsPanel';

export function CoordinationView() {
  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-4 overflow-y-auto p-4 xl:grid-cols-12">
      <div className="xl:col-span-12"><ShardsPanel /></div>
      <div className="min-h-0 xl:col-span-5 xl:flex xl:flex-col">
        <QuorumPanel />
      </div>
      <div className="min-h-0 xl:col-span-7 xl:flex xl:flex-col">
        <ClusterStorePanel />
      </div>
    </div>
  );
}
