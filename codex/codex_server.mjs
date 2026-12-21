import { contextLimits } from './context_limits.mjs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { readCodexSnapshot, codexPrefs, changeSpeedMode } from './codex_reader.mjs';
import { CODEX_ORIGIN, codexOrigin } from './codex_host.mjs';
import { startDeckInjector } from '../agy-capsule/agy_capsule/deck_injector.mjs';

const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
const portFile = process.env.CODEX_CDP_PORT_FILE || join(appData, 'Codex', 'web', 'Codex', 'DevToolsActivePort');
const basePrefs = codexPrefs();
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
  onSpeedMode: changeSpeedMode,
  composerOrigin: () => CODEX_ORIGIN,
  targetOrigin: codexOrigin,
  now: Date.now,
  onRendererState: state => {
    if (state === lastRendererState) return;
    lastRendererState = state;
    console.error('[codex-capsule] renderer ' + state);
  },
  onMounted: mounted => {
    if (mounted && !verified) console.error('[codex-capsule] composer mounted, toolbar geometry verified');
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
