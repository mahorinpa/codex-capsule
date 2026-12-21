# Source adaptation notes

This directory keeps the agy-capsule renderer and its Shadow DOM UI. The Codex adapter changes the data and host layers.

- `codex/codex_reader.mjs` reads Codex rollout JSONL, token counts, context window and rate-limit windows.
- `codex/codex_server.mjs` supplies Codex snapshots to the agy-capsule deck injector.
- `agy-capsule/agy_capsule/deck_injector.mjs` uses generic Codex composer discovery through visible textboxes and nearby buttons. Its renderer still mounts in a Shadow DOM and keeps the original hover and popover behavior.
- `Start-CodexCapsule.ps1` starts Codex with a loopback-only DevTools port when a restart is needed.

The Codex adapter keeps all reads local. The renderer does not patch the Codex installation.
