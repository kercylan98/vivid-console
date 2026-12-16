import { ClusterStorePanel } from './ClusterStorePanel';
import { QuorumPanel } from './QuorumPanel';

export function CoordinationView() {
  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-4 overflow-y-auto p-4 xl:grid-cols-12 xl:overflow-hidden">
      <div className="min-h-0 xl:col-span-5 xl:flex xl:flex-col">
        <QuorumPanel />
      </div>
      <div className="min-h-0 xl:col-span-7 xl:flex xl:flex-col">
        <ClusterStorePanel />
      </div>
    </div>
  );
}
