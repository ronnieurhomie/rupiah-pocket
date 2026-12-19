// Opens the app at phone size in headless Chrome, with outside network blocked
// (so it also proves the app copes offline). Types an amount on the keypad.
// Fails if the page throws an error or shows nothing. Saves a screenshot.
// Usage: node scripts/smoke.mjs [screenshot.png]   (needs PW_CORE = folder holding playwright-core)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(pathToFileURL(path.join(process.env.PW_CORE ?? '', 'node_modules/playwright-core/index.mjs')).href);
const root = process.cwd();
const shot = process.argv[2] ?? '/tmp/pocket-smoke.png';
const chrome = [process.env.CHROMIUM_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && fs.existsSync(p));
if (!chrome) { console.log('smoke: no Chrome found, skipped'); process.exit(0); }

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) p = path.join(root, 'index.html');
  res.setHeader('content-type', types[path.extname(p)] ?? 'application/octet-stream');
  fs.createReadStream(p).pipe(res);
}).listen(0);
const origin = `http://127.0.0.1:${server.address().port}`;

const problems = [];
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await page.route('**/*', (r) => (r.request().url().startsWith(origin) ? r.continue() : r.abort()));
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|net::ERR|Failed to fetch/i.test(m.text())) problems.push(`console error: ${m.text()}`);
  });
  await page.goto(origin + '/', { waitUntil: 'networkidle', timeout: 20000 });
  const before = (await page.locator('body').innerText()).trim();
  for (const k of ['5', '0']) await page.click(`.keypad button[data-key="${k}"]`);
  await page.waitForTimeout(400);
  const text = (await page.locator('body').innerText()).trim();
  if (text === before) problems.push('tapping 5 0 on the keypad changed nothing on screen');
  if (text.length < 20) problems.push('the page drew almost nothing');
  await page.screenshot({ path: shot });
} finally {
  await browser.close();
  server.close();
}
if (problems.length) { console.error('smoke failed:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log(`smoke ok, screenshot: ${shot}`);
