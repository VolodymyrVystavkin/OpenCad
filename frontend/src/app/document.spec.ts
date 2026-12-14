import { describe, expect, it } from 'vitest';
import valid from '../../../contracts/part-v2.json';
import invalid from '../../../contracts/invalid-v2.json';
import legacy from '../../../contracts/legacy-parts.json';
import broken from '../../../contracts/invalid-legacy.json';
import { parsePart } from './document';
import { kernelInput, partDxf, previewPart, resolveRecipes } from './document-adapter';
import { readBrowserPart, readDocument } from './document-reader';
import { profilesDxf } from './dxf';
import { example, reflected, type CadDocument } from './model';
import { previewMesh } from './preview';

function change(path: string, bad: unknown) {
  const result = structuredClone(valid);
  const keys = path.split('.');
  let node: unknown = result;
  for (const key of keys.slice(0, -1)) node = (node as Record<string, unknown>)[key];
  (node as Record<string, unknown>)[keys[keys.length - 1]] = bad;
  return result;
}

const record = (id: string, doc: unknown) =>
  JSON.stringify({
    info: { id, name: 'Saved part', updatedAt: '2026-12-14T00:00:00Z', local: true },
    doc,
  });

function storageFor(id: string, raw: string) {
  return { getItem: (key: string) => (key === 'opencad:part:' + id ? raw : null) };
}

describe('v2 part contract', () => {
  for (const [label, path, bad] of invalid) {
    it('rejects ' + label, async () => {
      const doc = change(String(path), bad);
      expect(() => parsePart(doc)).toThrow();
      await expect(readDocument('invalid', doc)).rejects.toThrow();
    });
  }

  it('resolves the same entity twice while preserving dependencies and idle sketches', async () => {
    const part = await readDocument('shared', valid);
    expect(part).toEqual(valid);
    const resolved = resolveRecipes(part);
    expect(resolved.map((r) => r.recipe.requires)).toEqual([[], ['body'], ['body']]);
    expect(kernelInput(part)).toEqual(legacy.find((x) => x.id === 'shared')!.document);
    resolved[0].feature.copies!.push([1, 2]);
    expect(part).toEqual(valid);
  });

  it('limits sketches, entities, polygon vertices, features, copies and IDs', () => {
    for (const [path, bad] of [
      ['data.sketches', Array(513).fill(valid.data.sketches[0])],
      ['data.sketches.0.entities', Array(1025).fill(valid.data.sketches[0].entities[0])],
      ['data.sketches.2.entities.0.points', Array(257).fill([0, 0])],
      ['data.features', Array(257).fill(valid.data.features[0])],
      ['data.features.0.copies', Array(129).fill([0, 1])],
      ['data.features.0.id', 'a'.repeat(81)],
      ['data.features.0.height', Infinity],
    ] as const)
      expect(() => parsePart(change(path, bad))).toThrow();
  });

  it('limits total entities and polygon points across sketches', () => {
    const entities = Array.from({ length: 1022 }, (_, i) => ({
      id: String(i),
      kind: 'circle',
      radius: 5,
    }));
    const raw = change('data.sketches.2.entities', entities);
    expect(parsePart(raw).data.sketches[2].entities).toHaveLength(1022);
    entities.push({ id: 'extra', kind: 'circle', radius: 5 });
    expect(() => parsePart(raw)).toThrow(/Too many entities/);
    const polygons = Array.from({ length: 257 }, (_, i) => ({
      id: String(i),
      kind: 'polygon',
      points: Array(256).fill([0, 0]),
    }));
    expect(() => parsePart(change('data.sketches.2.entities', polygons))).toThrow(
      /Too many polygon points/,
    );
  });

  it('allows 512 instances and rejects larger histories and oversized UTF-8 documents', () => {
    function history(count: number, copies: number) {
      const ids = Array.from({ length: count }, (_, i) => '🔧'.repeat(77) + String(i));
      return change(
        'data.features',
        ids.map((id, i) => ({
          ...valid.data.features[0],
          id,
          inputFeatureId: ids[i - 1] ?? null,
          requires: ids.slice(0, i),
          copies: Array(copies).fill([1, 2]),
        })),
      );
    }
    expect(parsePart(history(4, 127)).data.features).toHaveLength(4);
    expect(() => parsePart(history(4, 128))).toThrow(/instances/);
    expect(() => parsePart(history(256, 0))).toThrow(/8 MiB/);
  });
});

