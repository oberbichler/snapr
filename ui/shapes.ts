/**
 * Formen (Markierungen): Typen, Geometrie, Treffertest, Griffe und Zeichnen.
 *
 * Koordinaten sind "Dokument"-Punkte (logische Punkte, (0,0) = linke obere Ecke des Screenshots).
 * Das Screenshot-Canvas `env.shot` hat physische Pixel; `env.S` rechnet Punkte in Pixel um.
 * Dieses Modul kennt keine Oberfläche – nur Daten und Canvas.
 */

import { type Pt, type Rect, grow, inStadium, inside, norm, segDist, simplify, union } from './geometry.ts';

export type { Pt, Rect };
export { grow, inside, norm, segDist, simplify, union };

export type ArrowStyle = 'clean' | 'taper';
/**
 * Pfeil von (x1, y1) nach (x2, y2); mit Kontrollpunkt (cx, cy) gebogen (quadratische Bézierkurve).
 * `clean`: gleichmäßige Linie mit offener Spitze (CleanShot-Stil). `taper`: spitz zulaufend, gefüllt (Napkin-Stil).
 */
export interface ArrowShape {
  type: 'arrow'; x1: number; y1: number; x2: number; y2: number; cx?: number; cy?: number;
  color: string; style?: ArrowStyle; width?: number;
}
/** Darstellungsvarianten: `outline` = weiße Kontur (Skitch), `blur` = weichzeichnen statt verpixeln. */
export type BoxStyle = 'clean' | 'outline' | 'pixelate' | 'blur';
export interface BoxShape { type: 'rect' | 'highlight' | 'pixel' | 'spotlight'; x: number; y: number; w: number; h: number; color: string; style?: BoxStyle }
export interface StrokeShape { type: 'pen' | 'marker'; pts: Pt[]; color: string; width: number; style?: 'clean' | 'outline' }
export type TextStyle = 'clean' | 'outline';
/** Text. `clean`: weicher weißer Schein (CleanShot). `outline`: harte weiße Kontur mit Schatten (Skitch). */
export type TextAlign = 'left' | 'center' | 'right';
export type TextVAlign = 'top' | 'middle' | 'bottom';
/**
 * Text. Mit `align` ist (x, y) der Anker: horizontal linke Kante, Mitte oder rechte Kante (`align`),
 * vertikal Ober-, Mittel- oder Unterkante (`valign`, Standard Mitte).
 * Ohne `align` (ältere Formen) ist (x, y) die linke obere Ecke.
 */
export interface TextShape {
  type: 'text'; x: number; y: number; text: string; color: string; size: number;
  style?: TextStyle; align?: TextAlign; valign?: TextVAlign;
}
/** Call-Out im Napkin-Stil: Vergrößerung direkt über der Stelle; Kreis (rx = ry) oder Pille. */
export interface MagnifierShape { type: 'magnifier'; x: number; y: number; rx: number; ry: number; zoom: number }
/** Lupe mit abgesetzter Quelle: Quelle (sx, sy, r) wird in der Linse (lx, ly, R) gezeigt. */
export interface LensShape { type: 'lens'; sx: number; sy: number; r: number; lx: number; ly: number; R: number }

export const STAMP_KINDS = ['check', 'cross', 'question', 'exclaim', 'number'] as const;
export type StampKind = (typeof STAMP_KINDS)[number];
/** Stempel wie in Skitch: runde Blase (x, y, size) mit Symbol; optional Spitze zur Zielstelle (tx, ty). */
export interface StampShape { type: 'stamp'; x: number; y: number; tx: number; ty: number; kind: StampKind; n: number; color: string; size: number }

export type Shape = ArrowShape | BoxShape | StrokeShape | TextShape | MagnifierShape | LensShape | StampShape;
export type Tool = Shape['type'];

export type HandleId = 'lens' | 'source' | 'mx' | 'my' | 'mxy' | 'p1' | 'p2' | 'mid' | 'nw' | 'ne' | 'sw' | 'se' | 'tip';
export interface Handle extends Pt { id: HandleId; cursor: string }

/** Zeichen-Umgebung, gemeinsam für Anzeige und Export. */
export const env = {
  /** Screenshot in physischen Pixeln. */
  shot: document.createElement('canvas'),
  /** Physische Pixel pro Dokument-Punkt. */
  S: 2,
  /** Faktor für `shadowBlur` – der ignoriert die Transformationsmatrix. */
  SH: 2,
  /** Im Export wird teils anders gezeichnet (z. B. Textmarker multipliziert). */
  exporting: false,
};

const tmp = document.createElement('canvas');
const measure = document.createElement('canvas').getContext('2d')!;

export function roundRect(c: CanvasRenderingContext2D, r: Rect, rad: number): void {
  c.beginPath();
  c.roundRect(r.x, r.y, r.w, r.h, rad);
}

/** Kreis oder Pille: abgerundetes Rechteck mit Radius = halbe kürzere Seite. */
function stadium(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number): void {
  c.beginPath();
  c.roundRect(x - rx, y - ry, 2 * rx, 2 * ry, Math.min(rx, ry));
}
/** Lage eines Textblocks: linke obere Ecke, Größe und Zeilen samt Breite. */
export function textBox(s: TextShape): Rect & { lines: Array<{ text: string; w: number }> } {
  measure.font = textFont(s);
  const lines = s.text.split('\n').map((text) => ({ text, w: measure.measureText(text).width }));
  const w = Math.max(0, ...lines.map((l) => l.w));
  const h = lines.length * s.size * 1.2;
  if (!s.align) return { x: s.x, y: s.y, w, h, lines };
  const x = s.align === 'center' ? s.x - w / 2 : s.align === 'right' ? s.x - w : s.x;
  const v = s.valign ?? 'middle';
  const y = v === 'top' ? s.y : v === 'bottom' ? s.y - h : s.y - h / 2;
  return { x, y, w, h, lines };
}

