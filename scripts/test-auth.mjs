import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

const protocolSource = await readFile(new URL('../src/services/gateway/protocol.ts', import.meta.url), 'utf8');
const compile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const protocol = {};
const browser = { location: { protocol: 'https:', host: 'console.example', origin: 'https://console.example' }, setTimeout, clearTimeout };
vm.runInNewContext(compile(protocolSource), {exports: protocol, window: browser, URL});
const streamSource = await readFile(new URL('../src/services/gateway/ws-stream.ts', import.meta.url), 'utf8');
const stream = {};
const urls = [];
vm.runInNewContext(compile(streamSource), {exports: stream, require: () => protocol, window: browser,
  WebSocket: class { constructor(url) {urls.push(url);} }, console});
const callbacks = {onStatusChange() {}, onFrame() {}};
const endpoint = 'https://node.example/api/v1';
const verifiedUrl = protocol.deriveWsUrlFromHttp(endpoint);
new stream.VividGatewayStreamClient(verifiedUrl, 'secret', callbacks, endpoint).connect();
assert.equal(urls.length, 1);
assert.equal(new URL(urls[0]).searchParams.get('token'), 'secret');
new stream.VividGatewayStreamClient('wss://foreign.example/stream', 'secret', callbacks, endpoint).connect();
new stream.VividGatewayStreamClient('wss://node.example/other/api/v1/stream', 'secret', callbacks, endpoint).connect();
assert.equal(urls.length, 1, 'verified HTTP credentials must not leak to a custom stream endpoint');
new stream.VividGatewayStreamClient('wss://public.example/api/v1/stream', undefined, callbacks).connect();
assert.equal(urls.length, 2, 'public streams need no credential binding');
assert.equal(new URL(urls[1]).searchParams.has('token'), false);
console.log('Verified-endpoint WebSocket credential isolation checks passed.');
