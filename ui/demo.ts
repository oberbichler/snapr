/**
 * Demo für den README-Screenshot (nur mit `SNAPR_DEMO`): eine erfundene App-Oberfläche als Motiv
 * und Markierungen, die jedes Werkzeug selbsterklärend zeigen.
 */
import type { Shape } from './shapes.ts';

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';

/** Zeichnet die Demo-Oberfläche (800 × 500 Punkte) in `c`, das bereits auf Punkte skaliert ist. */
export function paintDemoUI(c: CanvasRenderingContext2D): void {
  const text = (s: string, x: number, y: number, size: number, color: string, weight = 400, align: CanvasTextAlign = 'left') => {
    c.font = `${weight} ${size}px ${FONT}`;
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillText(s, x, y);
  };
  const card = (x: number, y: number, w: number, h: number) => {
    c.fillStyle = '#fff';
    c.strokeStyle = '#e5e7eb';
    c.lineWidth = 1;
    c.beginPath(); c.roundRect(x + 0.5, y + 0.5, w, h, 10); c.fill(); c.stroke();
  };

  // Grund, Kopfleiste, Seitenleiste
  c.fillStyle = '#f5f6f8'; c.fillRect(0, 0, 800, 500);
  c.fillStyle = '#fff'; c.fillRect(0, 0, 800, 44);
  c.fillStyle = '#e5e7eb'; c.fillRect(0, 44, 800, 1); c.fillRect(160, 45, 1, 455);
  const logo = c.createLinearGradient(13, 13, 31, 31);
  logo.addColorStop(0, '#8b5cf6'); logo.addColorStop(1, '#ec4899');
  c.fillStyle = logo; c.beginPath(); c.roundRect(13, 13, 18, 18, 5); c.fill();
  text('Aurora', 40, 22, 15, '#111827', 700);
  text('Overview', 190, 22, 13, '#6b7280', 500);
  text('Deployments', 278, 22, 13, '#111827', 600);
  c.fillStyle = '#4f46e5'; c.fillRect(278, 41, 82, 3);
  text('Settings', 392, 22, 13, '#6b7280', 500);
  c.fillStyle = '#f59e0b'; c.beginPath(); c.arc(772, 22, 13, 0, Math.PI * 2); c.fill();
  text('JD', 772, 22, 11, '#fff', 700, 'center');

  const nav = ['Projects', 'Releases', 'Team', 'Monitoring', 'Billing'];
  nav.forEach((n, i) => {
    const y = 76 + i * 32;
    if (n === 'Releases') { c.fillStyle = '#eef2ff'; c.beginPath(); c.roundRect(10, y - 13, 140, 26, 7); c.fill(); }
    text(n, 24, y, 13, n === 'Releases' ? '#4338ca' : '#374151', n === 'Releases' ? 600 : 500);
  });
  text('API key', 18, 430, 11, '#6b7280', 600);
  c.fillStyle = '#f3f4f6'; c.beginPath(); c.roundRect(14, 442, 136, 26, 6); c.fill();
  c.font = `500 11px ui-monospace, Menlo, monospace`; c.fillStyle = '#111827'; c.textAlign = 'left';
  c.fillText('sk_live_51H7xQ2eZ9fA', 22, 456);

  // Kopf der Seite
  text('Release 2.4.0', 180, 78, 21, '#111827', 700);
  text('main · deployed 3 hours ago by Jane', 180, 102, 12, '#6b7280');
  c.fillStyle = '#4f46e5'; c.beginPath(); c.roundRect(620, 64, 160, 34, 8); c.fill();
  text('Deploy to production', 700, 81, 13, '#fff', 600, 'center');

  // Kennzahlen
  const stats: Array<[string, string, string]> = [['Build', 'Passed', '#16a34a'], ['Tests', '412 / 412', '#111827'], ['Coverage', '87 %', '#111827']];
  stats.forEach(([label, value, color], i) => {
    const x = 180 + i * 203;
    card(x, 120, 190, 70);
    text(label, x + 16, 142, 11, '#6b7280', 600);
    text(value, x + 16, 168, 20, color, 700);
  });

  // Diagramm
  card(180, 205, 340, 150);
  text('Requests / min', 196, 226, 12, '#374151', 600);
  const pts = [[196, 330], [226, 318], [256, 324], [286, 300], [316, 308], [346, 286], [376, 296], [406, 268], [432, 246], [458, 282], [488, 274], [506, 288]];
  const area = c.createLinearGradient(0, 240, 0, 345);
  area.addColorStop(0, 'rgba(99,102,241,.25)'); area.addColorStop(1, 'rgba(99,102,241,0)');
  c.beginPath(); c.moveTo(196, 345);
  pts.forEach(([x, y]) => c.lineTo(x!, y!));
  c.lineTo(506, 345); c.closePath(); c.fillStyle = area; c.fill();
  c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x!, y!) : c.moveTo(x!, y!)));
  c.strokeStyle = '#6366f1'; c.lineWidth = 2.5; c.lineJoin = 'round'; c.stroke();
  c.fillStyle = '#fff'; c.beginPath(); c.arc(432, 246, 4.5, 0, Math.PI * 2); c.fill(); c.stroke();

  // Rollout-Schritte
  card(535, 205, 245, 150);
  text('Rollout', 551, 226, 12, '#374151', 600);
  ['Select branch', 'Run checks', 'Ship to 100 %'].forEach((s, i) => {
    const y = 262 + i * 34;
    c.strokeStyle = '#d1d5db'; c.lineWidth = 1.5; c.beginPath(); c.arc(560, y, 8, 0, Math.PI * 2); c.stroke();
    text(s, 578, y, 13, '#111827', 500);
  });

  // Team
  card(180, 370, 600, 120);
  text('Team', 196, 390, 12, '#374151', 600);
  [['Jane Doe', 'jane.doe@example.com', 'Owner'], ['Max Muster', 'max@example.com', 'Admin'], ['Li Wei', 'li.wei@example.com', 'Viewer']]
    .forEach(([name, mail, role], i) => {
      const y = 416 + i * 26;
      text(name!, 196, y, 13, '#111827', 500);
      text(mail!, 336, y, 13, '#4b5563');
      text(role!, 700, y, 12, '#6b7280', 600);
    });
}

