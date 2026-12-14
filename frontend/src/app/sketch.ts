import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  input,
  output,
  signal,
  viewChild,
  type SimpleChanges,
} from '@angular/core';
import type { CadDocument, Point, Profile } from './model';
import {
  distance,
  drawingBounds,
  gridStep,
  makeProfile,
  references,
  round,
  type SketchProfile,
} from './sketch.geometry';

type Press = { start: Point; anchored: boolean; mode: 'draw' | 'pan' | 'pinch' };

@Component({
  selector: 'cad-sketch',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './sketch.html',
  styleUrl: './sketch.css',
  host: { '(window:keydown)': 'key($event)' },
})
export class Sketch {
  readonly doc = input.required<CadDocument>();
  readonly tool = input.required<Profile['kind']>();
  readonly grid = input(true);
  readonly snap = input(true);
  readonly profile = output<SketchProfile>();
  readonly cursor = output<Point>();
  readonly hint = output<string>();

  private readonly canvas = viewChild.required<ElementRef<SVGSVGElement>>('canvas');
  private readonly pointers = new Map<number, Point>();
  private press?: Press;
  private resize?: ResizeObserver;
  private readonly vertices = signal<Point[]>([]);
  private readonly pointer = signal<Point | null>(null);
  private readonly warning = signal('');
  private readonly center = signal<Point>([0, 0]);
  protected readonly panning = signal(false);
  protected readonly size = signal<Point>([0, 0]);
  protected readonly scale = signal(1);
  protected readonly items = computed(() => references(this.doc()));
  protected readonly step = computed(() => gridStep(this.scale()));
  protected readonly spacing = computed(() => this.step() * this.scale());
  protected readonly origin = computed<Point>(() => [
    this.size()[0] / 2 - this.center()[0] * this.scale(),
    this.size()[1] / 2 + this.center()[1] * this.scale(),
  ]);

  private readonly guidance = computed(() => {
    if (this.warning()) return this.warning();
    const n = this.vertices().length;
    switch (this.tool()) {
      case 'circle':
        return n ? 'Set the radius' : 'Pick the center of the circle';
      case 'rectangle':
        return n ? 'Pick the opposite corner' : 'Pick the first corner';
      case 'polygon':
        return !n
          ? 'Pick the first vertex'
          : n < 3
            ? 'Pick the next vertex'
            : 'Click the first vertex or press Enter to close';
    }
  });

  protected readonly draft = computed(() => {
    const points = this.vertices().map((p) => this.screen(p));
    const pointer = this.pointer();
    const tip = pointer && this.screen(pointer);
    const a = points[0];
    const b = tip ?? points.at(-1);
    const last = points.at(-1);
    const labels: { x: number; y: number; text: string; width: number }[] = [];
    const label = (x: number, y: number, value: number, prefix = '') => {
      const text = prefix + round(value) + ' mm';
      const width = 14 + text.length * 7;
      labels.push({
        x: Math.max(width / 2 + 4, Math.min(x, this.size()[0] - width / 2 - 4)),
        y: Math.max(16, Math.min(y, this.size()[1] - 16)),
        text,
        width,
      });
    };
    if (tip && last && distance(last, tip) > 0) {
      if (this.tool() === 'rectangle') {
        label((a[0] + tip[0]) / 2, Math.min(a[1], tip[1]) - 19, Math.abs(tip[0] - a[0]) / this.scale());
        label(Math.max(a[0], tip[0]) + 48, (a[1] + tip[1]) / 2, Math.abs(tip[1] - a[1]) / this.scale());
      } else {
        label(
          (last[0] + tip[0]) / 2,
          (last[1] + tip[1]) / 2 - 18,
          distance(last, tip) / this.scale(),
          this.tool() === 'circle' ? 'R ' : '',
        );
      }
    }
    return { a, b, tip, points, labels, radius: a && b ? distance(a, b) : 0 };
  });

