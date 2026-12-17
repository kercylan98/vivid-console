import { deriveWsUrlFromHttp, type GatewayStreamFrame } from './protocol';

export type WsStreamStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface GatewayStreamCallbacks {
  onStatusChange: (status: WsStreamStatus, error?: string) => void;
  onFrame: (frame: GatewayStreamFrame) => void;
}

/**
 * Resilient WebSocket client for Vivid Admin Gateway WS /stream.
 * Supports Bearer token authentication, heartbeat pong responses, and
 * exponential backoff reconnection (1s -> 2s -> 4s -> 8s -> 15s max).
 */
export class VividGatewayStreamClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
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
    if (this.ws) {
      try {
        this.ws.close(1000, 'console switch');
      } catch {
        // ignore close race
      }
      this.ws = null;
    }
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

    socket.onopen = () => {
      this.attempt = 0;
      this.callbacks.onStatusChange('connected');
    };

    socket.onmessage = (event) => {
      try {
        const frame = JSON.parse(String(event.data)) as GatewayStreamFrame;
        if (frame.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          return;
        }
        this.callbacks.onFrame(frame);
      } catch {
        // Ignore malformed frame safely
      }
    };

    socket.onerror = () => {
      // Browser fires onclose immediately after onerror; handle state transition there
    };

    socket.onclose = (evt) => {
      if (this.closedByCaller) return;
      const reason =
        evt.reason || (evt.code === 1006 ? 'WebSocket 连接中断，正在重试' : `连接关闭 (code ${evt.code})`);
      this.callbacks.onStatusChange('reconnecting', reason);
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect() {
    if (this.closedByCaller) return;
    const delayMs = Math.min(15_000, 1000 * Math.pow(2, this.attempt));
    this.attempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs);
  }
}