export const textFont = (s: TextShape): string =>
  `700 ${s.size}px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`;

// ---------- Pfeil-Kurve ----------

/** Kontrollpunkt des Pfeils (gerade: Mitte). */
const ctrl = (s: ArrowShape): Pt => ({ x: s.cx ?? (s.x1 + s.x2) / 2, y: s.cy ?? (s.y1 + s.y2) / 2 });

/** Punkt auf der Pfeilkurve bei t ∈ [0, 1]. */
export function arrowAt(s: ArrowShape, t: number): Pt {
  const c = ctrl(s), u = 1 - t;
  return { x: u * u * s.x1 + 2 * u * t * c.x + t * t * s.x2, y: u * u * s.y1 + 2 * u * t * c.y + t * t * s.y2 };
}

/** Kurve als Polylinie mit `n` Abschnitten. */
const arrowPoints = (s: ArrowShape, n = 32): Pt[] => Array.from({ length: n + 1 }, (_, i) => arrowAt(s, i / n));

/** Stempel: Hat er eine Spitze (Ziel deutlich außerhalb der Blase)? */
export const hasTail = (s: StampShape): boolean => Math.hypot(s.tx - s.x, s.ty - s.y) > s.size * 1.2;

/** Lupe: Die Quelle ist sichtbar (und greifbar), sobald die Linse sie nicht mehr verdeckt. */
export const sourceVisible = (s: LensShape): boolean => Math.hypot(s.lx - s.sx, s.ly - s.sy) > s.R * 0.6;

// ---------- Ausdehnung, Treffer, Verschieben ----------

export function shapeBounds(s: Shape): Rect {
  switch (s.type) {
    case 'arrow':
      return grow(arrowPoints(s, 16).reduce<Rect>((r, p) => union(r, { x: p.x, y: p.y, w: 0, h: 0 }), { x: s.x1, y: s.y1, w: 0, h: 0 }), 24);
    case 'pen':
    case 'marker': {
      const xs = s.pts.map((p) => p.x), ys = s.pts.map((p) => p.y);
      const x = Math.min(...xs), y = Math.min(...ys);
      return grow({ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }, s.width);
    }
    case 'text': {
      const b = textBox(s);
      return grow({ x: b.x, y: b.y, w: b.w, h: b.h }, 6);
    }
    case 'lens':
      return grow(union(
        { x: s.lx - s.R, y: s.ly - s.R, w: 2 * s.R, h: 2 * s.R },
        { x: s.sx - s.r, y: s.sy - s.r, w: 2 * s.r, h: 2 * s.r },
      ), 12);
    case 'magnifier':
      return grow({ x: s.x - s.rx, y: s.y - s.ry, w: 2 * s.rx, h: 2 * s.ry }, 14);
    case 'stamp': {
      const body = grow({ x: s.x, y: s.y, w: 0, h: 0 }, s.size + 6);
      return hasTail(s) ? grow(union(body, { x: s.tx, y: s.ty, w: 0, h: 0 }), 6) : body;
    }
    case 'rect':
    case 'spotlight':
    case 'highlight':
    case 'pixel':
      return grow(norm(s), s.type === 'rect' || s.type === 'spotlight' ? 8 : 0);
  }
}

/** Trifft Punkt `p` die Form? `zoom` macht die Toleranz auf dem Bildschirm konstant. */
export function hit(p: Pt, s: Shape, zoom: number): boolean {
  const tol = 6 / zoom;
  switch (s.type) {
    case 'arrow': {
      const pts = arrowPoints(s, 24);
      return pts.some((q, i) => i > 0 && segDist(p, pts[i - 1]!.x, pts[i - 1]!.y, q.x, q.y) < 6 + tol);
    }
    case 'pen':
    case 'marker':
      return s.pts.some((q, i) => i > 0 && segDist(p, s.pts[i - 1]!.x, s.pts[i - 1]!.y, q.x, q.y) < s.width / 2 + tol);
    case 'rect': {
      const r = norm(s);
      return inside(p, r, 4 + tol) && !inside(p, grow(r, -6 - tol));
    }
    case 'magnifier':
      return inStadium(p, s.x, s.y, s.rx + 5, s.ry + 5);
    case 'lens':
      return Math.hypot(p.x - s.lx, p.y - s.ly) < s.R ||
        (sourceVisible(s) && Math.hypot(p.x - s.sx, p.y - s.sy) < s.r + tol);
    case 'stamp':
      return Math.hypot(p.x - s.x, p.y - s.y) < s.size + 3 ||
        (hasTail(s) && segDist(p, s.x, s.y, s.tx, s.ty) < Math.max(4, s.size * 0.35) + tol);
    case 'text':
    case 'spotlight':
    case 'highlight':
    case 'pixel':
      return inside(p, shapeBounds(s));
  }
}

/** Verschiebt `s` um (dx, dy) relativ zum Ausgangszustand `o` (gleicher Typ). Bei der Lupe wandert nur die Linse. */
export function moveShape(s: Shape, o: Shape, dx: number, dy: number): void {
  switch (s.type) {
    case 'arrow': {
      const a = o as ArrowShape;
      Object.assign(s, { x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy });
      if (a.cx !== undefined && a.cy !== undefined) { s.cx = a.cx + dx; s.cy = a.cy + dy; }
      break;
    }
    case 'pen':
    case 'marker':
      s.pts = (o as StrokeShape).pts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      break;
    case 'lens': {
      const l = o as LensShape;
      s.lx = l.lx + dx; s.ly = l.ly + dy;
      break;
    }
    case 'stamp': {
      const t = o as StampShape;
      Object.assign(s, { x: t.x + dx, y: t.y + dy, tx: t.tx + dx, ty: t.ty + dy });
      break;
    }
    case 'magnifier':
    case 'text':
    case 'rect':
    case 'spotlight':
    case 'highlight':
    case 'pixel': {
      const b = o as { x: number; y: number };
      s.x = b.x + dx; s.y = b.y + dy;
      break;
    }
  }
}

