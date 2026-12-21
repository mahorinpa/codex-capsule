import assert from 'node:assert/strict';
import { buildRuntimeBundle } from '../agy-capsule/agy_capsule/deck_injector.mjs';
import { codexOrigin, CODEX_ORIGIN } from './codex_host.mjs';

assert.equal(codexOrigin('app://-/index.html'), CODEX_ORIGIN);
assert.equal(codexOrigin('app://-/thread/abc'), CODEX_ORIGIN);
for (const value of ['app://other/index.html', 'app://x@-/index.html', 'http://127.0.0.1:5555/', 'https://chatgpt.com', 'not a url']) {
  assert.equal(codexOrigin(value), null);
}
assert.match(buildRuntimeBundle().code, /function findCodexModelButton/);
console.log('PASS allowed Codex renderer origin and bundled selector');
