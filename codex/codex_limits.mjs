// Both functions are also serialized into the renderer. Do not capture Node globals.
export function quotaGroups(limits) {
  const buckets = [];
  for (const key of ['primary', 'secondary']) {
    const item = limits?.[key] ?? limits?.[key + '_window'];
    const minutes = item?.window_minutes ?? item?.limit_window_seconds / 60;
    if (!Number.isFinite(item?.used_percent) || !Number.isFinite(minutes) || minutes <= 0) continue;
    const window = minutes === 10080 ? 'weekly' : minutes === 300 ? '5h' : String(minutes);
    const reset = item.resets_at ?? item.reset_at;
    buckets.push({
      window, displayName: minutes + ' min',
      remainingFraction: Math.max(0, Math.min(1, 1 - item.used_percent / 100)),
      resetTime: Number.isFinite(reset) && reset > 0 ? reset * 1000 : null,
    });
  }
  return buckets.length ? [{ displayName: 'Codex', buckets }] : [];
}

// Read only the active Codex desktop query. Never fetch, invalidate, or forward
// the query key, account identity, or response object outside the renderer.
export function codexQuota(footer, data, now = Date.now()) {
  let groups = data.quotaGroups || [];
  let at = data.quotaAt;
  try {
    const key = Object.keys(footer).find(k => k.startsWith('__reactFiber$'));
    for (let f = footer[key]; f; f = f.return) {
      const client = f.memoizedProps?.value;
      if (typeof client?.getQueryCache !== 'function') continue;
      const queries = client.getQueryCache().findAll({ queryKey: ['rate-limit-status'], type: 'active' });
      if (!queries.length) continue;
      const active = queries.filter(q => q.state.data && Object.hasOwn(q.state.data, 'rate_limit'));
      // Never select a previous account's cached entry during a transition.
      if (active.length !== 1) return { ...data, quotaGroups: [], hideQuota: true };
      const { data: current, dataUpdatedAt } = active[0].state;
      if (!at || at <= dataUpdatedAt || at < data.attachedAt) {
        groups = quotaGroups(current.rate_limit);
        at = dataUpdatedAt;
      }
      break;
    }
  } catch { /* Older desktop builds can still use the exact thread's snapshot. */ }
  const stale = at > 0 && (now - at > 600000 || groups.some(g =>
    g.buckets.some(b => b.resetTime && b.resetTime <= now)));
  return { ...data, quotaGroups: groups, quotaStaleAt: stale ? at : null, hideQuota: !groups.length };
}
