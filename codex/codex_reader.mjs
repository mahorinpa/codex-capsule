import { readdir, open, stat } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import { createHmac, randomBytes } from 'node:crypto';
import { statSync, copyFileSync, constants, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { quotaGroups } from './codex_limits.mjs';

export const sessionsRootFor = () => join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions');
export const sessionsRoot = sessionsRootFor();
const idPattern = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;
const sessions = new Map();
const pending = new Map();
let globalBaselinePath;
function speedStorePath() {
  const home = process.env.CODEX_HOME;
  const base = home && home !== join(homedir(), '.codex') ? home :
    (process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'));
  return join(base, 'CodexCapsule', 'speed-baselines.json');
}
let globalBaselineStore;
let dirty = false;
let revision = 0;
const runningSince = Date.now();
const blocked = new WeakSet();
let accountCache;
// Only the account identifier is used. Never retain auth data in a snapshot.
function localAccount(store) {
  const path=join(process.env.CODEX_HOME || join(homedir(),'.codex'),'auth.json');
  try {
    const info=statSync(path);
    const marker=[path,info.ino,info.mtimeMs,info.ctimeMs,info.size].join('|');
    if(accountCache?.marker===marker && accountCache.store===store)return accountCache;
    const id=JSON.parse(readFileSync(path,'utf8')).tokens?.account_id;
    if(typeof id!=='string'||!id.trim())return null;
    if(!store.accountSalt){store.accountSalt=randomBytes(32).toString('hex');dirty=true;}
    const key=createHmac('sha256',store.accountSalt).update(id.trim()).digest('hex');
    return accountCache={store,marker,key,since:info.mtimeMs};
  } catch {return null;}
}
function pinAccount(s,t) {
  const store=getGlobalBaselineStore();
  const k=s.id+':'+t.startedAtMs;
  if(store.turnAccounts?.[k])return store.turnAccounts[k];
  // A replayed completion cannot be attributed to the currently signed-in user.
  if(!s.account || s.account.since>t.startedAtMs ||
      (t.startedAtMs<runningSince && t.state!=='running'))return '';
  (store.turnAccounts ||= {})[k]=s.account.key;
  dirty=true;
  return s.account.key;
}
const globalIndexes = new WeakMap();
function getGlobalBaselineStore() {
  const path = speedStorePath();
  if (globalBaselineStore && globalBaselinePath === path) return globalBaselineStore;
  globalBaselinePath = path;
  let damaged=false;
  try { globalBaselineStore = JSON.parse(readFileSync(globalBaselinePath, 'utf8')); }
  catch(e) { globalBaselineStore = null; damaged=e.code!=='ENOENT'; }
  if (!globalBaselineStore || typeof globalBaselineStore !== 'object' || !globalBaselineStore.profiles) {
    damaged ||= globalBaselineStore!==null;
    globalBaselineStore = { version: 2, profiles: {} };
    if(damaged)blocked.add(globalBaselineStore);
  }
  return globalBaselineStore;
}
function saveGlobalBaselineStore() {
  try {
    mkdirSync(join(globalBaselinePath, '..'), { recursive: true });
    if(blocked.has(globalBaselineStore))return false;
    if(globalBaselineStore.version===1){
      try{copyFileSync(globalBaselinePath,globalBaselinePath+'.pre-050',constants.COPYFILE_EXCL);}
      catch(e){if(e.code!=='EEXIST')throw e;}
      globalBaselineStore.version=2;
    }
    const temp = globalBaselinePath + '.' + process.pid + '.tmp';
    writeFileSync(temp, JSON.stringify(globalBaselineStore), 'utf8');
    renameSync(temp, globalBaselinePath);
    revision++;
    return true;
  } catch { return false; }
}
function normalizeSpeedMode(payload = {}) {
  const raw = payload.speed_mode ?? payload.speedMode ?? payload.service_tier ?? payload.serviceTier ?? payload.speed_multiplier ?? payload.speedMultiplier;
  if (raw === null || raw === undefined || raw === '') return '';
  const text = String(raw).toLowerCase();
  if (text.includes('ultra')) return 'Ultrafast';
  if (text.includes('fast') || text.includes('priority') || text === '1.5' || text.includes('1.5x')) return 'Fast 1.5x';
  if (text.includes('standard') || text.includes('default') || text.includes('normal')) return 'Standard';
  return String(raw);
}
// Pin the tier at the first live observation. Never label a replayed, completed
// turn using the current picker. Keep the key stable on restart and log replay.
function observedTurnMode(s) {
  const store = getGlobalBaselineStore();
  const key = s.id + ':' + s.turn.startedAtMs;
  const known = store.observedTurns?.[key];
  if (known) return known;
  if (!s.liveTier || !s.turn.startedAtMs) return '';
  const mode = s.liveTier === 'fast' ? 'Fast 1.5x' : 'Standard';
  (store.observedTurns ||= {})[key] = mode;
  dirty = true;
  return mode;
}
function globalProfileKey(s) { return [s.model || 'unknown-model', s.speedMode || 'unidentified'].join('|'); }
function recordGlobalSpeedSample(s, tps, at) {
  const store = getGlobalBaselineStore();
  const key = globalProfileKey(s);
  const profile = store.profiles[key] ||= { model: s.model || '', mode: s.speedMode || '', samples: [] };
  let index = globalIndexes.get(profile);
  if (!index) {
    index = new Map();
    for (const sample of profile.samples) {
      const k = sample.at + ':' + sample.tps + ':' + (sample.thread || '');
      index.set(k, sample);
    }
    profile.samples = [...index.values()];
    globalIndexes.set(profile, index);
  }
  // Match old records by model, original tier, timestamp and measured speed.
  const legacy = at + ':' + tps + ':';
  const id = legacy + s.id;
  if (index.has(id)) return index.get(id).account || '';
  const sample = index.get(legacy) || { tps, at };
  if (!index.delete(legacy)) profile.samples.push(sample);
  sample.thread = s.id;
  if(s.account)sample.account=s.account;
  index.set(id, sample);
  dirty = true;
  return sample.account || '';
}

// Use completion time so a change includes an in-flight turn. Keep raw samples intact.
function speedClass(rule, at, original) {
  if (rule?.historyThrough && at <= rule.historyThrough) return 'fast';
  const step = rule?.steps?.findLast(item => item.at <= at);
  if (step && !step.auto) return step.fast ? 'fast' : 'normal';
  if (original === 'Fast 1.5x') return 'fast';
  return !original || original === 'Standard' ? 'normal' : original;
}

export function changeSpeedMode(thread, command) {
  if (!idPattern.test(thread) || thread.length !== 36 ||
      !['fast','normal','auto','declare','undo'].includes(command?.action) ||
      !Number.isSafeInteger(command.rev) || command.thread !== thread) return false;
  const entry = sessions.get(sessionsRootFor() + ':' + thread);
  if (!entry?.state || entry.state.mismatch) return false;
  const store = getGlobalBaselineStore();
  const rules = store.manualModes ||= {};
  const old = rules[thread] || { steps: [] };
  if (old.rev === command.rev) return true;
  const rule = { ...old, rev: command.rev };
  if (command.action === 'declare') {
    if (old.historyThrough || !entry.state.speedSamples.size) return false;
    rule.historyThrough = Date.now();
  } else if (command.action === 'undo') {
    if (!old.historyThrough) return false;
    delete rule.historyThrough;
  } else {
    rule.steps = [...old.steps, { at: Date.now(), auto: command.action === 'auto', fast: command.action === 'fast' }];
  }
  rules[thread] = rule;
  if (!saveGlobalBaselineStore()) { rules[thread] = old; return false; }
  for (const cached of sessions.values()) cached.snapshot = null;
  return true;
}
const count = n => Number.isSafeInteger(n) && n > 0 ? n : 0;

function initialState(id) {
  return {
    id, model: '', requests: 0, responses: new Set(), compactions: 0,
    speedSamples: new Map(), speedMode: '',
    quotaGroups: [], window: 0, turn: null, epoch: null, last: null, total: null,
  };
}

function tokens(u) {
  const input = count(u.input_tokens);
  const output = count(u.output_tokens);
  const thinking = Math.min(output, count(u.reasoning_output_tokens));
  return { input, cached: Math.min(input, count(u.cached_input_tokens)),
    output, thinking, write: output - thinking, cacheWrite: count(u.cache_write_input_tokens) };
}

function reportedSpeedMode(payload = {}) {
  return normalizeSpeedMode(payload);
}

function updateSpeedProfile(s, payload = {}) {
  const model = typeof payload.model === 'string' ? payload.model : s.model;
  const mode = reportedSpeedMode(payload) || (model === s.model ? s.speedMode : '');
  if (model && model !== s.model) s.model = model;
  s.speedMode = mode;

}

function applyUsage(s, usage, total, at, perTurn, response) {
  if (!usage || !(usage.input_tokens > 0 || usage.output_tokens > 0)) return;
  const last = tokens(usage);
  const totals = total && tokens(total);
  // Modern rollouts mirror each token_usage_record in one or more token_count
  // events, often after tools finish. Only the first event advances the clock.
  const signature = totals ? [totals.input,totals.output,totals.cached].join('/') : null;
  if (response && s.responses.has(response)) return;
  if (response) s.responses.add(response);
  if (signature && signature === s.signature) return;
  s.signature = signature;
  if (!s.epoch) {
    s.epoch = { baseline: last.input, thinking: 0, write: 0 };
  } else if (s.last) {
    s.epoch.thinking += s.last.thinking;
    s.epoch.write += s.last.write;
  }
  s.requests++;
  s.last = last;
  s.lastAt = at;
  s.total = totals ?? Object.fromEntries(Object.entries(last).map(([k,v]) => [k, (s.total?.[k] || 0) + v]));
  const t = s.turn;
  if (!t) return;
  t.requests++;
  if (last.input && usage.cached_input_tokens === 0) t.misses++;
  if (perTurn) {
    const sum = tokens(perTurn);
    t.write = sum.write;
    t.thinking = sum.thinking;
  } else {
    t.write += last.write;
    t.thinking += last.thinking;
  }
}

function consume(s, row) {
  const p = row.payload;
  const at = Date.parse(row.timestamp);
  if (!p || !Number.isFinite(at)) return;
  const kind = row.type === 'event_msg' || !row.type ? p.type : row.type;
  switch (kind) {
    case 'session_meta':
      if (p.id && p.id.toLowerCase() !== s.id) s.mismatch = true;
      break;
    case 'turn_context':
      updateSpeedProfile(s, p);
      break;
    case 'task_started':
    case 'turn_started':
      updateSpeedProfile(s, p);
      s.window = count(p.model_context_window) || s.window;
      s.turn = { id: p.turn_id, startedAtMs: at, state: 'running', requests: 0, misses: 0,
        thinking: 0, write: 0, ttft: null, duration: null };
      // A short turn may finish between two polls. Use the last picker state
      // only if it was observed immediately before this turn started.
      if (s.liveTier && at >= s.observedAt && at - s.observedAt <= 5000) observedTurnMode(s);
      break;
    case 'task_complete':
    case 'turn_complete':
    case 'turn_aborted': {
      const t = s.turn;
      if (!t || (p.turn_id && t.id && p.turn_id !== t.id)) break;
      t.state = kind === 'turn_aborted' ? 'aborted' : 'complete';
      t.end = at;
      t.duration = (count(p.duration_ms) || Math.max(0, at - t.startedAtMs)) / 1000;
      t.ttft = Number.isFinite(p.time_to_first_token_ms) && p.time_to_first_token_ms >= 0
        ? p.time_to_first_token_ms / 1000 : null;
      const output = Math.max(0, (t.write || 0) + (t.thinking || 0));
      const signature = t.id || t.startedAtMs;
      if (kind !== 'turn_aborted' && !s.speedSamples.has(signature)) {
        // Null rates count towards completions, never towards a median.
        const nextTps = output >= 64 && t.duration > 0 ? output / t.duration : null;
        const mode = getGlobalBaselineStore().observedTurns?.[s.id + ':' + t.startedAtMs] || s.speedMode;
        t.recordedMode = mode;
        t.account=recordGlobalSpeedSample({id:s.id, model:s.model, speedMode:mode,account:pinAccount(s,t)}, nextTps, at);
        s.speedSamples.set(signature, { tps: nextTps, at, model: s.model, mode, account:t.account });
      }
      break;
    }
    case 'compacted':
    case 'context_compacted':
      s.compactions++;
      s.epoch = null;
      break;
    case 'token_usage_record':
      if (p.thread_id && p.thread_id.toLowerCase() !== s.id) break;
      updateSpeedProfile(s, p);
      applyUsage(s, p.usage, p.thread_token_usage, at, p.turn_token_usage, p.response_id);
      break;
    case 'token_count':
      if (p.rate_limits && (!p.rate_limits.limit_id || p.rate_limits.limit_id === 'codex')) {
        s.quotaGroups = quotaGroups(p.rate_limits);
        s.quotaAt = at;
      }
      if (!p.info) break;
      updateSpeedProfile(s, p.info);
      s.window = count(p.info.model_context_window) || s.window;
      applyUsage(s, p.info.last_token_usage, p.info.total_token_usage, at);
      break;
  }
}

function snapshot(s) {
  if (s.mismatch || !(s.last || s.quotaAt || s.turn)) return null;
  const t = s.turn;
  const active = t?.state === 'running';
  const turnMetrics = t && {
    startedAtMs: t.startedAtMs, state: t.state, duration: t.duration,
    requestCount: t.requests, knownRequestCount: t.requests, write: t.write, thinking: t.thinking,
  };
  // Codex reports TTFT per user turn. Use the same scope for throughput,
  // including tool time, so a long tool run never appears as fast generation.
  const elapsed = active ? (s.lastAt - t.startedAtMs) / 1000 : t?.duration;
  const generation = t?.requests && elapsed > 0 ? {
    requestIndex: s.requests, ttft: t.ttft, duration: elapsed,
    output: t.write + t.thinking, reply: t.write, thinking: t.thinking,
    tps: (t.write + t.thinking) / elapsed,
  } : null;
  const turnSpeed = t && {
    userStepIndex: t.startedAtMs, completedAtMs: t.end || s.lastAt, hasActiveStep: active, generation,
  };
  const currentTps = generation && Number.isFinite(generation.tps) ? generation.tps : null;
  const nowMs = Date.now();
  const sampleValues = items => items.map(item => Number(item.tps)).filter(value => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  const median = values => {
    const n = values.length;
    return n ? (values[Math.floor((n-1)/2)] + values[Math.floor(n/2)]) / 2 : null;
  };
  // Exclude the displayed turn. Switching models, outliers and compaction
  // must not discard the rest of this thread's history.
  const store = getGlobalBaselineStore();
  const rules = store.manualModes || {};
  const rule = rules[s.id];
  const locked = t?.state === 'running' && getGlobalBaselineStore().observedTurns?.[s.id + ':' + t.startedAtMs];
  const selected = s.liveTier === 'fast' ? 'Fast 1.5x' : s.liveTier === 'normal' ? 'Standard' : '';
  const activeClass = speedClass(rule, Infinity, locked || selected || s.speedMode || t?.recordedMode);
  const lastStep = rule?.steps?.at(-1);
  const override = !!lastStep && !lastStep.auto;
  const currentEnd = t?.end;
  const currentMatches = !currentEnd || speedClass(rule, currentEnd, t.recordedMode || s.speedMode) === activeClass;
  const history = [...s.speedSamples.values()].filter(item => item.model === s.model &&
    speedClass(rule, item.at, item.mode) === activeClass);
  // History rolls forward immediately. Compare against the window as it
  // stood at turn start, even after a long tool run or a desktop restart.
  const cutoff = t?.startedAtMs ?? nowMs;
  const summarize = items => {
    const completed = {}, prior = {};
    for (const [key, minutes] of Object.entries({
      '5m': 5, '30m': 30, '5h': 300, '24h': 1440, all: Infinity,
    })) {
      const span = minutes * 60000;
      const recent = items.filter(item => item.at >= nowMs - span);
      const rates = sampleValues(recent);
      completed[key] = { completed:recent.length, samples:rates.length, tps:median(rates) };
      const before = sampleValues(items.filter(item => item.at >= cutoff - span && item.at < cutoff));
      prior[key] = { samples:before.length, tps:median(before) };
    }
    return { completed, prior };
  };
  const session = summarize(history);
  const baselineWindow = 'all';
  const baselineTps = session.prior.all.tps;
  const globalItems = [];
  for (const profile of Object.values(store.profiles)) {
    if (profile.model !== s.model) continue;
    for (const item of profile.samples) {
      // Include the latest completion in the history list.
      if (speedClass(rules[item.thread], item.at, profile.mode) === activeClass) globalItems.push(item);
    }
  }
  const global = summarize(globalItems);
  const mine=item=>!!s.account && item.account===s.account.key;
  const accountSession=summarize(history.filter(mine));
  const accountGlobal=summarize(globalItems.filter(mine));
  const outputTokens = generation ? generation.output : 0;
  const enoughForClassification = currentMatches && currentTps !== null && baselineTps !== null &&
    outputTokens >= 64 && Number(generation.duration) >= 5;
  const speedRatio = enoughForClassification ? currentTps / baselineTps : null;
  const speedPercent = speedRatio === null ? null : Math.max(0, Math.min(999, Math.round(speedRatio * 100)));
  const speedLevel = speedRatio === null ? 'calibrating' : speedRatio >= 0.8 ? 'normal' : speedRatio >= 0.5 ? 'slow' : 'low';
  const sustainedLow = speedLevel === 'low' && Number(generation?.duration) >= 30 && outputTokens >= 300;
  // Same baseline and proportional cap as agy-capsule's conversation_db.
  // The latest generated output is not part of the prompt that produced it.
  const input = s.epoch ? s.last.input : 0;
  const cachedIn = s.epoch ? s.last.cached : 0;
  const turn0Tokens = Math.min(input, s.epoch?.baseline || 0);
  const generated = s.epoch ? s.epoch.thinking + s.epoch.write : 0;
  const capped = Math.min(input - turn0Tokens, generated);
  const totalThinkingTokens = generated ? Math.round(capped * s.epoch.thinking / generated) : 0;
  const sum = s.total;
  return {
    conversationId: s.id, model: s.model, contextTokens: input, maxContextTokens: s.window,
    contextPending: !s.epoch, cachedIn, uncachedIn: input - cachedIn,
    cacheMissCount: t?.misses || 0, compactionCount: s.compactions, turn0Tokens,
    totalThinkingTokens, totalOutputTokens: capped - totalThinkingTokens,
    lastStepEpochMs: s.lastAt, turnMetrics, turnSpeed, generation, requestTimingAvailable: !!generation,
    speedStatus: {
      level: speedLevel, percent: speedPercent, baselineTps,
      sustainedLow, sampleCount: session.prior.all.samples,
      currentTps, currentMatches,
      accountKnown:!!s.account, accountMatches:!!t && mine(t),
      accountSession, accountGlobal,
      shortReply: t?.state === 'complete' && outputTokens < 64,
      manual: { thread: s.id, override, detected: s.liveTier || '', pinned: !!(locked && selected && locked !== selected), fast: activeClass === 'fast', canUndo: !!rule?.historyThrough,
        rev: rule?.rev || 0, count: s.speedSamples.size },
      model: s.model || '', mode: s.speedMode || '',
      basis: 'median-completed-turns', includesToolTime: true,
      baselineWindow,
      baselines: session.prior, history: session.completed,
      globalModel: s.model || '',
      globalMode: activeClass,
      globalBaselines: global.prior, globalHistory: global.completed,
    },
    conversationUsage: sum ? { requests: s.requests, uncached: sum.input - sum.cached,
      cacheRead: sum.cached, cacheWrite: sum.cacheWrite, output: sum.output, total: sum.input + sum.output } : null,
    quotaGroups: s.quotaGroups, quotaAt: s.quotaAt, hideQuota: !s.quotaGroups.length,
    requestError: { kind: 'none' }, prefs: codexPrefs(),
  };
}

// Stream from a byte offset, skipping transcript and tool payloads. Hold no
// conversation text in the cache. Retry a partial last line on the next poll.
async function scan(path, size, entry) {
  const handle = await open(path, 'r');
  try {
    let offset = entry.offset, tail = Buffer.alloc(0), skipping = false;
    const chunk = Buffer.allocUnsafe(256 * 1024);
    const accept = (bytes, complete) => {
      if (!bytes.length) return true;
      const header = bytes.toString('utf8', 0, 192);
      if (!complete && bytes.at(-1) !== 125) return false; // incomplete JSON object
      if (!/"type"\s*:\s*"(?:event_msg|session_meta|turn_context|compacted|token_usage_record|token_count|task_started|task_complete|turn_aborted)"/.test(header)) return true;
      let row;
      try { row = JSON.parse(bytes.toString('utf8')); } catch { return complete; }
      consume(entry.state, row);
      return true;
    };
    while (offset < size) {
      const { bytesRead } = await handle.read(chunk, 0, Math.min(size-offset,chunk.length), offset);
      if (!bytesRead) break;
      const data = chunk.subarray(0, bytesRead);
      let start = 0;
      while (start < data.length) {
        const nl = data.indexOf(10, start);
        const part = data.subarray(start, nl < 0 ? data.length : nl);
        if (!skipping) {
          if (tail.length + part.length > 1024 * 1024) {
            // A compaction can include the entire transcript. Only its boundary matters.
            const header = (tail.length ? tail : part).toString('utf8',0,192);
            if (/"type"\s*:\s*"compacted"/.test(header)) {
              entry.state.compactions++;
              entry.state.epoch = null;
            }
            skipping = true;
          } else if (nl < 0) {
            tail = Buffer.concat([tail,part]);
          } else accept(tail.length ? Buffer.concat([tail,part]) : part,true);
        }
        if (nl < 0) break;
        start = nl + 1;
        entry.offset = offset + start;
        skipping = false;
        tail = Buffer.alloc(0);
      }
      offset += bytesRead;
    }
    if (!skipping && tail.length && accept(tail,false)) entry.offset = offset;
  } finally { await handle.close(); }
}

async function load(root, id, key, tier) {
  let entry = sessions.get(key);
  let path = entry?.path;
  let info = path && await stat(path).catch(() => null);
  if (!info) {
    const files = await readdir(root, { recursive: true }).catch(() => []);
    const match = files.find(f => basename(f).startsWith('rollout-') && f.toLowerCase().endsWith('-' + id + '.jsonl'));
    if (!match) { sessions.delete(key); return null; }
    path = join(root, match);
    info = await stat(path);
  }
  if (!entry || entry.path !== path || entry.ino !== info.ino || info.size < entry.size ||
      (info.size === entry.size && info.mtimeMs !== entry.mtimeMs)) {
    entry = { path, ino: info.ino, offset: 0, state: initialState(id) };
  }
  const account=localAccount(getGlobalBaselineStore());
  if(entry.state.account?.key!==account?.key || entry.revision!==revision) entry.snapshot=null;
  entry.state.account=account;
  if (info.size !== entry.size) {
    await scan(path, info.size, entry);
    entry.size = info.size;
    entry.mtimeMs = info.mtimeMs;

    entry.snapshot = null;
  }
  const state = entry.state;
  if(!state.mismatch && state.turn?.state==='running'){
    const key=pinAccount(state,state.turn);
    if(state.turn.account!==key)entry.snapshot=null;
    state.turn.account=key;
  }
  if (tier !== undefined && !state.mismatch) {
    const live = ['normal','fast'].includes(tier) ? tier : '';
    if (state.liveTier !== live) entry.snapshot = null;
    state.liveTier = live;
    state.observedAt = Date.now();
    const rule = getGlobalBaselineStore().manualModes?.[id];
    // Pre-auto versions only had a manual toggle. End that interval on upgrade.
    if (live && rule?.steps?.length && rule.steps.at(-1).auto === undefined) {
      rule.steps.push({at: Date.now(), auto:true});
      dirty = true;
    }
    if (state.turn?.state === 'running') observedTurnMode(state);
  }
  if (dirty && saveGlobalBaselineStore()) dirty = false;
  if (!entry.snapshot || Date.now() - entry.sampledAt >= 10000) {
    entry.snapshot = snapshot(entry.state);
    entry.sampledAt = Date.now();
    entry.revision=revision;
  }
  sessions.delete(key);
  if (sessions.size >= 16) sessions.delete(sessions.keys().next().value);
  sessions.set(key, entry);
  return entry.snapshot;
}

export async function readCodexSnapshot(threadId = '', tier) {
  if (typeof threadId !== 'string' || threadId.length !== 36 || !idPattern.test(threadId)) return null;
  const id = threadId.toLowerCase(), root = sessionsRootFor(), key = root + ':' + id;
  if (!pending.has(key)) pending.set(key, load(root,id,key,tier)
    .catch(() => { sessions.delete(key); return null; })
    .finally(() => pending.delete(key)));
  return pending.get(key);
}

export function codexPrefs() {
  return {
    language: 'auto',
    showSessionCapsule: true, showQuotaCapsule: true, hideUnavailableQuota: true,
    // Codex uses modern GPT prompt caching. OpenAI documents a 30-minute
    // default cache lifetime for GPT-5.6+ and newer GPT families. The yellow
    // state is an early reminder, while red only says the cache may be cold.
    cacheWarnMin: 25, cacheColdMin: 30,
    showCacheHitInFooter: true, cacheHitDecimal: true, showSpeed: true, speedAnimation: true,
    showConversationUsage: false, showRequestMetrics: true, showAvgTps: false,
    showContextBreakdown: true, showTurnMetrics: true, showRequestErrors: false,
    showQueueWarnings: false, showContextWarnings: true, showCompactionCount: true,
    modelEffortPicker: false, showEnhancedModelPicker: false, keepNativeModelButton: true,
    showUsageCapsule: false, showGitBranch: false, density: 'compact', panelLayout: 'natural',
    quotaIndicator: 'ring', cacheIndicator: 'icon', resetFormat: 'localized', highlightActiveModel: true,
    panelBgDark: '#131317', panelBgLight: '#ffffff', fontFamily: 'sourceHan',
  };
}
