import { loadI18n } from './load-i18n.mjs';
const i18n = loadI18n();
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const compile = source => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const source = await readFile(new URL('../src/services/gateway/ws-stream.ts', import.meta.url), 'utf8');

function clock() {
  let now = 1000, next = 0;
  const timers = new Map();
  return {
    timers, now: () => now,
    setTimeout(fn, delay) { const id = ++next; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]); now = due[1].at; due[1].fn();
      }
      now = end;
    },
  };
}

function harness() {
  const time = clock(), sockets = [], statuses = [], flows = [], frames = [];
  class Socket {
    sent = []; closed = false;
    constructor() { sockets.push(this); }
    close() { this.closed = true; }
    send(data) { this.sent.push(JSON.parse(data)); }
    open() { this.onopen?.(); }
    frame(frame) { this.onmessage?.({ data: JSON.stringify(frame) }); }
  }
  const exports = {};
  vm.runInNewContext(compile(source), {
    exports, require: () => ({ deriveWsUrlFromHttp: () => 'wss://gateway.example/stream' }),
    window: time, WebSocket: Socket, Date: { now: time.now },
  });
  const client = new exports.VividGatewayStreamClient('/api/v1', undefined, {
    onStatusChange: (status, error) => statuses.push({ status, error }),
    onFrame: frame => frames.push(frame),
    onFlowStatusChange: (status, at) => flows.push({ status, at }),
  });
  client.connect();
  return { time, sockets, statuses, flows, frames, client };
}

const sampling = (enabled = true, intervalMs = 1600) => ({
  type: 'snapshot_patch', revision: 1, telemetry: { enabled, intervalMs },
});
const flow = (observation = 'observed', windowMs = 1600) => ({
  type: 'edge_flow', observation, windowMs, flows: [],
});

{
  const h = harness(), socket = h.sockets[0];
  h.client.connect();
  assert.equal(h.sockets.length, 1, 'connect is idempotent');
  socket.open(); socket.frame(sampling()); socket.frame(flow());
  for (let i = 0; i < 20; i++) { h.time.advance(1600); socket.frame(flow()); }
  assert.equal(h.sockets.length, 1, 'normal sampling never reconnects');
  assert.equal(h.flows.at(-1).status, 'observed');
  socket.frame(flow('no_observed_traffic'));
  assert.equal(h.flows.at(-1).status, 'no_observed_traffic', 'empty observation is a valid live sample');
  socket.frame(flow('unknown'));
  assert.equal(h.flows.at(-1).status, 'unknown', 'unknown is not zero traffic');
  h.client.disconnect();
  assert.equal(h.time.timers.size, 0, 'disconnect reclaims all timers');
}
{
  const h = harness(), socket = h.sockets[0];
  socket.open(); socket.frame(sampling()); socket.frame(flow());
  const oldMessage = socket.onmessage, oldClose = socket.onclose, oldOpen = socket.onopen;
  h.time.advance(4999);
  assert.equal(h.statuses.at(-1).status, 'connected');
  h.time.advance(1);
  assert.equal(socket.closed, true, 'half-open socket is replaced without waiting for onclose');
  assert.equal(h.flows.at(-1).status, 'stale');
  assert.equal(h.statuses.at(-1).status, 'reconnecting');
  h.time.advance(250);
  assert.equal(h.sockets.length, 2);
  const before = h.frames.length, statusCount = h.statuses.length;
  oldMessage({ data: JSON.stringify(flow()) }); oldClose({ code: 1006 }); oldOpen();
  assert.equal(h.frames.length, before, 'retired socket cannot deliver frames into a new session');
  assert.equal(h.statuses.length, statusCount, 'retired callbacks cannot overwrite current status');
  h.sockets[1].open(); h.sockets[1].frame(sampling()); h.sockets[1].frame(flow());
  assert.equal(h.flows.at(-1).status, 'observed', 'reconnection restores real sample status');
  h.client.disconnect(); h.time.advance(100_000);
  assert.equal(h.sockets.length, 2, 'manual disconnect never reconnects');
}
{
  const h = harness(), socket = h.sockets[0];
  socket.open(); socket.frame(sampling()); socket.frame(flow());
  for (let i = 0; i < 4; i++) {
    h.time.advance(1000);
    socket.frame(sampling()); socket.frame({ type: 'event', event: {} });
    socket.frame({ type: 'ping' });
    socket.frame({ type: 'edge_flow', observation: 'observed', flows: [{ oneShot: true, kind: 'migration' }] });
  }
  assert.equal(socket.sent.length, 4, 'JSON keepalive still receives pong');
  h.time.advance(1000);
  assert.equal(h.flows.at(-1).status, 'stale', 'events, pings, snapshots and migrations cannot conceal a stalled collector');
  h.client.disconnect();
}
{
  const h = harness(), socket = h.sockets[0];
  socket.open(); socket.frame(sampling(false));
  for (let i = 0; i < 6; i++) { h.time.advance(25_000); socket.frame({ type: 'ping' }); }
  assert.equal(h.sockets.length, 1, 'disabled telemetry follows the 25s heartbeat contract');
  assert.equal(h.flows.at(-1).status, 'disabled');
  h.client.disconnect();
}
{
  const h = harness(), socket = h.sockets[0];
  socket.open(); socket.frame(sampling(true, 60_000)); socket.frame(flow('observed', 60_000));
  for (let i = 0; i < 8; i++) { h.time.advance(20_000); socket.frame({ type: 'ping' }); }
  h.time.advance(19_999);
  assert.equal(h.statuses.at(-1).status, 'connected', 'slow sampling is not mistaken for a stall');
  h.time.advance(1);
  assert.equal(h.flows.at(-1).status, 'stale', 'slow sampling still has a bounded freshness deadline');
  h.client.disconnect();
}
{
  const h = harness(), socket = h.sockets[0];
  socket.open();
  h.time.advance(34_999);
  socket.onmessage({ data: '{invalid JSON' });
  h.time.advance(1);
  assert.equal(h.statuses.at(-1).status, 'reconnecting', 'malformed messages cannot keep a dead connection alive');
  h.client.disconnect();
}
{
  const h = harness();
  h.time.advance(8000);
  assert.equal(h.statuses.at(-1).status, 'reconnecting', 'connection setup is bounded');
  h.time.advance(250);
  h.sockets[1].onerror();
  h.time.advance(499);
  assert.equal(h.sockets.length, 2);
  h.time.advance(1);
  assert.equal(h.sockets.length, 3, 'repeated setup failures back off');
  h.client.disconnect();
}
{
  const h = harness(), socket = h.sockets[0];
  socket.open(); socket.frame(sampling()); socket.frame(flow());
  socket.onclose({ code: 1006, reason: '' });
  assert.equal(h.statuses.at(-1).status, 'reconnecting', 'gateway termination is reported immediately');
  h.time.advance(250);
  assert.equal(h.sockets.length, 2, 'gateway termination triggers a quick retry');
  h.client.disconnect();
}

