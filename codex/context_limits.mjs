import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

let cache;
const positive = n => Number.isSafeInteger(n) && n > 0 ? n : null;

export async function contextLimits(model, home = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  if (!model) return null;
  const file = join(home, 'models_cache.json');
  try {
    const { size, mtimeMs } = await stat(file);
    if (cache?.file !== file || cache.size !== size || cache.mtimeMs !== mtimeMs) {
      const { models } = JSON.parse(await readFile(file, 'utf8'));
      const entries = new Map();
      for (const row of models) {
        if (!row?.slug) continue;
        const percent = row.effective_context_window_percent;
        entries.set(row.slug, {
          defaultWindow: positive(row.context_window),
          maxWindow: positive(row.max_context_window),
          percent: percent > 0 && percent <= 100 && Number.isFinite(percent) ? percent : null,
        });
      }
      cache = { file, size, mtimeMs, entries };
    }
    return cache.entries.get(model) ?? null;
  } catch {
    cache = undefined;
    return null;
  }
}
