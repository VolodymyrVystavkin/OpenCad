import type { CadDocument, Point, Profile } from './model';

type Vertex = [x: number, y: number, bulge?: number];

function rectangle({ width, depth, cornerRadius: r }: Extract<Profile, { kind: 'rectangle' }>) {
  const w = width / 2,
    d = depth / 2;
  // A DXF bulge is tan(sweep / 4) for the arc to the following vertex.
  const q = Math.tan(Math.PI / 8);
  const vertices: Vertex[] = [
    [w - r, -d, q],
    [w, r - d],
    [w, d - r, q],
    [w - r, d],
    [r - w, d, q],
    [-w, d - r],
    [-w, r - d, q],
    [r - w, -d],
  ];
  // Omit zero-length arcs on sharp corners or straight spans on slots.
  return vertices.filter(([x, y], i) => {
    const next = vertices[(i + 1) % vertices.length];
    return x !== next[0] || y !== next[1];
  });
}

/** AutoCAD 2000 ASCII drawing of the active profiles at their original elevations. */
export function profilesDxf(doc: CadDocument): string {
  const tags: (string | number)[] = [];
  const write = (...pairs: (string | number)[]) => tags.push(...pairs);
  let id = 16;
  const handle = () => (id++).toString(16).toUpperCase();
  const layers = doc.features
    .filter((f) => !f.hidden)
    .map((feature, i) => ({
      feature,
      name: `${i + 1}_${feature.name.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 80)}`,
    }));

  write(
    0,
    'SECTION',
    2,
    'HEADER',
    9,
    '$ACADVER',
    1,
    'AC1015',
    9,
    '$INSUNITS',
    70,
    4,
    9,
    '$MEASUREMENT',
    70,
    1,
    0,
    'ENDSEC',
  );
  write(0, 'SECTION', 2, 'TABLES');
  const table = (name: string, count: number) => {
    const owner = handle();
    write(0, 'TABLE', 2, name, 5, owner, 330, 0, 100, 'AcDbSymbolTable', 70, count);
    return owner;
  };
  const linetypes = table('LTYPE', 1);
  write(
    0,
    'LTYPE',
    5,
    handle(),
    330,
    linetypes,
    100,
    'AcDbSymbolTableRecord',
    100,
    'AcDbLinetypeTableRecord',
    2,
    'Continuous',
    70,
    0,
    3,
    'Solid line',
    72,
    65,
    73,
    0,
    40,
    0,
    0,
    'ENDTAB',
  );
  const layerTable = table('LAYER', layers.length + 1);
  for (const name of ['0', ...layers.map((l) => l.name)]) {
    write(
      0,
      'LAYER',
      5,
      handle(),
      330,
      layerTable,
      100,
      'AcDbSymbolTableRecord',
      100,
      'AcDbLayerTableRecord',
      2,
      name,
      70,
      0,
      62,
      7,
      6,
      'Continuous',
    );
  }
  write(0, 'ENDTAB');
  const blocks = table('BLOCK_RECORD', 2);
  const spaces = ['*Model_Space', '*Paper_Space'].map((name) => ({ name, id: handle() }));
  for (const space of spaces) {
    write(
      0,
      'BLOCK_RECORD',
      5,
      space.id,
      330,
      blocks,
      100,
      'AcDbSymbolTableRecord',
      100,
      'AcDbBlockTableRecord',
      2,
      space.name,
    );
  }
  write(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'BLOCKS');
  for (const space of spaces) {
    write(
      0,
      'BLOCK',
      5,
      handle(),
      330,
      space.id,
      100,
      'AcDbEntity',
      8,
      0,
      100,
      'AcDbBlockBegin',
      2,
      space.name,
      70,
      0,
      10,
      0,
      20,
      0,
      30,
      0,
      3,
      space.name,
      1,
      '',
      0,
      'ENDBLK',
      5,
      handle(),
      330,
      space.id,
      100,
      'AcDbEntity',
      8,
      0,
      100,
      'AcDbBlockEnd',
    );
  }
  write(0, 'ENDSEC');

  write(0, 'SECTION', 2, 'ENTITIES');
  for (const { feature: f, name } of layers) {
    const offsets: Point[] = [[0, 0], ...(f.copies ?? [])];
    for (const [dx, dy] of offsets) {
      const x = f.x + dx,
        y = f.y + dy;
      write(
        0,
        f.kind === 'circle' ? 'CIRCLE' : 'LWPOLYLINE',
        5,
        handle(),
        330,
        spaces[0].id,
        100,
        'AcDbEntity',
        8,
        name,
      );
      if (f.kind === 'circle') {
        write(100, 'AcDbCircle', 10, x, 20, y, 30, f.z, 40, f.radius);
      } else {
        const vertices: Vertex[] = f.kind === 'polygon' ? f.points : rectangle(f);
        write(100, 'AcDbPolyline', 90, vertices.length, 70, 1, 38, f.z);
        for (const [vx, vy, bulge] of vertices) {
          write(10, x + vx, 20, y + vy);
          if (bulge) write(42, bulge);
        }
      }
    }
  }
  write(0, 'ENDSEC', 0, 'EOF');
  return tags.join('\r\n') + '\r\n';
}
