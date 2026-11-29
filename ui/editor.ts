/**
 * Editor-Fenster: Ansicht, Zustand, Maus, Tastatur, Werkzeugleiste, Export.
 *
 * Anzeige in drei Ebenen, damit der Screenshot pixelgenau bleibt:
 *   #under (Canvas: Hintergrund) · #base (<img>: Screenshot) · #stage (Canvas: Markierungen)
 * Export zeichnet alles in ein Canvas in voller physischer Auflösung.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { TOKENS, expandTemplate, tokenValue } from './filename.ts';
import { currentLang, i18nReady, t, type I18nKey } from './i18n.ts';
import {
  type Background, type Handle, type HandleId, type LensShape, type Pt, type Rect, type Shape, type TextShape, type Tool,
  BLURS, GRADIENTS, PLAIN_COLORS, STAMP_KINDS, type StampKind, type ArrowStyle, applyHandle, backgroundCss, blurredThumb, drawAll, simplify, stampColor, env, grow, handlesOf, hit, isRectish, moveShape, norm, paintBackground,
  roundRect, shadow, shapeBounds, sourceVisible, union,
} from './shapes.ts';

const log = (msg: string) => void invoke('log', { msg });
window.addEventListener('error', (e) => log(`editor: ${e.message} @${e.lineno}`));
// Kein Browser-Kontextmenü (Reload/Inspect) – außer im Textfeld für Kopieren/Einsetzen
document.addEventListener('contextmenu', (e) => {
  if (!(e.target instanceof HTMLTextAreaElement)) e.preventDefault();
});
window.addEventListener('unhandledrejection', (e) => log(`editor (promise): ${String(e.reason)}`));

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} fehlt`);
  return el as T;
}

// ---------- DOM ----------
const viewEl = $('view');
const under = $<HTMLCanvasElement>('under');
const uctx = under.getContext('2d')!;
const base = $<HTMLImageElement>('base');
const stage = $<HTMLCanvasElement>('stage');
const ctx = stage.getContext('2d')!;
const zoomLabel = document.getElementById('zoom'); // optional
const emptyEl = $('empty');
const toastEl = $('toast');
const toolbar = $('toolbar');
const palette = $('palette');
const contextBar = $('context');
/** Alle Bedienflächen: obere Leiste, Werkzeugpalette, Kontextleiste. */
const controls = [toolbar, palette, contextBar];
const widthWrap = $('width-wrap');
const widthInput = $<HTMLInputElement>('width');
const sizeLabel = $('size-label');
const bgMenu = $('bg-menu');
const tipEl = $('tip');

// ---------- Konstanten ----------
const COLORS = ['#e6286e', '#d0021b', '#f5a623', '#2bb24c', '#1e88e5', '#111111'] as const;
/** Alle Hintergründe in Menü-Reihenfolge (G schaltet der Reihe nach weiter). */
const ALL_BGS: readonly Background[] = [
  'none', 'paper', ...GRADIENTS.map((_, i) => `grad-${i}`), ...BLURS, ...PLAIN_COLORS.map((c) => `color-${c}`),
];
function bgLabel(bg: Background): I18nKey {
  if (bg === 'none') return 'bgNone';
  if (bg === 'paper') return 'bgPaper';
  if (bg.startsWith('grad-')) return 'bgGradient';
  if (bg.startsWith('blur')) return 'bgBlurred';
  return 'bgColor';
}
const KEYS: Record<string, Tool> = {
  a: 'arrow', r: 'rect', t: 'text', p: 'pen', e: 'marker', h: 'highlight', x: 'pixel', c: 'magnifier', l: 'lens',
  s: 'stamp', f: 'spotlight',
};
/** Freier Rand um den Inhalt in der Ansicht, zum Weiterzeichnen. */
const MARGIN = 72;
const MAX_UNDO = 100;

// ---------- Zustand ----------
interface TextInput { el: HTMLTextAreaElement; shape: TextShape; existing: boolean; fit: () => void }
type Drag =
  | { kind: 'create'; start: Pt; shape: Shape; moved: boolean }
  | { kind: 'move'; start: Pt; shape: Shape; orig: Shape; moved: boolean }
  | { kind: 'handle'; id: HandleId; start: Pt; shape: Shape; orig: Shape; moved: boolean }
  | { kind: 'move-source'; start: Pt; shape: LensShape; orig: LensShape; moved: boolean };

interface State {
  /** Screenshot-Fläche in Dokument-Punkten; null = noch kein Bild. */
  sel: Rect | null;
  shapes: Shape[];
  undo: Shape[][];
  tool: Tool;
  color: string;
  bg: Background;
  /** Rand um das Bild, wenn ein Hintergrund aktiv ist. */
  pad: number;
  selected: Shape | null;
  drag: Drag | null;
  textInput: TextInput | null;
}

const state: State = {
  sel: null, shapes: [], undo: [], tool: 'arrow', color: COLORS[0], bg: 'none', pad: 48,
  selected: null, drag: null, textInput: null,
};
let markerWidth = 22;
let penWidth = 4;
let stampSize = 16;
let arrowStyle: ArrowStyle = 'clean';
let arrowWidth = 6;
let stampKind: StampKind = 'number';
let textSize = 28;
let imageUrl: string | null = null;
const view = { z: 1, ox: 0, oy: 0, dpr: 2 };

document.body.classList.add('no-image');

// ---------- Bild empfangen ----------
listen<[number, number, number]>('edit', (e) => {
  onEdit(e.payload).catch((err) => log(`editor: ${String(err)}`));
});

