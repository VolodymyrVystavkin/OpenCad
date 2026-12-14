import { chromium } from 'playwright-core';
import { verifyDocumentReader } from './document-browser.mjs';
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
  const button = (text) => page.getByRole('button', { name: text, exact: true }).first();
  const click = (text) => button(text).click();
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
  await button('Select').hover();
  const tooltip = page.getByRole('tooltip');
  await tooltip.waitFor();
  assert.ok((await tooltip.boundingBox()).x >= 0);
  await part.press('Enter');
  await tooltip.waitFor({ state: 'hidden' });
  await button('New part').waitFor();
  await page.keyboard.press('ArrowDown');
  assert.ok(await button('New part').evaluate((el) => el === document.activeElement));
  await page.keyboard.press('Escape');
  await button('New part').waitFor({ state: 'hidden' });
  assert.equal(await part.getAttribute('aria-expanded'), 'false');
  assert.ok(await part.evaluate((el) => el === document.activeElement));
  await click('Filter features');
  const filter = page.getByRole('searchbox');
  await filter.fill('unknown feature');
  await button('Clear filter').waitFor();
  await filter.fill('hUB');
  await button('Hub').waitFor();
  assert.equal(await page.locator('.tree .node').count(), 1);
  await button('Hub').hover();
  assert.equal(await page.locator('cad-editor').count(), 0);
  await filter.press('Escape');
  await filter.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.tree .node:not(.origin)').count(), 7);
  await click('Hub');
  await capture('edit');
  assert.equal(await button('Hub').getAttribute('aria-pressed'), 'true');
  await click('Mirror');
  await page.locator('button[name="mirror"]:focus').waitFor();
  await change('radius', -10);
  await page.locator('cad-editor [role="alert"]').waitFor();
  assert.equal(await byName('radius').inputValue(), '60');
  assert.ok(await button('Undo').isDisabled());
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
  await click('Counterbores');
  await get('Suppressed').waitFor();
  await click('Done');
  await click('Show Counterbores');
  await ready();
  await click('Material');
  await click('Brass');
  await capture('brass');
  await click('Undo');
  await ready();
  await click('Home view');
  await button('Top view').press('Space');
  await get('Top').waitFor();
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
  const beforeHole = await page.locator('.properties dd').last().textContent();
  await click('Hole');
  await svg.waitFor();
  await page.keyboard.press('Control+z');
  await ready();
  assert.equal(await page.locator('.properties dd').last().textContent(), beforeHole);
  assert.equal(await page.locator('.tree .node:not(.origin)').count(), 1);
  assert.ok(await button('Undo').isDisabled());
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
  await click('Help');
  await button('Close').press('Enter');
  await page.locator('dialog').waitFor({ state: 'hidden' });
  assert.ok(await svg.isVisible());
  await svg.focus();
  await page.keyboard.press('Enter');
  await ready();
  await click('Done');
  await capture('poly');
  await click('Undo');
  await ready();
  await page.setViewportSize({ width: 850, height: 480 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await get('Mass').scrollIntoViewIfNeeded();
  assert.ok(await get('Mass').isVisible());
  assert.ok(await page.locator('aside').evaluate((el) => el.scrollTop === 0));
  assert.equal(await button('Select').evaluate((el) => getComputedStyle(el).transitionDuration), '0s');
  await click('Material');
  await button('Brass').waitFor();
  await page.keyboard.press('Escape');
  await capture('compact');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await ready();
  await capture('mobile');
  const ribbonFits = () => page.locator('.ribbon').evaluate((el) => el.scrollWidth <= el.clientWidth);
  assert.ok(await ribbonFits());
  await click('More');
  await click('Measure');
  await get('Select two points on the part').waitFor();
  await click('Exit tool');
  await click('Model tree');
  await click('Base plate');
  await capture('mobile-edit');
  await click('Expand properties');
  await page.locator('.workplane').waitFor({ state: 'hidden' });
  await change('height', 15);
  await click('Restore properties');
  await page.locator('.workplane').waitFor();
  await click('Done');
  await page.setViewportSize({ width: 320, height: 640 });
  await click('Sketch');
  await click('Rectangle');
  await svg.waitFor();
  assert.ok(await ribbonFits());
  await click('Model tree');
  await click('Filter features');
  await filter.waitFor();
  await page.keyboard.press('Escape');
  await filter.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await page.locator('aside').waitFor({ state: 'hidden' });
  assert.ok(await svg.isVisible());
  await click('Cancel');
  assert.deepEqual(errors, []);
  await verifyDocumentReader(browser, url);
  console.log('OpenCad browser checks passed');
} catch (error) {
  const active = browser?.contexts()[0]?.pages()[0];
  if (active) await active.screenshot({ path: join(dir, 'error.png') });
  throw error;
} finally {
  await browser?.close();
  server.stdin.end();
}
