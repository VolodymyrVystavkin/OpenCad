import { Component, ElementRef, effect, input, output, signal, viewChild } from '@angular/core';
import * as T from 'three';
import { Feature, MeshData } from './model';
import {
  directions,
  DisplayStyle,
  highlight,
  makeGrid,
  makeShadow,
  makeSolid,
  pickFeature,
  updateHeights,
  updateShadow,
  View,
} from './scene';

type ScreenPoint = { x: number; y: number };
export type Tool = 'Select' | 'Orbit' | 'Pan' | 'Measure';

@Component({
  selector: 'cad-viewport',
  templateUrl: './viewport.html',
  styleUrl: './viewport.css',
})
export class Viewport {
  mesh = input.required<MeshData>();
  features = input.required<Feature[]>();
  selected = input<Feature>();
  display = input.required<DisplayStyle>();
  color = input.required<string>();
  grid = input(true);
  origin = input(false);
  tool = input<Tool>('Select');
  pick = output<string | null>();
  measure = output<number | null>();
  view = signal<View | 'Custom'>('Isometric');
  readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  readonly faces = signal<{ view: View; matrix: string; fill: string }[]>([]);
  readonly axes = signal<{ color: string; label: string; x: number; y: number }[]>([]);
  readonly marks = signal<ScreenPoint[]>([]);
  readonly failed = signal(false);
  readonly dragging = signal(false);
  private readonly scene = new T.Scene();
  private readonly camera = new T.OrthographicCamera();
  private readonly target = new T.Vector3();
  private readonly solid = makeSolid();
  private readonly shadow = makeShadow();
  private readonly floor = makeGrid();
  private readonly lines = new T.LineSegments(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({ color: 0x25364d }),
  );
  private readonly selection = new T.LineSegments(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({
      depthTest: false,
      transparent: true,
      color: 0x0960ff,
      opacity: 0.95,
    }),
  );
  private readonly basis = new T.AxesHelper(1);
  private readonly box = new T.Box3();
  private readonly pointers = new Map<number, T.Vector2>();
  private readonly measurements: T.Vector3[] = [];
  private press?: { start: T.Vector2; moved: boolean; pan: boolean };
  private observer?: ResizeObserver;
  private renderer?: T.WebGLRenderer;
  private width = 0;
  private height = 0;
  private scale = 1;
  private azimuth = 36;
  private elevation = 34;
  private fitted = true;
  private frame = 0;