const descriptions = {};
vm.runInNewContext(compile(await readFile(new URL('../src/utils/stream.ts', import.meta.url), 'utf8')), { exports: descriptions, require: i18n });
assert.equal(descriptions.streamObservation({ status: 'connected', flowStatus: 'unknown' }).healthy, false);
assert.equal(descriptions.streamObservation({ status: 'connected', flowStatus: 'no_observed_traffic' }).healthy, true);
assert.equal(descriptions.streamObservation({ status: 'reconnecting', flowStatus: 'observed' }).healthy, false);
assert.match(descriptions.streamObservation({ status: 'connected', flowStatus: 'stale' }).detail, /does not mean the cluster has no messages/);

// Exercise the actual provider effect with HTTP/WS results arriving out of order.
const storeSource = await readFile(new URL('../src/store/console-store.tsx', import.meta.url), 'utf8');
const states = [], effects = [], requests = [];
let tick, streamCallbacks, stateIndex = 0, currentTime = 1000;
const seed = { id: 'live', name: 'live', nodes: [], gateway: { mode: 'live', endpointUrl: '/api/v1', status: 'connecting', pollIntervalMs: 5000 } };
seed.events = [{ id: 'transport-replayed', summary: 'baseline event' }];
const noop = () => {};
const dependencies = {
  react: {
    createContext: () => ({ Provider: noop }), useCallback: fn => fn, useContext: noop,
    useMemo: fn => fn(), useRef: value => ({ current: value }), useEffect: fn => effects.push(fn),
    useState: initial => {
      const index = stateIndex++;
      states[index] = typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    },
  },
  'react/jsx-runtime': { jsx: noop },
  '@/services/gateway/live-adapter': {
    liveGatewayAdapter: { fetchSnapshotByEndpoint: () => new Promise((resolve, reject) => requests.push({ resolve, reject })) },
  },
  '@/services/gateway/live-presets': { createLivePresetClusters: () => [seed], hasConfiguredLiveClusters: () => true, getConfiguredLiveClusterIds: () => ['live'] },
  '@/services/gateway/protocol': { deriveWsUrlFromHttp: () => 'wss://gateway.example/stream' },
  '@/services/gateway/storage': { loadSavedActiveClusterId: noop, loadSavedClusterBookmarks: () => [], loadSavedTheme: () => 'dark' },
  '@/services/gateway/ws-stream': {
    VividGatewayStreamClient: class {
      constructor(_url, _token, callbacks) { streamCallbacks = callbacks; }
      connect() { streamCallbacks.onStatusChange('connecting'); }
      disconnect() {}
    },
  },
  './auth-store': { useAuth: () => ({ can: () => false }) },
};
const store = {};
vm.runInNewContext(compile(storeSource), {
  exports: store, require: id => { assert.ok(dependencies[id], 'unknown dependency: ' + id); return dependencies[id]; },
  window: { setInterval: fn => { tick = fn; return 1; }, clearInterval: noop },
  Date: { now: () => currentTime },
});
store.ConsoleProvider({ children: null });
const cleanup = effects.find(fn => fn.toString().includes('baselineInFlight'))();
const cluster = () => states[0][0];
const flush = () => new Promise(resolve => setImmediate(resolve));
tick();
assert.equal(requests.length, 1, 'HTTP baselines cannot overlap');
requests[0].resolve({ nodes: [{ id: 'http' }] }); await flush();
assert.equal(cluster().gateway.status, 'connecting', 'HTTP success cannot claim WS connectivity');
streamCallbacks.onStatusChange('reconnecting', 'gateway restart');
currentTime += 5000; tick();
requests[1].resolve({ nodes: [{ id: 'fallback' }] }); await flush();
assert.equal(cluster().gateway.status, 'reconnecting', 'HTTP fallback cannot hide a broken stream');
assert.equal(cluster().gateway.lastError, 'gateway restart');
currentTime += 5000; tick();
streamCallbacks.onStatusChange('connected');
streamCallbacks.onFrame({ type: 'snapshot_patch', revision: 2, localNodeId: 'new-gateway', nodes: [{ id: 'new' }] });
requests[2].resolve({ localNodeId: 'old-gateway', nodes: [{ id: 'old' }] }); await flush();
assert.equal(cluster().nodes[0].id, 'new', 'late HTTP cannot overwrite a newer streamed snapshot');
assert.equal(cluster().localNodeId, 'new-gateway');
streamCallbacks.onFrame({ type: 'event', event: { id: 'transport-replayed', summary: 'streamed event' } });
streamCallbacks.onFrame({ type: 'event', event: { id: 'transport-replayed', summary: 'replayed event' } });
assert.equal(cluster().events.length, 1, 'HTTP baseline and stream replay must not create duplicate React row keys');
assert.equal(cluster().events[0].summary, 'replayed event', 'the latest event payload replaces the baseline');
tick();
assert.equal(requests.length, 3, 'fresh streamed snapshots avoid redundant cross-gateway polling');
currentTime += 6000; tick();
requests[3].reject(new Error('HTTP unavailable')); await flush();
assert.equal(cluster().gateway.status, 'connected', 'HTTP failure cannot disconnect a healthy WS');
streamCallbacks.onFlowStatusChange('stale', currentTime - 5000);
assert.equal(cluster().gateway.flowStatus, 'stale');
cleanup();
const finalState = states[0];
streamCallbacks.onStatusChange('connected'); streamCallbacks.onFrame({ type: 'snapshot_patch', revision: 99, nodes: [] });
assert.equal(states[0], finalState, 'callbacks after cluster switch cannot modify the new view');

