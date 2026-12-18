import { deriveWsUrlFromHttp, type GatewayStreamFrame } from './protocol';
import type { FlowStreamStatus } from '@/types/console';

export type WsStreamStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface GatewayStreamCallbacks {
  onStatusChange: (status: WsStreamStatus, error?: string) => void;
  onFrame: (frame: GatewayStreamFrame) => void;
  onFlowStatusChange?: (status: FlowStreamStatus, lastFlowAt?: number) => void;
}

/**
 * Resilient WebSocket client for Vivid Admin Gateway WS /stream.
 * Supports Bearer token authentication, heartbeat pong responses, and
 * bounded connection/heartbeat waits and sampling-aware flow recovery.
 */
export class VividGatewayStreamClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private connectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private flowTimer: number | null = null;
  private samplingIntervalMs: number | null = null;
  private lastFlowAt: number | undefined;
  private attempt = 0;
  private closedByCaller = false;

  private readonly url: string;
  private readonly callbacks: GatewayStreamCallbacks;

  constructor(endpointOrWsUrl: string, authToken: string | undefined, callbacks: GatewayStreamCallbacks, verifiedEndpoint?: string) {
    const baseWs = endpointOrWsUrl.startsWith('ws')
      ? endpointOrWsUrl
      : deriveWsUrlFromHttp(endpointOrWsUrl);
    const verifiedWs = verifiedEndpoint ? deriveWsUrlFromHttp(verifiedEndpoint) : '';
    if (authToken && baseWs && baseWs !== verifiedWs) {
      this.url = '';
    } else if (authToken && baseWs) {
      const sep = baseWs.includes('?') ? '&' : '?';
      this.url = `${baseWs}${sep}token=${encodeURIComponent(authToken)}`;
    } else {
      this.url = baseWs;
    }
    this.callbacks = callbacks;
  }

  connect() {
    if (this.ws || this.reconnectTimer !== null) return;
    if (!this.url) {
      this.callbacks.onStatusChange('disconnected', '未配置有效的 WebSocket 地址');
      return;
    }
    this.closedByCaller = false;
    this.openSocket();
  }

  disconnect() {
    this.closedByCaller = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.releaseSocket();
  }

  private clearTimer(key: 'connectTimer' | 'heartbeatTimer' | 'flowTimer') {
    if (this[key] !== null) window.clearTimeout(this[key]);
    this[key] = null;
  }

  private releaseSocket() {
    this.clearTimer('connectTimer');
    this.clearTimer('heartbeatTimer');
    this.clearTimer('flowTimer');
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      try {
        socket.close(1000, 'console reconnect');
      } catch {
        // ignore close race
      }
    }
  }

  private isCurrent(socket: WebSocket) {
    return !this.closedByCaller && this.ws === socket;
  }

  private reportFlow(status: FlowStreamStatus) {
    this.callbacks.onFlowStatusChange?.(status, this.lastFlowAt);
  }

  private retry(socket: WebSocket, reason: string) {
    if (!this.isCurrent(socket)) return;
    this.releaseSocket();
    this.reportFlow(this.samplingIntervalMs === null && this.lastFlowAt === undefined ? 'waiting' : 'stale');
    this.callbacks.onStatusChange('reconnecting', reason);
    this.scheduleReconnect();
  }

  private watchHeartbeat(socket: WebSocket) {
    this.clearTimer('heartbeatTimer');
    // The server sends a keepalive every 25s, even with telemetry disabled.
    this.heartbeatTimer = window.setTimeout(() => {
      this.retry(socket, '实时连接长时间未收到消息，正在重连');
    }, 35_000);
  }

  private watchFlow(socket: WebSocket) {
    this.clearTimer('flowTimer');
    if (this.samplingIntervalMs === null) return;
    this.flowTimer = window.setTimeout(() => {
      this.retry(socket, '流量采样中断，正在重新连接观测网关');
    }, Math.max(5000, this.samplingIntervalMs * 3));
  }

  private openSocket() {
    if (this.closedByCaller) return;
    this.callbacks.onStatusChange(this.attempt === 0 ? 'connecting' : 'reconnecting');

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WebSocket URL 无效';
      this.callbacks.onStatusChange('disconnected', msg);
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;
    this.connectTimer = window.setTimeout(() => {
      this.retry(socket, '实时连接建立超时，正在重试');
    }, 8000);

    socket.onopen = () => {
      if (!this.isCurrent(socket)) return;
      this.clearTimer('connectTimer');
      this.attempt = 0;
      this.callbacks.onStatusChange('connected');
      this.reportFlow('waiting');
      this.watchHeartbeat(socket);
      this.watchFlow(socket);
    };

    socket.onmessage = (event) => {
      if (!this.isCurrent(socket)) return;
      try {
        const frame = JSON.parse(String(event.data)) as GatewayStreamFrame;
        if (!frame || !['ping', 'snapshot_patch', 'edge_flow', 'event', 'metrics', 'va_flight'].includes(frame.type)) return;
        this.watchHeartbeat(socket);
        if (frame.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }
        if (frame.type === 'snapshot_patch' && frame.telemetry) {
          const interval = frame.telemetry.enabled && Number.isFinite(frame.telemetry.intervalMs)
            && frame.telemetry.intervalMs >= 100 && frame.telemetry.intervalMs <= 60_000
            ? frame.telemetry.intervalMs : null;
          const changed = interval !== this.samplingIntervalMs;
          this.samplingIntervalMs = interval;
          if (changed) this.watchFlow(socket);
          if (!frame.telemetry.enabled) this.reportFlow('disabled');
        }
        // One-shot migration frames have no sampling window and cannot prove
        // that the periodic traffic collector is still progressing.
        if (frame.type === 'edge_flow' && Number.isFinite(frame.windowMs) && frame.windowMs > 0
          && ['observed', 'no_observed_traffic', 'unknown'].includes(frame.observation)) {
          this.lastFlowAt = Date.now();
          this.reportFlow(frame.observation);
          this.watchFlow(socket);
        }
        this.callbacks.onFrame(frame);
      } catch {
        // Ignore malformed frame safely
      }
    };

    socket.onerror = () => {
      this.retry(socket, 'WebSocket 连接失败，正在重试');
    };

    socket.onclose = (evt) => {
      const reason =
        evt.reason || (evt.code === 1006 ? 'WebSocket 连接中断，正在重试' : `连接关闭 (code ${evt.code})`);
      this.retry(socket, reason);
    };
  }

  private scheduleReconnect() {
    if (this.closedByCaller || this.reconnectTimer !== null) return;
    const delayMs = Math.min(15_000, 250 * Math.pow(2, this.attempt));
    this.attempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs);
  }
}
