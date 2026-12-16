import { AppShell } from '@/components/layout/AppShell';
import { AddClusterModal } from '@/components/modals/AddClusterModal';
import { JoinNodeModal } from '@/components/modals/JoinNodeModal';
import { LoginModal } from '@/components/modals/LoginModal';
import { CoordinationView } from '@/features/coordination/CoordinationView';
import { FleetView } from '@/features/fleet/FleetView';
import { MetricsView } from '@/features/metrics/MetricsView';
import { NodesView } from '@/features/nodes/NodesView';
import { TopologyView } from '@/features/topology/TopologyView';
import { UsersView } from '@/features/users/UsersView';
import { VirtualActorsView } from '@/features/virtual-actors/VirtualActorsView';
import { AuthProvider } from '@/store/auth-store';
import { ConsoleProvider, useConsole } from '@/store/console-store';

function ActiveConsoleView() {
  const { activeView } = useConsole();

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
        <JoinNodeModal />
        <LoginModal />
      </ConsoleProvider>
    </AuthProvider>
  );
}

export default App;
