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
