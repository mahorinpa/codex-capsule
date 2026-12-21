// Node treats Electron's app: scheme as opaque. Accept only Codex's fixed host.
export const CODEX_ORIGIN = 'app://-';

export function codexOrigin(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== 'app:' || url.host !== '-' || url.username || url.password || url.port) return null;
  return CODEX_ORIGIN;
}
