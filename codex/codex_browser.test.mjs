import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { startDeckInjector } from '../agy-capsule/agy_capsule/deck_injector.mjs';
import { codexPrefs } from './codex_reader.mjs';

const playwrightModule = process.env.CAPSULE_PLAYWRIGHT;
const browserBinary = process.env.CAPSULE_TEST_BROWSER;
const root = await mkdtemp(resolve(process.env.CAPSULE_TEST_WORK, 'capsule-browser-'));
const { chromium } = await import(pathToFileURL(playwrightModule));
const html = '<!doctype html><html lang="zh-CN" class="dark"><meta charset="utf-8"><title>Capsule integration fixture</title>'
  + '<style>html{color-scheme:dark}body{background:#191b22;color:#ebedf3;font:15px system-ui;margin:0;display:grid;'
  + 'place-content:center;min-height:100vh}main{width:min(930px,96vw)}.composer{padding:14px;border:1px solid #515969;'
  + 'background:#202532;border-radius:14px}.footer,.permissions,.actions{display:flex;align-items:center;gap:8px;min-height:32px}'
  + '[data-composer-leading-controls],[data-composer-trailing-controls]{display:contents}.leading-space{flex:1}.footer button{flex:none;white-space:nowrap}'
  + 'button{background:#343b4c;color:inherit;border:0;padding:7px 10px;border-radius:7px}textarea{height:58px;width:98%;'
  + 'border:0;background:transparent;color:inherit;font:inherit}</style>'
  + '<main><h1>Capsule renderer test</h1><p>Isolated test page with sample usage data.</p>'
  + '<div class="composer" data-codex-composer data-composer-rows="stacked"><textarea aria-label="Message"></textarea>'
  + '<div class="footer"><div data-composer-leading-controls>'
  + '<button type="button" data-composer-navigation-target="add-context">+</button>'
  + '<div class="leading-space"><div class="permissions"><button type="button" data-composer-navigation-target="permissions">Approval</button></div></div>'
  + '</div><div data-composer-trailing-controls><button type="button" aria-label="Model">Test model</button>'
  + '<div class="actions"><button type="button" data-dictation-button>Dictate</button><button type="button" data-composer-voice-start>Voice</button>'
  + '</div></div></div></div></main>';

const server = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const url = origin + '/index.html';
const firstThread = '078bcdea-1234-4666-8abc-123456789000';
const secondThread = '078bcdea-1234-4666-8abc-123456789001';
const portFile = join(root, 'DevToolsActivePort');
const child = spawn(browserBinary, ['--headless=new', '--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0', '--user-data-dir=' + root, '--no-first-run',
  '--disable-background-networking', '--window-size=1000,650', url], { stdio: 'ignore', windowsHide: true });