/** Markierungen, die jedes Werkzeug zeigen. */
export function demoShapes(): Shape[] {
  const pink = '#e6286e', green = '#2bb24c', blue = '#1e88e5';
  return [
    { type: 'rect', x: 270, y: 8, w: 98, h: 30, color: blue, style: 'outline' },
    { type: 'pen', pts: wave(180, 92, 140), color: green, width: 3, style: 'clean' },
    { type: 'highlight', x: 388, y: 156, w: 104, h: 26, color: pink },
    { type: 'stamp', x: 352, y: 132, tx: 352, ty: 132, kind: 'check', n: 0, color: green, size: 13 },
    { type: 'magnifier', x: 432, y: 252, rx: 36, ry: 36, zoom: 1.9 },
    { type: 'text', x: 214, y: 236, text: 'New peak!', color: pink, size: 20, style: 'clean' },
    { type: 'arrow', x1: 300, y1: 256, x2: 386, y2: 254, cx: 344, cy: 300, color: pink, style: 'clean', width: 5 },
    { type: 'spotlight', x: 612, y: 56, w: 176, h: 50, color: pink },
    { type: 'stamp', x: 560, y: 262, tx: 560, ty: 262, kind: 'number', n: 1, color: pink, size: 11 },
    { type: 'stamp', x: 560, y: 296, tx: 560, ty: 296, kind: 'number', n: 2, color: pink, size: 11 },
    { type: 'stamp', x: 560, y: 330, tx: 560, ty: 330, kind: 'number', n: 3, color: pink, size: 11 },
    { type: 'pixel', x: 330, y: 404, w: 180, h: 78, color: pink, style: 'pixelate' },
    { type: 'marker', pts: [{ x: 18, y: 456 }, { x: 146, y: 456 }], color: '#000000', width: 18 },
  ];
}

function wave(x0: number, y: number, len: number) {
  return Array.from({ length: 24 }, (_, i) => ({ x: x0 + (i * len) / 23, y: y + Math.sin(i / 2.2) * 2.2 }));
}