// ---------- Griffe ----------

const RECTISH: ReadonlySet<Tool> = new Set(['rect', 'spotlight', 'highlight', 'pixel']);
export const isRectish = (s: Shape): s is BoxShape => RECTISH.has(s.type);

export function handlesOf(s: Shape): Handle[] {
  const k = Math.SQRT1_2;
  switch (s.type) {
    case 'lens': {
      const hs: Handle[] = [{ id: 'lens', x: s.lx + s.R * k, y: s.ly + s.R * k, cursor: 'nwse-resize' }];
      if (sourceVisible(s)) hs.push({ id: 'source', x: s.sx + s.r * k, y: s.sy + s.r * k, cursor: 'nwse-resize' });
      return hs;
    }
    case 'magnifier':
      return [
        { id: 'mx', x: s.x + s.rx + 5, y: s.y, cursor: 'ew-resize' },
        { id: 'my', x: s.x, y: s.y + s.ry + 5, cursor: 'ns-resize' },
        { id: 'mxy', x: s.x + s.rx + 5, y: s.y + s.ry + 5, cursor: 'nwse-resize' },
      ];
    case 'arrow': {
      const m = arrowAt(s, 0.5);
      return [
        { id: 'p1', x: s.x1, y: s.y1, cursor: 'move' },
        { id: 'p2', x: s.x2, y: s.y2, cursor: 'move' },
        { id: 'mid', x: m.x, y: m.y, cursor: 'grab' },
      ];
    }
    case 'stamp':
      return hasTail(s) ? [{ id: 'tip', x: s.tx, y: s.ty, cursor: 'move' }] : [];
    case 'rect':
    case 'spotlight':
    case 'highlight':
    case 'pixel': {
      const r = norm(s);
      return [
        { id: 'nw', x: r.x, y: r.y, cursor: 'nwse-resize' },
        { id: 'ne', x: r.x + r.w, y: r.y, cursor: 'nesw-resize' },
        { id: 'sw', x: r.x, y: r.y + r.h, cursor: 'nesw-resize' },
        { id: 'se', x: r.x + r.w, y: r.y + r.h, cursor: 'nwse-resize' },
      ];
    }
    case 'pen':
    case 'marker':
    case 'text':
      return [];
  }
}

/** Biegt den Pfeil so, dass seine Mitte durch `m` läuft (nahe der Geraden: wieder gerade). */
function bendArrow(s: ArrowShape, m: Pt): void {
  const mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2;
  if (Math.hypot(m.x - mx, m.y - my) < 4) { delete s.cx; delete s.cy; return; }
  // B(0.5) = (P0 + 2C + P1) / 4  →  C = 2m − (P0 + P1) / 2
  s.cx = 2 * m.x - mx;
  s.cy = 2 * m.y - my;
}

/** Griff `id` an Punkt `p` ziehen; `o` ist der Zustand beim Anfassen. */
export function applyHandle(s: Shape, o: Shape, id: HandleId, p: Pt): void {
  switch (s.type) {
    case 'lens':
      if (id === 'lens') s.R = Math.max(20, Math.hypot(p.x - s.lx, p.y - s.ly));
      if (id === 'source') s.r = Math.max(6, Math.hypot(p.x - s.sx, p.y - s.sy));
      break;
    case 'magnifier': {
      const m = o as MagnifierShape;
      if (id === 'mx') s.rx = Math.max(20, Math.abs(p.x - s.x) - 5);
      if (id === 'my') s.ry = Math.max(20, Math.abs(p.y - s.y) - 5);
      if (id === 'mxy') {
        const f = Math.max((Math.abs(p.x - m.x) - 5) / m.rx, (Math.abs(p.y - m.y) - 5) / m.ry);
        s.rx = Math.max(20, m.rx * f);
        s.ry = Math.max(20, m.ry * f);
      }
      break;
    }
    case 'arrow':
      if (id === 'p1' || id === 'p2') {
        // Endpunkt ziehen: Biegung (Abstand der Mitte zur Sehne) bleibt proportional erhalten
        const a = o as ArrowShape, mBefore = arrowAt(a, 0.5);
        const offX = mBefore.x - (a.x1 + a.x2) / 2, offY = mBefore.y - (a.y1 + a.y2) / 2;
        if (id === 'p1') { s.x1 = p.x; s.y1 = p.y; } else { s.x2 = p.x; s.y2 = p.y; }
        if (a.cx !== undefined) bendArrow(s, { x: (s.x1 + s.x2) / 2 + offX, y: (s.y1 + s.y2) / 2 + offY });
      }
      if (id === 'mid') bendArrow(s, p);
      break;
    case 'stamp':
      if (id === 'tip') { s.tx = p.x; s.ty = p.y; }
      break;
    case 'rect':
    case 'spotlight':
    case 'highlight':
    case 'pixel': {
      // Ecke ziehen: gegenüberliegende Ecke bleibt fest
      const r = norm(o as BoxShape);
      const fx = id.includes('w') ? r.x + r.w : r.x;
      const fy = id.includes('n') ? r.y + r.h : r.y;
      Object.assign(s, { x: fx, y: fy, w: p.x - fx, h: p.y - fy });
      break;
    }
    case 'pen':
    case 'marker':
    case 'text':
      break;
  }
}

