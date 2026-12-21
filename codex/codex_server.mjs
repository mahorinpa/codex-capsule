import { contextLimits } from './context_limits.mjs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { readCodexSnapshot, codexPrefs, changeSpeedMode } from './codex_reader.mjs';
import { CODEX_ORIGIN, codexOrigin } from './codex_host.mjs';
import { startDeckInjector } from '../agy-capsule/agy_capsule/deck_injector.mjs';

import { readFileSync, unlinkSync } from 'node:fs';
const flag = new URL('../first-run.lang', import.meta.url);
let notice = '';
try {
  const lang = readFileSync(flag,'utf8').trim();
  notice = lang === 'zh-CN' ? 'Codex Capsule 已内嵌到输入框' :
    lang === 'zh-TW' ? 'Codex Capsule 已嵌入輸入框' : 'Codex Capsule is ready in the composer';
} catch {}
const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
const portFile = process.env.CODEX_CDP_PORT_FILE || join(appData, 'Codex', 'web', 'Codex', 'DevToolsActivePort');
const basePrefs = codexPrefs();
import {updater} from './updater.mjs';
const updates=updater();
async function updateAction(action) {
  const before=updates.read().sig;
  await updates.action(action);
  if (before!==updates.read().sig) await injector.tick();
}
const autoCheck=()=>void updateAction({type:'auto'}).catch(e=>console.error('[updates]',e.message));
// Poll local deadlines only. Sleeping laptops resume on the next tick.
setTimeout(autoCheck,15000).unref();
setInterval(autoCheck,30000).unref();
const attachedAt = Date.now();
let stopped = false;

async function inspectCodex(conversationId, _exact, subagent, _estimate, tier) {
  if (subagent) return null;
  const snapshot = conversationId ? await readCodexSnapshot(conversationId, tier) : null;
  if (!snapshot) return {
    attachedAt, prefs: basePrefs, contextPending: !!conversationId, contextTokens: 0, maxContextTokens: 0, cachedIn: 0, uncachedIn: 0,
    totalOutputTokens: 0, totalThinkingTokens: 0, quotaGroups: [], hideQuota: true,
    requestTimingAvailable: false, requestError: { kind: 'none' }, conversationUsage: null,
  };
  return { ...snapshot, contextLimits: await contextLimits(snapshot.model), attachedAt };
}

let lastStatus;
let lastRendererState;
let verified = false;
const injector = startDeckInjector(inspectCodex, {
  portFile,
  get mountNotice() { return notice; },
  onNoticeShown() {
    notice = '';
    try { unlinkSync(flag); } catch {}
  },
  onSpeedMode: changeSpeedMode,
  readUpdateState: updates.read,
  onUpdateAction: action=>void updateAction(action).catch(e=>console.error('[updates]',e.message)),
  composerOrigin: () => CODEX_ORIGIN,
  targetOrigin: codexOrigin,
  now: Date.now,
  onRendererState: state => {
    if (state === lastRendererState) return;
    lastRendererState = state;
    console.error('[codex-capsule] renderer ' + state);
  },
  onMounted: mounted => {
    if (mounted && !verified) console.error('[codex-capsule] composer mounted, toolbar geometry verified run=' + (process.env.CAPSULE_RUN_ID || 'manual'));
    if (mounted) lastStatus = 'mounted';
    verified = mounted;
  },
  onStatus: status => {
    if (status === lastStatus || (lastStatus === 'mounted' && status === 'ok')) return;
    lastStatus = status;
    console.error('[codex-capsule] CDP ' + status);
  },
});

console.error('[codex-capsule] started');
console.error('[codex-capsule] CDP port file: ' + portFile);
await injector.tick();
const stop = async () => {
  if (stopped) return;
  stopped = true;
  await injector.stop?.();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
