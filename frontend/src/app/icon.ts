import { Component, ElementRef, effect, inject, input } from '@angular/core';
import {
  Box,
  Boxes,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleHelp,
  CloudCheck,
  Copy,
  Cuboid,
  Cylinder,
  Download,
  Eye,
  EyeOff,
  FileBox,
  FilePlus2,
  FolderOpen,
  Grid2x2,
  Grid3x3,
  Hand,
  House,
  Magnet,
  Maximize,
  Mouse,
  MousePointer2,
  Move,
  Orbit,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pentagon,
  RectangleHorizontal,
  Redo2,
  Ruler,
  Save,
  Shapes,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  createElement,
  type IconNode,
} from 'lucide';

// Two-tone tool glyphs share the same 24 unit viewBox as the navigation icons.
const accent = '#2467ed';
const icons: Record<string, IconNode> = {
  Box,
  Boxes,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleHelp,
  CloudCheck,
  Copy,
  Cuboid,
  Cylinder,
  Download,
  Eye,
  EyeOff,
  FileBox,
  FilePlus2,
  FolderOpen,
  Grid2x2,
  Grid3x3,
  Hand,
  House,
  Magnet,
  Maximize,
  Mouse,
  MousePointer2,
  Move,
  Orbit,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pentagon,
  RectangleHorizontal,
  Redo2,
  Ruler,
  Save,
  Shapes,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
  Sketch: [
    ['path', { d: 'M5 21H3V4h15v3M3 16h3m-3-6h3m3-6v3', 'stroke-dasharray': '3 3' }],
    [
      'path',
      {
        d: 'm8 21 1-4L19 7a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2L12 20Z',
        stroke: accent,
        fill: '#e0ebff',
      },
    ],
    ['path', { d: 'm17 9 3 3', stroke: accent }],
  ],
  Extrude: [
    ['path', { d: 'm3 12 9 4.8 9-4.8v6l-9 4-9-4z', fill: '#dfebff' }],
    ['path', { d: 'm3 12 5-2.6m8 0 5 2.6m-9 4.8V22' }],
    ['path', { d: 'M12 12V2m-4 4 4-4 4 4', stroke: accent, 'stroke-width': 2 }],
  ],
  Hole: [
    ['path', { d: 'M2 9.5v6.2l10 5.4 10-5.4V9.5l-10-5.4z', fill: '#e3edff' }],
    ['path', { d: 'm2 9.5 10 5.3 10-5.3M12 15v6' }],
    ['ellipse', { cx: 12, cy: 9.5, rx: 3.8, ry: 2.05, fill: accent, stroke: accent }],
  ],
  Fillet: [
    ['path', { d: 'M3 4v17h17', stroke: '#8293ac', 'stroke-dasharray': '3 3' }],
    ['path', { d: 'M3 3v6a12 12 0 0 0 12 12h6', stroke: accent, 'stroke-width': 2 }],
    ['path', { d: 'm9 15 10-10m-4 0h4v4' }],
  ],
  Pattern: Grid2x2.map(([tag, a], i) => [tag, i ? a : { ...a, stroke: accent, fill: '#b5d0ff' }]),
  Mirror: [
    ['path', { d: 'M12 2v20', 'stroke-dasharray': '2 3' }],
    ['path', { d: 'M8 5 2 19h6Z' }],
    ['path', { d: 'm16 5 6 14h-6Z', stroke: accent, fill: '#d3e3ff' }],
  ],
  Origin: [
    ['path', { d: 'M10 14V2', stroke: accent }],
    ['path', { d: 'm10 14 11 6', stroke: '#e14d5d' }],
    ['path', { d: 'm10 14-8 5', stroke: '#17a465' }],
  ],
};
@Component({ selector: 'cad-icon', template: '', host: { 'aria-hidden': 'true' } })
export class Icon {
  name = input.required<string>();
  private host = inject(ElementRef<HTMLElement>);
  constructor() {
    effect(() => {
      const svg = createElement(icons[this.name()]);
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      svg.setAttribute('stroke-width', '1.8');
      this.host.nativeElement.replaceChildren(svg);
    });
  }
}
