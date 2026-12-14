import * as T from 'three';
import { Feature, MeshData, Point } from './model';
import { outline } from './preview';

export type DisplayStyle = 'Shaded with edges' | 'Shaded' | 'Wireframe';
export const directions = {
  Isometric: [36, 34],
  Top: [0, 90],
  Front: [0, 0],
  Right: [90, 0],
  Left: [-90, 0],
  Back: [180, 0],
  Bottom: [0, -90],
} as const;
export type View = keyof typeof directions;

// The grid stays on the XY workplane and fades into the background at grazing angles.
export function makeGrid() {
  const material = new T.ShaderMaterial({
    uniforms: { stepSize: { value: 10 }, center: { value: new T.Vector2() }, range: { value: 200 } },
    vertexShader: `
      varying vec3 world;
      void main() {
        vec4 p = modelMatrix * vec4(position, 1.);
        world = p.xyz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }`,
    fragmentShader: `
      varying vec3 world;
      uniform float stepSize, range;
      uniform vec2 center;
      float grid(vec2 p) {
        vec2 width = max(fwidth(p), vec2(1.e-6));
        vec2 delta = abs(fract(p - .5) - .5)/width;
        vec2 line = (1. - smoothstep(vec2(.0), vec2(1.), delta))
                  * (1. - smoothstep(vec2(.12),vec2(.55),width));
        return max(line.x,line.y);
      }
      void main() {
        vec2 p = world.xy/stepSize;
        float fade = 1. - smoothstep(.12, .98, length(world.xy - center)/range);
        float a = grid(p) * .18 + grid(p/5.) * .16;
        gl_FragColor = vec4(.51,.60,.72, a * fade);
      }`,
    depthWrite: false,
    transparent: true,
    side: T.DoubleSide,
  });
  return new T.Mesh(new T.PlaneGeometry(1, 1), material);
}

export function makeSolid() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const heights = new T.CanvasTexture(canvas);
  // Broad studio lights give round faces continuous highlights in orthographic views.
  const material = new T.ShaderMaterial({
    uniforms: {
      tint: { value: new T.Color() },
      size: { value: 1 },
      center: { value: new T.Vector3() },
      heights: { value: heights },
    },
    vertexShader: `
      varying vec3 n, world;
      void main() {
        n = normal;
        world = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      uniform vec3 tint, center;
      uniform float size;
      uniform sampler2D heights;
      varying vec3 n, world;
      void main() {
        vec3 N = normalize(n);
        vec3 P = (world - center)/size;
        vec3 V = vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z);
        vec3 right = vec3(viewMatrix[0].x,viewMatrix[1].x,viewMatrix[2].x);
        float u = dot(N, right);
        float top = max(0.,N.z);
        float side = 1. - abs(N.z);
        float key = max(dot(N,normalize(vec3(-.35,-.55,1.))),0.);
        float softbox = exp(-pow(abs(u+.40)*3.8,2.));
        float light = .29 + key*.54 + top*.45 + side*(.4*softbox + .14*abs(u));
        light += .24*dot(P,vec3(-.7,.7,.85));
        float rim = pow(1. - max(dot(N,V),0.), 4.);
        vec3 col = tint * max(.1,light) + (.04*top + side*(.077*softbox + .025*rim));
        // The blurred cap elevations approximate the light blocked by nearby walls.
        vec2 h = texture2D(heights, (P.xy+.022*N.xy)*.85+.5).rg;
        float delta = max(0.,h.r - h.g*(P.z+.5) - .002);
        float shade = (.18+.18*top)*(1.-exp(-26.*delta));
        gl_FragColor = vec4(col * (1.-clamp(shade,0.,.65)),1.);
        #include <colorspace_fragment>
      }`,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  return new T.Mesh(new T.BufferGeometry(), material);
}

// Profile extrusions have flat caps. Rasterize their elevations once per rebuild,
// using the green channel as a coverage mask at the boundary of the solid.
export function updateHeights(surface: ReturnType<typeof makeSolid>, data: MeshData) {
  const uniforms = surface.material.uniforms;
  const tex = uniforms['heights'].value as T.CanvasTexture;
  const canvas = tex.image as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const center = uniforms['center'].value as T.Vector3;
  const size = uniforms['size'].value;
  const scale = (canvas.width * 0.85) / size;
  const byHeight = new Map<number, Path2D>();
  const p = data.positions;
  for (let i = 0; i < data.indices.length; i += 3) {
    const a = data.indices[i] * 3,
      b = data.indices[i + 1] * 3,
      c = data.indices[i + 2] * 3;
    const z = p[a + 2];
    if (z !== p[b + 2] || z !== p[c + 2]) continue;
    if ((p[b] - p[a]) * (p[c + 1] - p[a + 1]) <= (p[c] - p[a]) * (p[b + 1] - p[a + 1])) continue;
    const path = byHeight.get(z) ?? new Path2D();
    path.moveTo(p[a], p[a + 1]);
    path.lineTo(p[b], p[b + 1]);
    path.lineTo(p[c], p[c + 1]);
    path.closePath();
    byHeight.set(z, path);
  }
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scale, -scale);
  ctx.translate(-center.x, -center.y);
  for (const [z, path] of [...byHeight].sort(([a], [b]) => a - b)) {
    ctx.fillStyle = 'rgb(' + Math.round(255 * (0.5 + (z - center.z) / size)) + ',255,0)';
    ctx.fill(path);
  }
  ctx.restore();
  ctx.save();
  ctx.filter = 'blur(8px)';
  ctx.drawImage(canvas, 0, 0);
  ctx.restore();
  tex.needsUpdate = true;
}

