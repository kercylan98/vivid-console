import { AppShell } from '@/components/layout/AppShell';
import { AddClusterModal } from '@/components/modals/AddClusterModal';
import { LoginModal } from '@/components/modals/LoginModal';
import { CoordinationView } from '@/features/coordination/CoordinationView';
import { FleetView } from '@/features/fleet/FleetView';
import { MetricsView } from '@/features/metrics/MetricsView';
import { NodesView } from '@/features/nodes/NodesView';
import { TopologyView } from '@/features/topology/TopologyView';
import { UsersView } from '@/features/users/UsersView';
import { VirtualActorsView } from '@/features/virtual-actors/VirtualActorsView';
import { AuthProvider, useAuth } from '@/store/auth-store';
import { ConsoleProvider, useConsole } from '@/store/console-store';

function ActiveConsoleView() {
  const { activeView, activeCluster } = useConsole();
  const { setLoginModalOpen } = useAuth();
  if (activeCluster.gateway.authenticationRequired && activeView !== 'fleet') {
    return <div className="m-auto max-w-lg space-y-4 p-6 text-sm" style={{color:'var(--text-primary)'}}>
      <h1 className="text-lg font-semibold">此集群需要登录</h1>
      <p>请向当前 Admin Gateway 验证访问凭据。服务端会校验身份、角色和集群权限范围。</p>
      <button className="rounded border px-4 py-2" onClick={()=>setLoginModalOpen(true)}>登录网关</button>
    </div>;
  }

  switch (activeView) {
    case 'topology':
      return <TopologyView />;
    case 'fleet':
      return <FleetView />;
    case 'nodes':
      return <NodesView />;
    case 'virtual-actors':
      return <VirtualActorsView />;
    case 'coordination':
      return <CoordinationView />;
    case 'metrics':
      return <MetricsView />;
    case 'users':
      return <UsersView />;
  }
}

export function App() {
  return (
    <AuthProvider>
      <ConsoleProvider>
        <AppShell>
          <ActiveConsoleView />
        </AppShell>
        <AddClusterModal />
        <LoginModal />
      </ConsoleProvider>
    </AuthProvider>
  );
}

export default App;