let browser;
let injector;
try {
  let port;
  for (let attempt = 0; attempt < 80 && !port; attempt++) {
    port = (await readFile(portFile, 'utf8').catch(() => '')).match(/^\d{1,5}/)?.[0];
    if (!port) await delay(250);
  }
  assert.ok(port, 'chromium wrote its dynamic CDP port');
  browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
  const page = browser.contexts()[0].pages().find(page => page.url().startsWith(origin)) || browser.contexts()[0].pages()[0];
  await page.waitForURL(url);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.evaluate(({ firstThread, secondThread }) => {
    globalThis.__agyCapsulePresentation = { version: 117 }; // previous hot-loaded dictionary
    const root = { stateNode: {} };
    root.stateNode.current = root;
    const alternate = { return: { stateNode: root.stateNode }, memoizedProps: { conversationId: secondThread } };
    document.querySelector('[aria-label=Model]').__reactFiber$fixture = {
      return: root, memoizedProps: { selectedServiceTierIconKind: 'fast' },
      alternate: {return:alternate.return,memoizedProps:{selectedServiceTierIconKind:null}}
    };
    document.querySelector('textarea').__reactFiber$fixture = {
      return: root,
      alternate,
      memoizedProps: { conversationId: firstThread },
    };
  }, { firstThread, secondThread });
  let update={currentVersion:'0.3.12',notifyUpdates:true}, clicked='';
  let mounted = false, notices = 0;
  let observedId;
  let secondThreadHasUsage = false;
  let limit = 272000;
  const manual = { thread:firstThread, count:6, fast:false, canUndo:false, rev:0 };
  const generation = { requestIndex: 2, ttft: 1.4, duration: 4.5, tps: 62.2 };
  const startInjector = () => startDeckInjector(async (id,_exact,_subagent,_estimate,tier) => {
    manual.detected=tier;
    if(!manual.override) manual.fast=tier==='fast';
    observedId = id;
    if (!id) return { prefs:codexPrefs(),contextTokens:0,hideQuota:true };
    if (id === secondThread && !secondThreadHasUsage) {
      return { prefs: codexPrefs(), contextPending: true, hideQuota: true };
    }
    return {
      model:id===secondThread?'gpt-6.2-sol':'gpt-6.3-astra', contextLimits:{defaultWindow:id===secondThread?500000:272000,maxWindow:872000,percent:95},
      prefs: codexPrefs(), contextTokens: 82000, maxContextTokens: limit, cachedIn: 65000, uncachedIn: 17000,
      lastStepEpochMs: Date.now(), requestTimingAvailable: true, generation,
      speedStatus:{accountKnown:true,accountMatches:true,
        accountGlobal:{prior:{all:{samples:6,tps:62.2}},completed:{all:{completed:8,samples:7,tps:42.1}}},
        accountSession:{prior:{all:{samples:2,tps:155.5}},completed:{all:{completed:3,samples:3,tps:120}}},
        history:{all:{completed:8,samples:7,tps:42.1}},globalHistory:{all:{completed:16,samples:15,tps:38.4}},manual:{...manual,thread:id},currentTps:62.2, baselines:{all:{samples:6,tps:62.2},'30m':{samples:2,tps:124.4},'5h':{samples:4,tps:77.3},'24h':{samples:5,tps:65.1}},
        globalBaselines:{all:{samples:13,tps:31.1}}},
      turnSpeed: {generation,hasActiveStep:false}, turn0Tokens: 35000, totalThinkingTokens: 2200,
      totalOutputTokens: 6400, cacheMissCount: 2,
      turnMetrics: { state:'complete',duration:4.5,requestCount:2,write:200,thinking:80 },
      conversationUsage: { total: 125000, requests: 2, uncached: 27000, cacheRead: 91000, output: 7000 },
      quotaGroups: [{ displayName: 'Codex', buckets: [
        { window:'5h', remainingFraction:.86, resetTime:Date.now()+7200000 },
        { window: 'weekly', remainingFraction: .73, resetTime: Date.now() + 86400000 },
      ] }],
    };
  }, { portFile, onSpeedMode: (id,cmd) => {
    assert.equal(id,firstThread);
    manual.rev=cmd.rev;
    if(['fast','normal','auto'].includes(cmd.action)) manual.override=cmd.action!=='auto';
    if (['fast','normal'].includes(cmd.action)) manual.fast=cmd.action==='fast';
    if (['declare','undo'].includes(cmd.action)) manual.canUndo=cmd.action==='declare';
    return true;
  }, readUpdateState:()=>({state:update,sig:JSON.stringify(update)}),
    onUpdateAction:a=>{
      if(a.type==='check')update.update={currentVersion:'0.3.12',latestVersion:'0.4.0',releaseUrl:'https://github.com/mahorinpa/codex-capsule/releases/tag/v0.4.0'};
      if(a.type==='install')clicked=a.version;
    }, get mountNotice() { return notices ? '' : 'Installed OK'; }, onNoticeShown() { notices++; }, composerOrigin: () => origin, onMounted: value => { mounted ||= value; } });
  injector = startInjector();
  const host = page.locator('[data-composer-leading-controls]').locator('#agy-capsule-host');
  const pill = host.locator('[data-el="grpCtx"] > .dk-pill');
  const quota = host.locator('[data-el="grpQuota"] button');
  try {
    await pill.waitFor({ state: 'visible', timeout: 8000 });
  } catch (error) {
    console.error(await page.evaluate(() => ({ ready: !!globalThis.__agyCapsuleDeck,
      panes: globalThis.__agyCapsuleDeck?.readState(globalThis.__agyCapsuleDeck.owner, {})?.panes,
      parent: document.getElementById('agy-capsule-host')?.parentElement?.outerHTML.slice(0, 350),
      hidden: document.getElementById('agy-capsule-host')?.shadowRoot?.getElementById('deck-metrics-strip')?.outerHTML.slice(0, 250) })));
    throw error;
  }
  assert.equal(observedId, firstThread);
  assert.match(await pill.innerText(), /30%/);
  assert.match(await pill.innerText(), /缓存 79\.3% \(2 未命中\)/);
  assert.match(await pill.innerText(), /62\.2 tok\/s/);
  assert.match(await quota.innerText(), /73%/);
  const approval = page.getByRole('button', { name: 'Approval' });
  const model = page.getByRole('button', { name: 'Model' });
  const [approvalBox, capsuleBox, modelBox] = await Promise.all([approval.boundingBox(), pill.boundingBox(), model.boundingBox()]);
  assert.ok(approvalBox.x + approvalBox.width <= capsuleBox.x, 'capsule follows Approval');
  assert.ok(capsuleBox.x + capsuleBox.width <= modelBox.x, 'capsule precedes the native model');
  assert.equal(await host.evaluate(el => el.previousElementSibling?.dataset.composerNavigationTarget), 'permissions');
  assert.equal(await page.locator('[aria-label="Model"]').count(), 1);
  const draft = page.getByRole('textbox', { name: 'Message' });
  await draft.fill('unsent draft stays here');
  await pill.hover();
  assert.equal(await pill.getAttribute('aria-expanded'), 'true');
  const panel = host.locator('.dk-ctx-pop');
  await panel.waitFor({ state:'visible' });
  const panelText = await panel.innerText();
  for (const expected of ['首轮','读取','思考','写入','35.0K','TTFT','1.4s','62.2 tok/s','本轮','请求']) {
    assert.ok(panelText.includes(expected), expected + ' in hover panel');
  }
  assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  assert.equal(await panel.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(19, 19, 23)');
  if (process.env.CAPSULE_SCREENSHOT) await page.screenshot({ path: process.env.CAPSULE_SCREENSHOT });
  await panel.locator('[data-el=versionCheck]').click({timeout:5000});
  const updatePill=host.locator('.dk-pill-update');
  await updatePill.hover({timeout:8000});
  if(process.env.CAPSULE_UPDATE_PREVIEW) await page.screenshot({path:process.env.CAPSULE_UPDATE_PREVIEW});
  assert.match(await updatePill.innerText(),/0\.4\.0/);
  await host.locator('[data-upd=update]').click({timeout:4000});
  for(let i=0;i<15&&!clicked;i++){await injector.tick();await delay(100);}
  assert.equal(clicked,'0.4.0');
  update={currentVersion:'0.3.12',notifyUpdates:true,lastCheck:Date.now(),lastSource:'auto'};
  await updatePill.waitFor({state:'hidden',timeout:8000});
  await pill.hover();
  const fraction = panel.locator('[data-k=usedFrac]');
  await fraction.hover({ timeout: 3000 });
  const windowInfo = panel.locator('.dk-window-tip');
  await windowInfo.waitFor({ state:'visible', timeout: 2000 });
  assert.match(await windowInfo.innerText(), /GPT-6.3 Astra/);
  assert.match(await windowInfo.innerText(), /872,000/);
  await pill.hover();
  assert.equal(await windowInfo.isVisible(), false);
  await pill.click();
  await page.locator('h1').hover();
  assert.equal(await pill.getAttribute('aria-expanded'), 'true', 'click pins the popover');
  await page.keyboard.press('Escape');
  assert.equal(await pill.getAttribute('aria-expanded'), 'false');
  page.setDefaultTimeout(4000);
  const independent = host.locator('[data-el=grpSpeedPercent]');
  const speedPill = independent.locator('.dk-pill');
  const speedPanel = independent.locator('.dk-pop');
  assert.match(await speedPill.innerText(),/100%/);
  assert.match(await speedPanel.locator('[data-k=speedCounts]').textContent(), /8.*7/);
  assert.match(await speedPanel.locator('[data-speed-window=all]').textContent(),/42.1 tok.s · 8/);
  assert.match(await speedPanel.locator('[data-k=speedMedian]').textContent(),/62.2/);
  assert.equal(await speedPanel.locator('.dk-speed-close').count(),0);
  for (const [lang, expected, title, context] of [
    ['en-US','en','Relative speed (beta)','Compactions'],
    ['zh-Hant-HK','zh-TW','速度百分比（測試）','上下文壓縮'],
    ['fr-FR','en','Relative speed (beta)','Compactions'],
    ['zh-CN','zh-CN','速度百分比（测试）','上下文压缩'],
  ]) {
    await page.evaluate(value=>document.documentElement.lang=value, lang);
    await injector.tick();
    await page.waitForFunction(value=>document.querySelector('#agy-capsule-host').shadowRoot.querySelector('#deck-metrics-strip').dataset.language===value,expected);
    await speedPill.hover();
    await speedPanel.waitFor({state:'visible'});
    assert.equal(await speedPanel.locator('[data-k=speedPercentTitle]').innerText(),title);
    if(process.env.CAPSULE_SPEED_PREVIEW && expected==='zh-CN') await speedPanel.screenshot({path:process.env.CAPSULE_SPEED_PREVIEW});
    assert.equal(await speedPanel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    if (expected==='en') {
      assert.doesNotMatch(await speedPanel.innerText(),/\p{Script=Han}/u);
      assert.doesNotMatch(await panel.textContent(),/\p{Script=Han}/u);
    }
    await pill.hover();
    await panel.waitFor({state:'visible'});
    assert.ok((await panel.innerText()).includes(context));
    assert.doesNotMatch(await panel.innerText(),/undefined/);
    const row=panel.locator('[data-el=versionRow]');
    assert.equal(await row.locator('[data-el=versionName]').innerText(),'v0.3.12');
    assert.equal(await row.evaluate(el=>{
      const before=el.style.maxWidth;
      el.style.maxWidth='180px';
      const fits=[...el.children].every(child=>{
        const range=document.createRange();
        range.selectNodeContents(child);
        return range.getClientRects().length===1;
      }) && el.scrollWidth<=el.clientWidth+1;
      el.style.maxWidth=before;
      return fits;
    }),true,expected+' single-line version and update button');
    if(process.env.CAPSULE_ROW_PREVIEW && expected==='zh-CN') await panel.screenshot({path:process.env.CAPSULE_ROW_PREVIEW});
    if(process.env.CAPSULE_PREVIEW_DIR && lang!=='fr-FR') await preview(page,expected);
    await page.mouse.move(6,6);
  }
  await speedPill.hover();
  assert.equal(await speedPanel.isVisible(),true);
  await page.mouse.move(6,6);
  assert.equal(await speedPanel.isVisible(),false);
  await speedPill.click();
  await page.mouse.move(6,6);
  await injector.tick();
  assert.equal(await speedPanel.isVisible(),true);
  assert.equal(await speedPanel.locator('[data-speed-window=all]').getAttribute('aria-pressed'),'true');
  assert.equal(manual.detected,'fast');
  assert.equal(await speedPanel.locator('[data-el=tierStatus]').textContent(),'自动跟随');
  const setTier=async kind=>{
    await model.evaluate((b,k)=>b.__reactFiber$fixture.memoizedProps.selectedServiceTierIconKind=k,kind);
    await injector.tick();
  };
  await setTier(null);
  assert.equal(manual.detected,'normal');
  for (const [target,expected] of [['toggle','1.5×'],['toggle','普通'],['history','普通'],['history','普通']]) {
    await speedPanel.locator('[data-speed-mode='+target+']').click();
    await injector.tick();
    await page.waitForFunction(text => {
      const el=document.querySelector('#agy-capsule-host').shadowRoot.querySelector('[data-speed-mode=toggle]');
      return !el.disabled && el.textContent===text;
    },expected);
  }
  await setTier('fast');
  assert.equal(manual.fast,false);
  await speedPanel.locator('[data-speed-mode=auto]').click();
  await injector.tick();
  assert.equal(manual.fast,true);
  assert.equal(manual.override,false);
  const tok=host.locator('[data-el=pillSpeed]');
  const pressed=async key=>assert.equal(await speedPanel.locator(key).getAttribute('aria-pressed'),'true');
  await pressed('[data-speed-scope=global]');
  await pressed('[data-speed-account=current]');
  await speedPanel.locator('[data-speed-scope=session]').click();
  assert.match(await speedPill.innerText(),/40%/);
  assert.equal(await tok.getAttribute('data-tier'),'red');
  await setTier(null);
  await pressed('[data-speed-scope=global]');
  await setTier('fast');
  await pressed('[data-speed-scope=session]');
  await speedPanel.locator('[data-speed-account=machine]').click();
  assert.match(await speedPill.innerText(),/100%/);
  assert.equal(await tok.getAttribute('data-tier'),'green');
  await speedPanel.locator('[data-speed-scope=global]').click({timeout:2500});
  assert.match(await speedPill.innerText(),/200%/);
  assert.match(await speedPanel.locator('[data-k=speedCounts]').textContent(), /16.*15/);
  await speedPanel.locator('[data-speed-scope=session]').click();
  await speedPanel.locator('[data-speed-window="30m"]').click();
  assert.match(await speedPill.innerText(),/50%/);
  await page.mouse.click(6,6);
  assert.equal(await speedPanel.isVisible(),false);
  await speedPill.click();
  await page.keyboard.press('Escape');
  assert.equal(await speedPanel.isVisible(),false);
  await speedPill.click();
  await speedPill.click();
  assert.equal(await speedPanel.isVisible(),false);
  await pill.click();
  const switcher = panel.locator('[data-el=speedPercentToggle]');
  assert.equal(await switcher.innerText(),'开');
  await switcher.click();
  assert.equal(await speedPill.isVisible(),false);
  assert.equal(await tok.getAttribute('data-tier'),'yellow');
  await switcher.click();
  assert.equal(await speedPill.isVisible(),true);
  await page.keyboard.press('Escape');
  await quota.hover();
  const limits = host.locator('.dk-quota-pop');
  await limits.waitFor({ state:'visible' });
  assert.match(await limits.innerText(),/每周/);
  assert.equal(await limits.locator('.dk-q-row svg').count(),2);
  await page.locator('h1').hover();
  for (const width of [720,590,520,460,1000]) {
    await page.setViewportSize({width,height:650});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    const bounds = await page.locator('.footer').evaluate(row=>{
      const right=row.getBoundingClientRect().right;
      const last=row.querySelector('[data-composer-voice-start]').getBoundingClientRect();
      return last.right-right;
    });
    assert.ok(bounds<=1,'native controls overflow the footer by '+bounds+' at width '+width);
  }
  assert.match(await pill.innerText(), /62\.2 tok\/s/);
  await page.evaluate(()=>{document.documentElement.dataset.theme='light'});
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#agy-capsule-host').shadowRoot.querySelector('.dk-ctx-pop')).backgroundColor==='rgb(255, 255, 255)');
  await injector.tick();
  assert.ok(mounted); assert.equal(notices, 1);
  await injector.stop();
  await host.waitFor({ state: 'detached' });
  limit = 205000;
  injector = startInjector();
  await pill.waitFor({ state: 'visible', timeout: 15000 });
  assert.match(await pill.innerText(), /40%/);
  assert.match(await speedPill.innerText(), /50%/);
  assert.equal(await speedPanel.isVisible(), false);
  assert.equal(await draft.inputValue(), 'unsent draft stays here');
  await draft.evaluate(editor => {
    const nextRoot = editor.__reactFiber$fixture.alternate.return;
    nextRoot.stateNode.current = nextRoot;
  });
  await page.waitForFunction(() => document.querySelector('#agy-capsule-host')?.shadowRoot
    ?.querySelector('[data-k="pillCtx"]')?.textContent === '--%');
  assert.equal(page.url(), url);
  assert.equal(observedId, secondThread);
  assert.equal(await speedPill.isVisible(),true);
  assert.equal(await speedPill.innerText(),'速度 等待');
  secondThreadHasUsage = true;
  await page.waitForFunction(() => document.querySelector('#agy-capsule-host')?.shadowRoot
    ?.querySelector('[data-k="pillCtx"]')?.textContent === '40%');
  assert.equal(await panel.locator('[data-limit=model]').textContent(), 'GPT-6.2 Sol');
  assert.equal(await panel.locator('[data-limit=defaultWindow]').textContent(), '500,000');
  assert.equal(await panel.locator('[data-limit=effective]').textContent(), '205,000');
  await draft.evaluate(editor => {
    editor.__reactFiber$fixture.alternate.memoizedProps = { conversationId:null };
  });
  await page.waitForFunction(() => document.querySelector('#agy-capsule-host')?.shadowRoot
    ?.querySelector('[data-k="pillCtx"]')?.textContent === '0%');
  assert.equal(observedId,'');
  await pill.hover();
  assert.match(await panel.innerText(),/发送消息后显示用量/);
  assert.doesNotMatch(await panel.innerText(),/TTFT|首轮/);
  assert.equal(await speedPill.innerText(),'速度 等待');
  assert.equal(await switcher.isVisible(),true);
  assert.equal(await speedPill.isVisible(),true);
  assert.equal(await draft.inputValue(),'unsent draft stays here');
  assert.deepEqual(errors,[]);
  console.log('PASS browser/CDP: reads the active conversation on an unchanged URL, waits for new usage, and preserves the draft on reload');
} finally {
  await injector?.stop();
  await browser?.close();
  if (child.exitCode === null) child.kill();
  server.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}

// Generate public documentation only from this synthetic fixture. Display the
// real panels side by side without changing the production popover behavior.
async function preview(page, lang) {
  const sample = await page.evaluate(()=>{
    const host=document.querySelector('#agy-capsule-host');
    const strip=host.shadowRoot.querySelector('#deck-metrics-strip');
    return {html:strip.outerHTML,css:host.style.cssText,attrs:[...host.attributes].map(a=>[a.name,a.value])};
  });
  const demo=await page.context().browser().newPage({viewport:{width:610,height:770},deviceScaleFactor:2});
  try {
    await demo.setContent('<!doctype html><meta charset="utf-8"><style>html{color-scheme:dark;background:#101114}body{margin:0}</style>');
    await demo.evaluate(({sample,lang})=>{
      const host=document.createElement('div');
      document.body.append(host);
      for(const [k,v] of sample.attrs) host.setAttribute(k,v);
      const shadow=host.attachShadow({mode:'open'});
      shadow.innerHTML=sample.html;
      const strip=shadow.querySelector('#deck-metrics-strip');
      strip.className=''; const q=s=>strip.querySelector(s);
      const rules=document.createElement('style');
      rules.textContent=[
        '#deck-metrics-strip{display:flex!important;position:relative!important;width:610px!important;height:100vh;box-sizing:border-box;align-items:flex-start!important;justify-content:center;background:radial-gradient(ellipse at 50% -10%,#303540,#191b21 62%,#121317);padding-top:34px;margin:0!important;}',
        '#deck-metrics-strip:before{content:"";position:absolute;top:22px;left:38px;right:38px;height:45px;border-radius:15px;background:#101115;box-shadow:0 1px 0 #ffffff22 inset,0 6px 20px #0004;}',
        '#deck-metrics-strip .dk-grp{position:static!important;}',
        '#deck-metrics-strip .dk-grp .dk-pop{display:block!important;position:absolute!important;inset:auto!important;margin:0!important;max-height:none!important;animation:none!important;box-shadow:0 6px 24px #0003!important;}',
        '#deck-metrics-strip .dk-grp .dk-ctx-pop{left:46px!important;top:90px!important;overflow:visible!important;}',
        '#deck-metrics-strip .dk-grp .dk-speed-percent-pop{right:46px!important;width:250px!important;top:90px!important;}',
        '#deck-metrics-strip .dk-grp .dk-quota-pop{left:46px!important;width:228px!important;top:var(--quota-top)!important;}',
        '#deck-metrics-strip .dk-grp:not([data-el=grpCtx],[data-el=grpQuota],[data-el=grpSpeedPercent]){display:none!important;}',
        '#deck-metrics-strip .dk-speed-dot{animation:none!important;}',
      ].join('\n');
      for(const pop of strip.querySelectorAll('.dk-pop'))pop.removeAttribute('popover');
      shadow.append(rules);
      document.documentElement.lang=lang;
      q('[data-k=compactionCount]').textContent='2';
      q('.dk-ctx-pop').style.removeProperty('visibility');
      const tip=q('.dk-window-tip');
      tip.remove();


      strip.style.setProperty('--quota-top',q('.dk-ctx-pop').getBoundingClientRect().bottom+15+'px');

    },{sample,lang});
    await demo.evaluate(()=>document.fonts.ready);
    const height=await demo.evaluate(()=>Math.ceil(Math.max(...[...document.querySelector('#agy-capsule-host').shadowRoot.querySelectorAll('.dk-pop, .dk-window-tip')].map(el=>el.getBoundingClientRect().bottom)))+30);
    await demo.screenshot({path:join(process.env.CAPSULE_PREVIEW_DIR,lang+'.png'),clip:{x:0,y:0,width:610,height}});
  } finally { await demo.close(); }
}


