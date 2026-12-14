import { Component, ElementRef, computed, effect, signal, viewChild } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { Icon } from './icon';
import { Tool, Viewport } from './viewport';
import { directions, DisplayStyle, View } from './scene';
import { Sketch } from './sketch';
import { SketchProfile } from './sketch.geometry';
import { Action, Editor } from './editor';
import {
  CadDocument,
  Feature,
  Material,
  MeshData,
  Point,
  Profile,
  bounds,
  example,
  materials,
  reflected,
} from './model';
import * as api from './api';

type Menu = 'file' | 'sketch' | 'export' | 'view' | 'display' | 'material';
type Dialog =
  'New part' | 'Open part' | 'Rename part' | 'Save as' | 'Help' | 'Extrude' | 'Choose feature';

@Component({
  selector: 'cad-app',
  templateUrl: './app.html',
  styleUrl: './app.css',
  imports: [Icon, Viewport, Editor, Sketch, DatePipe, DecimalPipe],
  host: {
    '(window:keydown)': 'key($event)',
    '(window:resize)': 'resize()',
    '(document:pointerdown)': 'outside($event)',
    '(window:beforeunload)': 'leaving($event)',
  },
})
export class App {
  viewport = viewChild.required(Viewport);
  sketch = viewChild(Sketch);
  editor = viewChild(Editor);
  modal = viewChild.required<ElementRef<HTMLDialogElement>>('modal');

  readonly doc = signal<CadDocument>(example());
  readonly mesh = signal<MeshData>({ positions: [], indices: [], edges: [], area: 0, volume: 0 });
  readonly size = computed(() => bounds(this.mesh()));
  readonly selection = signal<string | null>(null);
  readonly feature = computed(() => this.doc().features.find((f) => f.id === this.selection()));
  readonly material = computed(() => materials[this.doc().material ?? 'aluminum']);
  readonly materials = materials;
  readonly materialList = Object.keys(materials) as Material[];
  readonly views = Object.keys(directions) as View[];
  readonly styles: DisplayStyle[] = ['Shaded with edges', 'Shaded', 'Wireframe'];
  readonly shapes = [
    { kind: 'rectangle', name: 'Rectangle', icon: 'RectangleHorizontal' },
    { kind: 'circle', name: 'Circle', icon: 'Circle' },
    { kind: 'polygon', name: 'Polygon', icon: 'Pentagon' },
  ] as const;
  readonly actions = ['Fillet', 'Move', 'Pattern', 'Mirror'] as const;
  readonly exports = [
    { format: 'step', icon: 'Box', desc: 'CAD solid' },
    { format: 'stl', icon: 'Boxes', desc: 'Triangle mesh' },
    { format: 'dxf', icon: 'Shapes', desc: 'Sketch profiles' },
  ] as const;
  private id: string = crypto.randomUUID();
  private baseline = this.doc();
  private toastTimer?: number;
  private history: CadDocument[] = [];
  private future: CadDocument[] = [];
  private readonly geometry = computed(() => this.doc().features);

  readonly building = signal(true);
  readonly local = signal(false);
  readonly modelError = signal('');
  readonly toast = signal('');
  readonly fileList = signal<api.DocumentInfo[]>([]);
  readonly offline = signal(false);
  readonly busy = signal(false);
  readonly status = signal('Example');
  private smallScreen = this.mobile();
  menu: Menu | null = null;
  dialog: Dialog | null = null;
  titleInput = '';
  expanded = true;
  properties = true;
  panel = !this.mobile();
  origin = false;
  grid = true;
  snap = true;
  tool: Tool = 'Select';
  display: DisplayStyle = 'Shaded with edges';
  drawing: Profile['kind'] | null = null;
  cutting = false;
  cursor: Point = [0, 0];
  hint = '';
  distance: number | null = null;
  action: Action = 'Move';

  constructor() {
    effect((onCleanup) => {
      const features = this.geometry();
      const controller = new AbortController();
      this.building.set(true);
      this.modelError.set('');
      const timer = setTimeout(async () => {
        try {
          const { mesh, local } = await api.build({ name: 'Model', features }, controller.signal);
          if (!controller.signal.aborted) {
            this.mesh.set(mesh);
            this.local.set(local);
          }
        } catch (error) {
          if (!controller.signal.aborted) this.modelError.set(this.message(error));
        } finally {
          if (!controller.signal.aborted) this.building.set(false);
        }
      }, 50);
      onCleanup(() => {
        clearTimeout(timer);
        controller.abort();
      });
    });
    effect(() => {
      document.title = this.doc().name + ' – OpenCad';
    });
  }