async function onEdit([pw, ph, scale]: [number, number, number]): Promise<void> {
  const buf = await invoke<ArrayBuffer>('get_crop');
  env.S = scale;
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = URL.createObjectURL(new Blob([buf], { type: 'image/png' }));
  base.src = imageUrl;
  await base.decode();
  env.shot.width = pw;
  env.shot.height = ph;
  env.shot.getContext('2d')!.drawImage(base, 0, 0);

  removeTextInput();
  Object.assign(state, { sel: { x: 0, y: 0, w: pw / scale, h: ph / scale }, shapes: [], undo: [], selected: null, drag: null });
  emptyEl.hidden = true;
  document.body.classList.remove('no-image');
  refreshBlurThumbs();
  await invoke('show_editor');
  window.focus();
  fitView();
}

// ---------- Ansicht ----------
function contentRect(sel: Rect): Rect {
  return state.shapes.reduce((r, s) => union(r, shapeBounds(s)), sel);
}
const bgRect = (sel: Rect): Rect => grow(contentRect(sel), state.pad);

/** Bereich, der sichtbar sein soll: Bild + Markierungen + Rand. */
function neededRect(sel: Rect): Rect {
  const r = state.bg !== 'none' ? grow(bgRect(sel), 24) : grow(contentRect(sel), MARGIN);
  return union(r, grow(sel, MARGIN));
}

/** Canvas-Größen anpassen, Inhalt zentrieren; bei Platzmangel Fenster vergrößern, sonst herauszoomen. */
function fitView(): void {
  view.dpr = window.devicePixelRatio || 1;
  const cw = viewEl.clientWidth, ch = viewEl.clientHeight;
  for (const c of [under, stage]) {
    c.width = Math.round(cw * view.dpr);
    c.height = Math.round(ch * view.dpr);
    c.style.width = `${cw}px`;
    c.style.height = `${ch}px`;
  }
  const sel = state.sel;
  if (!sel) return;
  const r = neededRect(sel);
  if (r.w > cw || r.h > ch) {
    // Das resize-Event ruft fitView danach erneut auf.
    void invoke('grow_window', { w: Math.max(cw, r.w) + palette.offsetWidth, h: Math.max(ch, r.h) + toolbar.offsetHeight });
  }
  view.z = Math.min(1, cw / r.w, ch / r.h);
  // ganze Pixel, damit das Bild bei 100 % nicht zwischen zwei Pixeln liegt
  view.ox = Math.round((cw - r.w * view.z) / 2 - r.x * view.z);
  view.oy = Math.round((ch - r.h * view.z) / 2 - r.y * view.z);
  Object.assign(base.style, {
    left: `${view.ox}px`, top: `${view.oy}px`, width: `${sel.w * view.z}px`, height: `${sel.h * view.z}px`,
  });
  if (zoomLabel) zoomLabel.textContent = view.z < 0.999 ? `${Math.round(view.z * 100)} %` : '';
  render();
}
window.addEventListener('resize', fitView);

const toDoc = (e: MouseEvent): Pt => {
  const b = stage.getBoundingClientRect();
  return { x: (e.clientX - b.left - view.ox) / view.z, y: (e.clientY - b.top - view.oy) / view.z };
};
const toScreen = (p: Pt): Pt => {
  const b = stage.getBoundingClientRect();
  return { x: b.left + view.ox + p.x * view.z, y: b.top + view.oy + p.y * view.z };
};

let raf = 0;
/** Zeichnet beim nächsten Frame neu (mehrfache Aufrufe werden zusammengefasst). */
function render(): void {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    const sel = state.sel;
    if (!sel) return;
    syncToolbar();
    const k = view.dpr * view.z;
    env.SH = k;
    const hasBg = state.bg !== 'none';
    base.classList.toggle('on-bg', hasBg);
    base.style.borderRadius = hasBg ? `${8 * view.z}px` : '0';

    // unter dem Bild: Hintergrund
    uctx.setTransform(1, 0, 0, 1, 0, 0);
    uctx.clearRect(0, 0, under.width, under.height);
    if (hasBg) {
      uctx.setTransform(k, 0, 0, k, view.ox * view.dpr, view.oy * view.dpr);
      const b = bgRect(sel);
      uctx.save(); shadow(uctx, 20, 6, 0.5); uctx.fillStyle = '#000'; uctx.fillRect(b.x, b.y, b.w, b.h); uctx.restore();
      paintBackground(uctx, state.bg, b);
    }

    // über dem Bild: Markierungen, Auswahl, Griffe
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, stage.width, stage.height);
    ctx.setTransform(k, 0, 0, k, view.ox * view.dpr, view.oy * view.dpr);
    drawAll(ctx, sel, state.shapes);
    if (state.selected) drawSelection(state.selected);
  });
}

