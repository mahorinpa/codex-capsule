# Development

[English](../README.en.md) · [简体中文](../README.md) · [繁體中文](../README.zh-TW.md)

Run the following from the repository root on Windows with Node.js 22.4 or later.

~~~powershell
npm run check
npm test
npm run test:windows
~~~

The browser suite uses a temporary profile, fixture HTML and synthetic telemetry. It requires a Chromium executable and Playwright Core. Point the three variables at your local copies. For example, with Chrome and a project-local Playwright Core installation:

~~~powershell
npm install --no-save --package-lock=false playwright-core
$env:CAPSULE_PLAYWRIGHT = (Resolve-Path node_modules/playwright-core/index.mjs).Path
$env:CAPSULE_TEST_BROWSER = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
$env:CAPSULE_TEST_WORK = $env:TEMP
npm run test:browser
~~~

Set `CAPSULE_PREVIEW_DIR` to the absolute path of `docs/assets` before running the browser suite to regenerate the README previews. Inspect all three images for clipping, incorrect locale fallbacks and stale values. Never substitute a screenshot containing a personal chat.

## Release checks

- Verify the installed watcher, attachment after relaunch, hot reload, and removal of the logon task on a test machine.
- Keep the root installer, both Chinese READMEs, docs, runtime directories, license and third-party notices together in the archive.
- Exclude device-specific logs, local history, private settings, browser profiles, compiled hosts and development dependencies.
- Test the extracted ZIP before uploading. List the tested desktop version and known compatibility limits in the release notes.

## Runtime updates from 0.4.0

Build from the repository root with `python tools/package_release.py dist`. The default input is the committed HEAD. Tag the same commit as vX.Y.Z and attach the versioned Windows ZIP, runtime.zip, manifest.json and their three .sha256 files. Publish only after all six assets are uploaded.

The first upgrade from 0.3.x needs the full installer to add the slot-aware watcher. For compatible Windows hosts the client fetches up to five changed runtime files directly from the tag. Larger changes or unavailable raw downloads use runtime.zip. A missing manifest or incompatible host selects the full installer. Integrity failures abort the update. Checksums detect corruption and rely on the trustworthiness of the GitHub release.

Each candidate is assembled separately using verified local and downloaded bytes. The watcher restarts the Node sidecar and commits runtime.active only after the composer mount is verified. A failed trial restores the previous runtime. Runtime slots stay under app until a full reinstall. Use status.json for the running version, since the base package.json describes the installed host.