/** Draw the bottom footprints onto a soft transparent plane, leaving holes clear. */
export function makeShadow() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 768;
  const texture = new T.CanvasTexture(canvas);
  return new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, color: 0x32456a }),
  );
}

export function updateShadow(shadow: ReturnType<typeof makeShadow>, data: MeshData, box: T.Box3) {
  const map = shadow.material.map!;
  const canvas = map.image as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const size = box.getSize(new T.Vector3());
  const w = Math.max(size.x, size.y, size.z) * 1.55;
  const center = box.getCenter(new T.Vector3());
  const s = canvas.width / w;
  shadow.scale.set(w, w, 1);
  shadow.position.set(center.x, center.y, box.min.z);
  const path = new Path2D();
  const p = data.positions;
  for (let i = 0; i < data.indices.length; i += 3) {
    const a = data.indices[i] * 3,
      b = data.indices[i + 1] * 3,
      c = data.indices[i + 2] * 3;
    if (p[a + 2] !== box.min.z || p[b + 2] !== box.min.z || p[c + 2] !== box.min.z) continue;
    path.moveTo((p[a] - center.x) * s + 384, (center.y - p[a + 1]) * s + 384);
    path.lineTo((p[b] - center.x) * s + 384, (center.y - p[b + 1]) * s + 384);
    path.lineTo((p[c] - center.x) * s + 384, (center.y - p[c + 1]) * s + 384);
    path.closePath();
  }
  ctx.clearRect(0, 0, 768, 768);
  ctx.save();
  ctx.fillStyle = 'white';
  ctx.globalAlpha = 0.23;
  ctx.filter = 'blur(15px)';
  ctx.translate(9, 6);
  ctx.fill(path);
  ctx.globalAlpha = 0.26;
  ctx.filter = 'blur(4px)';
  ctx.translate(-6, -4);
  ctx.fill(path);
  ctx.restore();
  map.needsUpdate = true;
}

export const offsets = (f: Feature): Point[] => [[0, 0], ...(f.copies ?? [])];

export function highlight(f: Feature): number[] {
  const points = outline(f);
  const edges: number[] = [];
  for (const [dx, dy] of offsets(f)) {
    const x = f.x + dx,
      y = f.y + dy;
    points.forEach(([a, b], i) => {
      const [c, d] = points[(i + 1) % points.length];
      for (const z of [f.z, f.z + f.height]) edges.push(x + a, y + b, z, x + c, y + d, z);
      if (
        f.kind === 'polygon' ||
        (f.kind === 'rectangle' && !f.cornerRadius) ||
        (f.kind === 'circle' && i % 32 === 0)
      )
        edges.push(x + a, y + b, f.z, x + a, y + b, f.z + f.height);
    });
  }
  return edges;
}

// Attribute a picked surface to the most recent operation that made that boundary.
export function pickFeature(point: T.Vector3, features: Feature[]): string | null {
  for (const f of [...features].reverse()) {
    const tolerance = 0.001;
    if (f.hidden || point.z < f.z - tolerance || point.z > f.z + f.height + tolerance) continue;
    const end = Math.abs(point.z - f.z) < tolerance || Math.abs(point.z - f.z - f.height) < tolerance;
    const contour = outline(f);
    for (const [dx, dy] of offsets(f)) {
      const x = point.x - f.x - dx,
        y = point.y - f.y - dy;
      let inside = false;
      for (let i = 0; i < contour.length; i++) {
        const [a, b] = contour[i],
          [c, d] = contour[(i + 1) % contour.length];
        const u = c - a,
          v = d - b;
        const t = Math.min(1, Math.max(0, ((x - a) * u + (y - b) * v) / (u * u + v * v)));
        if (Math.hypot(a + t * u - x, b + t * v - y) < Math.max(0.03, Math.hypot(u, v) * 0.02))
          return f.id;
        if (b > y !== d > y && x < ((y - b) * u) / v + a) inside = !inside;
      }
      if (end && inside) return f.id;
    }
  }
  return null;
}