  mobile() {
    return window.innerWidth <= 760;
  }
  resize() {
    if (this.smallScreen !== this.mobile()) {
      this.smallScreen = this.mobile();
      this.panel = !this.smallScreen;
    }
  }
  get dirty() {
    return this.doc() !== this.baseline;
  }
  get canUndo() {
    return this.history.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  message(error: unknown) {
    return error instanceof Error ? error.message : 'Operation failed.';
  }
  notify(text: string) {
    clearTimeout(this.toastTimer);
    this.toast.set(text);
    this.toastTimer = window.setTimeout(() => this.toast.set(''), 3200);
  }

  leaving(event: BeforeUnloadEvent) {
    if (this.dirty) {
      event.preventDefault();
      event.returnValue = true;
    }
  }

  outside(event: PointerEvent) {
    if (!(event.target as Element).closest('[data-menu]')) this.menu = null;
  }

  toggle(menu: Menu) {
    this.menu = this.menu === menu ? null : menu;
  }

  key(event: KeyboardEvent) {
    if (this.dialog) return;
    const key = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (key === 's') {
        event.preventDefault();
        if (event.target instanceof HTMLInputElement) event.target.blur();
        this.save();
      } else if (key === 'o') {
        event.preventDefault();
        this.show('Open part');
      } else if (!(event.target instanceof HTMLInputElement)) {
        if (key === 'z' || key === 'y') {
          event.preventDefault();
          this.travel(key === 'y' || event.shiftKey);
        }
        if (key === 'd' && this.feature()) {
          event.preventDefault();
          this.duplicate();
        }
      }
      return;
    }
    if (key === 'escape') {
      if (this.menu) this.menu = null;
      else this.select(null);
      return;
    }
    if (event.target instanceof HTMLInputElement || this.drawing || event.altKey) return;
    if (key === 'delete') this.remove();
    if (key === 'f') this.fit();
    if (key === 'm') this.use('Measure');
    if (key === 'e') this.show('Extrude');
    if (key === 'r') this.draw('rectangle');
    if (key === 'c') this.draw('circle');
    if (key === 'p') this.draw('polygon');
    if (key === '?') this.show('Help');
  }

  private commit(doc: CadDocument) {
    if (
      doc.features.length > 256 ||
      doc.features.reduce((n, f) => n + 1 + (f.copies?.length ?? 0), 0) > 512
    ) {
      this.notify('Limit reached. Use up to 256 features and 512 instances.');
      return;
    }
    this.history.push(this.doc());
    if (this.history.length > 100) this.history.shift();
    this.future = [];
    this.doc.set(doc);
  }

  travel(redo = false) {
    const doc = (redo ? this.future : this.history).pop();
    if (!doc) return;
    (redo ? this.history : this.future).push(this.doc());
    this.doc.set(doc);
    if (!this.feature()) this.selection.set(null);
  }

  materialChange(material: Material) {
    this.menu = null;
    if (material !== this.doc().material) this.commit({ ...this.doc(), material });
  }

  show(dialog: Dialog) {
    this.menu = null;
    this.dialog = dialog;
    this.titleInput =
      dialog === 'New part' ? 'Untitled part' : this.doc().name + (dialog === 'Save as' ? ' copy' : '');
    const modal = this.modal().nativeElement;
    modal.showModal();
    requestAnimationFrame(() => modal.querySelector('input')?.select());
    if (dialog === 'Open part') this.loadList();
  }

  hide() {
    this.modal().nativeElement.close();
    this.dialog = null;
  }

  private replace(doc: CadDocument, status: string, id: string = crypto.randomUUID()) {
    if (this.dirty && !window.confirm('Discard your unsaved changes?')) return;
    this.hide();
    this.select(null);
    this.history = [];
    this.future = [];
    this.id = id;
    this.baseline = doc;
    this.doc.set(doc);
    this.status.set(status);
    this.expanded = true;
    this.viewport().orient('Isometric');
  }

  named(name: string) {
    name = name.trim();
    if (!name) return;
    if (this.dialog === 'New part')
      this.replace({ name, features: [], material: 'aluminum' }, 'New part');
    else if (this.dialog === 'Rename part') {
      if (this.doc().name !== name) this.commit({ ...this.doc(), name });
      this.hide();
    } else {
      this.hide();
      this.save(name);
    }
  }

  async save(copyName?: string) {
    if (this.busy()) return;
    this.menu = null;
    this.busy.set(true);
    const id = copyName ? crypto.randomUUID() : this.id;
    const source = this.doc();
    const doc = copyName ? { ...source, name: copyName } : source;
    const active = this.id;
    try {
      const info = await api.save(id, doc);
      if (active !== this.id) return;
      if (copyName && source === this.doc()) this.doc.set(doc);
      if (!copyName || doc === this.doc()) {
        this.id = id;
        this.baseline = doc;
        this.status.set(info.local ? 'In browser' : 'Saved');
      }
      this.notify(info.local ? 'Saved in this browser only.' : 'Saved ' + doc.name);
    } catch (error) {
      this.notify(this.message(error));
    } finally {
      this.busy.set(false);
    }
  }