describe('read-only legacy conversion', () => {
  it('uses the application example and the same independent mirror transformation', () => {
    expect(legacy.find((x) => x.id === 'bearing')!.document).toEqual(
      JSON.parse(JSON.stringify(example())),
    );
    const [first, second] = (legacy.find((x) => x.id === 'mirror')!.document as CadDocument).features;
    expect({
      ...JSON.parse(JSON.stringify(reflected(first, 'x'))),
      id: second.id,
      name: second.name,
    }).toEqual(second);
  });

  it('shares deterministic identifiers with Python, including Unicode keys', async () => {
    const source = legacy.find((x) => x.id === 'defaults')!.document;
    const part = await readDocument('defaults', source);
    const sketch = part.data.sketches[0];
    expect(sketch.id).toBe('sketch-ad01bf86b56cd7558ff57872f1ac579e48c77e575b259ae90b9c350c9eda55bd');
    expect(sketch.entities[0].id).toBe(
      'entity-f40d5ea8a1666c6abcc57b33beb31a77eb00bdc28ea4afd67f783833c3f87142',
    );
    expect((await readDocument('copy', source)).data.sketches[0].id).not.toBe(sketch.id);
    expect(await readDocument('copy', part)).toEqual(part);
    await expect(readDocument('../bad', source)).rejects.toThrow(/project ID/);
  });

  for (const { id, document } of legacy) {
    it('preserves ' + id + ' storage, preview and DXF', async () => {
      const raw = record(id, document);
      const storage = storageFor(id, raw);
      const first = await readBrowserPart(id, storage);
      expect(await readBrowserPart(id, storage)).toEqual(first);
      expect(first.info).toEqual(JSON.parse(raw).info);
      const part = first.document;
      expect(await readDocument(id, JSON.parse(JSON.stringify(part)))).toEqual(part);
      expect(new Set(part.data.sketches.map((s) => s.id)).size).toBe(document.features.length);
      expect(part.data.features.every((f) => !f.requires.length)).toBe(true);
      const old = document as CadDocument;
      // The existing preview expects a materialized model. Legacy JSONB may omit defaults.
      const expected: CadDocument = {
        ...old,
        material: old.material ?? 'aluminum',
        features: old.features.map((f) => ({
          ...f,
          hidden: f.hidden ?? false,
          copies: f.copies ?? [],
          ...(f.kind === 'rectangle' ? { cornerRadius: f.cornerRadius ?? 0 } : {}),
        })),
      };
      expect(kernelInput(part)).toEqual(expected);
      expect(previewPart(part)).toEqual(previewMesh(expected));
      expect(partDxf(part)).toBe(profilesDxf(expected));
      expect(storage.getItem('opencad:part:' + id)).toBe(raw);
    });
  }

  for (const { id, document } of broken) {
    it('reports invalid legacy ' + id, async () => {
      const raw = record(id, document);
      const storage = storageFor(id, raw);
      await expect(readBrowserPart(id, storage)).rejects.toThrow();
      expect(storage.getItem('opencad:part:' + id)).toBe(raw);
    });
  }

  it('reports corrupt storage and mismatched resource keys', async () => {
    await expect(readBrowserPart('a', storageFor('a', '{broken'))).rejects.toThrow();
    await expect(readBrowserPart('a', storageFor('a', record('b', valid)))).rejects.toThrow(/metadata/);
  });
});
