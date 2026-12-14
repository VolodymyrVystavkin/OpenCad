import {
  ChangeDetectorRef,
  Component,
  ElementRef,
  OnChanges,
  SimpleChanges,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { Feature, Point } from './model';
import { Icon } from './icon';

export type Action = 'Move' | 'Fillet' | 'Pattern' | 'Mirror';
type Dimension = {
  label: string;
  key: 'x' | 'y' | 'z' | 'height' | 'width' | 'depth' | 'cornerRadius' | 'radius';
  value: number;
};

@Component({
  selector: 'cad-editor',
  imports: [Icon],
  templateUrl: './editor.html',
  styleUrl: './editor.css',
  host: { '[class.maximized]': 'maximized' },
})
export class Editor implements OnChanges {
  feature = input.required<Feature>();
  changeFeature = output<Feature>();
  close = output<void>();
  remove = output<void>();
  duplicate = output<void>();
  mirror = output<'x' | 'y'>();
  error = output<string>();
  private changes = inject(ChangeDetectorRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);
  expanded = false;
  maximized = false;
  mirroring = false;
  issue: { field: Dimension['key'] | 'pattern'; message: string } | null = null;

  dimensions = computed(() => {
    const f = this.feature();
    const dims: Dimension[] = [];
    if (f.kind === 'circle') dims.push({ label: 'Diameter', key: 'radius', value: f.radius * 2 });
    if (f.kind === 'rectangle')
      dims.push(
        { label: 'Width', key: 'width', value: f.width },
        { label: 'Length', key: 'depth', value: f.depth },
        { label: 'Corner radius', key: 'cornerRadius', value: f.cornerRadius },
      );
    dims.push(
      { label: f.operation === 'cut' ? 'Cut depth' : 'Height', key: 'height', value: f.height },
      { label: 'Center X', key: 'x', value: f.x },
      { label: 'Center Y', key: 'y', value: f.y },
      { label: 'Start Z', key: 'z', value: f.z },
    );
    return dims;
  });

  ngOnChanges({ feature }: SimpleChanges<Editor>) {
    this.issue = null;
    if (feature && feature.previousValue?.id !== feature.currentValue.id) {
      this.expanded = false;
      this.mirroring = false;
      this.host.nativeElement.querySelector('.fields')?.scrollTo(0, 0);
    }
  }

  focus(action: Action) {
    this.issue = null;
    this.expanded = action === 'Pattern';
    this.mirroring = action === 'Mirror';
    this.changes.markForCheck();
    const key = { Move: 'x', Fillet: 'cornerRadius', Pattern: 'spacing', Mirror: 'mirror' }[action];
    requestAnimationFrame(() => {
      const el = this.host.nativeElement.querySelector<HTMLElement>('[name="' + key + '"]');
      el?.focus();
      if (el instanceof HTMLInputElement) el.select();
      el?.closest('section')?.scrollIntoView({ block: 'nearest' });
    });
  }

  commitInput(target: EventTarget | null) {
    if (target instanceof HTMLInputElement) target.blur();
  }

  togglePattern(panel: HTMLElement) {
    this.issue = null;
    this.expanded = !this.expanded;
    if (this.expanded) {
      requestAnimationFrame(() => panel.scrollIntoView({ block: 'nearest' }));
    }
  }

  private report(field: Dimension['key'] | 'pattern', message: string) {
    this.issue = { field, message };
    this.error.emit(message);
  }

  update(d: Dimension, input: HTMLInputElement) {
    this.issue = null;
    const n = input.valueAsNumber;
    const f = this.feature();
    const value = d.key === 'radius' ? n / 2 : n;
    const min = d.key === 'cornerRadius' ? 0 : ['x', 'y', 'z'].includes(d.key) ? -100000 : 0.0001;
    const changed = { ...f, [d.key]: value };
    if (!Number.isFinite(value) || value < min || value > 100000) {
      input.value = String(d.value);
      this.report(d.key, 'Enter a valid dimension in millimeters.');
    } else if (
      changed.kind === 'rectangle' &&
      changed.cornerRadius > Math.min(changed.width, changed.depth) / 2
    ) {
      input.value = String(d.value);
      this.report(d.key, 'The corner radius must fit both sides.');
    } else if (n !== d.value) this.changeFeature.emit(changed);
  }

  rename(input: HTMLInputElement) {
    const name = input.value.trim() || this.feature().name;
    input.value = name;
    if (name !== this.feature().name) this.changeFeature.emit({ ...this.feature(), name });
  }

  operation(operation: 'add' | 'cut') {
    if (this.feature().operation !== operation)
      this.changeFeature.emit({ ...this.feature(), operation });
  }

  pattern(count: number, dx: number, dy: number) {
    if (
      !Number.isInteger(count) ||
      count < 1 ||
      count > 129 ||
      !Number.isFinite(dx + dy) ||
      Math.max(Math.abs(dx), Math.abs(dy)) * (count - 1) > 100000 ||
      (count > 1 && !dx && !dy)
    ) {
      this.report('pattern', 'Use 1–129 instances and a valid spacing.');
      return;
    }
    const copies: Point[] = Array.from({ length: count - 1 }, (_, i) => [(i + 1) * dx, (i + 1) * dy]);
    this.changeFeature.emit({ ...this.feature(), copies });
    this.expanded = false;
    this.host.nativeElement.querySelector<HTMLButtonElement>('.pattern')?.focus();
  }
}
