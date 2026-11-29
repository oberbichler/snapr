/**
 * Reine Geometrie in Dokument-Punkten – ohne DOM, daher direkt mit `node --test` testbar.
 */

export interface Pt { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }



export const norm = (r: Rect): Rect => ({
  x: Math.min(r.x, r.x + r.w), y: Math.min(r.y, r.y + r.h), w: Math.abs(r.w), h: Math.abs(r.h),
});
export const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
export const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });
export const inside = (p: Pt, r: Rect, tol = 0): boolean =>
  p.x >= r.x - tol && p.x <= r.x + r.w + tol && p.y >= r.y - tol && p.y <= r.y + r.h + tol;

export function segDist(p: Pt, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy || 1;
  const k = Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / l2));
  return Math.hypot(p.x - x1 - k * dx, p.y - y1 - k * dy);
}


/** Liegt `p` in einem Kreis (rx = ry) bzw. einer Pille mit Mittelpunkt (x, y)? */
export function inStadium(p: Pt, x: number, y: number, rx: number, ry: number): boolean {
  const dx = Math.abs(p.x - x), dy = Math.abs(p.y - y), rad = Math.min(rx, ry);
  if (dx > rx || dy > ry) return false;
  const cx = rx - rad, cy = ry - rad;
  return dx <= cx || dy <= cy || Math.hypot(dx - cx, dy - cy) <= rad;
}

/**
 * Vereinfacht einen Linienzug (Ramer-Douglas-Peucker): entfernt Punkte, die weniger als `eps`
 * von der Verbindung ihrer Nachbarn abweichen – glättet Handzittern, behält Ecken.
 */
export function simplify(pts: readonly Pt[], eps: number): Pt[] {
  if (pts.length < 3) return [...pts];
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const pa = pts[a]!, pb = pts[b]!;
    let maxD = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segDist(pts[i]!, pa.x, pa.y, pb.x, pb.y);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx >= 0 && maxD > eps) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}