function drawSelection(s: Shape): void {
  const b = shapeBounds(s);
  ctx.strokeStyle = 'rgba(30,136,229,.9)';
  ctx.lineWidth = 1.5 / view.z;
  ctx.setLineDash([3 / view.z, 3 / view.z]);
  ctx.strokeRect(b.x, b.y, b.w, b.h);
  ctx.setLineDash([]);
  for (const h of handlesOf(s)) {
    ctx.beginPath();
    ctx.arc(h.x, h.y, 5.5 / view.z, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(30,136,229,1)';
    ctx.lineWidth = 2 / view.z;
    ctx.stroke();
  }
}

// ---------- Export ----------
/** Zeichnet das fertige Bild (Hintergrund, Screenshot, Markierungen) in `scale` Pixeln pro Punkt. */
function renderExport(sel: Rect, scale: number): HTMLCanvasElement {
  const hasBg = state.bg !== 'none';
  const r = hasBg ? bgRect(sel) : contentRect(sel);
  const { shot } = env;
  const S = scale;
  const out = document.createElement('canvas');
  out.width = Math.round(r.w * S);
  out.height = Math.round(r.h * S);
  const c = out.getContext('2d')!;
  env.SH = S;
  env.exporting = true;
  try {
    c.setTransform(S, 0, 0, S, -r.x * S, -r.y * S);
    if (hasBg) {
      paintBackground(c, state.bg, r);
      c.save(); shadow(c, 24, 8, 0.35); roundRect(c, sel, 8); c.fillStyle = '#fff'; c.fill(); c.restore();
    }
    c.save();
    if (hasBg) { roundRect(c, sel, 8); c.clip(); }
    c.drawImage(shot, 0, 0, shot.width, shot.height, sel.x, sel.y, sel.w, sel.h);
    c.restore();
    drawAll(c, sel, state.shapes);
  } finally {
    env.exporting = false;
  }
  return out;
}

async function encode(canvas: HTMLCanvasElement, type: 'image/png' | 'image/jpeg'): Promise<Uint8Array> {
  let src = canvas;
  if (type === 'image/jpeg') {
    // JPEG kennt keine Transparenz → weißer Grund statt Schwarz
    src = document.createElement('canvas');
    src.width = canvas.width; src.height = canvas.height;
    const c = src.getContext('2d')!;
    c.fillStyle = '#fff';
    c.fillRect(0, 0, src.width, src.height);
    c.drawImage(canvas, 0, 0);
  }
  const blob = await new Promise<Blob>((res, rej) =>
    src.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), type, 0.9));
  return new Uint8Array(await blob.arrayBuffer());
}

/** Volle Auflösung als PNG (Zwischenablage). */
const exportPng = async (sel: Rect) => encode(renderExport(sel, env.S), 'image/png');


let toastTimer = 0;
function toast(msg: string, ms = 1600): void {
  $('toast-text').textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), ms);
}

async function copyImage(): Promise<void> {
  commitText();
  if (!state.sel) return;
  try {
    await invoke('copy_png', await exportPng(state.sel));
    toast(t('copied'));
  } catch (e) {
    toast(`${t('copyFailed')}: ${String(e)}`);
  }
}

// ---------- Einstellungen & Sichern ----------
interface Settings { folder: string | null; format: 'png' | 'jpeg'; downscale: boolean; template: string }
const DEFAULT_TEMPLATE = 'Snapr %Y-%m-%d %H.%M.%S';
let settings: Settings = { folder: null, format: 'png', downscale: false, template: DEFAULT_TEMPLATE };
void invoke<Settings>('get_settings').then((s) => { settings = s; }).catch((e) => log(`settings: ${String(e)}`));

/**
 * Sichern. `quick`: in den Speicherordner (falls gesetzt), sonst Dialog. `ask`: immer Dialog.
 * Format, Verkleinerung und Dateiname kommen aus den Einstellungen; den Pfad wählt Rust.
 */
async function saveImage(mode: 'quick' | 'ask'): Promise<void> {
  commitText();
  if (!state.sel) return;
  const canvas = renderExport(state.sel, settings.downscale ? 1 : env.S);
  const jpeg = settings.format === 'jpeg';
  const name = expandTemplate(settings.template || DEFAULT_TEMPLATE, new Date(), currentLang());
  try {
    const bytes = await encode(canvas, jpeg ? 'image/jpeg' : 'image/png');
    const saved = await invoke<string | null>('save_image', bytes, {
      headers: { name: encodeURIComponent(name), ext: jpeg ? 'jpg' : 'png', mode },
    });
    if (saved) toast(`${t('saved')}: ${saved}`);
  } catch (e) {
    toast(`${t('saveFailed')}: ${String(e)}`);
  }
}
void listen('save', () => void saveImage('quick'));
void listen('save-as', () => void saveImage('ask'));
void listen('settings', () => openSettings());

const settingsDlg = $<HTMLDialogElement>('settings');
const templateInput = $<HTMLInputElement>('template');

function syncSettings(): void {
  $('folder-path').textContent = settings.folder ?? t('noFolder');
  $('folder-path').title = settings.folder ?? '';
  $('folder-clear').hidden = !settings.folder;
  settingsDlg.querySelectorAll<HTMLElement>('[data-format]').forEach((b) =>
    b.classList.toggle('active', b.dataset.format === settings.format));
  $<HTMLInputElement>('downscale').checked = settings.downscale;
  if (document.activeElement !== templateInput) templateInput.value = settings.template;
  const ext = settings.format === 'jpeg' ? 'jpg' : 'png';
  $('tpl-example').textContent = `${expandTemplate(templateInput.value || DEFAULT_TEMPLATE, new Date(), currentLang())}.${ext}`;
}

async function updateSettings(patch: Partial<Settings>): Promise<void> {
  try {
    settings = await invoke<Settings>('set_settings', { new: { ...settings, ...patch } });
  } catch (e) {
    toast(String(e));
  }
  syncSettings();
}

function openSettings(): void {
  commitText();
  // Platzhalter mit aktuellem Beispielwert (statt übersetzter Beschreibung)
  const now = new Date();
  $('tokens').replaceChildren(...TOKENS.map((tok) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.token = tok;
    const code = document.createElement('code');
    code.textContent = `%${tok}`;
    b.append(code, tokenValue(tok, now, currentLang()));
    return b;
  }));
  syncSettings();
  if (!settingsDlg.open) settingsDlg.showModal();
}

