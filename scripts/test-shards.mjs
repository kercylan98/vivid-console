/** 验证真实 HTTP 适配器的单次管理请求与未知结果，不需要启动服务或改写生产接口。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const source = await readFile(new URL('../src/services/gateway/live-adapter.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
let calls = [];
let responder;
const exports = {};
vm.runInNewContext(compiled, { exports, window: { setTimeout, clearTimeout }, AbortController, URLSearchParams, Error, TypeError,
  fetch: async (...args) => { calls.push(args); return responder(...args); },
});
const adapter = new exports.LiveVividGatewayAdapter();
const cluster = { gateway: { mode: 'live', accessMode: 'admin', endpointUrl: 'https://node.example/api/v1', authToken: 'private-test-token' } };
responder = async () => ({ ok: false, status: 503, json: async () => ({ outcome: 'unknown', error: 'unknown' }) });
await assert.rejects(adapter.shardAction(cluster, 2, 'change', { group: 'scope', expectedVersion: 7, voters: [4] }), /未知/);
assert.equal(calls.length, 1, '未知管理请求不能自动重发');
assert.equal(calls[0][0], 'https://node.example/api/v1/shards/2/change');
assert.equal(JSON.parse(calls[0][1].body).expectedVersion, 7);
calls = [];
responder = async () => { throw new TypeError('network disconnected after send'); };
await assert.rejects(adapter.shardAction(cluster, 2, 'add', { group: 'scope', nodeId: 4 }), /未知/);
assert.equal(calls.length, 1, '传输失败也不得重新发送写入');
calls = [];
responder = async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('upstream response lost'); } });
await assert.rejects(adapter.shardAction(cluster, 2, 'add', { group: 'scope', nodeId: 4 }), /未知/);
assert.equal(calls.length, 1, '代理错误不能当作已知未提交');
calls = [];
responder = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('response truncated'); } });
await assert.rejects(adapter.shardAction(cluster, 2, 'add', { group: 'scope', nodeId: 4 }), /未知/);
assert.equal(calls.length, 1, '成功状态但响应损坏仍不能重发');
calls = [];
await assert.rejects(adapter.shardAction({ gateway: { ...cluster.gateway, accessMode: 'readonly' } }, 2, 'add', {}), /只读/);
await assert.rejects(adapter.fetchShards({ gateway: { ...cluster.gateway, mode: 'simulation' } }), /真实网关/);
assert.equal(calls.length, 0);
responder = async () => ({ ok: true, json: async () => ({ check: { State: 'unavailable', CheckedAt: '2026-12-17T00:00:00Z', Error: 'no quorum' }, error: 'no quorum' }) });
const diagnostic = await adapter.checkShard(cluster, 2);
assert.equal(diagnostic.check.State, 'unavailable');
assert.equal(diagnostic.check.Error, 'no quorum');
assert.equal(calls.length, 1, 'Check只对指定片执行一次');
console.log('Shard adapter single-send, permissions and diagnosis checks passed.');

responder = async () => ({ok:true,json:async()=>({telemetry:{enabled:false,intervalMs:1600,deploymentWorkloadEnabled:false,trafficObservation:'unknown'},nodes:[],metricsHistory:[]})});
const snapshot = await adapter.fetchSnapshotByEndpoint('https://node.example/api/v1');
assert.equal(snapshot.telemetry.enabled,false,'disabled collector metadata survives adapter');
assert.equal(snapshot.telemetry.trafficObservation,'unknown','unknown edge attribution must not become observed');
assert.equal(snapshot.telemetry.deploymentWorkloadEnabled,false);