// ---------- Zeichnen ----------

/**
 * Zeichnet einen Ausschnitt des Screenshots (Quelle in physischen Pixeln) in ein Ziel – auch wenn die Quelle
 * über den Bildrand ragt. `drawImage` würde den Ausschnitt dann beschneiden und den Rest auf das ganze Ziel
 * strecken (Verzerrung am Rand); hier wird die Quelle aufs Bild begrenzt und das Ziel im gleichen Verhältnis.
 */
export function drawShotRegion(
  c: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number,
): void {
  const { shot } = env;
  if (sw <= 0 || sh <= 0) return;
  const x0 = Math.max(0, sx), y0 = Math.max(0, sy);
  const x1 = Math.min(shot.width, sx + sw), y1 = Math.min(shot.height, sy + sh);
  if (x1 <= x0 || y1 <= y0) return; // ganz außerhalb des Bildes
  const kx = dw / sw, ky = dh / sh;
  c.drawImage(shot, x0, y0, x1 - x0, y1 - y0, dx + (x0 - sx) * kx, dy + (y0 - sy) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
}

/**
 * Verkleinert den Bereich `r` des Screenshots auf je einen Pixel pro `block` Punkte.
 * Stufenweises Halbieren mittelt sauber; ein einzelner großer Schritt würde Pixel nur herauspicken.
 */
function pixelate(r: Rect, block: number): HTMLCanvasElement {
  const { S } = env;
  const tw = Math.max(1, Math.round(r.w / block)), th = Math.max(1, Math.round(r.h / block));
  let w = Math.max(1, Math.round(r.w * S)), h = Math.max(1, Math.round(r.h * S));
  tmp.width = w; tmp.height = h;
  const g = tmp.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  drawShotRegion(g, r.x * S, r.y * S, r.w * S, r.h * S, 0, 0, w, h);
  while (w / 2 >= tw && h / 2 >= th) {
    const nw = Math.max(tw, Math.floor(w / 2)), nh = Math.max(th, Math.floor(h / 2));
    g.drawImage(tmp, 0, 0, w, h, 0, 0, nw, nh);
    w = nw; h = nh;
  }
  g.drawImage(tmp, 0, 0, w, h, 0, 0, tw, th);
  const out = document.createElement('canvas');
  out.width = tw; out.height = th;
  out.getContext('2d')!.drawImage(tmp, 0, 0, tw, th, 0, 0, tw, th);
  return out;
}

export function shadow(c: CanvasRenderingContext2D, blur = 6, y = 2, a = 0.35): void {
  c.shadowColor = `rgba(0,0,0,${a})`;
  c.shadowBlur = blur * env.SH;
  c.shadowOffsetY = y * env.SH;
}

/** Pfeil im Napkin-Stil: läuft vom Ende zur Spitze zu, weißer Rand, weicher Schatten. */
/** CleanShot-Stil: gleichmäßige Linie mit runden Enden, offene Spitze aus zwei Strichen, weicher Schatten. */
function drawCleanArrow(c: CanvasRenderingContext2D, s: ArrowShape): void {
  const w = s.width ?? 6;
  const L = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  if (L < 2) return;
  const head = Math.min(Math.max(w * 3.4, 12), L * 0.6);
  // Richtung der Spitze aus der Tangente am Ende
  const before = arrowAt(s, 0.96);
  const a = Math.atan2(s.y2 - before.y, s.x2 - before.x);
  const spread = 0.62; // ≈ 35°
  const c0 = ctrl(s);
  c.beginPath();
  c.moveTo(s.x1, s.y1);
  if (s.cx !== undefined) c.quadraticCurveTo(c0.x, c0.y, s.x2, s.y2);
  else c.lineTo(s.x2, s.y2);
  c.moveTo(s.x2 - head * Math.cos(a - spread), s.y2 - head * Math.sin(a - spread));
  c.lineTo(s.x2, s.y2);
  c.lineTo(s.x2 - head * Math.cos(a + spread), s.y2 - head * Math.sin(a + spread));
  c.lineCap = c.lineJoin = 'round';
  c.strokeStyle = s.color;
  c.lineWidth = w;
  c.save(); shadow(c, 6, 2, 0.28); c.stroke(); c.restore();
  c.stroke();
}

function drawArrow(c: CanvasRenderingContext2D, s: ArrowShape): void {
  if ((s.style ?? 'taper') === 'clean') { drawCleanArrow(c, s); return; }
  const pts = arrowPoints(s, 48);
  const seg = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i]!.x, p.y - pts[i]!.y));
  const L = seg.reduce((a, b) => a + b, 0);
  if (L < 2) return;
  const w = Math.min(Math.max(L * 0.05, 5), 14); // Schaftbreite am Kopf
  const hl = Math.min(w * 3.2, L * 0.6);         // Kopflänge
  const hw = w * 1.7;                             // halbe Kopfbreite
  const tail = 1.5;

  // Ansatz der Spitze: Punkt, der `hl` (Bogenlänge) vor dem Ende liegt
  let acc = 0, headIdx = pts.length - 1;
  for (let i = seg.length - 1; i >= 0; i--) {
    acc += seg[i]!;
    if (acc >= hl) { headIdx = i; break; }
  }
  headIdx = Math.max(1, headIdx);
  const base = pts[headIdx]!, tip = pts[pts.length - 1]!;
  const hx = tip.x - base.x, hy = tip.y - base.y, hlen = Math.hypot(hx, hy) || 1;
  const hnx = -hy / hlen, hny = hx / hlen;

  // Schaft: Breite wächst von `tail` bis `w/2`, Normale aus der Tangente
  const left: Pt[] = [], right: Pt[] = [];
  for (let i = 0; i <= headIdx; i++) {
    const p = pts[i]!, q = pts[Math.min(i + 1, pts.length - 1)]!, r = pts[Math.max(i - 1, 0)]!;
    const tx = q.x - r.x, ty = q.y - r.y, tl = Math.hypot(tx, ty) || 1;
    const nx = -ty / tl, ny = tx / tl;
    const half = tail + (w / 2 - tail) * (i / headIdx);
    left.push({ x: p.x + nx * half, y: p.y + ny * half });
    right.push({ x: p.x - nx * half, y: p.y - ny * half });
  }
  c.beginPath();
  left.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
  c.lineTo(base.x + hnx * hw, base.y + hny * hw);
  c.lineTo(tip.x, tip.y);
  c.lineTo(base.x - hnx * hw, base.y - hny * hw);
  for (let i = right.length - 1; i >= 0; i--) c.lineTo(right[i]!.x, right[i]!.y);
  c.closePath();
  c.save();
  shadow(c);
  c.lineJoin = 'round';
  c.strokeStyle = '#fff';
  c.lineWidth = 4;
  c.stroke();
  c.restore();
  c.fillStyle = s.color;
  c.fill();
}

