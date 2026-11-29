/**
 * Auswahl-Overlay: zeigt den eingefrorenen Bildschirm (als <img>, pixelgenau) und eine
 * Abdunkel-Ebene mit Loch. Der Nutzer zieht einen Bereich auf; ein Klick nimmt den ganzen Bildschirm.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import './i18n.ts';
import type { Rect } from './shapes.ts';

// Kein Browser-Kontextmenü (Reload/Inspect) – außer im Textfeld für Kopieren/Einsetzen
document.addEventListener('contextmenu', (e) => {
  if (!(e.target instanceof HTMLTextAreaElement)) e.preventDefault();
});
const base = document.getElementById('base') as HTMLImageElement;
const dim = document.getElementById('dim') as HTMLCanvasElement;
const ctx = dim.getContext('2d')!;
const hint = document.getElementById('hint')!;
const sizeLabel = document.getElementById('size')!;

let S = 2, W = 0, H = 0, D = 2;
let sel: Rect | null = null;
let start: { x: number; y: number } | null = null;
let url: string | null = null;

const norm = (r: Rect): Rect => ({
  x: Math.min(r.x, r.x + r.w), y: Math.min(r.y, r.y + r.h), w: Math.abs(r.w), h: Math.abs(r.h),
});

void listen<[number, number, number]>('captured', (e) => {
  onCaptured(e.payload).catch((err) => void invoke('log', { msg: `overlay: ${String(err)}` }));
});

async function onCaptured([pw, ph, scale]: [number, number, number]): Promise<void> {
  const buf = await invoke<ArrayBuffer>('get_full');
  S = scale; W = pw / S; H = ph / S;
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(new Blob([buf], { type: 'image/png' }));
  base.src = url;
  base.style.width = `${W}px`;
  base.style.height = `${H}px`;
  await base.decode();
  D = window.devicePixelRatio || S;
  dim.width = Math.round(W * D);
  dim.height = Math.round(H * D);
  dim.style.width = `${W}px`;
  dim.style.height = `${H}px`;
  sel = start = null;
  hint.style.display = '';
  sizeLabel.style.display = 'none';
  render();
  await invoke('show_overlay');
  window.focus();
}

function render(): void {
  ctx.setTransform(D, 0, 0, D, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(0,0,0,.45)';
  ctx.fillRect(0, 0, W, H);
  if (!sel) return;
  const r = norm(sel);
  ctx.clearRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = 'rgba(255,255,255,.9)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(r.x - 0.5, r.y - 0.5, r.w + 1, r.h + 1);
  ctx.setLineDash([]);
}

dim.addEventListener('mousedown', (e) => {
  start = { x: e.clientX, y: e.clientY };
  sel = { ...start, w: 0, h: 0 };
  hint.style.display = 'none';
});
window.addEventListener('mousemove', (e) => {
  if (!start) return;
  sel = { x: start.x, y: start.y, w: e.clientX - start.x, h: e.clientY - start.y };
  const r = norm(sel);
  sizeLabel.style.display = 'block';
  sizeLabel.textContent = `${Math.round(r.w * S)} × ${Math.round(r.h * S)}`;
  sizeLabel.style.left = `${e.clientX + 12}px`;
  sizeLabel.style.top = `${e.clientY + 12}px`;
  requestAnimationFrame(render);
});
window.addEventListener('mouseup', () => {
  if (!start || !sel) return;
  start = null;
  let r = norm(sel);
  if (r.w < 5 || r.h < 5) r = { x: 0, y: 0, w: W, h: H }; // Klick = ganzer Bildschirm
  void invoke('open_editor', { x: r.x, y: r.y, w: r.w, h: r.h });
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') void invoke('hide_overlay');
});