// A response body that never finishes must not leave fallback polling stuck.
const adapterTime = clock(), adapter = {};
let stalledEndpoint = '/snapshot';
vm.runInNewContext(compile(await readFile(new URL('../src/services/gateway/live-adapter.ts', import.meta.url), 'utf8')), {
  exports: adapter, window: adapterTime, AbortController, URLSearchParams,
  fetch: async (url, options) => ({
    ok: true,
    json: () => url.endsWith(stalledEndpoint)
      ? new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
      : Promise.resolve({ localNodeId: 'n' }),
  }),
});
const stalledBody = new adapter.LiveVividGatewayAdapter().fetchSnapshotByEndpoint('/api/v1');
const rejectedBody = assert.rejects(stalledBody, /aborted/);
await flush(); adapterTime.advance(5000); await rejectedBody;
assert.equal(adapterTime.timers.size, 0, 'snapshot deadlines include response parsing and reclaim timers');
stalledEndpoint = '/health';
const stalledHealth = new adapter.LiveVividGatewayAdapter().fetchSnapshotByEndpoint('/api/v1');
await flush(); adapterTime.advance(5000);
assert.equal((await stalledHealth).localNodeId, 'n', 'a stalled optional health body cannot block a valid snapshot');
assert.equal(adapterTime.timers.size, 0, 'health-body deadlines also reclaim timers');
console.log('Stream recovery, stale collector detection, heartbeat budgets, callback isolation, HTTP/WS ordering and snapshot deadline checks passed.');
