import assert from 'node:assert/strict';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { codexPrefs, readCodexSnapshot } from './codex_reader.mjs';

const root = join(tmpdir(), 'codex-capsule-reader-' + Math.random().toString(16).slice(2));
const original = process.env.CODEX_HOME;
process.env.CODEX_HOME = root;
const datePath = join(root, 'sessions', '2026', '12', '14');
await mkdir(datePath, { recursive: true });
const file = join(datePath, 'rollout-2026-12-14T01-00-00-00000000-1111-4222-a333-000000000001.jsonl');
const row = (timestamp, info, rate_limits) => JSON.stringify({ timestamp, type: 'event_msg', payload: { type: 'token_count', info, rate_limits } });
await writeFile(file, [
  JSON.stringify({ timestamp: '2026-12-14T01:00:00Z', payload: { type: 'session_meta', id: '00000000-1111-4222-a333-000000000001' } }),
  JSON.stringify({ timestamp: '2026-12-14T01:00:01Z', payload: { type: 'turn_context', model: 'gpt-5.2-codex' } }),
  row('2026-12-14T01:00:02Z', { total_token_usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 100, reasoning_output_tokens: 20 }, last_token_usage: { input_tokens: 500, cached_input_tokens: 400, output_tokens: 50 }, model_context_window: 10000 }, { primary: { used_percent: 25, window_minutes: 300, resets_at: 1765674000 }, secondary: { used_percent: 60, window_minutes: 10080, resets_at: 1766278800 } }),
  row('2026-12-14T01:00:04Z', { total_token_usage: { input_tokens: 2000, cached_input_tokens: 1700, output_tokens: 300, reasoning_output_tokens: 80 }, last_token_usage: { input_tokens: 700, cached_input_tokens: 600, output_tokens: 100 }, model_context_window: 10000 }, { primary: { used_percent: 30, window_minutes: 10080, resets_at: 1765674000 } }),
].join('\n'));
const data = await readCodexSnapshot('00000000-1111-4222-a333-000000000001');
assert.equal(await readCodexSnapshot('00000000-0000-0000-0000-000000000000'), null);
assert.equal(data.conversationId, '00000000-1111-4222-a333-000000000001');
assert.equal(data.model, 'gpt-5.2-codex');
assert.equal(data.contextTokens, 700);
assert.equal(data.maxContextTokens, 10000);
assert.equal(data.cachedIn, 600);
assert.equal(data.uncachedIn, 100);
assert.equal(data.quotaGroups[0].buckets.length, 1);
assert.equal(data.quotaGroups[0].buckets[0].window, 'weekly');
assert.equal(data.requestTimingAvailable, false);
assert.equal(data.conversationUsage.requests, 2);
assert.equal(data.conversationUsage.cacheRead, 1700);
assert.equal(codexPrefs().cacheWarnMin, 25);
assert.equal(codexPrefs().cacheColdMin, 30);
console.log('PASS codex reader fixture');
await rm(root, { recursive: true, force: true });
if (original === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = original;