/** Weicher Linienzug: quadratische Kurven durch die Mittelpunkte benachbarter Punkte. */
function strokePath(c: CanvasRenderingContext2D, pts: Pt[]): void {
  c.beginPath();
  c.lineCap = c.lineJoin = 'round';
  const first = pts[0];
  if (!first) return;
  c.moveTo(first.x, first.y);
  if (pts.length === 1) { c.lineTo(first.x + 0.01, first.y); return; } // Punkt bei einfachem Klick
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!, q = pts[i + 1]!;
    c.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
  }
  const last = pts[pts.length - 1]!;
  c.lineTo(last.x, last.y);
}

const STAMP_COLORS: Partial<Record<StampKind, string>> = { check: '#2bb24c', cross: '#e5383b' };
/** Typische Farbe einer Stempel-Art (✓ grün, ✕ rot) – sonst die gewählte Farbe. */
export const stampColor = (kind: StampKind, fallback: string): string => STAMP_COLORS[kind] ?? fallback;

/** Stempel: Blase mit weißem Rand, Schatten und Symbol; optional tropfenförmige Spitze zum Ziel. */
function drawStamp(c: CanvasRenderingContext2D, s: StampShape): void {
  const R = s.size;
  const a = Math.atan2(s.ty - s.y, s.tx - s.x);
  const dist = Math.hypot(s.tx - s.x, s.ty - s.y);
  const tail = hasTail(s);
  const tailLen = Math.min(dist, R * 2.1);
  const tipX = s.x + Math.cos(a) * tailLen, tipY = s.y + Math.sin(a) * tailLen;

  if (tail && dist > tailLen + 1) {
    // weit entferntes Ziel: Linie von der Spitze bis zum Ziel, mit Punkt
    c.save();
    c.lineCap = 'round';
    c.beginPath(); c.moveTo(tipX, tipY); c.lineTo(s.tx, s.ty);
    c.strokeStyle = '#fff'; c.lineWidth = 5; c.stroke();
    c.strokeStyle = s.color; c.lineWidth = 2.5; c.stroke();
    c.beginPath(); c.arc(s.tx, s.ty, 3.5, 0, Math.PI * 2);
    c.fillStyle = s.color; c.fill();
    c.lineWidth = 1.5; c.strokeStyle = '#fff'; c.stroke();
    c.restore();
  }

  c.beginPath();
  if (tail) {
    const spread = 0.62;
    c.arc(s.x, s.y, R, a + spread, a - spread + Math.PI * 2);
    c.lineTo(tipX, tipY);
    c.closePath();
  } else {
    c.arc(s.x, s.y, R, 0, Math.PI * 2);
  }
  c.save(); shadow(c, 6, 2, 0.35); c.fillStyle = s.color; c.fill(); c.restore();
  c.lineJoin = 'round';
  c.strokeStyle = '#fff'; c.lineWidth = Math.max(2, R * 0.16); c.stroke();

  // Symbol
  c.strokeStyle = c.fillStyle = '#fff';
  c.lineCap = c.lineJoin = 'round';
  c.lineWidth = R * 0.22;
  if (s.kind === 'check') {
    c.beginPath();
    c.moveTo(s.x - R * 0.42, s.y + R * 0.02);
    c.lineTo(s.x - R * 0.1, s.y + R * 0.34);
    c.lineTo(s.x + R * 0.44, s.y - R * 0.3);
    c.stroke();
  } else if (s.kind === 'cross') {
    const d = R * 0.32;
    c.beginPath();
    c.moveTo(s.x - d, s.y - d); c.lineTo(s.x + d, s.y + d);
    c.moveTo(s.x + d, s.y - d); c.lineTo(s.x - d, s.y + d);
    c.stroke();
  } else {
    const label = s.kind === 'question' ? '?' : s.kind === 'exclaim' ? '!' : String(s.n);
    const size = R * (label.length > 1 ? 0.95 : 1.2);
    c.font = `800 ${size}px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, s.x, s.y + R * 0.06);
  }
}

/** Zeichnet alle Formen: Verpixeln/Textmarker gehören zum Bild (unter die Spotlight-Abdunklung), der Rest darüber. */
export function drawAll(c: CanvasRenderingContext2D, area: Rect, shapes: readonly Shape[]): void {
  const inImage = (s: Shape) => s.type === 'pixel' || s.type === 'highlight';
  shapes.filter(inImage).forEach((s) => drawShape(c, s));
  drawSpotlights(c, area, shapes);
  shapes.filter((s) => !inImage(s)).forEach((s) => drawShape(c, s));
}

const SPOT_RADIUS = 10;
const SPOT_BORDER = 4;

/** Ebene in Größe des Ziel-Canvas mit derselben Transformation. */
function layerFor(c: CanvasRenderingContext2D): CanvasRenderingContext2D {
  const layer = document.createElement('canvas');
  layer.width = c.canvas.width;
  layer.height = c.canvas.height;
  const l = layer.getContext('2d')!;
  l.setTransform(c.getTransform());
  return l;
}

/**
 * Spotlights als **Vereinigung**: Abdunklung außerhalb aller Flächen, ein gemeinsamer weißer Umriss.
 * Beides entsteht auf eigenen Ebenen, aus denen die Flächen ausgestanzt werden (`destination-out`) –
 * so bleiben Überlappungen hell und innere Kanten verschwinden.
 */
export function drawSpotlights(c: CanvasRenderingContext2D, area: Rect, shapes: readonly Shape[]): void {
  const spots = shapes.filter((s): s is BoxShape => s.type === 'spotlight').map((s) => norm(s));
  if (!spots.length) return;
  const holes = (l: CanvasRenderingContext2D) => {
    l.fillStyle = '#000'; // deckend stanzen – mit halbtransparenter Farbe bliebe ein Rest der Abdunklung
    l.beginPath();
    for (const r of spots) l.roundRect(r.x, r.y, r.w, r.h, SPOT_RADIUS);
    l.fill(); // nonzero: Überlappungen bleiben Teil der Fläche
  };

  // Abdunklung
  const dim = layerFor(c);
  dim.fillStyle = 'rgba(0, 0, 0, 0.5)';
  dim.fillRect(area.x, area.y, area.w, area.h);
  dim.globalCompositeOperation = 'destination-out';
  holes(dim);

  // Umriss: Kanten doppelt breit, dann Innenflächen ausstanzen → nur der äußere Rand bleibt
  const ring = layerFor(c);
  ring.strokeStyle = '#fff';
  ring.lineWidth = SPOT_BORDER * 2;
  ring.lineJoin = 'round';
  for (const r of spots) { ring.beginPath(); ring.roundRect(r.x, r.y, r.w, r.h, SPOT_RADIUS); ring.stroke(); }
  ring.globalCompositeOperation = 'destination-out';
  holes(ring);

  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(dim.canvas, 0, 0);
  shadow(c, 10, 3, 0.25);
  c.drawImage(ring.canvas, 0, 0);
  c.restore();
}

export function drawShape(c: CanvasRenderingContext2D, s: Shape): void {
  const { S } = env;
  c.save();
  switch (s.type) {
    case 'stamp':
      drawStamp(c, s);
      break;
    case 'spotlight':
      break; // gemeinsam in drawSpotlights (Vereinigung aller Spotlights)
    case 'arrow':
      drawArrow(c, s);
      break;
    case 'rect': {
      roundRect(c, norm(s), 6);
      c.lineJoin = 'round';
      if (s.style === 'outline') {
        // Skitch-Stil: weiße Kontur mit Schatten unter der farbigen Linie
        c.save(); shadow(c); c.strokeStyle = '#fff'; c.lineWidth = 9; c.stroke(); c.restore();
        c.strokeStyle = s.color; c.lineWidth = 5; c.stroke();
        break;
      }
      // gleichmäßige Linie, abgerundet, weicher Schatten (CleanShot-Stil)
      c.strokeStyle = s.color; c.lineWidth = 5;
      c.save(); shadow(c, 6, 2, 0.28); c.stroke(); c.restore();
      c.stroke();
      break;
    }
    case 'pen':
      strokePath(c, s.pts);
      if (s.style === 'outline') {
        // Skitch-Stil: weißer Saum mit Schatten, lesbar auf jedem Untergrund
        c.save(); shadow(c, 4, 1, 0.3); c.strokeStyle = '#fff'; c.lineWidth = s.width + 4; c.stroke(); c.restore();
        c.strokeStyle = s.color; c.lineWidth = s.width; c.stroke();
        break;
      }
      // wie Tinte: weiche Linie mit leichtem Schatten
      c.strokeStyle = s.color; c.lineWidth = s.width;
      c.save(); shadow(c, 4, 1.5, 0.25); c.stroke(); c.restore();
      c.stroke();
      break;
    case 'marker':
      // zum Schwärzen: deckend, ohne Rand und Schatten
      strokePath(c, s.pts);
      c.strokeStyle = s.color; c.lineWidth = s.width; c.stroke();
      break;
    case 'magnifier': {
      const { rx, ry } = s, qx = rx / s.zoom, qy = ry / s.zoom;
      c.save(); shadow(c, 12, 4, 0.45);
      stadium(c, s.x, s.y, rx + 5, ry + 5);
      c.fillStyle = '#fff'; c.fill();
      c.restore();
      c.save();
      stadium(c, s.x, s.y, rx, ry); c.clip();
      c.fillStyle = '#fff'; c.fill();
      drawShotRegion(c, (s.x - qx) * S, (s.y - qy) * S, 2 * qx * S, 2 * qy * S, s.x - rx, s.y - ry, 2 * rx, 2 * ry);
      stadium(c, s.x, s.y, rx, ry); // Innenkante
      c.strokeStyle = 'rgba(0,0,0,.18)'; c.lineWidth = 2; c.stroke();
      c.restore();
      stadium(c, s.x, s.y, rx + 5, ry + 5);
      c.strokeStyle = 'rgba(0,0,0,.28)'; c.lineWidth = 1; c.stroke();
      break;
    }
    case 'highlight': {
      const r = norm(s);
      // Export: echtes Multiplizieren. Anzeige: Ebene liegt über dem <img>, daher halbtransparent.
      if (env.exporting) {
        c.globalCompositeOperation = 'multiply';
        c.fillStyle = 'rgba(255, 230, 0, 0.55)';
      } else {
        c.fillStyle = 'rgba(255, 225, 0, 0.38)';
      }
      c.beginPath();
      c.roundRect(r.x, r.y, r.w, r.h, Math.min(5, r.h / 2));
      c.fill();
      break;
    }
    case 'pixel': {
      const r = norm(s);
      if (r.w < 2 || r.h < 2) break;
      if (s.style === 'blur') {
        // Weichzeichnen: stark verkleinern und weich wieder hochskalieren
        const small = pixelate(r, 14);
        c.beginPath(); c.rect(r.x, r.y, r.w, r.h); c.clip();
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        c.drawImage(small, 0, 0, small.width, small.height, r.x, r.y, r.w, r.h);
      } else {
        const small = pixelate(r, 9);
        c.imageSmoothingEnabled = false;
        c.drawImage(small, 0, 0, small.width, small.height, r.x, r.y, r.w, r.h);
      }
      break;
    }
    case 'text': {
      const box = textBox(s);
      c.font = textFont(s);
      c.textBaseline = 'top';
      c.textAlign = 'left';
      c.lineJoin = 'round';
      box.lines.forEach(({ text: line, w: lw }, i) => {
        const y = box.y + i * s.size * 1.2;
        // jede Zeile für sich ausrichten
        const x = s.align === 'center' ? box.x + (box.w - lw) / 2 : s.align === 'right' ? box.x + box.w - lw : box.x;
        if (s.style === 'outline') {
          // Skitch-Stil: Schatten aus einer weißen Füllung (strokeText + Schatten erzeugt in WebKit graue Klötze),
          // dann harte weiße Kontur und der farbige Text
          c.save(); shadow(c, 5, 1.5, 0.4); c.fillStyle = '#fff'; c.fillText(line, x, y); c.restore();
          c.strokeStyle = '#fff'; c.lineWidth = Math.max(4, s.size * 0.24); c.strokeText(line, x, y);
          c.fillStyle = s.color;
          c.fillText(line, x, y);
          return;
        }
        // weicher weißer Schein (CleanShot-Stil): zwei Durchgänge mit hellem "Schatten", dann der Text
        c.save();
        c.shadowColor = 'rgba(255,255,255,.95)';
        c.shadowBlur = Math.max(4, s.size * 0.28) * env.SH;
        c.fillStyle = 'rgba(255,255,255,.9)';
        c.fillText(line, x, y);
        c.fillText(line, x, y);
        c.restore();
        c.save(); shadow(c, 3, 1, 0.18); c.fillStyle = s.color; c.fillText(line, x, y); c.restore();
      });
      break;
    }
    case 'lens': {
      const R = s.R;
      const away = Math.hypot(s.lx - s.sx, s.ly - s.sy);
      if (away > R * 0.6) {
        // Quelle markieren und mit der Linse verbinden
        c.save(); shadow(c, 3, 1, 0.3);
        c.strokeStyle = '#fff'; c.lineWidth = 2.5;
        c.setLineDash([5, 4]);
        c.beginPath(); c.arc(s.sx, s.sy, s.r, 0, Math.PI * 2); c.stroke();
        const ux = (s.lx - s.sx) / away, uy = (s.ly - s.sy) / away;
        c.setLineDash([]);
        c.beginPath();
        c.moveTo(s.sx + ux * s.r, s.sy + uy * s.r);
        c.lineTo(s.lx - ux * R, s.ly - uy * R);
        c.stroke();
        c.restore();
      }
      c.save(); shadow(c, 14, 4, 0.4);
      c.beginPath(); c.arc(s.lx, s.ly, R, 0, Math.PI * 2);
      c.fillStyle = '#fff'; c.fill();
      c.restore();
      c.save();
      c.beginPath(); c.arc(s.lx, s.ly, R, 0, Math.PI * 2); c.clip();
      drawShotRegion(c, (s.sx - s.r) * S, (s.sy - s.r) * S, 2 * s.r * S, 2 * s.r * S, s.lx - R, s.ly - R, 2 * R, 2 * R);
      c.restore();
      c.beginPath(); c.arc(s.lx, s.ly, R, 0, Math.PI * 2);
      c.strokeStyle = '#fff'; c.lineWidth = 5; c.stroke();
      c.beginPath(); c.arc(s.lx, s.ly, R + 2.5, 0, Math.PI * 2);
      c.strokeStyle = 'rgba(0,0,0,.25)'; c.lineWidth = 1; c.stroke();
      break;
    }
  }
  c.restore();
}

// ---------- Hintergründe ----------

/** Verlauf mit weichen Farbwolken: Grundverlauf (diagonal) + radiale "Blobs" (x, y, Radius relativ, Farbe). */
interface GradientSpec { from: string; to: string; blobs: ReadonlyArray<readonly [number, number, number, string]> }

export const GRADIENTS: readonly GradientSpec[] = [
  { from: '#ff7eb3', to: '#7a5cff', blobs: [[0.15, 0.15, 0.6, '#ffb199'], [0.9, 0.9, 0.7, '#5b2be0']] },
  { from: '#ff9a8b', to: '#ff6a88', blobs: [[0.2, 0.2, 0.6, '#ffd3a5'], [0.85, 0.8, 0.6, '#a770ef']] },
  { from: '#a1c4fd', to: '#c2e9fb', blobs: [[0.2, 0.8, 0.6, '#d4c1ff'], [0.85, 0.2, 0.5, '#89f7fe']] },
  { from: '#a8edea', to: '#5ee7df', blobs: [[0.8, 0.2, 0.6, '#b490ca'], [0.2, 0.9, 0.6, '#d4fc79']] },
  { from: '#ffecd2', to: '#fcb69f', blobs: [[0.85, 0.15, 0.6, '#ff8a80'], [0.1, 0.9, 0.5, '#ffd1ff']] },
  { from: '#2b5876', to: '#4e4376', blobs: [[0.2, 0.8, 0.7, '#43cea2'], [0.8, 0.2, 0.6, '#185a9d']] },
  { from: '#0f2027', to: '#2c5364', blobs: [[0.8, 0.8, 0.7, '#6a3093'], [0.2, 0.2, 0.5, '#203a43']] },
  { from: '#f12711', to: '#f5af19', blobs: [[0.2, 0.85, 0.6, '#a8005b'], [0.85, 0.2, 0.5, '#ffe259']] },
];
export const PLAIN_COLORS = ['#ffffff', '#f2f2f7', '#d9dce1', '#1c1c1e', '#ffd6e5', '#d7ecff', '#dff5e3', '#fff1c9'] as const;
export const BLURS = ['blur', 'blur-light', 'blur-dark'] as const;

/**
 * Hintergrund als kurzer Bezeichner: `none`, `paper`, `grad-0` … `grad-7`, `blur`, `blur-light`, `blur-dark`
 * oder `color-#rrggbb`.
 */
export type Background = string;

/** CSS für Vorschaubilder im Menü (passt zu paintBackground). */
export function backgroundCss(bg: Background): string {
  if (bg.startsWith('grad-')) {
    const g = GRADIENTS[Number(bg.slice(5))] ?? GRADIENTS[0]!;
    const blobs = g.blobs.map(([x, y, r, col]) => `radial-gradient(circle at ${x * 100}% ${y * 100}%, ${col}, transparent ${r * 100}%)`);
    return [...blobs, `linear-gradient(135deg, ${g.from}, ${g.to})`].join(', ');
  }
  if (bg.startsWith('color-')) return bg.slice(6);
  if (bg === 'paper') return '#efe9dc';
  return 'transparent';
}

const paper = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 160;
  const g = c.getContext('2d')!;
  g.fillStyle = '#efe9dc';
  g.fillRect(0, 0, 160, 160);
  const d = g.getImageData(0, 0, 160, 160);
  for (let i = 0; i < d.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 18;
    d.data[i]! += n; d.data[i + 1]! += n; d.data[i + 2]! += n;
  }
  g.putImageData(d, 0, 0);
  return c;
})();