settingsDlg.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLButtonElement>('button');
  if (!b) return;
  const { format, token } = b.dataset;
  if (format === 'png' || format === 'jpeg') void updateSettings({ format });
  else if (token) {
    // Platzhalter an der Cursorposition einfügen
    const { selectionStart: a = 0, selectionEnd: z = 0, value } = templateInput;
    templateInput.value = `${value.slice(0, a ?? 0)}%${token}${value.slice(z ?? 0)}`;
    templateInput.focus();
    void updateSettings({ template: templateInput.value });
  } else if (b.id === 'tpl-reset') { templateInput.value = DEFAULT_TEMPLATE; void updateSettings({ template: DEFAULT_TEMPLATE }); }
  else if (b.id === 'folder-choose') void invoke<Settings>('choose_folder', { clear: false }).then((s) => { settings = s; syncSettings(); });
  else if (b.id === 'folder-clear') void invoke<Settings>('choose_folder', { clear: true }).then((s) => { settings = s; syncSettings(); });
});
$<HTMLInputElement>('downscale').addEventListener('change', (e) =>
  void updateSettings({ downscale: (e.target as HTMLInputElement).checked }));
templateInput.addEventListener('input', () => {
  syncSettings();
  void updateSettings({ template: templateInput.value });
});
void listen('permission-missing', () => toast(t('permissionMissing'), 8000));

// ---------- Rückgängig ----------
function snapshot(): void {
  state.undo.push(structuredClone(state.shapes));
  if (state.undo.length > MAX_UNDO) state.undo.shift();
}
function undo(): void {
  const prev = state.undo.pop();
  if (!prev) return;
  state.shapes = prev;
  state.selected = null;
  fitView();
}

// ---------- Text ----------
function openTextInput(p: Pt, existing?: TextShape): void {
  commitText();
  const el = document.createElement('textarea');
  el.className = 'text-input';
  el.rows = 1;
  el.spellcheck = false;
  const s: TextShape = existing ?? { type: 'text', x: p.x, y: p.y, text: '', color: state.color, size: textSize };
  const sp = toScreen(s);
  el.value = s.text;
  Object.assign(el.style, { left: `${sp.x}px`, top: `${sp.y}px`, fontSize: `${s.size * view.z}px`, color: s.color });
  const fit = () => {
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
    el.style.width = 'auto';
    el.style.width = `${Math.max(40, el.scrollWidth + 8)}px`;
  };
  el.addEventListener('input', fit);
  el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { removeTextInput(); render(); }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitText(); }
  });
  document.body.appendChild(el);
  if (existing) state.shapes = state.shapes.filter((x) => x !== existing);
  state.textInput = { el, shape: s, existing: !!existing, fit };
  syncToolbar();
  render();
  fit();
  setTimeout(() => el.focus(), 0);
}
/** Eingabe abbrechen; beim Bearbeiten kommt das Original zurück. */
function removeTextInput(): void {
  const ti = state.textInput;
  if (!ti) return;
  ti.el.remove();
  if (ti.existing) state.shapes.push(ti.shape);
  state.textInput = null;
}
function commitText(): void {
  const ti = state.textInput;
  if (!ti) return;
  const text = ti.el.value.trimEnd();
  ti.el.remove();
  state.textInput = null;
  if (text) {
    if (!ti.existing) snapshot();
    const shape: TextShape = { ...ti.shape, text };
    state.shapes.push(shape);
    state.selected = shape;
  }
  fitView();
}

// ---------- Maus ----------
function handleAt(p: Pt): Handle | null {
  const s = state.selected;
  if (!s) return null;
  return handlesOf(s).find((h) => Math.hypot(p.x - h.x, p.y - h.y) < 10 / view.z) ?? null;
}
const topmost = <S extends Shape>(pred: (s: Shape) => s is S): S | undefined => [...state.shapes].reverse().find(pred);

function newShape(tool: Tool, p: Pt): Shape {
  const c = state.color;
  switch (tool) {
    case 'arrow': return { type: 'arrow', x1: p.x, y1: p.y, x2: p.x, y2: p.y, color: c, style: arrowStyle, width: arrowWidth };
    case 'pen': return { type: 'pen', pts: [p], color: c, width: penWidth };
    case 'marker': return { type: 'marker', pts: [p], color: '#000000', width: markerWidth };
    case 'magnifier': return { type: 'magnifier', x: p.x, y: p.y, rx: 70, ry: 70, zoom: 1.75 };
    case 'lens': return { type: 'lens', sx: p.x, sy: p.y, lx: p.x, ly: p.y, r: 40, R: 80 };
    case 'text': return { type: 'text', x: p.x, y: p.y, text: '', color: c, size: textSize };
    case 'stamp':
      return { type: 'stamp', x: p.x, y: p.y, tx: p.x, ty: p.y, kind: stampKind, n: nextStepNumber(), color: stampColor(stampKind, c), size: stampSize };
    case 'rect':
    case 'spotlight':
    case 'highlight':
    case 'pixel': return { type: tool, x: p.x, y: p.y, w: 0, h: 0, color: c };
  }
}

/** Nächste Schrittnummer: eins mehr als die höchste vorhandene. */
const nextStepNumber = (): number =>
  1 + Math.max(0, ...state.shapes.map((s) => (s.type === 'stamp' && s.kind === 'number' ? s.n : 0)));

stage.addEventListener('mousedown', (e) => {
  if (!state.sel) return;
  const p = toDoc(e);
  if (state.textInput) { commitText(); return; }

  // Griff der ausgewählten Form → Größe/Endpunkt ändern
  const h = handleAt(p);
  if (h && state.selected) {
    snapshot();
    state.drag = { kind: 'handle', id: h.id, start: p, shape: state.selected, orig: structuredClone(state.selected), moved: false };
    return;
  }

  // Quelle einer Lupe → nur die Quelle verschieben
  const src = topmost((s): s is LensShape =>
    s.type === 'lens' && sourceVisible(s) && Math.hypot(p.x - s.sx, p.y - s.sy) < s.r + 6 / view.z);
  if (src) {
    snapshot();
    state.selected = src;
    state.drag = { kind: 'move-source', start: p, shape: src, orig: structuredClone(src), moved: false };
    render();
    return;
  }

  // vorhandene Form anfassen
  const target = topmost((s): s is Shape => hit(p, s, view.z));
  if (target) {
    if (state.tool === 'text' && target.type === 'text' && target === state.selected) {
      openTextInput(p, target);
      return;
    }
    snapshot();
    state.selected = target;
    state.drag = { kind: 'move', start: p, shape: target, orig: structuredClone(target), moved: false };
    render();
    return;
  }

  state.selected = null;
  if (state.tool === 'text') { openTextInput(p); return; }

  snapshot();
  const s = newShape(state.tool, p);
  state.shapes.push(s);
  state.drag = { kind: 'create', start: p, shape: s, moved: false };
  render();
});

