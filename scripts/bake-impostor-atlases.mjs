/**
 * Bake octahedral impostor atlases for the backdrop ring.
 * Usage: node scripts/bake-impostor-atlases.mjs [baseUrl]
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const require = createRequire('/tmp/canopy-capture/package.json');
const puppeteer = require('puppeteer-core');
const baseUrl = process.argv[2] ?? 'http://127.0.0.1:5184/';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public/assets/impostors');
mkdirSync(outDir, { recursive: true });

function pngBuffer(dataUrl) {
  const b64 = dataUrl.split(',')[1];
  return Buffer.from(b64, 'base64');
}

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--use-angle=metal', '--enable-webgl', '--ignore-gpu-blocklist'],
  defaultViewport: { width: 1024, height: 1024, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.setDefaultTimeout(120000);
const errors = [];
page.on('pageerror', (err) => errors.push(String(err)));
page.on('console', (msg) => {
  if (msg.type() === 'error' && !msg.text().includes('favicon.ico') && !msg.text().includes('404')) {
    errors.push(msg.text());
  }
});
page.on('requestfailed', (req) => errors.push(`request failed ${req.url()}`));
page.on('response', (res) => {
  if (res.status() === 404 && !res.url().endsWith('/favicon.ico')) errors.push(`404 ${res.url()}`);
});

await page.goto(`${baseUrl}bake-impostors.html`, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.__impostorBake);
const baked = await page.evaluate(async () => window.__impostorBake.bakeAll());

for (const species of ['conifer', 'dragon_tree']) {
  for (const kind of ['albedo', 'normal', 'depth']) {
    const png = pngBuffer(baked[species][kind]);
    const dest = join(outDir, `${species}_${kind}.webp`);
    await sharp(png).webp({ quality: kind === 'albedo' ? 94 : 95, alphaQuality: 100 }).toFile(dest);
  }
}

writeFileSync(
  join(outDir, 'bake.json'),
  JSON.stringify(
    {
      species: ['conifer', 'dragon_tree'],
      grid: 8,
      frame: 512,
      atlas: 4096,
      hemisphere: 'upper',
      maps: ['albedo', 'normal', 'depth'],
    },
    null,
    2
  )
);

console.log(JSON.stringify({ ok: errors.length === 0, outDir, errors }, null, 2));
await browser.close();
if (errors.length) process.exit(1);
