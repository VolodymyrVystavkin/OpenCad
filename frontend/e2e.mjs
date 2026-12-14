import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = await mkdtemp(join(tmpdir(), 'opencad-'));
const port = 18765;
const url = 'http://127.0.0.1:' + port;
const compose = process.argv.includes('--compose');
const [command, ...args] = compose
  ? [
      'docker', 'compose', '--profile', 'test', 'run', '--rm', '--build', '-T',
      '--publish', '127.0.0.1:' + port + ':18765', 'tests',
      'python', '-m', 'backend.testing', '--compose',
    ]
  : ['.venv/bin/python', '-m', 'backend.testing'];
const server = spawn(command, args, {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  stdio: ['pipe', 'inherit', 'inherit'],
});
let browser;
try {
  for (let i = 0; ; i++) {
    if (i === (compose ? 1800 : 80) || server.exitCode !== null) {
      throw new Error('Could not launch localhost server');
    }
    try {
      if ((await fetch(url + '/api/health')).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => {
    console.error(error);
    errors.push(error.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      console.log(m.text());
      errors.push(m.text());
    }
  });
  page.setDefaultTimeout(9000);
  await page.goto(url);
  const capture = async (name) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(dir, name + '.png') });
  };
  console.log('Browser artifacts', dir);
  await page.getByText('Ready', { exact: true }).waitFor();
  await capture('desktop');
  const click = (text) => page.getByRole('button', { name: text, exact: true }).first().click();
  const get = (text) => page.getByText(text, { exact: true }).first();
  const byName = (name) => page.locator('input[name="' + name + '"]');
  const change = async (name, n) => {
    await byName(name).fill(String(n));
    await byName(name).press('Enter');
    await ready();
  };
  async function ready() {
    await page.waitForTimeout(100);
    await get('Ready').waitFor();
  }
  const part = page.getByTitle('Part menu');
  await click('Hub');
  await capture('edit');
  await change('radius', 56);
  await click('Undo');
  await ready();
  assert.equal(await byName('radius').inputValue(), '60');
  await click('Redo');
  await ready();
  assert.equal(await byName('radius').inputValue(), '56');
  await click('Done');
  await click('Hide Counterbores');
  await ready();
  await click('Show Counterbores');
  await ready();
  await click('Material');
  await click('Brass');
  await capture('brass');
  await click('Undo');
  await ready();
  await click('Home view');
  await click('Top view');
  await capture('top');
  const canvas = page.locator('canvas');
  const box = await canvas.boundingBox();
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  await page.mouse.click(cx + box.height * 0.175, cy);
  await get('Feature properties').waitFor();
  await click('Done');
  await click('Measure');
  await get('Select two points on the part').waitFor();
  await page.waitForTimeout(150);
  await page.mouse.click(cx + box.height * 0.16, cy);
  await page.mouse.click(cx - box.height * 0.16, cy);
  await page.getByText(/Distance [0-9.]+ mm/).waitFor();
  await page.keyboard.press('Escape');
  await click('Home view');
  await click('Undo');
  await ready();
  await click('Undo');
  await ready();
  await click('Undo');
  await ready();
  await part.click();
  await click('New part');
  await page.locator('dialog input').fill('Test plate');
  await click('Create');
  await get('Start a new part').waitFor();
  await ready();
  await click('Create sketch');
  const svg = page.locator('cad-sketch svg');
  await svg.waitFor();
  await page.waitForTimeout(150);
  await page.mouse.click(cx - 170, cy - 130);
  await page.mouse.move(cx + 170, cy + 130);
  await capture('sketch');
  await page.mouse.click(cx + 170, cy + 130);
  await ready();
  await change('width', 80);
  await change('depth', 50);
  await change('cornerRadius', 5);
  await click('Done');
  await click('Hole');
  await svg.waitFor();
  await page.waitForTimeout(150);
  await page.mouse.click(cx, cy);
  await page.mouse.click(cx + 60, cy);
  await ready();
  await change('radius', 12);
  await click('Pattern');
  await page.waitForTimeout(120);
  await byName('spacing').fill('20');
  await click('Apply linear pattern');
  await ready();
  await click('Done');
  await capture('plate');
  await click('Save');
  await get('Saved Test plate').waitFor();
  const mass = await page.locator('.properties dd').last().textContent();
  await page.reload();
  await part.click();
  await click('Open part');
  await page.locator('dialog .item').first().click();
  await ready();
  assert.equal(await page.locator('.properties dd').last().textContent(), mass);
  for (const [format, expected] of [
    ['STEP', 'ISO-10303-21'],
    ['STL', null],
    ['DXF', 'LWPOLYLINE'],
  ]) {
    await click('Export');
    const result = page.waitForEvent('download');
    await page.getByRole('button', { name: new RegExp(format) }).click();
    const dl = await result;
    const content = await readFile(await dl.path());
    assert.ok(content.length > 500);
    if (expected) assert.ok(content.includes(expected));
    else assert.equal(content.length, 84 + content.readUInt32LE(80) * 50);
  }
  await click('Sketch');
  await click('Polygon');
  await svg.waitFor();
  await page.waitForTimeout(150);
  for (const [x, y] of [
    [-90, -80],
    [90, -80],
    [0, 80],
  ])
    await page.mouse.click(cx + x, cy + y);
  await page.keyboard.press('Enter');
  await ready();
  await click('Done');
  await capture('poly');
  await click('Undo');
  await ready();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await ready();
  await capture('mobile');
  await click('Model tree');
  await click('Base plate');
  await capture('mobile-edit');
  await change('height', 15);
  await click('Done');
  assert.deepEqual(errors, []);
  console.log('OpenCad browser checks passed');
} catch (error) {
  const active = browser?.contexts()[0]?.pages()[0];
  if (active) await active.screenshot({ path: join(dir, 'error.png') });
  throw error;
} finally {
  await browser?.close();
  server.stdin.end();
}
