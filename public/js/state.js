/* Shared editor state, and the few helpers every module needs. */
import { toast, h } from './ui.js';
import { clearTextCache } from './layout.js';

export const E = {
  doc: null,
  file: null,
  me: null,
  canEdit: false,
  page: null,
  sel: new Set(),
  hover: null,
  tool: 'move',
  x: 0,
  y: 0,
  z: 1,
  tab: 'design',
  left: 'layers',
  comments: [],
  people: [],
  client: Math.random().toString(36).slice(2, 12),
  vedit: null,
  editing: null,
  guides: []
};

const subs = {};
export const on = (ev, fn) => (subs[ev] ||= []).push(fn);
export const emit = (ev, v) => (subs[ev] || []).forEach((f) => f(v));
export const sel = () => [...E.sel];
export const one = () => (E.sel.size === 1 ? E.doc.get(sel()[0]) : null);

export function select(ids) {
  E.sel = new Set((Array.isArray(ids) ? ids : ids ? [ids] : []).filter((i) => E.doc.get(i)));
  if (E.vedit && !E.sel.has(E.vedit)) {
    E.vedit = null;
    E.vpt = null;
  }
  emit('select');
}

export function edit(label, fn, opts) {
  if (!E.canEdit) {
    toast('You have view access to this file');
    return undefined;
  }
  return E.doc.edit(label, fn, opts);
}

export const setAll = (label, patch, opts) => edit(
  label,
  () => (opts?.ids || sel()).forEach((id) => E.doc.get(id)
    && E.doc.set(id, typeof patch === 'function' ? patch(E.doc.get(id)) : patch)),
  opts
);

export const toWorld = (x, y) => ({ x: (x - E.x) / E.z, y: (y - E.y) / E.z });
export const toScreen = (p) => ({ x: p.x * E.z + E.x, y: p.y * E.z + E.y });

// Only the outermost of the selected layers, in layer order
export const roots = () => {
  const d = E.doc,
    s = sel(),
    top = s.filter((a) => !d.up(a).some((u) => E.sel.has(u))),
    order = new Map();
  let n = 0;
  d.walk(E.page, (x) => {
    order.set(x.id, n++);
  });
  return top.sort((a, b) => order.get(a) - order.get(b));
};

/* ---------- Fonts ---------- */
const W4 = [400, 500, 600, 700];

export const GOOGLE = {
  'DM Sans': W4,
  Figtree: W4,
  'JetBrains Mono': W4,
  Karla: W4,
  Lato: [400, 700],
  Manrope: W4,
  Merriweather: [400, 700],
  Montserrat: W4,
  'Noto Sans Devanagari': W4,
  'Noto Sans Gujarati': W4,
  Nunito: W4,
  'Open Sans': W4,
  Outfit: W4,
  'Playfair Display': W4,
  'Plus Jakarta Sans': W4,
  Poppins: W4,
  Raleway: W4,
  Roboto: [400, 500, 700],
  Rubik: W4,
  'Source Serif 4': W4,
  'Space Grotesk': W4,
  'Work Sans': W4,
  Caveat: W4
};

export const SYSTEM = ['Arial', 'Courier New', 'Georgia', 'Times New Roman', 'Verdana'];

export const fontCss = (ff) =>
  `https://fonts.googleapis.com/css2?family=${ff.replace(/ /g, '+')}:wght@${GOOGLE[ff].join(';')}&display=swap`;

const loaded = new Map();

export function loadFont(ff) {
  if (!GOOGLE[ff]) return Promise.resolve();
  if (!loaded.has(ff)) loaded.set(ff, new Promise((res) => {
    const l = h('link', { rel: 'stylesheet', href: fontCss(ff) });
    l.onload = async () => {
      await Promise.all(GOOGLE[ff].map((w) => document.fonts.load(`${w} 16px "${ff}"`).catch(() => { })));
      clearTextCache();
      res();
    };
    l.onerror = () => {
      toast(`${ff} could not be loaded`);
      res();
    };
    document.head.append(l);
  }));
  return loaded.get(ff);
}

export async function loadFonts(doc) {
  await Promise.all([400, 500, 600, 700].map((w) => document.fonts.load(`${w} 16px Inter`)));
  await Promise.race([
    Promise.all([...new Set(Object.values(doc.nodes).flatMap((n) => [
      n.ff,
      ...Object.values(n.ov || {}).map((o) => o.ff)
    ]).filter(Boolean))].map(loadFont)),
    new Promise((r) => setTimeout(r, 4000))
  ]);
  clearTextCache();
}
