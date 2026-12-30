import { readFileSync } from 'node:fs';

export const snapshotCss = readFileSync(new URL('./snapshot.css', import.meta.url), 'utf8');

// Executed once in the build's private browser, after the *same* renderer as
// the downloaded report. Jenkins serves the resulting markup without scripts.
export function captureReport() {
  const root = document.getElementById('app-root');
  const header = document.querySelector('header.topbar');
  const data = JSON.parse(document.getElementById('mc-report-data').textContent);
  const cards = root.querySelectorAll('.model-card');
  if (!root.querySelector('#top-summary .kpi-grid') || cards.length !== data.models.length ||
      (data.models.some(m => m.authenticity?.antiDegradation) && !root.querySelector('.ability-grid'))) {
    throw new Error('Incomplete report');
  }

  // Never offer controls that need JS in the archived view. Native links,
  // details, radio groups and checkboxes work inside the Jenkins sandbox.
  header.querySelectorAll('button').forEach(el => el.remove());
  root.querySelectorAll('.toolbar, #catalog-search, [data-proto-filter-group], [data-card-expand-toggle], ' +
    '#model-summary-section .section-head .no-print').forEach(el => el.remove());
  root.querySelectorAll('th.sortable').forEach(th => th.classList.remove('sortable'));
  for (const row of root.querySelectorAll('tr.summary-row')) {
    const name = row.cells[0].firstElementChild;
    const link = document.createElement('a');
    link.href = '#' + row.dataset.jump;
    link.textContent = name.textContent;
    name.replaceChildren(link);
  }
  for (const card of cards) {
    const bar = card.querySelector('.tabs-bar');
    for (const btn of bar.querySelectorAll('[data-tab-target]')) {
      const key = btn.dataset.tabTarget;
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'tabs-' + card.dataset.modelCard;
      radio.defaultChecked = btn.classList.contains('active');
      const label = document.createElement('label');
      label.className = 'tab-btn';
      label.dataset.tabTarget = key;
      label.append(radio, ...btn.childNodes);
      btn.replaceWith(label);
    }
    card.querySelectorAll('.tab-panel').forEach(panel => panel.classList.remove('active'));
    const toggle = document.createElement('label');
    toggle.className = 'btn btn-sm expand-toggle';
    toggle.innerHTML = '<input type="checkbox">全部展开';
    bar.append(toggle);
  }
  for (const row of root.querySelectorAll('tr[data-toggle-probe]')) {
    const cell = row.cells[0];
    if (cell.firstChild?.nodeType === Node.TEXT_NODE) {
      cell.firstChild.data = cell.firstChild.data.replace(/^▸\s*/, '');
    }
    const label = document.createElement('label');
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.setAttribute('aria-controls', 'detail-' + row.dataset.toggleProbe);
    label.append(toggle, ...cell.childNodes);
    cell.append(label);
  }
  for (const bar of root.querySelectorAll('svg [data-tip]')) {
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = bar.dataset.tip;
    bar.prepend(title);
  }
  for (const score of root.querySelectorAll('.mc-rounds button')) {
    score.disabled = true;
    score.title = score.getAttribute('aria-label') || '';
    score.removeAttribute('aria-pressed');
  }
  // Only fragment navigation is produced by the interactive template.
  for (const el of document.querySelectorAll('.topbar *, #app-root *')) {
    for (const attr of el.getAttributeNames()) {
      if (/^on|^(src|srcdoc|action|formaction|xlink:href)$/i.test(attr) ||
          (attr === 'href' && !el.getAttribute(attr).startsWith('#'))) {
        throw new Error('Unexpected active content');
      }
    }
  }
  const footer = document.createElement('footer');
  footer.className = 'archive-links';
  footer.innerHTML = '<a href="#top-summary">返回总览 ↑</a><a href="audit.json">完整 JSON</a>' +
    '<a href="audit.md">Markdown</a><a href="digest.json">诊断摘要</a>';
  root.append(footer);

  // style-src 'self' permits a sibling stylesheet but no style attributes.
  // The offline pass also blocks inline styles. Parse each declaration list
  // on a detached element so widths and markers survive without applying it.
  const styles = new Map();
  const parser = document.createElement('span').style;
  for (const el of root.querySelectorAll('[style]')) {
    parser.cssText = el.getAttribute('style');
    const rule = parser.cssText;
    el.removeAttribute('style');
    if (!rule) continue;
    if (/[{}<>@\\]|url\s*\(/i.test(rule)) throw new Error('Unexpected style');
    if (!styles.has(rule)) styles.set(rule, 'mc-s' + styles.size);
    el.classList.add(styles.get(rule));
  }
  const css = [...styles].map(([rule, cls]) => '#app-root .' + cls + '{' + rule + '}').join('\n');
  const result = document.createElement('script');
  result.id = 'mc-snapshot';
  result.type = 'application/json';
  result.textContent = JSON.stringify({ header: header.outerHTML, body: root.innerHTML, css })
    .replaceAll('<', '\\u003c');
  document.head.replaceChildren();
  document.body.replaceChildren(result);
}

// Only pass the in-process formatHtmlReport result here, never arbitrary HTML.
// jobs.mjs also embeds these functions into the Pipeline's stdin module.
export async function renderSnapshot(html, browser) {
  const { execFile } = await import('node:child_process');
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const { promisify } = await import('node:util');
  const { randomBytes } = await import('node:crypto');
  const nonce = randomBytes(24).toString('base64');
  const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1];
  const slot = /<noscript>[\s\S]*?<\/noscript>/;
  const top = /<header class="topbar">[\s\S]*?<\/header>/;
  if (!style || !slot.test(html) || !top.test(html)) throw new Error('报告模板缺少必要区域');
  // Keep the rendering pass offline and authorize only the two template scripts.
  const policy = "default-src 'none'; script-src 'nonce-" + nonce + "'; base-uri 'none'; form-action 'none'";
  const source = html.replace('<head>', () => '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '">')
    .replace('<script>', () => '<script nonce="' + nonce + '">')
    .replace('</body>', () => '<script nonce="' + nonce + '">(' + captureReport.toString() + ')()</script></body>');
  const dir = await mkdtemp(join(tmpdir(), 'model-check-html-'));
  try {
    const file = join(dir, 'report.html');
    await writeFile(file, source, { mode: 0o600 });
    const args = ['--headless', '--disable-gpu', '--disable-dev-shm-usage', '--disable-extensions',
      '--disable-background-networking', '--disable-component-update', '--no-first-run', '--no-default-browser-check'];
    if (process.platform === 'linux') args.unshift('--no-sandbox');
    if (process.platform === 'darwin') args.push('--use-mock-keychain');
    // Isolate the profile only. Changing HOME can trigger a macOS keychain
    // relocation prompt. The Linux build agent can retry the offline pass once.
    async function dump(profile) {
      const { stdout } = await promisify(execFile)(browser, [
        ...args, '--user-data-dir=' + join(dir, profile), '--dump-dom', pathToFileURL(file).href,
      ], {
        timeout: 60000, maxBuffer: 128 * 1024 * 1024, cwd: dir,
        env: { HOME: process.env.HOME, PATH: process.env.PATH, LANG: 'en_US.UTF-8', SystemRoot: process.env.SystemRoot },
      });
      const payload = stdout.match(/<script id="mc-snapshot" type="application\/json">([\s\S]*?)<\/script>/)?.[1];
      if (!payload) throw new Error('报告未能完整渲染');
      return payload;
    }
    const payload = await dump('profile').catch(error => {
      if (process.platform !== 'linux' || ['ENOENT', 'EACCES'].includes(error.code)) throw error;
      return dump('retry');
    });
    const { header, body, css } = JSON.parse(payload);
    if (/<\/?(?:noscript|script|iframe|style|object|embed|link|base|meta)\b/i.test(header + body)) {
      throw new Error('归档正文含有意外标签');
    }
    const content = '<noscript><link rel="stylesheet" href="audit.css">' + body + '</noscript>';
    return {
      html: html.replace(top, () => header).replace(slot, () => content),
      css: style + '\n' + css + '\n' + snapshotCss,
    };
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  }
}