window.addEventListener('mousemove', (e) => {
  const d = state.drag;
  if (!d) {
    // Mauszeiger je nach Ziel
    if (e.target !== stage || !state.sel) return;
    const p = toDoc(e);
    const h = handleAt(p);
    stage.style.cursor = h ? h.cursor : state.shapes.some((s) => hit(p, s, view.z)) ? 'move' : 'crosshair';
    return;
  }
  const p = toDoc(e);
  const dx = p.x - d.start.x, dy = p.y - d.start.y;
  if (Math.hypot(dx, dy) * view.z > 3) d.moved = true;

  switch (d.kind) {
    case 'move': moveShape(d.shape, d.orig, dx, dy); break;
    case 'handle': applyHandle(d.shape, d.orig, d.id, p); break;
    case 'move-source': d.shape.sx = d.orig.sx + dx; d.shape.sy = d.orig.sy + dy; break;
    case 'create': resizeNew(d.shape, p, dx, dy); break;
  }
  render();
});

/** Form beim Aufziehen formen. */
function resizeNew(s: Shape, p: Pt, dx: number, dy: number): void {
  switch (s.type) {
    case 'arrow': s.x2 = p.x; s.y2 = p.y; break;
    case 'pen':
    case 'marker': {
      // Mini-Bewegungen ignorieren (unter 1,5 Bildschirmpixeln) – weniger Zittern, weniger Punkte
      const last = s.pts[s.pts.length - 1]!;
      if (Math.hypot(p.x - last.x, p.y - last.y) * view.z >= 1.5) s.pts.push(p);
      break;
    }
    case 'lens': s.R = Math.max(30, Math.hypot(dx, dy)); s.r = s.R / 2; break;
    case 'magnifier': {
      // vom Mittelpunkt aus: diagonal → Kreis, waagerecht/senkrecht → Pille
      let rx = Math.max(30, Math.abs(dx)), ry = Math.max(30, Math.abs(dy));
      if (Math.max(rx, ry) / Math.min(rx, ry) < 1.35) rx = ry = Math.max(30, Math.hypot(dx, dy) / Math.SQRT2);
      s.rx = rx; s.ry = ry;
      break;
    }
    case 'stamp':
      // Ziehen: Spitze bleibt am Startpunkt (Ziel), die Blase folgt der Maus
      s.x = p.x; s.y = p.y;
      break;
    case 'rect':
    case 'spotlight':
    case 'highlight':
    case 'pixel': s.w = dx; s.h = dy; break;
    case 'text': break;
  }
}

window.addEventListener('mouseup', () => {
  const d = state.drag;
  if (!d) return;
  state.drag = null;
  if (d.kind === 'create') {
    const s = d.shape;
    const keepOnClick = s.type === 'lens' || s.type === 'magnifier' || s.type === 'marker' || s.type === 'stamp';
    if (!d.moved && !keepOnClick) {
      // reiner Klick erzeugt nichts
      state.shapes.pop();
      state.undo.pop();
    } else {
      if (isRectish(s)) Object.assign(s, norm(s));
      if (s.type === 'pen' || s.type === 'marker') s.pts = simplify(s.pts, 0.75 / view.z);
      state.selected = s;
    }
  } else if (!d.moved) {
    state.undo.pop(); // nur angeklickt, nichts verändert
  }
  if (d.kind === 'handle' && isRectish(d.shape)) Object.assign(d.shape, norm(d.shape));
  fitView();
});

stage.addEventListener('dblclick', (e) => {
  const p = toDoc(e);
  const txt = topmost((s): s is TextShape => s.type === 'text' && hit(p, s, view.z));
  if (txt) openTextInput(p, txt);
});

// ---------- Größen-Regler (Schrift oder Marker-Stärke) ----------
type SizeTarget = 'text' | 'marker' | 'pen' | 'stamp' | 'arrow' | null;

