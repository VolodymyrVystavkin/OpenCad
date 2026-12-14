import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

async function fixture(name) {
  return JSON.parse(await readFile(new URL('../contracts/' + name + '.json', import.meta.url), 'utf8'));
}

// Bundle only the opt-in reader in memory. The shipped Angular build stays on v1.
export async function verifyDocumentReader(browser, url) {
  const [bundle] = await build({
    configFile: false,
    logLevel: 'error',
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(new URL('./src/app/document-reader.ts', import.meta.url)),
        formats: ['iife'],
        name: 'Reader',
      },
    },
  });
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.route('**/*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
    );
    await page.goto(url);
    await page.addScriptTag({ content: bundle.output[0].code });
    const results = await page.evaluate(
      async ({ valid, invalid, native }) => {
        const key = (id) => 'opencad:part:' + id;
        const records = [...valid, ...invalid, { id: 'native', document: native }];
        for (const { id, document } of records) {
          const info = { id, name: document.name, updatedAt: '2026-12-14T00:00:00Z', local: true };
          localStorage.setItem(key(id), JSON.stringify({ info, doc: document }));
        }
        localStorage.setItem(key('corrupt'), '{incomplete');
        const before = JSON.stringify(localStorage);
        let writes = 0;
        for (const method of ['setItem', 'removeItem', 'clear']) {
          Storage.prototype[method] = () => {
            writes++;
            throw new Error('Unexpected storage mutation');
          };
        }
        for (const { id } of valid) {
          const first = await Reader.readBrowserPart(id);
          const second = await Reader.readBrowserPart(id);
          if (first.info.id !== id || JSON.stringify(first) !== JSON.stringify(second))
            throw new Error('Unstable migration for ' + id);
        }
        const reopened = await Reader.readBrowserPart('native');
        for (const { id } of [...invalid, { id: 'corrupt' }]) {
          const accepted = await Reader.readBrowserPart(id).then(
            () => true,
            () => false,
          );
          if (accepted) throw new Error('Expected rejection of ' + id);
        }
        return { writes, unchanged: before === JSON.stringify(localStorage), part: reopened.document };
      },
      {
        valid: await fixture('legacy-parts'),
        invalid: await fixture('invalid-legacy'),
        native: await fixture('part-v2'),
      },
    );
    assert.equal(results.writes, 0);
    assert.equal(results.unchanged, true);
    assert.deepEqual(results.part, await fixture('part-v2'));
    console.log('Chrome document migration passed with zero storage writes');
  } finally {
    await context.close();
  }
}
