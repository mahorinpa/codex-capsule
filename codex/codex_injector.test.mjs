import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startDeckInjector } from '../agy-capsule/agy_capsule/deck_injector.mjs';

const root = await mkdtemp(join(tmpdir(), 'codex-capsule-cdp-'));
const portFile = join(root, 'DevToolsActivePort');
await writeFile(portFile, '37654\n');
const originals = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket };
let installed = false;
let pushes = 0;
class FakeSocket {
  constructor(url) { this.readyState = 0; queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  send(raw) {
    const message = JSON.parse(raw);
    let value;
    if (message.method === 'Page.getFrameTree') {
      this.onmessage?.({ data: JSON.stringify({ id: message.id, result: { frameTree: { frame: { id: 'frame' } } } }) }); return;
    }
    if (message.method === 'Runtime.enable') {
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ method: 'Runtime.executionContextCreated', params: { context: { origin: 'https://127.0.0.1:37654', uniqueId: 'doc', auxData: { isDefault: true, frameId: 'frame' } } } }) }));
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ id: message.id, result: {} }) })); return;
    }
    if (message.method === 'Runtime.evaluate') {
      const expression = message.params.expression;
      if (expression.includes('function installRuntime')) { installed = true; value = true; }
      else if (expression.includes('.readState(')) value = { owner: 1, hash: 'fixture', path: '/', hasFooter: true, loadedMain: true, conversationId: '' };
      else if (expression.includes('.apply(')) { pushes++; value = true; }
      else if (expression === 'location.pathname') value = '/';
      else value = true;
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ id: message.id, result: { result: { value } } }) })); return;
    }
    queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ id: message.id, result: {} }) }));
  }
  close() { this.readyState = 3; this.onclose?.(); }
}
globalThis.WebSocket = FakeSocket;
globalThis.fetch = async url => url.endsWith('/json/list')
  ? { ok: true, json: async () => [{ id: 'page', type: 'page', url: 'https://127.0.0.1:37654/', webSocketDebuggerUrl: 'ws://127.0.0.1:37654/devtools/page/page' }] }
  : { ok: true, json: async () => ({}) };
const injector = startDeckInjector(async () => ({
  prefs: { language: 'zh-CN', showQuotaCapsule: true, showContext: true, showSpeed: true, showCacheHit: true, modelEffortPicker: false },
  contextTokens: 200, maxContextTokens: 1000, cachedIn: 100, uncachedIn: 100, totalOutputTokens: 20, totalThinkingTokens: 4,
  quotaGroups: [], hideQuota: true, requestTimingAvailable: true, requestError: { kind: 'none' }, conversationUsage: null,
}), { portFile, instanceTs: 1, composerOrigin: async () => ['https://127.0.0.1:37654'] });
await injector.tick();
assert.equal(installed, true);
assert.equal(pushes, 1);
assert.equal(injector.status(), 'ok');
await injector.stop();
globalThis.fetch = originals.fetch;
globalThis.WebSocket = originals.WebSocket;
await rm(root, { recursive: true, force: true });
console.log('PASS codex CDP injector transport fixture');