function sizeTarget(): SizeTarget {
  if (state.textInput) return 'text';
  const s = state.selected;
  if (s && (s.type === 'text' || s.type === 'marker' || s.type === 'pen' || s.type === 'stamp')) return s.type;
  if (s?.type === 'arrow') return (s.style ?? 'taper') === 'clean' ? 'arrow' : null;
  if (state.tool === 'text' || state.tool === 'marker' || state.tool === 'pen' || state.tool === 'stamp') return state.tool;
  if (state.tool === 'arrow') return arrowStyle === 'clean' ? 'arrow' : null;
  return null;
}
function currentSize(): number {
  const s = state.selected;
  const target = sizeTarget();
  if (target === 'text') return state.textInput?.shape.size ?? (s?.type === 'text' ? s.size : textSize);
  if (target === 'pen') return s?.type === 'pen' ? s.width : penWidth;
  if (target === 'stamp') return s?.type === 'stamp' ? s.size : stampSize;
  if (target === 'arrow') return s?.type === 'arrow' ? (s.width ?? arrowWidth) : arrowWidth;
  return s?.type === 'marker' ? s.width : markerWidth;
}
function setSize(v: number, undoable = true): void {
  const target = sizeTarget();
  if (!target) return;
  const s = state.selected;
  if (target === 'marker') {
    markerWidth = Math.max(4, Math.min(80, Math.round(v)));
    if (s?.type === 'marker') { if (undoable) snapshot(); s.width = markerWidth; }
  } else if (target === 'arrow') {
    arrowWidth = Math.max(2, Math.min(20, Math.round(v)));
    if (s?.type === 'arrow') { if (undoable) snapshot(); s.width = arrowWidth; }
  } else if (target === 'stamp') {
    stampSize = Math.max(10, Math.min(48, Math.round(v)));
    if (s?.type === 'stamp') { if (undoable) snapshot(); s.size = stampSize; }
  } else if (target === 'pen') {
    penWidth = Math.max(1, Math.min(24, Math.round(v)));
    if (s?.type === 'pen') { if (undoable) snapshot(); s.width = penWidth; }
  } else {
    textSize = Math.max(10, Math.min(160, Math.round(v)));
    const ti = state.textInput;
    if (ti) {
      ti.shape.size = textSize;
      ti.el.style.fontSize = `${textSize * view.z}px`;
      ti.fit();
    } else if (s?.type === 'text') {
      if (undoable) snapshot();
      s.size = textSize;
    }
  }
  syncToolbar();
  render();
}
let sliderUndo = false;
widthInput.addEventListener('mousedown', (e) => { e.stopPropagation(); sliderUndo = true; });
widthInput.addEventListener('input', () => { setSize(Number(widthInput.value), sliderUndo); sliderUndo = false; });

// ---------- Werkzeugleiste ----------
const colorsEl = $('colors');
COLORS.forEach((col) => {
  const b = document.createElement('button');
  b.className = 'swatch';
  b.style.background = col;
  b.dataset.color = col;
  colorsEl.appendChild(b);
});

// Hintergrund-Menü: Ohne/Papier, Verläufe, Unscharf, Farben, Abstand
function bgTile(bg: Background, cls = 'tile'): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = cls;
  b.dataset.bg = bg;
  b.style.background = backgroundCss(bg);
  return b;
}
function bgSection(key: I18nKey, tiles: HTMLElement[], cls = 'tiles'): HTMLElement {
  const sec = document.createElement('div');
  const h = document.createElement('h4');
  h.dataset.i18n = key;
  const grid = document.createElement('div');
  grid.className = cls;
  grid.append(...tiles);
  sec.append(h, grid);
  return sec;
}
{
  const top = document.createElement('div');
  top.className = 'bg-top';
  for (const bg of ['none', 'paper'] as const) {
    const b = bgTile(bg, 'wide');
    const span = document.createElement('span');
    span.dataset.i18n = bgLabel(bg);
    b.append(span);
    top.append(b);
  }
  const pad = document.createElement('label');
  pad.className = 'bg-pad';
  pad.innerHTML = '<span data-i18n="padding"></span><input id="bg-pad" type="range" min="0" max="140" step="4">';
  bgMenu.append(
    top,
    bgSection('gradients', GRADIENTS.map((_, i) => bgTile(`grad-${i}`))),
    bgSection('bgBlurred', BLURS.map((bg) => bgTile(bg, `tile blur-tile ${bg}`))),
    bgSection('bgColor', PLAIN_COLORS.map((c) => bgTile(`color-${c}`, 'dot')), 'dots'),
    pad,
  );
  const padInput = pad.querySelector('input')!;
  padInput.value = String(state.pad);
  padInput.addEventListener('input', () => { state.pad = Number(padInput.value); fitView(); });
}

/** Vorschau-Kacheln der Unschärfe aus dem aktuellen Screenshot erzeugen. */
function refreshBlurThumbs(): void {
  const url = blurredThumb();
  bgMenu.querySelectorAll<HTMLElement>('.blur-tile').forEach((el) => {
    el.style.backgroundImage = `url(${url})`;
  });
}

// Stempel-Arten (sichtbar beim Stempel-Werkzeug oder ausgewähltem Stempel)
const stampKinds = $('stamp-kinds');
const STAMP_SYMBOLS: Record<StampKind, string> = { check: '✓', cross: '✕', question: '?', exclaim: '!', number: '1' };
STAMP_KINDS.forEach((kind) => {
  const b = document.createElement('button');
  b.dataset.kind = kind;
  b.textContent = STAMP_SYMBOLS[kind];
  stampKinds.append(b);
});
const arrowStyles = $('arrow-styles');
function setArrowStyle(style: ArrowStyle): void {
  arrowStyle = style;
  const s = state.selected;
  if (s?.type === 'arrow') { snapshot(); s.style = style; s.width ??= arrowWidth; }
  syncToolbar();
  render();
}

function setStampKind(kind: StampKind): void {
  stampKind = kind;
  const s = state.selected;
  if (s?.type === 'stamp') {
    snapshot();
    s.kind = kind;
    s.color = stampColor(kind, state.color);
    if (kind === 'number' && !s.n) s.n = nextStepNumber();
  }
  syncToolbar();
  render();
}

const isTool = (v: string | undefined): v is Tool => !!v && Object.values(KEYS).includes(v as Tool);
const isBackground = (v: string | undefined): v is Background => ALL_BGS.includes(v ?? '');
const isStampKind = (v: string | undefined): v is StampKind => (STAMP_KINDS as readonly string[]).includes(v ?? '');

