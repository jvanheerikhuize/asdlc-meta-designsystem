/**
 * Headless Chrome CDP end-to-end verification for SPC-0001.
 * Verifies ASM-0001, ASM-0002, REQ-0002, REQ-0003, REQ-0007.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = '/usr/bin/google-chrome-stable';
const PORT = 8779;

async function waitForJson(url, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  #ws;
  #id = 0;
  #pending = new Map();
  consoleErrors = [];
  pageErrors = [];

  constructor(wsUrl) {
    this.#ws = new WebSocket(wsUrl);
    this.#ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.#pending.has(msg.id)) {
        const { resolve, reject } = this.#pending.get(msg.id);
        this.#pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
      } else if (msg.method === 'Runtime.exceptionThrown') {
        this.pageErrors.push(msg.params.exceptionDetails.text);
      }
    });
  }

  async ready() {
    if (this.#ws.readyState === WebSocket.OPEN) return;
    await new Promise((resolve, reject) => {
      this.#ws.addEventListener('open', resolve, { once: true });
      this.#ws.addEventListener('error', reject, { once: true });
    });
  }

  send(method, params = {}) {
    const id = ++this.#id;
    this.#ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.#pending.set(id, { resolve, reject }));
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval threw: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  close() {
    this.#ws.close();
  }
}

async function until(cdp, expression, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await cdp.eval(expression).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for ${expression}`);
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGKILL');
  await exited;
}

async function main() {
  const userDataDir = mkdtempSync(join(tmpdir(), 'asdlc-ds-chrome-'));
  const server = spawn('python3', ['-m', 'http.server', String(PORT), '-d', join(ROOT, 'site')], {
    stdio: 'ignore',
  });
  let chrome;
  let cdp;

  try {
    await waitForJson(`http://127.0.0.1:${PORT}/specs/data/index.json`);
    const cdpPort = 9229;
    chrome = spawn(CHROME, [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let chromeLog = '';
    chrome.stderr.on('data', (chunk) => { chromeLog = (chromeLog + chunk).slice(-4000); });

    // Chrome can take long to start on a shared CI runner.
    const targets = await waitForJson(`http://127.0.0.1:${cdpPort}/json`, 45000).catch((err) => {
      throw new Error(`${err.message}; Chrome exit code ${chrome.exitCode}, output:\n${chromeLog}`);
    });
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    // 1. Verify bolted-on Spec Dashboard (/specs/) across routes, font stack, radial glow, and link back to ../ (REQ-0007)
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/specs/` });
    for (let i = 0; i < 50; i += 1) {
      if (await cdp.eval(`Boolean(document.querySelector('h1')?.textContent)`)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const dash = await cdp.eval(`(() => ({
      title: document.title,
      h1: document.querySelector('h1')?.textContent,
      showcaseHref: document.querySelector('a[href="../"]')?.getAttribute('href'),
      fontFamily: getComputedStyle(document.body).fontFamily,
      bgImage: getComputedStyle(document.body).backgroundImage,
      statTiles: document.querySelectorAll('ui-stat-tile').length,
      callouts: document.querySelectorAll('ui-callout').length,
      progressBars: document.querySelectorAll('ui-progress').length,
    }))()`);
    assert.equal(dash.h1, 'Dashboard');
    assert.equal(dash.showcaseHref, '../');
    assert.equal(dash.fontFamily.includes('Geist'), true, `Expected Geist in fontFamily, got ${dash.fontFamily}`);
    assert.equal(dash.bgImage.includes('radial-gradient'), true, 'Expected radial glow on dashboard body');
    assert.equal(dash.statTiles, 4);
    assert.equal(dash.callouts >= 1, true);

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/specs/#/capture/requirement` });
    await until(cdp, `document.querySelector('ui-code-block')?.shadowRoot && document.querySelectorAll('ui-chip').length >= 5`);
    const cap = await cdp.eval(`(() => ({
      chips: document.querySelectorAll('ui-chip').length,
      checkboxes: document.querySelectorAll('ui-checkbox').length,
      codeBlocks: document.querySelectorAll('ui-code-block').length,
    }))()`);
    assert.equal(cap.chips, 5);
    assert.equal(cap.checkboxes >= 1, true);
    assert.equal(cap.codeBlocks, 1);

    // 2. Verify Primary Showcase (/) and link to ./specs/ (REQ-0007)
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/` });
    await until(cdp, `location.pathname === '/' && document.readyState === 'complete' && ['ui-table', 'workspace-layout'].every((t) => document.querySelector(t)?.shadowRoot)`);
    // The token fonts are actually loaded, not only named (REQ-0002)
    await until(cdp, `['Geist', 'Geist Mono', 'Bricolage Grotesque', 'Newsreader'].every((family) =>
      [...document.fonts].some((f) => f.status === 'loaded' && f.family.replace(/"/g, '') === family))`);
    const showcase = await cdp.eval(`(() => {
      const tags = [
        'ui-abbr', 'ui-arrow', 'ui-audio', 'ui-avatar', 'ui-badge', 'ui-button', 'ui-center',
        'ui-checkbox', 'ui-chip', 'ui-cluster', 'ui-code', 'ui-color-input', 'ui-counter',
        'ui-disclosure', 'ui-divider', 'ui-dot', 'ui-embed', 'ui-fieldset', 'ui-file-input',
        'ui-glow', 'ui-grid', 'ui-handle', 'ui-heading', 'ui-hint', 'ui-icon', 'ui-image',
        'ui-input', 'ui-kbd', 'ui-label', 'ui-link', 'ui-list', 'ui-live', 'ui-mark', 'ui-marker',
        'ui-menu-item', 'ui-meter', 'ui-nav-link', 'ui-number', 'ui-number-input', 'ui-output',
        'ui-progress', 'ui-quote', 'ui-radio', 'ui-rating', 'ui-ratio', 'ui-ring', 'ui-scrim',
        'ui-scroll', 'ui-select', 'ui-skeleton', 'ui-skip-link', 'ui-slider', 'ui-spacer',
        'ui-sparkline', 'ui-spinner', 'ui-stack', 'ui-step-marker', 'ui-surface', 'ui-swatch',
        'ui-switch', 'ui-text', 'ui-textarea', 'ui-time', 'ui-tooltip', 'ui-trend', 'ui-video',
        'ui-visually-hidden', 'ui-timeline-bar', 'ui-cue',
        'ui-field', 'ui-search-bar', 'ui-media-card', 'ui-stat-tile', 'ui-callout', 'ui-code-block', 'ui-toolbar', 'ui-tabs', 'ui-panel-header', 'ui-empty-state', 'ui-theme-toggle',
        'ui-article', 'ui-comic-strip', 'ui-date-stepper', 'ui-verdict',
        'ui-navbar', 'ui-modal', 'ui-catalog-grid', 'ui-popover', 'ui-drawer', 'ui-toast', 'ui-table', 'ui-timeline',
        'page-shell', 'catalog-layout', 'detail-layout', 'workspace-layout',
      ];
      const defined = tags.every((t) => Boolean(customElements.get(t)));
      const shadows = tags.every((t) => Boolean(document.querySelector(t)?.shadowRoot));
      const backHref = document.querySelector('[data-testid="back-to-dashboard"]')?.getAttribute('href');
      const bgDark = getComputedStyle(document.body).backgroundColor;
      return { defined, shadows, backHref, bgDark };
    })()`);
    assert.equal(showcase.defined, true, 'All 96 components must be defined');
    assert.equal(showcase.shadows, true, 'All 96 components must have Shadow DOM');
    assert.equal(showcase.backHref, './specs/');
    assert.equal(showcase.bgDark, 'rgb(8, 8, 11)', 'Dark default --color-bg should be #08080b');


    // 2b. Visual consistency assertions: 36px control height parity, dark color-scheme, non-overlapping detail-layout, zero horizontal pre overflow
    const visualConsistency = await cdp.eval(`(() => {
      const rootScheme = getComputedStyle(document.documentElement).colorScheme;
      const btnMd = document.querySelector('#catalog-search').shadowRoot.querySelector('.submit').getBoundingClientRect().height;
      const inputMd = document.querySelector('ui-input').getBoundingClientRect().height;
      const selectMd = document.querySelector('ui-select').getBoundingClientRect().height;
      const selectChevron = Boolean(document.querySelector('ui-select').shadowRoot.querySelector('svg.chevron'));

      const dl = document.querySelector('detail-layout');
      const mainRect = dl.shadowRoot.querySelector('.main').getBoundingClientRect();
      const asideRect = dl.shadowRoot.querySelector('.aside').getBoundingClientRect();
      const detailNoOverlap = (asideRect.top >= mainRect.bottom - 1) || (asideRect.left >= mainRect.right - 1);

      const overflowingPres = Array.from(document.querySelectorAll('.specimen pre')).filter(p => p.scrollWidth > p.clientWidth + 1).length;
      return { rootScheme, btnMd: Math.round(btnMd), inputMd: Math.round(inputMd), selectMd: Math.round(selectMd), selectChevron, detailNoOverlap, overflowingPres };
    })()`);
    assert.equal(visualConsistency.rootScheme, 'dark', 'Dark default :root must report colorScheme=dark so native scrollbars/popups match');
    assert.equal(visualConsistency.btnMd, 36, 'Medium button height must be 36px');
    assert.equal(visualConsistency.inputMd, 36, 'Input height must match medium button (36px)');
    assert.equal(visualConsistency.selectMd, 36, 'Select height must match input and medium button (36px)');
    assert.equal(visualConsistency.selectChevron, true, 'ui-select must render custom chevron icon');
    assert.equal(visualConsistency.detailNoOverlap, true, 'detail-layout main and aside columns must never overlap');
    assert.equal(visualConsistency.overflowingPres, 0, 'Specimen code previews must wrap cleanly without horizontal scrollbars');

    // 2c. Toggle button state is owned by the view; text input enforces its maximum length (REQ-0003)
    const toggle = await cdp.eval(`(() => {
      const host = document.createElement('ui-button');
      host.setAttribute('variant', 'secondary');
      document.body.append(host);
      const btn = host.shadowRoot.querySelector('button');
      const plain = btn.getAttribute('aria-pressed');
      host.setAttribute('aria-pressed', 'false');
      const offBg = getComputedStyle(btn).borderColor;
      btn.click();
      const afterClick = btn.getAttribute('aria-pressed');
      host.setAttribute('aria-pressed', 'true');
      btn.getAnimations().forEach((a) => a.finish());
      const on = btn.getAttribute('aria-pressed');
      const onBg = getComputedStyle(btn).borderColor;
      host.remove();
      const input = document.createElement('ui-input');
      input.id = 'max-probe';
      input.setAttribute('maxlength', '5');
      document.body.prepend(input);
      input.focus();
      return { plain, afterClick, on, styled: offBg !== onBg };
    })()`);
    assert.deepEqual(toggle, { plain: null, afterClick: 'false', on: 'true', styled: true });
    await cdp.send('Input.insertText', { text: 'abcdefgh' });
    const limited = await cdp.eval(`(() => {
      const el = document.getElementById('max-probe');
      const value = el.value;
      el.remove();
      return value;
    })()`);
    assert.equal(limited, 'abcde', 'ui-input must not accept text past maxlength');

    // 2d. Data table scrolls inside its own labelled region and is a keyboard stop only then (REQ-0005)
    const table = await cdp.eval(`(async () => {
      const host = document.createElement('ui-table');
      host.setAttribute('aria-label', 'Probe');
      host.innerHTML = '<table><thead><tr><th scope="col">A</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table>';
      document.body.prepend(host);
      const scroll = host.shadowRoot.querySelector('ui-scroll').shadowRoot.querySelector('.scroll');
      const settle = () => new Promise((r) => setTimeout(r, 200));
      await settle();
      const narrow = scroll.getAttribute('tabindex');
      const pageBefore = document.documentElement.scrollWidth;
      host.querySelector('td').textContent = 'x'.repeat(2000);
      await settle();
      const out = {
        narrow, wide: scroll.getAttribute('tabindex'), role: scroll.getAttribute('role'), label: scroll.getAttribute('aria-label'),
        scrolls: scroll.scrollWidth > scroll.clientWidth, pageGrew: document.documentElement.scrollWidth > pageBefore,
        padded: getComputedStyle(host.querySelector('td')).paddingLeft !== '1px',
      };
      host.remove();
      return out;
    })()`);
    assert.deepEqual(table, { narrow: null, wide: '0', role: 'region', label: 'Probe', scrolls: true, pageGrew: false, padded: true });

    // Loading and empty states, and template responsiveness (REQ-0005)
    const states = await cdp.eval(`(async () => {
      const host = document.createElement('div');
      host.innerHTML = '<ui-table><table><tbody><tr><td>x</td></tr></tbody></table></ui-table><page-shell></page-shell><page-shell><p slot="footer">f</p></page-shell>';
      document.body.append(host);
      await new Promise((r) => setTimeout(r, 50));
      const table = host.querySelector('ui-table');
      const seen = () => ['.scroll', 'ui-skeleton', 'ui-empty-state'].map((q) => table.shadowRoot.querySelector(q).getBoundingClientRect().height > 0);
      const plain = seen();
      table.setAttribute('empty', '');
      table.setAttribute('empty-text', 'None');
      const empty = seen();
      const text = table.shadowRoot.querySelector('ui-empty-state').shadowRoot.querySelector('.text').textContent;
      table.setAttribute('loading', '');
      const loading = seen();
      const footers = [...host.querySelectorAll('page-shell')].map((el) => el.shadowRoot.querySelector('footer').getBoundingClientRect().height > 0);
      host.remove();
      const toggle = document.querySelector('[data-id="ui-theme-toggle"] ui-theme-toggle');
      const themes = [];
      toggle.addEventListener('ui-theme-change', (e) => themes.push(e.detail.theme));
      for (let i = 0; i < 2; i += 1) toggle.shadowRoot.querySelector('ui-button').shadowRoot.querySelector('button').click();
      return { plain, empty, text, loading, footers, themes };
    })()`);
    assert.deepEqual(states, {
      plain: [true, false, false], empty: [false, false, true], text: 'None', loading: [false, true, false],
      footers: [false, true], themes: ['light', 'dark'],
    });

    // 3. Verify ui-navbar theme toggle propagates across Shadow DOM (ASM-0001, REQ-0002)
    const lightBg = await cdp.eval(`(() => {
      document.getElementById('navbar').shadowRoot.getElementById('theme-btn').shadowRoot.querySelector('ui-button').shadowRoot.querySelector('button').click();
      return {
        attr: document.documentElement.getAttribute('data-theme'),
        bgLight: getComputedStyle(document.body).backgroundColor,
      };
    })()`);
    assert.equal(lightBg.attr, 'light');
    assert.equal(lightBg.bgLight, 'rgb(250, 250, 250)', 'Light --color-bg should be #fafafa');

    // 4. Verify ui-search-bar filters #specimen-grid on button click (REQ-0004)
    const searchCheck = await cdp.eval(`(() => {
      const sb = document.getElementById('catalog-search');
      const innerInput = sb.shadowRoot.querySelector('ui-input').shadowRoot.querySelector('input');
      innerInput.value = '<ui-modal>';
      innerInput.dispatchEvent(new Event('input', { bubbles: true }));
      sb.shadowRoot.querySelector('.submit').shadowRoot.querySelector('button').click();
      const visible = Array.from(document.querySelectorAll('#specimen-grid .specimen')).filter((el) => !el.hidden);
      return {
        countText: document.getElementById('catalog-count').textContent,
        visibleIds: visible.map((el) => el.dataset.id),
      };
    })()`);
    assert.equal(searchCheck.countText, '1 component');
    assert.deepEqual(searchCheck.visibleIds, ['ui-modal']);


    // Every sampled token is a valid value, and composites follow a nested light theme (REQ-0002)
    const tokenCheck = await cdp.eval(`(() => {
      const props = { gradient: 'background-image', type: 'font', line: 'border', ratio: 'aspect-ratio', filter: 'filter', cursor: 'cursor', touch: 'touch-action', transition: 'transition',
        shadow: 'box-shadow', ease: 'transition-timing-function', duration: 'transition-duration', delay: 'transition-delay', color: 'color', palette: 'color', glow: 'color', text: 'font-size', leading: 'line-height',
        tracking: 'letter-spacing', weight: 'font-weight', numeric: 'font-variant-numeric', measure: 'width', space: 'width', inset: 'padding', stack: 'gap', cluster: 'gap', radius: 'border-radius', z: 'z-index',
        opacity: 'opacity', frost: 'width', safe: 'padding', viewport: 'height', bp: 'width', target: 'width', travel: 'width', scale: 'scale', size: 'width', control: 'height', panel: 'width', pad: 'padding', font: 'font-family' };
      const style = getComputedStyle(document.documentElement);
      const invalid = [];
      let checked = 0;
      for (const name of [...style].filter((n) => n.startsWith('--'))) {
        const prop = props[name.split('-')[2]];
        if (!prop) continue;
        checked += 1;
        if (!CSS.supports(prop, style.getPropertyValue(name))) invalid.push(name);
      }
      const light = document.createElement('div');
      light.dataset.theme = 'light';
      document.body.append(light);
      const gradient = getComputedStyle(light).getPropertyValue('--gradient-accent');
      light.remove();
      return { invalid, enough: checked > 600, checked, gradient };
    })()`);
    assert.deepEqual(tokenCheck.invalid, []);
    assert.ok(tokenCheck.enough, 'checked ' + tokenCheck.checked + ' tokens');
    assert.match(tokenCheck.gradient, /#e11d48/);

    // Further atoms (REQ-0003)
    const atomCheck = await cdp.eval(`(async () => {
      const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
      const $ = (host, q) => host.shadowRoot.querySelector(q);
      const box = document.createElement('div');
      box.innerHTML = '<form><fieldset>'
        + '<ui-radio name="r" value="a" checked>A</ui-radio><ui-radio name="r" value="b">B</ui-radio><ui-radio name="r" value="c" disabled>C</ui-radio>'
        + '<ui-number-input name="n" value="3" min="1" max="5"></ui-number-input><ui-color-input name="c" value="#ff0000"></ui-color-input>'
        + '<ui-rating name="s" value="2"></ui-rating><ui-file-input name="f" required></ui-file-input>'
        + '<ui-checkbox name="k" value="yes">K</ui-checkbox><ui-switch name="w" checked>W</ui-switch><ui-select name="o" value="y" options=\\'["x","y"]\\'></ui-select>'
        + '<ui-slider name="l" value="30"></ui-slider><ui-textarea name="t" required aria-label="t"></ui-textarea></fieldset></form>'
        + '<ui-radio name="r" value="other" checked>Other group</ui-radio>'
        + '<ui-image src="/missing.png" alt="Gone" loading="eager"></ui-image><ui-avatar src="/missing.png" name="Ada King Lovelace"></ui-avatar>'
        + '<ui-link href="java' + 'script:alert(1)">x</ui-link><ui-nav-link href=" java' + 'script:alert(1)">x</ui-nav-link><ui-embed src="data:text/html,x"></ui-embed><ui-link href="./specs/" target="_blank">ok</ui-link>'
        + '<ui-skip-link target="#skip-here">s</ui-skip-link><p id="skip-here">here</p>'
        + '<ui-handle></ui-handle><ui-scroll style="height: 40px"><div style="height: 400px">x</div></ui-scroll><ui-scroll><div>x</div></ui-scroll>'
        + '<ui-number value="59.1" format="unit" unit="kilometer" locale="en"></ui-number><ui-number value="5" format="currency" currency="bad!"></ui-number>'
        + '<ui-time datetime="2026-11-25" locale="en"></ui-time><ui-trend value="-0.12" format="percent" locale="en"></ui-trend>'
        + '<ui-disclosure summary="S">b</ui-disclosure><ui-menu-item disabled>m</ui-menu-item><ui-counter value="120"></ui-counter><ui-heading level="4">h</ui-heading><ui-text inline>t</ui-text>';
      document.body.append(box);
      await wait(600);
      const q = (s) => box.querySelector(s);
      const form = q('form');
      const out = {};
      const radios = [...form.querySelectorAll('ui-radio')];
      const input = (el) => $(el, 'input');
      const data = () => Object.fromEntries([...new FormData(form)].filter(([k]) => k !== 'f'));
      const stops = () => radios.map((el) => input(el).tabIndex).join();
      out.data = data();
      out.stops = [stops()];
      const changes = [];
      form.addEventListener('ui-change', (e) => changes.push(e.detail.value));
      radios[0].focus();
      input(radios[0]).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      out.stops.push(stops());
      out.focused = document.activeElement === radios[1];
      out.changes = changes;
      input(q('ui-number-input')).value = '9';
      input(q('ui-number-input')).dispatchEvent(new Event('input', { bubbles: true }));
      q('ui-rating').value = 4;
      out.changed = data();
      out.invalid = [...form.querySelectorAll(':invalid')].map((el) => el.localName).filter((n) => n !== 'fieldset');
      q('ui-checkbox').checked = true;
      q('ui-switch').checked = false;
      q('ui-select').value = 'x';
      q('ui-slider').value = 70;
      $(q('ui-textarea'), 'textarea').value = 'hi';
      $(q('ui-textarea'), 'textarea').dispatchEvent(new Event('input', { bubbles: true }));
      out.changedMore = data();
      out.textareaValid = !q('ui-textarea').matches(':invalid');
      form.reset();
      out.reset = data();
      out.other = box.querySelector(':scope > ui-radio').checked;
      q('fieldset').disabled = true;
      out.disabled = ['ui-radio', 'ui-number-input', 'ui-color-input', 'ui-rating', 'ui-file-input'].every((t) => input(q(t)).disabled);
      out.disabledMore = [$(q('ui-checkbox'), 'input'), $(q('ui-switch'), 'button'), $(q('ui-select'), 'select'), $(q('ui-slider'), 'input'), $(q('ui-textarea'), 'textarea')].map((el) => el.disabled || el.getAttribute('aria-disabled') === 'true');
      out.disabledData = Object.keys(data()).length;
      out.fallback = [$(q('ui-image'), '.fallback').checkVisibility() && $(q('ui-image'), '.fallback').textContent, $(q('ui-avatar'), '.initials').checkVisibility() && $(q('ui-avatar'), '.initials').textContent];
      out.hrefs = [...box.querySelectorAll('ui-link, ui-nav-link')].map((el) => $(el, 'a').getAttribute('href'));
      out.rel = $(box.querySelectorAll('ui-link')[1], 'a').rel;
      out.embed = $(q('ui-embed'), 'iframe').hasAttribute('src');
      $(q('ui-skip-link'), 'a').click();
      out.skip = document.activeElement.id;
      const moves = [];
      q('ui-handle').addEventListener('ui-move', (e) => moves.push(e.detail.dx));
      $(q('ui-handle'), '.handle').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      out.moved = moves.length === 1 && moves[0] < 0;
      out.scroll = [...box.querySelectorAll('ui-scroll')].map((el) => $(el, '.scroll').hasAttribute('tabindex'));
      out.text = [...box.querySelectorAll('ui-number')].map((el) => $(el, 'data').textContent).concat($(q('ui-time'), 'time').textContent, $(q('ui-trend'), '.value').textContent, $(q('ui-counter'), 'span').textContent);
      let toggles = 0;
      q('ui-disclosure').addEventListener('ui-toggle', () => { toggles += 1; });
      $(q('ui-disclosure'), 'summary').click();
      await wait();
      out.trend = getComputedStyle($(q('ui-trend'), '.value')).color === getComputedStyle($(q('ui-trend'), '.trend')).color;
      out.toggle = [toggles, q('ui-disclosure').hasAttribute('open')];
      out.tags = [$(q('ui-heading'), '.heading').localName, $(q('ui-text'), '.text').localName];
      out.menuDisabled = $(q('ui-menu-item'), 'button').disabled;
      box.remove();
      return out;
    })()`);
    assert.deepEqual(atomCheck, {
      data: { r: 'a', n: '3', c: '#ff0000', s: '2', w: 'on', o: 'y', l: '30', t: '' }, stops: ['0,-1,-1', '-1,0,-1'], focused: true, changes: ['b'],
      changed: { r: 'b', n: '9', c: '#ff0000', s: '4', w: 'on', o: 'y', l: '30', t: '' }, invalid: ['ui-number-input', 'ui-file-input', 'ui-textarea'],
      changedMore: { r: 'b', n: '9', c: '#ff0000', s: '4', k: 'yes', o: 'x', l: '70', t: 'hi' }, textareaValid: true,
      reset: { r: 'a', n: '3', c: '#ff0000', s: '2', w: 'on', o: 'y', l: '30', t: '' }, disabledMore: [true, true, true, true, true], disabledData: 0, other: true, disabled: true, fallback: ['Gone', 'AL'],
      hrefs: [null, null, './specs/'], rel: 'noopener', embed: false, skip: 'skip-here', moved: true, scroll: [true, false],
      text: ['59.1 km', '5', 'Nov 25, 2026', '-12%', '99+'], toggle: [1, true], tags: ['h4', 'span'], menuDisabled: true, trend: true,
    });

    // Organisms use atoms for scrolling and announcements (REQ-0005)
    const organismCheck = await cdp.eval(`(async () => {
      const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
      const box = document.createElement('div');
      box.innerHTML = '<ui-drawer title="Docked" mode="docked" open style="position: fixed; inset: 0 auto 0 0; height: 300px"><div class="c" style="height: 20px">a</div></ui-drawer>'
        + '<ui-drawer title="Sheet" mode="modal"><div class="c" style="height: 20px">a</div></ui-drawer><ui-toast title="Saved" open>Tour stored</ui-toast>';
      document.body.append(box);
      const [docked, sheet, toast] = box.children;
      const visible = (el) => [...el.shadowRoot.querySelectorAll('.body')].find((b) => b.checkVisibility()).shadowRoot.querySelector('.scroll');
      const out = {};
      sheet.setAttribute('open', '');
      for (const [name, el] of [['docked', docked], ['sheet', sheet]]) {
        await wait();
        const scroll = visible(el);
        const short = scroll.getAttribute('tabindex');
        el.querySelector('.c').style.height = '100%';
        const fills = el.querySelector('.c').clientHeight > 100;
        el.querySelector('.c').style.height = '3000px';
        await wait();
        out[name] = [fills, short, scroll.getAttribute('tabindex'), scroll.getAttribute('aria-label'), scroll.scrollHeight > scroll.clientHeight,
          scroll.getBoundingClientRect().bottom <= (name === 'docked' ? 300 : innerHeight)];
      }
      sheet.close();
      toast.ariaNotify = undefined;
      toast.removeAttribute('open');
      toast.show();
      await wait();
      out.live = toast.shadowRoot.querySelector('ui-live').shadowRoot.querySelector('[aria-live]').textContent;
      box.remove();
      return out;
    })()`);
    assert.deepEqual(organismCheck, { docked: [true, null, '0', 'Docked', true, true], sheet: [true, null, '0', 'Sheet', true, true], live: 'Saved: Tour stored' });

    // Text atoms in molecules (REQ-0008)
    const textCheck = await cdp.eval(`(async () => {
      const box = document.createElement('div');
      box.innerHTML = '<ui-code-block>one</ui-code-block><ui-code-block>one&#10;two</ui-code-block><ui-media-card title="T"></ui-media-card><ui-callout>b</ui-callout>';
      document.body.append(box);
      await new Promise((r) => setTimeout(r, 200));
      const [one, two, card, callout] = box.children;
      const code = one.shadowRoot.querySelector('ui-code').shadowRoot.querySelector('code');
      const line = parseFloat(getComputedStyle(code).lineHeight);
      const pre = (el) => { const p = el.shadowRoot.querySelector('pre'); return p.clientHeight - parseFloat(getComputedStyle(p).paddingTop) * 2; };
      const style = document.createElement('style');
      style.textContent = 'ui-media-card::part(title) { color: rgb(1, 2, 3); }';
      document.head.append(style);
      const out = { lines: [pre(one) / line, pre(two) / line], meta: card.shadowRoot.querySelector('.foot').checkVisibility(), title: callout.shadowRoot.querySelector('.title').checkVisibility(),
        part: getComputedStyle(card.shadowRoot.querySelector('ui-heading').shadowRoot.querySelector('.heading')).color };
      box.remove();
      style.remove();
      return out;
    })()`);
    assert.deepEqual(textCheck, { lines: [1, 2], meta: false, title: false, part: 'rgb(1, 2, 3)' });

    // A close control reports the close once (REQ-0005)
    const closeCheck = await cdp.eval(`(async () => {
      const wait = () => new Promise((r) => setTimeout(r, 150));
      const inner = (host, ...path) => path.reduce((n, q) => n.shadowRoot.querySelector(q), host);
      const box = document.createElement('div');
      box.innerHTML = '<ui-modal title="M"></ui-modal><ui-drawer title="D" mode="docked" open></ui-drawer><ui-drawer title="E" mode="modal"></ui-drawer><ui-toast open duration="0">t</ui-toast>'
        + '<ui-popover heading="Layers"><ui-button slot="trigger">t</ui-button>body</ui-popover><ui-popover><ui-button slot="trigger">t</ui-button>body</ui-popover>';
      document.body.append(box);
      const [modal, docked, sheet, toast, pop, plain] = box.children;
      const counts = {};
      const run = async (name, host, open, button) => {
        counts[name] = 0;
        host.addEventListener('ui-close', () => { counts[name] += 1; });
        open();
        await wait();
        button().click();
        await wait();
      };
      const closeBtn = (host, head) => () => inner(host, head, '.close-btn', 'button');
      await run('modal', modal, () => modal.showModal(), closeBtn(modal, 'ui-panel-header'));
      await run('docked', docked, () => {}, closeBtn(docked, '.docked-head'));
      await run('sheet', sheet, () => sheet.setAttribute('open', ''), closeBtn(sheet, '.modal-head'));
      await run('toast', toast, () => {}, () => inner(toast, 'ui-callout', '.dismiss', 'button'));
      const trigger = pop.querySelector('ui-button');
      await run('popover', pop, () => { trigger.focus(); trigger.shadowRoot.querySelector('button').click(); }, closeBtn(pop, 'ui-panel-header'));
      const result = { counts, open: pop.hasAttribute('open'), focus: document.activeElement === trigger,
        label: pop.shadowRoot.querySelector('.panel').getAttribute('aria-label'),
        heads: [pop, plain].map((n) => n.shadowRoot.querySelector('ui-panel-header')?.hidden) };
      box.remove();
      return result;
    })()`);
    assert.deepEqual(closeCheck, {
      counts: { modal: 1, docked: 1, sheet: 1, toast: 1, popover: 1 }, open: false, focus: true, label: 'Layers', heads: [false, true],
    });

    // 4e. A sheet Drawer stays open while its slotted content is used; only the backdrop closes it (REQ-0005, FCT-0014)
    const sheetClicks = await cdp.eval(`(async () => {
      const wait = () => new Promise((r) => setTimeout(r, 150));
      const box = document.createElement('div');
      box.innerHTML = '<ui-drawer title="Person" mode="modal"><ui-field label="Name"></ui-field><ui-checkbox>Phone</ui-checkbox>'
        + '<ui-button>Add</ui-button><p>plain text</p><ui-button slot="footer">Save</ui-button></ui-drawer>';
      document.body.append(box);
      const drawer = box.firstElementChild;
      let closes = 0;
      drawer.addEventListener('ui-close', () => { closes += 1; });
      drawer.setAttribute('open', '');
      await wait();
      const deep = (host, sel) => { const q = [host]; while (q.length) { const n = q.shift(); const hit = n.querySelector?.(sel); if (hit) return hit; for (const el of n.querySelectorAll?.('*') || []) if (el.shadowRoot) q.push(el.shadowRoot); if (n.shadowRoot) q.push(n.shadowRoot); } return null; };
      const targets = {
        field: deep(drawer.querySelector('ui-field'), 'input'),
        checkbox: deep(drawer.querySelector('ui-checkbox'), 'input'),
        button: drawer.querySelector('ui-button').shadowRoot.querySelector('button'),
        text: drawer.querySelector('p'),
        footer: drawer.querySelector('[slot=footer]').shadowRoot.querySelector('button'),
      };
      const stayed = {};
      for (const [name, el] of Object.entries(targets)) {
        el.click();
        await wait();
        stayed[name] = drawer.hasAttribute('open');
      }
      const dialog = drawer.shadowRoot.querySelector('dialog');
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, clientX: 2, clientY: 2 }));
      await wait();
      const result = { stayed, closedByBackdrop: !drawer.hasAttribute('open'), closes };
      box.remove();
      return result;
    })()`);
    assert.deepEqual(sheetClicks, {
      stayed: { field: true, checkbox: true, button: true, text: true, footer: true }, closedByBackdrop: true, closes: 1,
    });

    // 5a. The catalog is built up by tier, with links between relatives (REQ-0006)
    const tiersCheck = await cdp.eval(`(async () => {
      const wait = () => new Promise((r) => setTimeout(r, 100));
      const catalog = await fetch('./catalog.json').then((r) => r.json());
      const shownTiers = () => [...document.querySelectorAll('.tier')].filter((n) => !n.hidden).map((n) => n.id);
      const press = (tier) => document.querySelector('.tier-btn[data-tier="' + tier + '"]').shadowRoot.querySelector('button').click();
      const filtered = shownTiers();
      location.hash = '#ui-button';
      await wait();
      const afterLink = shownTiers();
      const top = document.getElementById('ui-button').getBoundingClientRect().top;
      press('tokens');
      const tokensOnly = [shownTiers().join(), document.getElementById('catalog-count').textContent];
      const tokenRows = document.querySelectorAll('.token').length === Object.values(catalog.tokens).flat().length;
      press('all');
      const ids = [...document.querySelectorAll('[id]')].map((n) => n.id);
      const broken = [...document.querySelectorAll('.relations a')].filter((a) => !document.querySelector(a.getAttribute('href'))).length;
      const usedBy = [...document.querySelectorAll('#ui-theme-toggle .relations')].map((n) => n.textContent);
      const result = { filtered, afterLink, linkVisible: top >= 0 && top < innerHeight, tokensOnly, tokenRows, duplicateIds: ids.length - new Set(ids).size, broken, usedBy };
      history.replaceState(null, '', location.pathname);
      scrollTo(0, 0);
      return result;
    })()`);
    const allTiers = ['tokens', 'atoms', 'molecules', 'organisms', 'templates', 'pages'];
    assert.deepEqual(tiersCheck, {
      filtered: ['organisms'], afterLink: allTiers, linkVisible: true, tokensOnly: ['tokens', '28 token groups'], tokenRows: true,
      duplicateIds: 0, broken: 0, usedBy: ['Composes ui-button, ui-icon', 'Used by ui-navbar'],
    });

    // 5b. Verify new workspace primitives (ui-switch, ui-tabs, ui-popover, ui-drawer, ui-toolbar, ui-toast)
    const primitivesCheck = await cdp.eval(`(() => {
      // Clear catalog filter so all specimens are visible
      const sb = document.getElementById('catalog-search');
      const innerInput = sb.shadowRoot.querySelector('ui-input').shadowRoot.querySelector('input');
      innerInput.value = '';
      innerInput.dispatchEvent(new Event('input', { bubbles: true }));
      sb.shadowRoot.querySelector('.submit').shadowRoot.querySelector('button').click();

      const sw = document.getElementById('demo-switch');
      const swBefore = sw.checked;
      sw.shadowRoot.querySelector('button').click();
      const swAfter = sw.checked;

      const tabs = document.getElementById('demo-tabs');
      tabs.shadowRoot.querySelector('ui-button[data-tab-id="surfaces"]').shadowRoot.querySelector('button').click();
      const activeTab = tabs.value;

      const pop = document.getElementById('demo-popover');
      pop.openPopover();
      const popOpen = pop.hasAttribute('open');
      pop.closePopover();
      const popClosed = !pop.hasAttribute('open');

      const drawer = document.getElementById('demo-drawer');
      const drawerInitial = drawer.hasAttribute('open');
      drawer.close('test');
      const drawerClosed = !drawer.hasAttribute('open');
      drawer.show();
      const drawerReopened = drawer.hasAttribute('open');

      const toast = document.getElementById('demo-toast');
      toast.dismiss('test');
      const toastDismissed = !toast.hasAttribute('open');

      return { swBefore, swAfter, activeTab, popOpen, popClosed, drawerInitial, drawerClosed, drawerReopened, toastDismissed };
    })()`);
    assert.equal(primitivesCheck.swBefore, true);
    assert.equal(primitivesCheck.swAfter, false);
    assert.equal(primitivesCheck.activeTab, 'surfaces');
    assert.equal(primitivesCheck.popOpen, true);
    assert.equal(primitivesCheck.popClosed, true);
    assert.equal(primitivesCheck.drawerInitial, true);
    assert.equal(primitivesCheck.drawerClosed, true);
    assert.equal(primitivesCheck.drawerReopened, true);
    assert.equal(primitivesCheck.toastDismissed, true);

    // 5c. A tab keeps keyboard focus when activated and when the tabs change (REQ-0004)
    const tabFocus = await cdp.eval(`(() => {
      const tabs = document.createElement('ui-tabs');
      tabs.setAttribute('tabs', '["a","b","c"]');
      document.body.append(tabs);
      const root = tabs.shadowRoot;
      const tab = (id) => root.querySelector('ui-button[data-tab-id="' + id + '"]');
      const focused = () => root.activeElement?.dataset.tabId ?? null;
      const order = () => [...root.querySelectorAll('[role="tab"]')].map((b) => b.textContent).join();
      let changes = 0;
      tabs.addEventListener('ui-change', () => { changes += 1; });
      const b = tab('b');
      b.focus();
      b.shadowRoot.querySelector('button').click();
      const activated = root.activeElement === b;
      b.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      const arrow = [focused(), tabs.value];
      const c = tab('c');
      tabs.setAttribute('aria-label', 'Renamed');
      tabs.value = 'a';
      tabs.setAttribute('tabs', '[{"id":"c","label":"C"},"a","d"]');
      const changed = [root.activeElement === c, order(), c.getAttribute('aria-selected'), tab('a').tabIndex];
      changes = 0;
      tab('a').shadowRoot.querySelector('button').click();
      tab('d').shadowRoot.querySelector('button').click();
      const reported = changes;
      tabs.setAttribute('tabs', '["a","a"]');
      tabs.setAttribute('tabs', '["a"]');
      const deduped = order();
      tabs.remove();
      return { activated, arrow, changed, reported, deduped };
    })()`);
    assert.deepEqual(tabFocus, {
      activated: true, arrow: ['c', 'c'], changed: [true, 'C,a,d', 'false', 0], reported: 1, deduped: 'a',
    });

    // 5. Verify Inspect Contract opens ui-modal, closes on Close button, and restores focus (REQ-0005)
    await cdp.send('Page.bringToFront');
    const modalOpened = await cdp.eval(`(() => {
      const btn = document.querySelector('.inspect-btn[data-component="ui-modal"]');
      btn.shadowRoot.querySelector('button').click();
      const modal = document.getElementById('detail-modal');
      return modal.hasAttribute('open') && modal.shadowRoot.querySelector('dialog').open;
    })()`);
    assert.equal(modalOpened, true, 'Modal must open when Inspect Contract is clicked');

    await cdp.eval(`document.getElementById('modal-done-btn').shadowRoot.querySelector('button').click()`);
    await new Promise((r) => setTimeout(r, 50));
    const modalClosed = await cdp.eval(`(() => {
      const modal = document.getElementById('detail-modal');
      return {
        closed: !modal.hasAttribute('open') && !modal.shadowRoot.querySelector('dialog').open,
        focusedComponent: document.activeElement?.dataset?.component,
        activeTag: document.activeElement?.tagName,
      };
    })()`);
    assert.equal(modalClosed.closed, true, 'Modal must close when Close button is pressed');
    assert.equal(modalClosed.focusedComponent, 'ui-modal', `Focus must restore to triggering Inspect button (got ${modalClosed.activeTag})`);

    // 6. Verify ui-button disabled/busy suppression and ARIA states (REQ-0003)
    const btnCheck = await cdp.eval(`(() => {
      let blockedPressed = 0;
      const dis = document.getElementById('btn-disabled');
      const busy = document.getElementById('btn-busy');
      dis.addEventListener('ui-press', () => { blockedPressed += 1; });
      busy.addEventListener('ui-press', () => { blockedPressed += 1; });
      dis.shadowRoot.querySelector('button').click();
      busy.shadowRoot.querySelector('button').click();
      return {
        blockedPressed,
        disAria: dis.shadowRoot.querySelector('button').getAttribute('aria-disabled'),
        busyAria: busy.shadowRoot.querySelector('button').getAttribute('aria-busy'),
      };
    })()`);
    assert.equal(btnCheck.blockedPressed, 0, 'Disabled and busy buttons must suppress ui-press');
    assert.equal(btnCheck.disAria, 'true');
    assert.equal(btnCheck.busyAria, 'true');

    // Values set before connection are shown and stay readable after edits (REQ-0004)
    const fields = await cdp.eval(`['ui-field', 'ui-search-bar'].map((tag) => {
      const run = (init) => {
        const el = document.createElement(tag);
        init(el);
        document.body.append(el);
        const native = el.shadowRoot.querySelector('ui-input').shadowRoot.querySelector('input');
        const shown = native.value;
        native.value = 'edited';
        native.dispatchEvent(new Event('input', { bubbles: true }));
        const read = el.value;
        el.remove();
        return shown + '>' + read;
      };
      return [run((el) => el.setAttribute('value', 'before')), run((el) => { el.value = 'before'; })];
    })`);
    assert.deepEqual(fields, [['before>edited', 'before>edited'], ['before>edited', 'before>edited']]);

    // Tooltips are not clipped by a toolbar and stay in the viewport (REQ-0003)
    const tips = await cdp.eval(`['top', 'bottom', 'left', 'right'].flatMap((placement) => ['0', 'calc(100% - 4rem)'].map((left) => {
      const bar = document.createElement('ui-toolbar');
      bar.style.cssText = 'position:fixed;top:0;left:' + left;
      bar.innerHTML = '<ui-tooltip text="A fairly long tooltip label" placement="' + placement + '"><ui-button aria-label="x">x</ui-button></ui-tooltip>';
      document.body.append(bar);
      const tip = bar.firstChild;
      const bubble = tip.shadowRoot.querySelector('.bubble');
      tip.show();
      const r = bubble.getBoundingClientRect();
      const hit = tip.shadowRoot.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === bubble;
      const inside = r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      tip.hide();
      const closed = !bubble.matches(':popover-open');
      bar.remove();
      return hit && inside && closed;
    }))`);
    assert.deepEqual(tips, Array(8).fill(true), 'Tooltip bubbles must be visible and inside the viewport');

    // Menu state reaches the focusable control (REQ-0003)
    const menu = await cdp.eval(`(() => {
      const el = document.createElement('ui-button');
      el.setAttribute('aria-haspopup', 'menu');
      el.setAttribute('aria-expanded', 'false');
      document.body.append(el);
      const inner = el.shadowRoot.querySelector('button');
      const first = inner.getAttribute('aria-haspopup') + inner.getAttribute('aria-expanded');
      el.setAttribute('aria-expanded', 'true');
      const second = inner.getAttribute('aria-expanded');
      el.removeAttribute('aria-expanded');
      const third = inner.hasAttribute('aria-expanded');
      el.remove();
      return [first, second, third];
    })()`);
    assert.deepEqual(menu, ['menufalse', 'true', false]);

    // Form participation (REQ-0003, REQ-0004)
    const press = async (key, code, text) => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: code, text });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code });
    };
    await cdp.eval(`(() => {
      const form = document.createElement('form');
      form.id = 'form-test';
      form.innerHTML = '<fieldset><ui-input name="a" required aria-label="a"></ui-input><ui-field name="b" label="b" value="two"></ui-field>'
        + '<ui-button type="submit">Go</ui-button><ui-button type="reset">Reset</ui-button><ui-button>Plain</ui-button></fieldset>';
      window.submits = [];
      form.addEventListener('submit', (e) => { e.preventDefault(); window.submits.push([...new FormData(form)].join(';')); });
      document.body.append(form);
      form.querySelector('ui-input').focus();
    })()`);
    const inner = (n) => `document.querySelectorAll('#form-test ui-button')[${n}].shadowRoot.querySelector('button')`;
    await press('Enter', 13, '\r');
    await cdp.eval(`${inner(0)}.click()`);
    assert.deepEqual(await cdp.eval(`window.submits`), [], 'An invalid form must not submit');
    await cdp.eval(`document.querySelector('#form-test ui-input').focus()`);
    await cdp.send('Input.insertText', { text: 'one' });
    await press('Enter', 13, '\r');
    await cdp.eval(`${inner(0)}.click()`);
    await cdp.eval(`${inner(2)}.click()`);
    await cdp.eval(`document.querySelector('#form-test ui-field').focus()`);
    await press('Enter', 13, '\r');
    assert.deepEqual(await cdp.eval(`window.submits`), Array(3).fill('a,one;b,two'), 'Enter and submit each submit once; plain buttons do not');
    await cdp.eval(`(() => { document.querySelector('#form-test ui-field').addEventListener('keydown', (e) => e.preventDefault(), { once: true }); window.submits = []; })()`);
    await press('Enter', 13, '\r');
    await cdp.eval(`document.querySelector('#form-test ui-button').setAttribute('busy', '')`);
    await press('Enter', 13, '\r');
    assert.deepEqual(await cdp.eval(`window.submits`), [], 'A prevented keydown or inactive submit button must not submit');
    const after = await cdp.eval(`(() => {
      const form = document.getElementById('form-test');
      form.querySelector('ui-field').shadowRoot.querySelector('ui-input').value = 'changed';
      ${inner(1)}.click();
      const reset = [form.querySelector('ui-input').value, form.querySelector('ui-field').value];
      form.querySelector('fieldset').disabled = true;
      const off = [form.querySelector('ui-input').shadowRoot.querySelector('input').disabled,
        form.querySelector('ui-field').shadowRoot.querySelector('ui-input').shadowRoot.querySelector('input').disabled, ${inner(0)}.disabled];
      const data = [...new FormData(form)].length;
      form.remove();
      return { reset, off, data };
    })()`);
    assert.deepEqual(after, { reset: ['', 'two'], off: [true, true, true], data: 0 });

    // Clearable search (REQ-0004)
    await cdp.eval(`(() => {
      const bar = document.createElement('ui-search-bar');
      bar.id = 'clear-test';
      for (const a of ['compact', 'clearable']) bar.setAttribute(a, '');
      bar.value = 'abc';
      window.inputs = [];
      window.escapes = 0;
      window.presses = 0;
      bar.addEventListener('ui-input', (e) => window.inputs.push(e.detail.value));
      bar.addEventListener('ui-press', () => { window.presses += 1; });
      bar.addEventListener('keydown', () => { window.escapes += 1; });
      document.body.append(bar);
      bar.shadowRoot.querySelector('.clear').shadowRoot.querySelector('button').click();
    })()`);
    const clearState = `(() => { const b = document.getElementById('clear-test'); return [b.value, b.shadowRoot.querySelector('.clear').hidden,
      document.activeElement === b && b.shadowRoot.activeElement?.localName, window.inputs.join('|'), window.escapes, window.presses]; })()`;
    assert.deepEqual(await cdp.eval(clearState), ['', true, 'ui-input', '', 0, 0]);
    assert.equal(await cdp.eval(`window.inputs.length`), 1, 'Clearing is reported once');
    await cdp.send('Input.insertText', { text: 'x' });
    assert.deepEqual((await cdp.eval(clearState)).slice(0, 2), ['x', false]);
    await press('Escape', 27);
    assert.deepEqual(await cdp.eval(clearState), ['', true, 'ui-input', '|x|', 0, 0]);
    await press('Escape', 27);
    assert.equal(await cdp.eval(`window.escapes`), 1, 'Escape in an empty search reaches the page');
    await cdp.eval(`document.getElementById('clear-test').remove()`);

    // 6b. Reading molecules: article, comic strip, date stepper and verdict (REQ-0009)
    const reading = await cdp.eval(`(() => {
      const out = {};
      const art = document.createElement('ui-article');
      art.setAttribute('headline', 'Linked');
      art.setAttribute('href', 'https://example.org/');
      art.setAttribute('size', 'lead');
      document.body.append(art);
      const h = art.shadowRoot.querySelector('ui-heading').shadowRoot.querySelector('.heading');
      const link = art.shadowRoot.querySelector('ui-link');
      out.articleHeading = h.localName;
      out.articleLink = !link.hidden && link.shadowRoot.querySelector('a').getAttribute('href');
      out.articleFont = getComputedStyle(h).fontFamily;
      art.removeAttribute('href');
      out.articlePlain = link.hidden && art.shadowRoot.querySelector('.plain').textContent;
      art.remove();

      const stepper = document.getElementById('demo-stepper');
      const btn = (el, cls) => el.shadowRoot.querySelector(cls);
      window.stepped = [];
      stepper.addEventListener('ui-change', (e) => window.stepped.push(e.detail.value));
      out.laterAtNewest = btn(stepper, '.later').hasAttribute('disabled');
      btn(stepper, '.earlier').shadowRoot.querySelector('button').click();
      btn(stepper, '.earlier').shadowRoot.querySelector('button').click();
      out.earlierAtOldest = btn(stepper, '.earlier').hasAttribute('disabled');
      btn(stepper, '.later').shadowRoot.querySelector('button').click();
      out.stepped = window.stepped.join('|');
      out.stepperDate = btn(stepper, '.date').textContent;

      const verdict = document.getElementById('demo-verdict');
      window.verdicts = [];
      verdict.addEventListener('ui-verdict', (e) => window.verdicts.push(e.detail.value + ':' + e.detail.reason));
      btn(verdict, '.like').shadowRoot.querySelector('button').click();
      out.likePressed = btn(verdict, '.like').getAttribute('aria-pressed');
      out.whyShown = !btn(verdict, '.why').hidden;
      return out;
    })()`);
    assert.equal(reading.articleHeading, 'h2');
    assert.equal(reading.articleLink, 'https://example.org/');
    assert.match(reading.articleFont, /Newsreader/);
    assert.equal(reading.articlePlain, 'Linked');
    assert.equal(reading.laterAtNewest, true, 'Later is disabled on the newest date');
    assert.equal(reading.earlierAtOldest, true, 'Earlier is disabled on the oldest date');
    assert.equal(reading.stepped, '2026-12-12|2026-12-10|2026-12-12', 'The stepper skips dates that are not listed');
    assert.equal(reading.stepperDate, 'Sat 12 Dec');
    assert.equal(reading.likePressed, 'true');
    assert.equal(reading.whyShown, true);
    await until(cdp, `document.getElementById('demo-verdict').shadowRoot.activeElement?.localName === 'ui-input'`);
    await cdp.send('Input.insertText', { text: 'funny' });
    await press('Enter', 13);
    assert.deepEqual(await cdp.eval(`window.verdicts`), ['like:', 'like:funny'], 'One report for the tap, one for the reason');
    await cdp.eval(`(() => { const v = document.getElementById('demo-verdict'); v.shadowRoot.querySelector('.like').shadowRoot.querySelector('button').click(); })()`);
    assert.deepEqual(await cdp.eval(`[window.verdicts.at(-1), document.getElementById('demo-verdict').value]`), [':', ''], 'Tapping like again clears it');

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    const strip = await cdp.eval(`(() => {
      const s = document.getElementById('demo-strip');
      s.scrollIntoView();
      const scroll = s.shadowRoot.querySelector('ui-scroll').shadowRoot.querySelector('.scroll');
      const caps = [...s.querySelectorAll('[slot="caption"]')].map((c) => c.getBoundingClientRect());
      const img = s.shadowRoot.querySelector('ui-image').getBoundingClientRect();
      return { overflow: scroll.scrollWidth > scroll.clientWidth, rows: new Set(caps.map((r) => Math.round(r.top))).size,
        underPanels: caps.every((r, i) => Math.abs(r.left - (img.left + (img.width / 4) * i)) < 2) };
    })()`);
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    assert.deepEqual(strip, { overflow: true, rows: 1, underPanels: true }, 'Captions sit under their panels and the strip scrolls sideways on a phone');

    // 6c. The timeline follows its times, keeps focus while work goes on and walks with the arrow keys (REQ-0010)
    const settle = `await new Promise((r) => setTimeout(r, 60));`;
    const line = await cdp.eval(`(async () => {
      const t = document.createElement('ui-timeline');
      t.id = 'test-timeline';
      t.style.width = '800px';
      const items = [{ id: 1, track: 'a', start: 1000, end: 1400, label: 'One' }, { id: 2, track: 'b', start: 1400, end: 1600, label: 'Two', state: 'failed' }, { id: 3, track: 'a', start: 1600, label: 'Three' }];
      t.setAttribute('tracks', JSON.stringify([{ id: 'a', label: 'A', tone: 3 }, { id: 'b', label: 'B' }]));
      t.setAttribute('items', JSON.stringify(items));
      t.setAttribute('now', '2000');
      document.body.append(t);
      t.scrollIntoView();
      ${settle}
      const bar = (id) => t.shadowRoot.querySelector('ui-timeline-bar[data-item="' + id + '"]');
      const box = (id) => bar(id).getBoundingClientRect();
      const [one, two, three] = [box(1), box(2), box(3)];
      const kept = bar(1);
      kept.focus();
      t.setAttribute('items', JSON.stringify([...items.slice(0, 2), { ...items[2], end: 2200 }, { id: 4, track: 'b', start: 2200, label: 'Four' }]));
      t.setAttribute('now', '3000');
      ${settle}
      window.chosen = [];
      t.addEventListener('ui-change', (e) => window.chosen.push(e.detail.value));
      return {
        ratio: one.width / two.width, order: two.left >= one.right - 1 && three.left >= two.right - 1, lanes: Math.abs(one.top - three.top) < 1 && two.top > one.bottom,
        cross: bar(2).shadowRoot.querySelector('button').textContent, live: bar(3).getAttribute('state') === 'done' && bar(4).getAttribute('state') === 'live',
        fits: (() => { const s = t.shadowRoot.querySelector('ui-scroll').shadowRoot.querySelector('.scroll'); return s.scrollWidth <= s.clientWidth; })(),
        smaller: box(1).width < one.width, focus: t.shadowRoot.activeElement === kept, stops: t.shadowRoot.querySelectorAll('ui-timeline-bar:not([tabindex])').length,
      };
    })()`);
    assert.ok(line.ratio > 1.9 && line.ratio < 2.15, `Width follows time: ${line.ratio}`);
    assert.deepEqual({ ...line, ratio: 0 }, { ratio: 0, order: true, lanes: true, cross: '✕', live: true, fits: true, smaller: true, focus: true, stops: 1 });
    await press('ArrowRight', 39);
    assert.deepEqual(await cdp.eval(`window.chosen`), [], 'Walking chooses nothing before something is chosen');
    await cdp.eval(`document.getElementById('test-timeline').setAttribute('value', '2')`);
    await press('ArrowRight', 39);
    assert.deepEqual(await cdp.eval(`(async () => { ${settle} return [window.chosen, document.getElementById('test-timeline').shadowRoot.activeElement.dataset.item]; })()`), [['3'], '3']);
    const stack = await cdp.eval(`(async () => {
      const t = document.getElementById('test-timeline');
      t.setAttribute('items', JSON.stringify([{ id: 1, track: 'a', start: 0, end: 600, label: 'One' }, { id: 2, track: 'a', start: 100, end: 300, label: 'Two' }, { id: 3, track: 'a', start: 200, end: 700, label: 'Three', state: 'failed' },
        { id: 4, track: 'a', start: 300, end: 500, label: 'Four' }, { id: 5, track: 'a', start: 700, end: 900, label: 'Five' }]));
      const look = () => {
        const [one, two, three, four, five] = [1, 2, 3, 4, 5].map((id) => t.shadowRoot.querySelector('ui-timeline-bar[data-item="' + id + '"]').getBoundingClientRect());
        const lane = t.shadowRoot.querySelector('[data-lane="ta"]').getBoundingClientRect();
        return { apart: one.bottom <= two.top && two.bottom <= three.top, reused: Math.abs(two.top - four.top) < 1, full: five.height > one.height * 1.5,
          inside: one.top >= lane.top && three.bottom <= lane.bottom, seen: Math.min(one.height, two.height, three.height) >= 5 };
      };
      ${settle}
      const wide = look();
      t.setAttribute('compact', '');
      t.style.height = '90px';
      ${settle}
      const low = look();
      t.removeAttribute('compact');
      t.style.height = '';
      return { wide, low };
    })()`);
    const stacked = { apart: true, reused: true, full: true, inside: true, seen: true };
    assert.deepEqual(stack, { wide: stacked, low: stacked }, 'Overlapping work of one track is stacked');
    const reuse = await cdp.eval(`(async () => {
      const t = document.getElementById('test-timeline');
      const old = t.getAttribute('items');
      const bar = (id) => t.shadowRoot.querySelector('ui-timeline-bar[data-item="' + id + '"]');
      const toned = bar(1).getAttribute('tone');
      t.setAttribute('items', JSON.stringify([{ id: 1, track: 'b', start: 0, end: 600, label: 'One' }]));
      ${settle}
      const neutral = !bar(1).hasAttribute('tone');
      t.setAttribute('sections', JSON.stringify([{ id: 'x', label: 'X', start: 0, end: 100 }, { id: 'z', label: 'Z', start: 200, end: 500 }, { id: 'y', label: 'Y', start: 200, end: 600 }]));
      const look = () => {
        const [x, y, z] = ['x', 'y', 'z'].map((id) => t.shadowRoot.querySelector('ui-timeline-bar[data-section="' + id + '"]').getBoundingClientRect());
        const lane = t.shadowRoot.querySelector('[data-lane="sections"]').getBoundingClientRect();
        return { apart: z.bottom <= y.top, even: Math.abs(x.height - y.height) < 1, inside: z.top >= lane.top && y.bottom <= lane.bottom, seen: Math.min(y.height, z.height) >= 14 };
      };
      ${settle}
      const wide = look();
      t.setAttribute('compact', '');
      ${settle}
      const low = look();
      t.removeAttribute('compact');
      t.removeAttribute('sections');
      t.setAttribute('items', old);
      ${settle}
      return { toned, neutral, wide, low };
    })()`);
    const rowed = { apart: true, even: true, inside: true, seen: true };
    assert.deepEqual(reuse, { toned: '3', neutral: true, wide: rowed, low: rowed }, 'A bar drops the colour of its old track, and overlapping sections are stacked, all one row high');
    const told = await cdp.eval(`(async () => {
      const t = document.getElementById('test-timeline');
      const old = t.getAttribute('items');
      t.setAttribute('max-gap', '300');
      t.setAttribute('items', JSON.stringify([{ id: 1, track: 'a', start: 0, end: 600, label: 'Builds', caption: 'Build', tone: 5 }, { id: 2, track: 'a', start: 620, end: 630, label: 'Tests', caption: 'Test the whole thing' },
        { id: 3, track: 'b', start: 640, end: 5640, label: 'Waits', caption: 'You', state: 'waiting' }, { id: 4, track: 'a', start: 5640, end: 5900, label: 'Merges' }]));
      t.setAttribute('now', '5900');
      ${settle}
      const bar = (id) => t.shadowRoot.querySelector('ui-timeline-bar[data-item="' + id + '"]');
      const seen = (id) => { const b = bar(id).shadowRoot.querySelector('button').getBoundingClientRect(), c = bar(id).shadowRoot.querySelector('.caption'); const r = document.createRange(); r.selectNodeContents(c); return r.getBoundingClientRect().top < b.bottom - 4 && r.getBoundingClientRect().top < c.getBoundingClientRect().bottom - 1; };
      const wide = (id) => bar(id).getBoundingClientRect().width;
      const out = { tones: [bar(1).getAttribute('tone'), bar(4).getAttribute('tone')], fits: seen(1), cut: seen(2), name: bar(3).shadowRoot.querySelector('button').getAttribute('aria-label'), short: wide(3) < wide(1) / 2 && wide(3) > 4,
        pause: [...t.shadowRoot.querySelectorAll('.pause')].map((x) => x.textContent) };
      t.removeAttribute('max-gap');
      t.setAttribute('items', old);
      t.setAttribute('now', '3000');
      ${settle}
      return out;
    })()`);
    assert.deepEqual(told, { tones: ['5', '3'], fits: true, cut: false, name: 'Waits, waiting', short: true, pause: ['+83 min'] }, 'Bars carry a caption that fits, a colour of their own and a wait, and a pause says how long it was');
    const details = await cdp.eval(`(async () => {
      const t = document.getElementById('test-timeline');
      const old = { items: t.getAttribute('items'), width: t.style.width };
      const bar = (id) => t.shadowRoot.querySelector('ui-timeline-bar[data-item="' + id + '"]');
      const word = (id) => { const b = bar(id).shadowRoot, w = b.querySelector('.word').getBoundingClientRect(), c = b.querySelector('.caption').getBoundingClientRect(), box = b.querySelector('button').getBoundingClientRect();
        return !w.height || w.top >= c.bottom - 1 ? 'hidden' : w.top >= box.top - 1 && w.bottom <= box.bottom + 1 && w.right <= box.right + 1 ? 'whole' : 'cut'; };
      const sign = (id) => { const c = bar(id).shadowRoot.querySelector('.caption'), r = document.createRange(); r.setStart(c.firstChild, 0); r.setEnd(c.firstChild, 1); const s = r.getBoundingClientRect(), b = bar(id).getBoundingClientRect(); return s.width > 0 && s.left >= b.left - 1 && s.right <= b.right + 1 && s.top < b.bottom; };
      const pauses = () => [...t.shadowRoot.querySelectorAll('.pause')].map((x) => x.textContent);
      const overlap = () => { const all = [...t.shadowRoot.querySelectorAll('.tick')].map((x) => x.getBoundingClientRect()).sort((a, b) => a.left - b.left); return all.some((r, i) => i && r.left < all[i - 1].right - 0.5); };
      const out = {};
      t.setAttribute('max-gap', '300');
      t.setAttribute('now', '1000');
      t.setAttribute('items', JSON.stringify([{ id: 1, track: 'a', start: 0, end: 600, label: 'Tests', caption: 'Test', state: 'failed' }, { id: 2, track: 'a', start: 620, end: 670, label: 'Tests', caption: 'Re-test' }, { id: 3, track: 'a', start: 680, end: 700, label: 'Tests', caption: 'Test', state: 'failed' }]));
      ${settle}
      out.wide = [word(1), sign(1), word(2), word(3), sign(3)];
      t.setAttribute('compact', '');
      t.style.height = '90px';
      ${settle}
      out.low = [word(1), sign(1)];
      t.removeAttribute('compact');
      t.style.height = '';
      const wait = [{ id: 1, track: 'a', start: 0, end: 600, label: 'Builds' }, { id: 2, track: 'b', start: 640, label: 'Waits', caption: 'You', state: 'waiting' }];
      t.setAttribute('items', JSON.stringify(wait));
      t.setAttribute('now', '1000');
      ${settle}
      out.early = [bar(2).getAttribute('state'), pauses()];
      out.clock = t.shadowRoot.querySelectorAll('.tick:not(.pause)').length > 2;
      t.setAttribute('now', '5640');
      ${settle}
      const line = t.shadowRoot.querySelector('.now').getBoundingClientRect();
      out.late = [bar(2).getAttribute('state'), pauses(), Math.abs(bar(2).getBoundingClientRect().right - line.left) < 6, bar(2).getBoundingClientRect().width < bar(1).getBoundingClientRect().width / 2];
      t.setAttribute('items', JSON.stringify([...wait, { id: 3, track: 'a', start: 5600, label: 'Builds on' }]));
      ${settle}
      out.beside = [bar(2).getAttribute('state'), bar(3).getAttribute('state'), pauses()];
      t.setAttribute('items', JSON.stringify([wait[0], { ...wait[1], end: 5640 }]));
      t.setAttribute('now', '5700');
      ${settle}
      out.ended = pauses();
      const aside = { id: 3, track: 'a', start: 650, end: 900, label: 'Works aside' };
      t.setAttribute('items', JSON.stringify([wait[0], { ...wait[1], end: 5640 }, aside, { id: 4, track: 'a', start: 5640, end: 5900, label: 'Merges' }]));
      t.setAttribute('now', '5900');
      ${settle}
      out.aside = pauses();
      t.setAttribute('items', JSON.stringify([{ ...wait[1], start: 0 }, { ...aside, start: 5000, end: 5100 }]));
      t.setAttribute('now', '10000');
      ${settle}
      out.running = pauses();
      t.setAttribute('items', JSON.stringify([{ ...wait[1], start: 0, end: 600 }, { ...aside, start: 5000, end: 5100 }]));
      t.setAttribute('now', '5100');
      ${settle}
      out.idle = pauses();
      const plain = Object.assign(document.createElement('div'), { innerHTML: '<ui-timeline-bar label="Build" state="failed"></ui-timeline-bar><ui-timeline-bar label="T1" variant="section"></ui-timeline-bar>' });
      document.body.append(plain);
      out.plain = [...plain.children].every((x) => x.getBoundingClientRect().height >= 16);
      plain.remove();
      const busy = Array.from({ length: 14 }, (_, i) => ({ id: i, track: 'a', start: i * 5000, end: i * 5000 + 200 + i * 40, label: 'Works' }));
      t.setAttribute('items', JSON.stringify(busy));
      t.setAttribute('now', String(13 * 5000 + 800));
      out.overlap = [];
      for (const width of ['800px', '600px', '340px']) { t.style.width = width; ${settle} ${settle} out.overlap.push(overlap(), pauses().length > 0); }
      t.style.width = '340px';
      t.style.display = 'none';
      t.setAttribute('now', String(13 * 5000 + 801));
      ${settle}
      t.style.display = '';
      ${settle} ${settle}
      out.shown = !overlap();
      t.style.setProperty('--timeline-head-width', '200px');
      ${settle} ${settle}
      out.narrowed = !overlap();
      t.style.removeProperty('--timeline-head-width');
      out.fewer = pauses().length < 13;
      t.setAttribute('max-gap', '20');
      t.setAttribute('items', JSON.stringify([{ id: 1, track: 'a', start: 0, end: 60, label: 'One' }, { id: 2, track: 'a', start: 85, end: 145, label: 'Two' }]));
      t.setAttribute('now', '145');
      ${settle}
      out.seconds = pauses();
      t.removeAttribute('max-gap');
      t.style.width = old.width;
      t.setAttribute('items', old.items);
      t.setAttribute('now', '3000');
      ${settle}
      return out;
    })()`);
    assert.deepEqual(details, {
      wide: ['whole', true, 'hidden', 'hidden', true], low: ['hidden', true], early: ['waiting', []], late: ['waiting', ['+83 min'], true, true], beside: ['waiting', 'live', ['+83 min']],
      overlap: [false, true, false, true, false, true], fewer: true, seconds: ['+25 s'],
      ended: ['+83 min'], aside: ['+83 min'], running: ['+83 min', '+3 h'], idle: ['+81 min'], plain: true, shown: true, narrowed: true, clock: true,
    }, 'Captions are whole or gone, a running wait stays a wait with its length, and labels never cover each other');
    const tall = await cdp.eval(`(async () => {
      const t = document.getElementById('test-timeline');
      const lane = () => Math.round(t.shadowRoot.querySelector('[data-lane="tb"]').getBoundingClientRect().height);
      const inside = () => [...t.shadowRoot.querySelectorAll('.lane')].at(-1).getBoundingClientRect().bottom <= t.getBoundingClientRect().bottom + 1;
      t.style.height = '400px';
      ${settle}
      const before = lane();
      t.style.setProperty('--timeline-row-height', '110px');
      ${settle}
      const asked = lane();
      t.setAttribute('compact', '');
      t.style.height = '110px';
      ${settle}
      const low = { shrinks: lane() < 60, inside: inside() };
      t.removeAttribute('compact');
      t.style.removeProperty('--timeline-row-height');
      t.style.height = '';
      ${settle}
      return { taller: asked > before + 20 && Math.abs(asked - 110) <= 2, low };
    })()`);
    assert.deepEqual(tall, { taller: true, low: { shrinks: true, inside: true } }, 'A page can ask for taller lanes');
    const pause = await cdp.eval(`(async () => {
      const t = document.getElementById('test-timeline');
      t.setAttribute('items', JSON.stringify([{ id: 1, track: 'a', start: 0, end: 600, label: 'One' }, { id: 2, track: 'a', start: 90000, end: 90600, label: 'Two' }]));
      t.style.setProperty('--timeline-min-width', '1600px');
      ${settle}
      const area = t.shadowRoot.querySelector('ui-scroll').shadowRoot.querySelector('.scroll');
      const left = () => area.scrollWidth - area.clientWidth - area.scrollLeft;
      const newest = area.scrollWidth > area.clientWidth && left() < 2;
      area.scrollLeft = 100;
      ${settle}
      t.setAttribute('now', '90700');
      t.style.width = '780px';
      ${settle}
      const stays = area.scrollLeft === 100;
      t.style.removeProperty('--timeline-min-width');
      t.style.width = '800px';
      t.removeAttribute('now');
      t.setAttribute('max-gap', '300');
      t.setAttribute('compact', '');
      t.style.height = '90px';
      ${settle}
      const [a, b] = [...t.shadowRoot.querySelectorAll('ui-timeline-bar')].map((x) => x.getBoundingClientRect());
      const lanes = [...t.shadowRoot.querySelectorAll('.lane')].at(-1).getBoundingClientRect().bottom <= t.getBoundingClientRect().bottom + 1;
      t.setAttribute('items', '[]');
      ${settle}
      const empty = !t.shadowRoot.querySelector('ui-empty-state').hidden;
      t.remove();
      return { short: b.left - a.right < a.width / 5, same: Math.abs(a.width - b.width) < 2, lanes, empty, newest, stays };
    })()`);
    assert.deepEqual(pause, { short: true, same: true, lanes: true, empty: true, newest: true, stays: true });

    // 6d. Interface sounds can be heard, stay quiet and obey mute (REQ-0011)
    const cues = await cdp.eval(`(async () => {
      const Cue = customElements.get('ui-cue');
      const peaks = {};
      for (const name of Cue.cues) {
        const ctx = new OfflineAudioContext(1, 48000 * 2.5, 48000);
        Cue.render(ctx, ctx.destination, name, 3, 0.02);
        peaks[name] = (await ctx.startRendering()).getChannelData(0).reduce((p, v) => Math.max(p, Math.abs(v)), 0);
      }
      const cue = document.getElementById('demo-cue');
      cue.setAttribute('muted', '');
      const muted = cue.play('done');
      cue.removeAttribute('muted');
      return { peaks, plays: [muted, cue.play('done'), cue.play('start'), cue.play('nonsense')] };
    })()`);
    assert.equal(Object.keys(cues.peaks).length, 8);
    for (const [name, peak] of Object.entries(cues.peaks)) assert.ok(peak > 0.02 && peak < 0.33, `${name}: ${peak}`);
    assert.deepEqual(cues.plays, [false, true, false, false]);

    // 7. Verify prefers-reduced-motion suppresses skeleton shimmer (REQ-0002)
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    const reduced = await cdp.eval(`(() => {
      const sk = document.querySelector('ui-skeleton');
      const bone = sk.shadowRoot.querySelector('.bone');
      const afterStyle = getComputedStyle(bone, '::after');
      return { display: afterStyle.display, animationName: afterStyle.animationName };
    })()`);
    assert.equal(reduced.display, 'none', 'Shimmer ::after must be hidden under prefers-reduced-motion: reduce');

    assert.deepEqual(cdp.consoleErrors, [], `Console errors: ${cdp.consoleErrors.join('; ')}`);
    assert.deepEqual(cdp.pageErrors, [], `Page errors: ${cdp.pageErrors.join('; ')}`);
    console.log('ALL_BROWSER_CHECKS_PASSED');
  } finally {
    if (cdp) {
      // A clean shutdown lets Chrome's child processes finish writing the profile.
      const exited = new Promise((resolve) => chrome.once('exit', resolve));
      cdp.send('Browser.close').catch(() => {});
      await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
      cdp.close();
    }
    await Promise.all([stop(chrome), stop(server)]);
    try {
      rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch (err) {
      // Chrome's child processes may still write here. An error thrown in finally would replace the test result.
      console.warn(`Could not remove ${userDataDir}: ${err.message}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