  async loadList() {
    this.busy.set(true);
    try {
      const { list, offline } = await api.documents();
      this.fileList.set(list);
      this.offline.set(offline);
    } finally {
      this.busy.set(false);
    }
  }

  async open(item: api.DocumentInfo) {
    this.busy.set(true);
    try {
      const doc = await api.open(item);
      if (this.dialog === 'Open part') this.replace(doc, item.local ? 'In browser' : 'Saved', item.id);
    } catch {
      this.hide();
      this.notify('Could not open this part.');
    } finally {
      this.busy.set(false);
    }
  }

  sample() {
    this.replace(example(), 'Example');
  }

  async download(format: api.Format) {
    this.menu = null;
    try {
      await api.download(this.doc(), format);
    } catch (error) {
      this.notify(this.local() ? 'Start the OpenCad server to export solids.' : this.message(error));
    }
  }

  use(tool: Tool) {
    this.menu = null;
    this.tool = tool;
    this.drawing = null;
    if (tool !== 'Select') this.selection.set(null);
  }

  select(id: string | null) {
    this.use('Select');
    this.selection.set(id);
    if (this.mobile()) this.panel = false;
  }

  fit() {
    if (this.drawing) this.sketch()?.fit();
    else this.viewport().fit();
  }
  zoom(factor: number) {
    if (this.drawing) this.sketch()?.zoom(factor);
    else this.viewport().zoom(factor);
  }

  edit(f: Feature) {
    this.commit({ ...this.doc(), features: this.doc().features.map((v) => (v.id === f.id ? f : v)) });
  }

  remove() {
    if (!this.feature()) return;
    this.commit({
      ...this.doc(),
      features: this.doc().features.filter((f) => f.id !== this.selection()),
    });
    this.select(null);
  }

  private append(feature: Feature) {
    this.commit({ ...this.doc(), features: [...this.doc().features, feature] });
    this.expanded = true;
    this.select(feature.id);
    this.viewport().fit();
  }

  duplicate(axis?: 'x' | 'y') {
    const f = this.feature();
    if (!f) return;
    const name = f.name.slice(0, 110) + (axis ? ' mirror' : ' copy');
    const next = axis ? reflected(f, axis) : { ...f, x: f.x + 10, y: f.y + 10 };
    this.append({ ...next, id: crypto.randomUUID(), name, hidden: false });
  }

  toggleFeature(f: Feature) {
    this.edit({ ...f, hidden: !f.hidden });
  }

  eligible(action: Action): Feature[] {
    return this.doc().features.filter((f) => action !== 'Fillet' || f.kind === 'rectangle');
  }

  command(action: Action, chosen?: Feature) {
    this.action = action;
    const eligible = this.eligible(action);
    const f =
      chosen ??
      eligible.find((item) => item.id === this.selection()) ??
      (eligible.length === 1 ? eligible[0] : undefined);
    if (!eligible.length) {
      this.notify(
        action === 'Fillet' ? 'Create a rectangle to round its corners.' : 'Create a feature first.',
      );
    } else if (!f) this.show('Choose feature');
    else {
      this.hide();
      this.select(f.id);
      requestAnimationFrame(() => this.editor()?.focus(action));
    }
  }

  draw(kind: Profile['kind'], cut = false) {
    this.select(null);
    this.drawing = kind;
    this.cutting = cut;
  }

  profile(p: SketchProfile) {
    const { min, max, size } = this.size();
    const cut = this.cutting && !!this.mesh().positions.length;
    const prefix = cut ? (p.shape.kind === 'circle' ? 'Hole' : 'Cut') : 'Extrude';
    this.append({
      id: crypto.randomUUID(),
      name: prefix + ' ' + (this.doc().features.length + 1),
      operation: cut ? 'cut' : 'add',
      hidden: false,
      x: p.x,
      y: p.y,
      z: cut ? min[2] : max[2],
      height: cut ? size[2] : 10,
      ...p.shape,
    });
  }

  extrude(kind: 'rectangle' | 'circle') {
    this.hide();
    this.cutting = false;
    this.profile({
      x: 0,
      y: 0,
      shape:
        kind === 'rectangle' ? { kind, width: 60, depth: 40, cornerRadius: 0 } : { kind, radius: 15 },
    });
  }

  featureIcon(f: Feature) {
    return f.copies?.length
      ? 'Pattern'
      : f.operation === 'cut'
        ? 'Hole'
        : f.kind === 'circle'
          ? 'Cylinder'
          : 'Cuboid';
  }
}