// Knöpfe nehmen dem Textfeld nicht den Fokus
const onControlsClick = (e: MouseEvent): void => {
  const b = (e.target as Element).closest<HTMLButtonElement>('button');
  if (!b) return;
  hideTip();
  const { tool, color, bg, kind, arrow } = b.dataset;
  if (arrow === 'clean' || arrow === 'taper') { setArrowStyle(arrow); return; }
  if (isTool(tool)) setTool(tool);
  else if (color) setColor(color);
  else if (isBackground(bg)) setBg(bg); // Menü bleibt offen zum Ausprobieren
  else if (isStampKind(kind)) setStampKind(kind);
  else if (b.id === 'bg') bgMenu.hidden = !bgMenu.hidden;
  else if (b.id === 'copy') void copyImage();
  else if (b.id === 'save') void saveImage('quick');
  else if (b.id === 'prefs') openSettings();
  else if (b.id === 'shoot') shoot();
};
for (const el of controls) {
  el.addEventListener('mousedown', (e) => { if ((e.target as Element).closest('button')) e.preventDefault(); });
  el.addEventListener('click', onControlsClick);
}
function shoot(): void { commitText(); void invoke('start_capture'); }
$('empty-shoot').addEventListener('click', shoot);

document.addEventListener('mousedown', (e) => {
  if (!bgMenu.hidden && !(e.target as Element).closest('.menu-wrap')) bgMenu.hidden = true;
});

function setTool(tool: Tool): void { commitText(); state.tool = tool; state.selected = null; syncToolbar(); render(); }
function setColor(col: string): void {
  state.color = col;
  const s = state.selected;
  if (s && 'color' in s) { snapshot(); s.color = col; }
  if (state.textInput) state.textInput.el.style.color = state.textInput.shape.color = col;
  syncToolbar();
  render();
}
function setBg(bg: Background): void { state.bg = bg; syncToolbar(); fitView(); }
function cycleBg(): void { setBg(ALL_BGS[(ALL_BGS.indexOf(state.bg) + 1) % ALL_BGS.length]!); }

/** Werkzeugleiste an den Zustand anpassen. */
function syncToolbar(): void {
  document.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === state.tool));
  document.querySelectorAll<HTMLElement>('[data-color]').forEach((b) => b.classList.toggle('active', b.dataset.color === state.color));
  bgMenu.querySelectorAll<HTMLElement>('[data-bg]').forEach((b) => b.classList.toggle('active', b.dataset.bg === state.bg));
  $('bg-name').textContent = t(bgLabel(state.bg));
  const chip = $('bg-preview');
  chip.className = `bg-chip${state.bg === 'none' ? ' bg-none' : ''}`;
  chip.style.background = state.bg.startsWith('blur') ? '' : backgroundCss(state.bg);
  if (state.bg.startsWith('blur')) chip.style.backgroundImage = `url(${blurredThumb()})`;
  const sel = state.selected;
  stampKinds.hidden = !(state.tool === 'stamp' || sel?.type === 'stamp');
  arrowStyles.hidden = !(state.tool === 'arrow' || sel?.type === 'arrow');
  const activeArrow = sel?.type === 'arrow' ? (sel.style ?? 'taper') : arrowStyle;
  arrowStyles.querySelectorAll<HTMLElement>('[data-arrow]').forEach((b) => b.classList.toggle('active', b.dataset.arrow === activeArrow));
  const activeKind = sel?.type === 'stamp' ? sel.kind : stampKind;
  stampKinds.querySelectorAll<HTMLElement>('[data-kind]').forEach((b) => b.classList.toggle('active', b.dataset.kind === activeKind));
  colorsEl.style.color = state.color;
  const target = sizeTarget();
  widthWrap.hidden = !target;
  contextBar.hidden = !target && stampKinds.hidden && arrowStyles.hidden;
  if (target) {
    sizeLabel.textContent = t(target === 'text' ? 'fontSize' : target === 'stamp' ? 'size' : 'width');
    const [min, max] = target === 'text' ? [10, 160] : target === 'pen' ? [1, 24] : target === 'stamp' ? [10, 48] : target === 'arrow' ? [2, 20] : [4, 80];
    widthInput.min = String(min);
    widthInput.max = String(max);
    widthInput.value = String(currentSize());
    $('size-value').textContent = String(Math.round(currentSize()));
  }
}

// ---------- Tooltips ----------
let tipTimer = 0;
const onControlsOver = (e: MouseEvent): void => {
  const b = (e.target as Element).closest<HTMLElement>('[data-tip]');
  clearTimeout(tipTimer);
  if (!b) { hideTip(); return; }
  tipTimer = window.setTimeout(() => {
    tipEl.replaceChildren(b.dataset.tip ?? '');
    if (b.dataset.key) {
      const k = document.createElement('kbd');
      k.textContent = b.dataset.key;
      tipEl.append(k);
    }
    const r = b.getBoundingClientRect();
    if (palette.contains(b)) {
      // Palette: Tooltip rechts neben dem Knopf
      tipEl.style.left = `${r.right + 10}px`;
      tipEl.style.top = `${r.top + r.height / 2 - tipEl.offsetHeight / 2}px`;
    } else {
      tipEl.style.left = `${Math.min(innerWidth - tipEl.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tipEl.offsetWidth / 2))}px`;
      tipEl.style.top = `${r.bottom + 8}px`;
    }
    tipEl.classList.add('show');
  }, tipEl.classList.contains('show') ? 0 : 450);
};
for (const el of controls) {
  el.addEventListener('mouseover', onControlsOver);
  el.addEventListener('mouseleave', hideTip);
}
function hideTip(): void { clearTimeout(tipTimer); tipEl.classList.remove('show'); }

