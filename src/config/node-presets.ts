import type { NewNodeInput } from '@/types/console';

export interface NodeProfileTemplate {
  id: string;
  label: string;
  badge: string;
  defaults: NewNodeInput;
}

/**
 * Standard Vivid cluster node deployment templates for quick provisioning / simulation.
 */
export const STANDARD_NODE_PROFILES: NodeProfileTemplate[] = [
  {
    id: 'worker-east',
    label: '标准业务 Worker',
    badge: 'VirtualActor 托管',
    defaults: {
      name: 'worker-east-03',
      address: '10.16.1.33:9100',
      dataCenter: 'dc-east',
      version: 'dev',
      isSeed: false,
      hostsVirtualActors: true,
    },
  },
  {
    id: 'worker-west',
    label: '跨机房业务 Worker',
    badge: '多机房容灾',
    defaults: {
      name: 'worker-west-02',
      address: '10.16.2.24:9100',
      dataCenter: 'dc-west',
      version: 'dev',
      isSeed: false,
      hostsVirtualActors: true,
    },
  },
  {
    id: 'worker-edge',
    label: '扩展机房节点',
    badge: '新 DataCenter',
    defaults: {
      name: 'worker-south-01',
      address: '10.16.3.18:9100',
      dataCenter: 'dc-south',
      version: 'dev',
      isSeed: false,
      hostsVirtualActors: true,
    },
  },
  {
    id: 'gateway-client',
    label: '纯路由接入节点',
    badge: '仅路由无托管',
    defaults: {
      name: 'gateway-proxy-01',
      address: '10.16.1.51:9100',
      dataCenter: 'dc-east',
      version: 'dev',
      isSeed: false,
      hostsVirtualActors: false,
    },
  },
];