/** Stark unscharfe Fassung des Screenshots: verkleinern und weich hochskalieren (schnell, ohne Filter-API). */
function blurredShot(): HTMLCanvasElement {
  const { shot } = env;
  const small = document.createElement('canvas');
  const k = 24 / Math.max(1, Math.max(shot.width, shot.height));
  small.width = Math.max(2, Math.round(shot.width * k));
  small.height = Math.max(2, Math.round(shot.height * k));
  const g = small.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(shot, 0, 0, small.width, small.height);
  return small;
}
let blurCache: { src: HTMLCanvasElement; w: number; h: number; img: HTMLCanvasElement } | null = null;

/** Vorschau der Unschärfe als Data-URL (für die Menü-Kacheln). */
export function blurredThumb(): string {
  return blurredShot().toDataURL();
}

export function paintBackground(c: CanvasRenderingContext2D, bg: Background, r: Rect): void {
  c.save();
  if (bg === 'paper') {
    c.fillStyle = c.createPattern(paper, 'repeat') ?? '#efe9dc';
    c.fillRect(r.x, r.y, r.w, r.h);
  } else if (bg.startsWith('grad-')) {
    const g = GRADIENTS[Number(bg.slice(5))] ?? GRADIENTS[0]!;
    const lin = c.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
    lin.addColorStop(0, g.from);
    lin.addColorStop(1, g.to);
    c.fillStyle = lin;
    c.fillRect(r.x, r.y, r.w, r.h);
    const span = Math.max(r.w, r.h);
    for (const [x, y, rad, col] of g.blobs) {
      const cx = r.x + x * r.w, cy = r.y + y * r.h;
      const rg = c.createRadialGradient(cx, cy, 0, cx, cy, rad * span);
      rg.addColorStop(0, col);
      rg.addColorStop(1, `${col}00`);
      c.fillStyle = rg;
      c.fillRect(r.x, r.y, r.w, r.h);
    }
  } else if (bg.startsWith('blur')) {
    const { shot } = env;
    if (!blurCache || blurCache.src !== shot || blurCache.w !== shot.width || blurCache.h !== shot.height) {
      blurCache = { src: shot, w: shot.width, h: shot.height, img: blurredShot() };
    }
    // Screenshot füllt den Hintergrund ("cover")
    const img = blurCache.img;
    const k = Math.max(r.w / img.width, r.h / img.height) * 1.1;
    const w = img.width * k, h = img.height * k;
    c.beginPath(); c.rect(r.x, r.y, r.w, r.h); c.clip();
    c.imageSmoothingQuality = 'high';
    c.drawImage(img, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
    if (bg !== 'blur') {
      c.fillStyle = bg === 'blur-light' ? 'rgba(255,255,255,.45)' : 'rgba(0,0,0,.4)';
      c.fillRect(r.x, r.y, r.w, r.h);
    }
  } else {
    c.fillStyle = bg.startsWith('color-') ? bg.slice(6) : '#d9dce1';
    c.fillRect(r.x, r.y, r.w, r.h);
  }
  c.restore();
}