  constructor() {
    effect(() => {
      const data = this.mesh();
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.Float32BufferAttribute(data.positions, 3));
      geo.setIndex(data.indices);
      if (data.normals?.length)
        geo.setAttribute('normal', new T.Float32BufferAttribute(data.normals, 3));
      else geo.computeVertexNormals();
      this.solid.geometry.dispose();
      this.solid.geometry = geo;
      this.lines.geometry.dispose();
      this.lines.geometry = new T.BufferGeometry().setAttribute(
        'position',
        new T.Float32BufferAttribute(data.edges, 3),
      );
      const wasEmpty = this.box.isEmpty();
      this.box.setFromBufferAttribute(geo.getAttribute('position') as T.BufferAttribute);
      if (!this.box.isEmpty()) {
        const uniforms = this.solid.material.uniforms;
        uniforms['center'].value = this.box.getCenter(new T.Vector3());
        uniforms['size'].value = this.box.getSize(new T.Vector3()).length();
        updateHeights(this.solid, data);
        updateShadow(this.shadow, data, this.box);
      }
      this.clearMeasurement();
      if (wasEmpty || this.fitted) this.fit();
      else this.render();
    });
    effect(() => {
      const f = this.selected();
      this.selection.geometry.dispose();
      this.selection.geometry = new T.BufferGeometry().setAttribute(
        'position',
        new T.Float32BufferAttribute(f && !f.hidden ? highlight(f) : [], 3),
      );
      this.render();
    });
    effect(() => {
      this.solid.material.uniforms['tint'].value.set(this.color());
      this.solid.visible = this.display() !== 'Wireframe';
      this.lines.visible = this.display() !== 'Shaded';
      this.basis.visible = this.origin();
      this.floor.visible = this.grid();
      this.render();
    });
    effect(() => {
      if (this.tool() !== 'Measure') this.clearMeasurement();
    });
  }

  ngAfterViewInit() {
    const canvas = this.canvas().nativeElement;
    try {
      this.renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      this.failed.set(true);
      return;
    }
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio * 1.5));
    this.basis.setColors(0xe64b54, 0x23a468, 0x246beb);
    this.floor.renderOrder = -3;
    this.shadow.renderOrder = -2;
    this.selection.renderOrder = 3;
    this.scene.add(this.floor, this.solid, this.shadow, this.lines, this.selection, this.basis);
    this.observer = new ResizeObserver(([entry]) => {
      this.width = entry.contentRect.width;
      this.height = entry.contentRect.height;
      if (!this.width || !this.height) return;
      this.renderer!.setSize(this.width, this.height, false);
      if (this.fitted) this.fit();
      else this.render();
    });
    this.observer.observe(canvas);
  }

  ngOnDestroy() {
    this.observer?.disconnect();
    cancelAnimationFrame(this.frame);
    this.shadow.material.map?.dispose();
    this.solid.material.uniforms['heights'].value.dispose();
    for (const item of [this.floor, this.solid, this.shadow, this.lines, this.selection]) {
      item.geometry.dispose();
      item.material.dispose();
    }
    this.basis.dispose();
    this.renderer?.dispose();
  }

  orient(view: View) {
    [this.azimuth, this.elevation] = directions[view];
    this.view.set(view);
    this.fit();
  }

  private cameraBasis() {
    const yaw = T.MathUtils.degToRad(this.azimuth),
      pitch = T.MathUtils.degToRad(this.elevation);
    const right = new T.Vector3(Math.cos(yaw), Math.sin(yaw), 0);
    const normal = new T.Vector3(
      Math.sin(yaw) * Math.cos(pitch),
      -Math.cos(yaw) * Math.cos(pitch),
      Math.sin(pitch),
    );
    const up = normal.clone().cross(right);
    return { right, up, normal };
  }

  fit() {
    this.fitted = true;
    if (!this.width || !this.height) return;
    const { right, up } = this.cameraBasis();
    const attr = this.solid.geometry.getAttribute('position');
    this.box.getCenter(this.target);
    let w = 150,
      h = 110;
    if (attr?.count) {
      // Frame the actual projection, not the unused corners of the bounding box.
      const extents = new T.Box2();
      const v = new T.Vector3(),
        p = new T.Vector2();
      for (let i = 0; i < attr.count; i++) {
        v.fromBufferAttribute(attr, i).sub(this.target);
        extents.expandByPoint(p.set(v.dot(right), v.dot(up)));
      }
      this.target.addScaledVector(right, extents.getCenter(p).x).addScaledVector(up, p.y);
      w = extents.max.x - extents.min.x;
      h = extents.max.y - extents.min.y;
    }
    this.scale = Math.min(((this.width < 640 ? 0.86 : 0.71) * this.width) / w, (0.64 * this.height) / h);
    this.render();
  }

  private render() {
    if (this.frame || !this.renderer || !this.width || !this.height) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const { right, up, normal } = this.cameraBasis();
      const camera = this.camera;
      camera.right = this.width / 2 / this.scale;
      camera.top = this.height / 2 / this.scale;
      camera.left = -camera.right;
      camera.bottom = -camera.top;
      const radius = Math.max(camera.right, camera.top);
      const distance = radius * 6 + this.box.getSize(new T.Vector3()).length();
      camera.near = 0.01;
      camera.far = 2 * distance;
      camera.position.copy(this.target).addScaledVector(normal, distance);
      camera.up.copy(up);
      camera.lookAt(this.target);
      camera.updateProjectionMatrix();
      this.shadow.visible = this.solid.visible && normal.z > 0 && !this.box.isEmpty();
      this.basis.scale.setScalar(radius * 0.85);
      const step = 10 ** Math.round(Math.log10(45 / this.scale));
      this.floor.scale.setScalar(radius * 12);
      this.floor.position.set(this.target.x, this.target.y, 0);
      this.floor.material.uniforms['range'].value = radius * 2.5;
      this.floor.material.uniforms['center'].value.set(this.target.x, this.target.y);
      this.floor.material.uniforms['stepSize'].value = step;
      this.renderer!.render(this.scene, camera);
      this.updateGizmos(right, up, normal);
      this.marks.set(
        this.measurements.map((p) => {
          const v = p.clone().project(camera);
          return { x: ((v.x + 1) * this.width) / 2, y: ((1 - v.y) * this.height) / 2 };
        }),
      );
    });
  }

  private updateGizmos(right: T.Vector3, up: T.Vector3, normal: T.Vector3) {
    const X = new T.Vector3(1, 0, 0),
      Y = new T.Vector3(0, 1, 0),
      Z = new T.Vector3(0, 0, 1);
    this.axes.set(
      [X, Y, Z].map((a, i) => ({
        label: 'XYZ'[i],
        color: ['#df4653', '#16a16c', '#3176ed'][i],
        x: a.dot(right),
        y: -a.dot(up),
      })),
    );
    const faces: [View, T.Vector3, T.Vector3, T.Vector3][] = [
      ['Top', X, Y, Z],
      ['Front', X, Z, Y.clone().negate()],
      ['Right', Y, Z, X],
      ['Left', Y.clone().negate(), Z, X.clone().negate()],
      ['Back', X.clone().negate(), Z, Y],
      ['Bottom', X, Y.clone().negate(), Z.clone().negate()],
    ];
    this.faces.set(
      faces
        .filter(([, , , n]) => normal.dot(n) > 0.0001)
        .map(([view, u, v, n]) => {
          const start = n.clone().sub(u).add(v).multiplyScalar(29);
          return {
            view,
            fill: n.z ? '#fff' : n.x ? '#dae2ef' : '#eff3f9',
            matrix:
              'matrix(' +
              [
                right.dot(u),
                -up.dot(u),
                -right.dot(v),
                up.dot(v),
                56 + start.dot(right),
                56 - start.dot(up),
              ].join(' ') +
              ')',
          };
        }),
    );
  }

  private pan(x: number, y: number) {
    this.fitted = false;
    const { right, up } = this.cameraBasis();
    this.target.addScaledVector(right, -x / this.scale).addScaledVector(up, y / this.scale);
    this.render();
  }

  zoom(factor: number, x = 0, y = 0) {
    const previous = this.scale;
    this.scale = T.MathUtils.clamp(previous * factor, 0.00002, 50000);
    this.pan(x * (1 - this.scale / previous), y * (1 - this.scale / previous));
  }

  wheel(event: WheelEvent) {
    event.preventDefault();
    this.zoom(
      Math.exp(-T.MathUtils.clamp(event.deltaY, -150, 150) * 0.002),
      event.offsetX - this.width / 2,
      event.offsetY - this.height / 2,
    );
  }

  down(event: PointerEvent) {
    const p = new T.Vector2(event.offsetX, event.offsetY);
    this.canvas().nativeElement.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, p);
    this.press = {
      start: p,
      moved: this.pointers.size > 1,
      pan: event.button !== 0 || event.shiftKey || this.tool() === 'Pan',
    };
  }

  move(event: PointerEvent) {
    const old = this.pointers.get(event.pointerId);
    if (!this.press || !old) return;
    const p = new T.Vector2(event.offsetX, event.offsetY);
    if (!this.press.moved && this.press.start.distanceTo(p) < 3) return;
    this.press.moved = true;
    this.dragging.set(true);
    this.pointers.set(event.pointerId, p);
    const dx = p.x - old.x,
      dy = p.y - old.y;
    if (this.pointers.size === 2) {
      const other = [...this.pointers.values()].find((v) => v !== p)!;
      this.zoom(p.distanceTo(other) / Math.max(1, old.distanceTo(other)));
      this.pan(dx / 2, dy / 2);
    } else if (this.press.pan) this.pan(dx, dy);
    else {
      this.view.set('Custom');
      this.azimuth -= dx * 0.38;
      this.elevation = T.MathUtils.clamp(this.elevation + dy * 0.38, -90, 90);
      this.fitted = false;
      this.render();
    }
  }

  up(event: PointerEvent) {
    this.pointers.delete(event.pointerId);
    if (this.pointers.size) return;
    this.dragging.set(false);
    const press = this.press;
    this.press = undefined;
    if (!press || press.moved || press.pan || event.type === 'pointercancel') return;
    const ray = new T.Raycaster();
    ray.setFromCamera(
      new T.Vector2((event.offsetX * 2) / this.width - 1, 1 - (event.offsetY * 2) / this.height),
      this.camera,
    );
    const point = ray.intersectObject(this.solid)[0]?.point;
    if (this.tool() === 'Measure') {
      if (!point) return;
      if (this.measurements.length === 2) this.clearMeasurement();
      this.measurements.push(point);
      this.measure.emit(this.measurements.length === 2 ? this.measurements[0].distanceTo(point) : null);
      this.render();
    } else if (this.tool() === 'Select')
      this.pick.emit(point ? pickFeature(point, this.features()) : null);
  }

  distance() {
    return this.measurements[0].distanceTo(this.measurements[1]).toFixed(2);
  }

  private clearMeasurement() {
    this.measurements.length = 0;
    this.marks.set([]);
    this.measure.emit(null);
  }
}
