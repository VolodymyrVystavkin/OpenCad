import { Component, ElementRef, computed, effect, signal, viewChild } from '@angular/core';
import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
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

type Menu = 'file' | 'sketch' | 'export' | 'view' | 'display' | 'material' | 'more';
type Dialog =
  'New part' | 'Open part' | 'Rename part' | 'Save as' | 'Help' | 'Extrude' | 'Choose feature';

@Component({
  selector: 'cad-app',
  templateUrl: './app.html',
  styleUrl: './app.css',
  imports: [Icon, Viewport, Editor, Sketch, DatePipe, DecimalPipe, NgTemplateOutlet],
  host: {
    '(window:keydown)': 'key($event)',
    '(window:resize)': 'resize()',
    '(document:pointerdown)': 'outside($event)',
    '(focusin)': 'focusIn($event)',
    '(pointerover)': 'hover($event)',
    '(pointerout)': 'leaveTip($event)',
    '(focusout)': 'hideTip()',
    '(wheel)': 'hideTip()',
    '[class.keyboard]': 'keyboard',
    '(window:beforeunload)': 'leaving($event)',
  },
})
export class App {
  viewport = viewChild.required(Viewport);
  sketch = viewChild(Sketch);
  editor = viewChild(Editor);
  modal = viewChild.required<ElementRef<HTMLDialogElement>>('modal');
  tree = viewChild<ElementRef<HTMLElement>>('tree');
  filterInput = viewChild<ElementRef<HTMLInputElement>>('filterInput');
  filterToggle = viewChild<ElementRef<HTMLButtonElement>>('filterToggle');
  panelToggle = viewChild<ElementRef<HTMLButtonElement>>('panelToggle');

  readonly doc = signal<CadDocument>(example());
  readonly mesh = signal<MeshData>({ positions: [], indices: [], edges: [], area: 0, volume: 0 });
  readonly size = computed(() => bounds(this.mesh()));
  readonly selection = signal<string | null>(null);
  readonly feature = computed(() => this.doc().features.find((f) => f.id === this.selection()));
  readonly query = signal('');
  readonly filtered = computed(() => {
    const term = this.query().trim().toLowerCase();
    const features = this.doc().features;
    return term ? features.filter((f) => f.name.toLowerCase().includes(term)) : features;
  });
  readonly allHidden = computed(
    () => this.doc().features.length > 0 && this.doc().features.every((f) => f.hidden),
  );
  readonly previewId = signal<string | null>(null);
  readonly highlight = computed(() => {
    const id = this.previewId();
    return this.feature() ?? (id ? this.filtered().find((f) => f.id === id) : undefined);
  });
  searching = false;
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
  smallScreen = this.mobile();
  keyboard = false;
  private tipTimer?: number;
  private tipUntil = 0;
  readonly tip = signal<{ text: string; x: number; y: number; instant: boolean } | null>(null);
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
    this.hideTip();
    if (this.smallScreen !== this.mobile()) {
      this.smallScreen = this.mobile();
      this.panel = !this.smallScreen;
      this.menu = null;
      this.previewId.set(null);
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
    this.hideTip();
    this.keyboard = false;
    if (!(event.target as Element).closest('[data-menu]')) this.menu = null;
  }

  focusIn(event: FocusEvent) {
    const target = event.target as Element;
    if (!target.closest('[data-menu]')?.querySelector('.menu')) this.menu = null;
    if (this.keyboard) this.showTip(target);
  }

  hover(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const button = (event.target as Element).closest('[data-tip]');
    if (button && !button.contains(event.relatedTarget as Node | null)) this.showTip(button);
  }

  leaveTip(event: PointerEvent) {
    const button = (event.target as Element).closest('[data-tip]');
    if (button && !button.contains(event.relatedTarget as Node | null)) this.hideTip();
  }

  private showTip(target: Element) {
    const text = target.getAttribute('data-tip');
    if (!text || this.menu || this.dialog || target.matches(':disabled')) return;
    this.hideTip();
    // Moving across adjacent tools should never restart the full delay.
    const instant = performance.now() < this.tipUntil || target.matches(':focus-visible');
    this.tipTimer = window.setTimeout(
      () => {
        if (!target.isConnected) return;
        const rect = target.getBoundingClientRect();
        this.tip.set({
          text,
          x: rect.left + rect.width / 2,
          y: target.closest('.top, .ribbon') ? rect.bottom + 8 : rect.top - 38,
          instant,
        });
      },
      instant ? 0 : 420,
    );
  }

  hideTip() {
    clearTimeout(this.tipTimer);
    if (this.tip()) this.tipUntil = performance.now() + 320;
    this.tip.set(null);
  }

  ngOnDestroy() {
    clearTimeout(this.tipTimer);
    clearTimeout(this.toastTimer);
  }

  togglePanel(open: boolean) {
    this.panel = open;
    this.previewId.set(null);
    if (this.keyboard) requestAnimationFrame(() => this.panelToggle()?.nativeElement.focus());
  }

  search(open: boolean) {
    this.searching = open;
    this.query.set('');
    this.previewId.set(null);
    requestAnimationFrame(() =>
      (open ? this.filterInput() : this.filterToggle())?.nativeElement.focus(),
    );
  }

  previewFeature(f: Feature, event: PointerEvent) {
    if (event.pointerType === 'mouse' && !this.drawing && this.tool === 'Select' && !this.feature())
      this.previewId.set(f.id);
  }

  toggle(menu: Menu) {
    this.hideTip();
    this.menu = this.menu === menu ? null : menu;
  }

  key(event: KeyboardEvent) {
    this.keyboard = true;
    this.hideTip();
    if (this.dialog || event.isComposing) return;
    const key = event.key.toLowerCase();
    const group = event.target instanceof Element ? event.target.closest('[data-menu]') : null;
    if (this.menu && group && (key === 'arrowdown' || key === 'arrowup')) {
      event.preventDefault();
      const items = Array.from(group.querySelectorAll<HTMLButtonElement>('.menu button:enabled'));
      const index = items.findIndex((item) => item === event.target);
      const next = key === 'arrowdown' ? index + 1 : (index <= 0 ? items.length : index) - 1;
      items[next % items.length]?.focus();
      return;
    }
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
          if (!this.drawing) this.travel(key === 'y' || event.shiftKey);
        }
        if (key === 'd' && this.feature()) {
          event.preventDefault();
          this.duplicate();
        }
      }
      return;
    }
    if (key === 'escape') {
      if (this.menu) {
        group?.querySelector<HTMLButtonElement>('button')?.focus();
        this.menu = null;
      } else if (
        this.searching &&
        this.panel &&
        (event.target === this.filterInput()?.nativeElement || !this.feature())
      )
        this.search(false);
      else if (this.smallScreen && this.panel) this.togglePanel(false);
      else this.select(null);
      return;
    }
    if (event.target instanceof HTMLInputElement || event.altKey) return;
    if (key === 'f') this.fit();
    if (this.drawing) return;
    if (key === 'delete') this.remove();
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
    this.searching = false;
    this.query.set('');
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
    this.previewId.set(null);
    this.tool = tool;
    this.drawing = null;
    if (tool !== 'Select') this.selection.set(null);
  }

  select(id: string | null) {
    this.use('Select');
    this.selection.set(id);
    if (this.mobile()) this.panel = false;
    if (id) {
      this.expanded = true;
      if (!this.filtered().some((f) => f.id === id)) this.query.set('');
      requestAnimationFrame(() =>
        this.tree()?.nativeElement.querySelector('.focus')?.scrollIntoView({ block: 'nearest' }),
      );
    }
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
    this.menu = null;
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