// ---------- Tastatur ----------
window.addEventListener('keydown', (e) => {
  if (state.textInput || settingsDlg.open) return; // Tippen im Textfeld/Dialog löst keine Kürzel aus
  const k = e.key.toLowerCase();
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === 'Escape' && !bgMenu.hidden) { bgMenu.hidden = true; return; }
  if (!state.sel) return;
  if (e.key === 'Escape') { state.selected = null; render(); return; }
  if (e.key === 'Enter' || (mod && k === 'c')) { e.preventDefault(); void copyImage(); return; }
  if (mod && k === 'z') { e.preventDefault(); undo(); return; }
  if ((e.key === 'Backspace' || e.key === 'Delete') && state.selected) {
    snapshot();
    state.shapes = state.shapes.filter((s) => s !== state.selected);
    state.selected = null;
    fitView();
    return;
  }
  if (mod) return;
  const tool = KEYS[k];
  if (tool) { setTool(tool); return; }
  if (k === 'g') { cycleBg(); return; }
  if (e.key === '[' || e.key === ']') {
    const step = sizeTarget() === 'pen' || sizeTarget() === 'arrow' ? 1 : sizeTarget() === 'stamp' ? 2 : 4;
    setSize(currentSize() + (e.key === ']' ? step : -step));
    return;
  }
  const m = state.selected;
  if (m?.type === 'magnifier' && ['+', '=', '-'].includes(e.key)) {
    snapshot();
    m.zoom = Math.max(1.25, Math.min(4, m.zoom + (e.key === '-' ? -0.25 : 0.25)));
    render();
    return;
  }
  const n = Number.parseInt(e.key, 10);
  const col = COLORS[n - 1];
  if (col) setColor(col);
});

// ---------- Selbsttest ----------
/** Nur mit `SNAPR_SELFTEST`: legt alle Markierungsarten an, wartet, exportiert und protokolliert. */
async function selfTest(dir: string): Promise<void> {
  const sel = state.sel;
  if (!sel) { log('selftest: kein Bild'); return; }
  const cx = sel.w / 2, cy = sel.h / 2;
  const wave = Array.from({ length: 30 }, (_, i) => ({ x: 480 + i * 8, y: 400 + Math.sin(i / 3) * 25 }));
  state.shapes.push(
    { type: 'arrow', x1: 60, y1: sel.h - 60, x2: cx - 40, y2: cy + 30, color: COLORS[0] },
    { type: 'arrow', x1: 40, y1: 470, x2: 250, y2: 450, cx: 140, cy: 360, color: COLORS[4] },
    { type: 'rect', x: 30, y: 30, w: 170, h: 90, color: COLORS[4] },
    { type: 'text', x: 230, y: 36, text: 'Snapr Selbsttest', color: COLORS[1], size: 28 },
    { type: 'pen', pts: wave, color: COLORS[3], width: 6 },
    { type: 'marker', pts: [{ x: 40, y: 160 }, { x: 220, y: 165 }], color: '#000000', width: 22 },
    { type: 'highlight', x: 230, y: 80, w: 220, h: 32, color: COLORS[2] },
    { type: 'pixel', x: sel.w - 220, y: 30, w: 180, h: 110, color: COLORS[0] },
    { type: 'magnifier', x: cx + 160, y: cy + 40, rx: 100, ry: 50, zoom: 2 },
    { type: 'lens', sx: 140, sy: sel.h - 160, r: 30, lx: sel.w - 130, ly: sel.h - 130, R: 70 },
    { type: 'spotlight', x: 560, y: 120, w: 200, h: 120, color: COLORS[0] },
    { type: 'spotlight', x: 680, y: 60, w: 90, h: 120, color: COLORS[0] }, // überlappend: Vereinigung
    { type: 'stamp', x: 600, y: 140, tx: 600, ty: 140, kind: 'number', n: 1, color: COLORS[0], size: 16 },
    { type: 'stamp', x: 720, y: 220, tx: 720, ty: 220, kind: 'number', n: 2, color: COLORS[0], size: 16 },
    { type: 'stamp', x: 300, y: 200, tx: 250, ty: 250, kind: 'check', n: 0, color: '#2bb24c', size: 18 },
    { type: 'stamp', x: 380, y: 200, tx: 420, ty: 300, kind: 'cross', n: 0, color: '#e5383b', size: 18 },
  );
  setBg('grad-0');
  fitView();

  // wie ein Mensch: Rechteck und Pfeil mit der Maus aufziehen, dann Auswahl aufheben
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const at = (p: Pt) => { const q = toScreen(p); return { clientX: q.x, clientY: q.y, bubbles: true }; };
  await wait(1500); // Fenster ist nach dem Hintergrundwechsel evtl. gewachsen – Ansicht erst setzen lassen
  for (const [tool, a, b] of [['rect', { x: 300, y: 250 }, { x: 460, y: 340 }], ['arrow', { x: 300, y: 420 }, { x: 520, y: 300 }]] as const) {
    setTool(tool);
    stage.dispatchEvent(new MouseEvent('mousedown', at(a)));
    for (let i = 1; i <= 10; i++) {
      window.dispatchEvent(new MouseEvent('mousemove', at({ x: a.x + (b.x - a.x) * i / 10, y: a.y + (b.y - a.y) * i / 10 })));
      await wait(16);
    }
    window.dispatchEvent(new MouseEvent('mouseup', at(b)));
    await wait(100);
  }
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await new Promise((r) => setTimeout(r, 1500)); // Ruhezustand: nichts wird bearbeitet
  const png = await exportPng(sel);
  await invoke('selftest_write', png, { headers: { path: encodeURIComponent(`${dir}/selftest-export.png`) } });
  log(`selftest: ${state.shapes.length} Formen, Export ${png.length} Bytes, Zoom ${view.z.toFixed(2)}`);
  await saveImage('quick'); // Speicherordner/Format/1×/Vorlage aus den Selbsttest-Einstellungen
  setTool('marker'); // ungünstigster Fall für die Leiste: Größen-Regler sichtbar
  void invoke('selftest_min_size');
  await new Promise((r) => setTimeout(r, 800));
  openSettings();
}
void listen<string>('selftest', (e) => void selfTest(e.payload));

syncToolbar();
void i18nReady.then(syncToolbar);