  constructor() {
    effect(() => this.hint.emit(this.guidance()));
  }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['doc'] || changes['tool']) this.reset();
  }

  ngAfterViewInit() {
    this.resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      const first = this.size()[0] === 0;
      this.size.set([width, height]);
      if (first) this.fit();
    });
    this.resize.observe(this.canvas().nativeElement);
  }

  ngOnDestroy() {
    this.resize?.disconnect();
  }

  reset() {
    this.vertices.set([]);
    this.pointer.set(null);
    this.warning.set('');
    this.panning.set(false);
    this.pointers.clear();
    this.press = undefined;
  }

  fit() {
    const box = drawingBounds(this.items());
    this.center.set([box.x, box.y]);
    this.scale.set(
      this.clampScale(0.68 * Math.min(this.size()[0] / box.width, this.size()[1] / box.depth)),
    );
    this.pointer.set(null);
  }

  zoom(factor: number) {
    this.scale.update((s) => this.clampScale(s * factor));
    this.pointer.set(null);
  }

  private clampScale(scale: number) {
    return Math.min(150, Math.max(0.0001, scale));
  }

  private local(event: MouseEvent): Point {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }

  private screen(p: Point): Point {
    return [this.origin()[0] + p[0] * this.scale(), this.origin()[1] - p[1] * this.scale()];
  }

  private world(p: Point): Point {
    return [(p[0] - this.origin()[0]) / this.scale(), (this.origin()[1] - p[1]) / this.scale()];
  }

  private locate(p: Point, touch: boolean): Point {
    const [x, y] = this.world(p);
    const snap = (value: number) =>
      this.snap() ? Math.round(value / this.step()) * this.step() : round(value);
    const first = this.vertices()[0];
    const close =
      this.tool() === 'polygon' &&
      this.vertices().length >= 3 &&
      distance(p, this.screen(first)) <= (touch ? 16 : 9);
    const point: Point = close ? first : [snap(x), snap(y)];
    this.pointer.set(point);
    this.cursor.emit(point);
    return point;
  }

  // Keep the model position under the cursor or pinch midpoint stationary during zoom.
  private transform(from: Point, to: Point, factor: number) {
    const [x, y] = this.world(from);
    this.scale.update((s) => this.clampScale(s * factor));
    this.center.set([
      x - (to[0] - this.size()[0] / 2) / this.scale(),
      y + (to[1] - this.size()[1] / 2) / this.scale(),
    ]);
    this.pointer.set(null);
  }

  protected wheel(event: WheelEvent) {
    event.preventDefault();
    const p = this.local(event);
    this.transform(p, p, Math.exp(-event.deltaY * (event.deltaMode === 0 ? 0.0015 : 0.045)));
    this.locate(p, false);
  }

  protected down(event: PointerEvent) {
    if (event.button > 2 || this.pointers.size === 2) return;
    event.preventDefault();
    const p = this.local(event);
    const canvas = this.canvas().nativeElement;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, p);
    if (this.press) {
      this.press.mode = 'pinch';
      if (!this.press.anchored) this.vertices.set([]);
    } else {
      this.press = { start: p, anchored: !!this.vertices().length, mode: event.button ? 'pan' : 'draw' };
    }
    this.panning.set(this.press.mode !== 'draw');
    if (this.panning()) {
      this.pointer.set(null);
      return;
    }
    this.warning.set('');
    const point = this.locate(p, event.pointerType === 'touch');
    if (!this.press.anchored && this.tool() !== 'polygon') this.vertices.set([point]);
  }

  protected move(event: PointerEvent) {
    const p = this.local(event);
    const old = this.pointers.get(event.pointerId);
    if (!old && this.press) return;
    if (old) this.pointers.set(event.pointerId, p);
    if (old && this.panning()) {
      const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
      if (!other) return this.transform(old, p, 1);
      const mid = (q: Point): Point => [(q[0] + other[0]) / 2, (q[1] + other[1]) / 2];
      this.transform(
        mid(old),
        mid(p),
        Math.max(1, distance(p, other)) / Math.max(1, distance(old, other)),
      );
      return;
    }
    this.locate(p, event.pointerType === 'touch');
  }

  protected up(event: PointerEvent) {
    if (!this.pointers.delete(event.pointerId) || this.pointers.size || !this.press) return;
    const press = this.press;
    this.press = undefined;
    this.panning.set(false);
    if (press.mode !== 'draw') return;
    const p = this.local(event);
    const point = this.locate(p, event.pointerType === 'touch');
    const vertices = this.vertices();
    if (this.tool() === 'polygon') {
      if (vertices.length >= 3 && distance(point, vertices[0]) === 0) this.finish(vertices);
      else if (vertices.some((v) => !distance(v, point))) this.warning.set('Choose a different vertex');
      else if (vertices.length >= 256) this.warning.set('Maximum 256 vertices · Press Enter to close');
      else this.vertices.set([...vertices, point]);
    } else if (press.anchored || distance(p, press.start) >= 4) {
      this.finish([vertices[0], point]);
    }
  }

  protected cancel(event: PointerEvent) {
    if (!this.pointers.delete(event.pointerId)) return;
    if (!this.press?.anchored) this.vertices.set([]);
    this.pointers.clear();
    this.press = undefined;
    this.panning.set(false);
    this.pointer.set(null);
  }

  protected leave() {
    if (!this.press) this.pointer.set(null);
  }

  protected key(event: KeyboardEvent) {
    if (
      !this.vertices().length ||
      this.press ||
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.target instanceof Element &&
        event.target.closest(
          'button, [role="button"], dialog, input, textarea, select, [contenteditable]',
        ))
    )
      return;
    if (event.key === 'Enter' && this.tool() === 'polygon') {
      event.preventDefault();
      if (this.vertices().length >= 3) this.finish(this.vertices());
      else this.warning.set('A polygon needs at least three vertices');
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      this.vertices.update((v) => v.slice(0, -1));
      this.warning.set('');
    }
  }

  private finish(points: Point[]) {
    const profile = makeProfile(this.tool(), points);
    if (!profile) {
      this.warning.set(
        this.tool() === 'polygon'
          ? 'Check for crossing edges · Backspace removes a vertex'
          : 'Choose a different endpoint',
      );
      return;
    }
    if (Math.max(Math.abs(profile.x), Math.abs(profile.y)) > 100_000) {
      this.warning.set('Draw closer to the origin');
      return;
    }
    this.reset();
    this.profile.emit(profile);
  }
}
