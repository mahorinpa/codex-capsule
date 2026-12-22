// Adapted from Lumidarin/agy-capsule (MIT), copyright 2026 Lumidarin.
export class UpdateError extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

const allowedHosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const redirects = new Set([301, 302, 303, 307, 308]);
export async function downloadArchive(startUrl, {
  fetchImpl = (...args) => fetch(...args), timeoutMs = 30_000, maxBytes = 8 * 1024 * 1024, raw = false,
} = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  function approvedUrl(value, base) {
    const url = typeof value === 'string' && value && URL.parse(value, base);
    if (!url || (base && url.hostname === "github.com") || url.protocol !== 'https:' || (raw ? url.hostname !== 'raw.githubusercontent.com' : !allowedHosts.has(url.hostname)) || url.port || url.username || url.password) {
      throw new UpdateError('redirect');
    }
    return url.href;
  }
  try {
    let url = approvedUrl(startUrl);
    for (let i = 0; i <= 4; i++) {
      const res = await fetchImpl(url, { redirect: 'manual', signal, headers: { 'User-Agent': 'codex-capsule' } });
      if (res.url) {
        try { approvedUrl(res.url); } catch (error) { void res.body?.cancel().catch(() => {}); throw error; }
      }
      if (redirects.has(res.status)) {
        void res.body?.cancel().catch(() => {});
        url = approvedUrl(res.headers.get('location'), url);
        continue;
      }
      if (res.status === 429 || res.status === 403) throw new UpdateError('rateLimit');
      if (!res.ok || !res.body) {
        void res.body?.cancel().catch(() => {});
        throw new UpdateError('download');
      }
      if (Number(res.headers.get('content-length')) > maxBytes) {
        void res.body.cancel().catch(() => {});
        throw new UpdateError('size');
      }
      const chunks = [];
      let size = 0;
      const reader = res.body.getReader();
      try {
        while (true) {
          signal.throwIfAborted();
          const { value, done } = await reader.read();
          if (done) return Buffer.concat(chunks, size);
          size += value.byteLength;
          if (size > maxBytes) throw new UpdateError('size');
          chunks.push(Buffer.from(value));
        }
      } catch (error) {
        void reader.cancel().catch(() => {});
        throw error;
      } finally {
        reader.releaseLock();
      }
    }
    throw new UpdateError('redirect');
  } catch (error) {
    if (error instanceof UpdateError) throw error;
    throw new UpdateError(signal.aborted || error?.name === 'TimeoutError' ? 'timeout' : 'download');
  }
}

