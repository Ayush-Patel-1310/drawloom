/* The canvas: drawing the page, hit testing, tools, and everything dragged with a pointer. */
import { E, on, emit, select, sel, one, edit, toWorld, toScreen, roots } from './state.js';
import { $, h, toast, menu, popOpen, avatar } from './ui.js';
import { renderNode, colorOf } from './render.js';
import { DROPPABLE, FRAMEISH } from './model.js';
import { resize, fontStack, lineH } from './layout.js';
import { mul, inv, pt, local, corners, boxOf, union, hits, vecBox, bez, r2, inside } from './geom.js';
import { presence } from './sync.js';
import * as cmd from './commands.js';
import { drawPins, newCommentAt } from './comments.js';

const NS = 'http://www.w3.org/2000/svg';

let stage,
  world,
  over,
  labels,
  canvas,
  dirty = new Set(),
  full = true,
  raf = 0,
  prev = new Map(),
  space = false,
  alt = false,
  act = null,
  snaps = [],
  marquee = null,
  pen = null;

export const asset = (id) => `/api/assets/${encodeURIComponent(id)}`;
const ctx = () => ({ doc: E.doc, asset });
const node = (id) => E.doc.get(id);

/* ---------- Rendering ---------- */
export function redraw(ids) {
  if (!ids) full = true; else ids.forEach((i) => dirty.add(i));
  raf ||= requestAnimationFrame(frame);
}

const NON_VISUAL = new Set(['decision']);

function frame() {
  raf = 0;
  const d = E.doc;
  if (!node(E.page)) {
    E.page = d.pages()[0].id;
    full = true;
    emit('page');
  }
  const tops = new Set();
  if (!full) for (const id of dirty) {
    const n = d.nodes[id];
    if (n && NON_VISUAL.has(n.type)) continue;
    if (n
      && (['page', 'var', 'tstyle', 'doc'].includes(n.type)
        || n.type === 'component'
        || d.up(id).some((u) => d.nodes[u]?.type === 'component'))) {
      full = true;
      break;
    }
    let el = world.querySelector(`[data-id="${CSS.escape(id)}"]`);
    while (el && el.parentNode !== world)
      el = el.parentNode.closest('[data-id]') || el.parentNode;
    if (el) tops.add(el.dataset.id); else if (!n) {
      full = true;
      break;
    } // a component used here was deleted, or an unseen layer
    if (n) {
      const path = [id, ...d.up(id)];
      if (path[path.length - 1] === E.page) tops.add(path[path.length - 2]);
    }
  }
  const mode = d.modeOf(E.page), bg = node(E.page).bg;
  canvas.style.background = bg ? colorOf(d, bg, mode) : '';
  if (full) {
    world.innerHTML = d.kids(E.page).map((k) => renderNode(ctx(), k, mode)).join('');
    prev.clear();
    d.kids(E.page).forEach((k) => prev.set(k, d.nodes[k]));
  }
  else {
    const kids = d.kids(E.page), here = new Set(kids);
    for (const id of tops) {
      const el = world.querySelector(`:scope > [data-id="${CSS.escape(id)}"]`);
      if (!here.has(id)) {
        el?.remove();
        prev.delete(id);
        continue;
      }
      const n = d.nodes[id], p = prev.get(id);
      prev.set(id, n);
      const own = ![...dirty].some((x) => x !== id && (d.contains(id, x) || !d.nodes[x])); // only this layer changed
      if (el && p && own && Object.keys({ ...p, ...n }).every((k) => ['x', 'y', 'i'].includes(k) || p[k] === n[k])) {
        el.setAttribute(
          'transform',
          `matrix(${local(node(id)).join(' ')})`
        );
        continue;
      }
      const t = document.createElementNS(NS, 'g');
      t.innerHTML = renderNode(ctx(), id, mode);
      const fresh = t.firstElementChild;
      if (el && fresh) el.replaceWith(fresh); else if (fresh) world.append(fresh); else el?.remove();
    }
    const els = [...world.children], want = kids.filter((k) => node(k).vis !== false);
    if (els.length !== want.length || els.some((e, i) => e.dataset.id !== want[i]))
      want.forEach((k) => {
        const e = world.querySelector(`:scope > [data-id="${CSS.escape(k)}"]`);
        if (e)
          world.append(e);
      });
  }
  full = false;
  dirty.clear();
  if (E.sel.size && sel().some((i) => !node(i))) select(sel());
  hideEdited();
  overlay();
}

export function view() {
  world.setAttribute('transform', `translate(${E.x} ${E.y}) scale(${E.z})`);
  canvas.classList.toggle('px', E.z >= 8);
  canvas.style.setProperty('--gs', `${E.z}px`);
  canvas.style.setProperty('--gx', `${E.x % E.z}px`);
  canvas.style.setProperty('--gy', `${E.y % E.z}px`);
  $('#zoom').textContent = `${Math.round(E.z * 100)}%`;
  overlay();
}

export function zoomAt(k, cx, cy) {
  const r = canvas.getBoundingClientRect();
  cx ??= r.width / 2;
  cy ??= r.height / 2;
  const z = Math.max(0.02, Math.min(64, E.z * k));
  E.x = cx - (cx - E.x) * z / E.z;
  E.y = cy - (cy - E.y) * z / E.z;
  E.z = z;
  view();
}

export function fit(ids, max = 2) {
  ids = ids?.length ? ids : E.doc.kids(E.page).filter((k) => node(k).vis !== false);
  const r = canvas.getBoundingClientRect();
  if (!ids.length) {
    E.z = 1;
    E.x = r.width / 2 - 200;
    E.y = r.height / 2 - 200;
    return view();
  }
  const b = union(ids.map((i) => E.doc.box(i)));
  E.z = Math.max(
    0.02,
    Math.min(max, (r.width - 120) / Math.max(b.w, 1), (r.height - 140) / Math.max(b.h, 1))
  );
  E.x = (r.width - b.w * E.z) / 2 - b.x * E.z;
  E.y = (r.height - b.h * E.z) / 2 - b.y * E.z;
  view();
}

/* ---------- Overlay: outlines, handles, guides, cursors ---------- */
const scr = (m) => mul([E.z, 0, 0, E.z, E.x, E.y], m);
const poly = (ps, cls) => `<polygon class="${cls}" points="${ps.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ')}"/>`;

const outline = (id, cls) => {
  const n = node(id);
  return n ? poly(corners(scr(E.doc.world(id)), n.w, n.h), cls) : '';
};

// Selection frame: the layer's own (possibly rotated) box for one layer, a straight box for several
export function selBox() {
  const s = roots();
  if (!s.length) return null;
  if (s.length === 1) {
    const n = node(s[0]);
    return { m: E.doc.world(s[0]), w: n.w, h: n.h, id: s[0] };
  }
  const b = union(s.map((i) => E.doc.box(i)));
  return { m: [1, 0, 0, 1, b.x, b.y], w: b.w, h: b.h };
}

const HANDLES = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];

export function overlay() {
  if (!over || !E.doc) return;
  let s = '';
  const d = E.doc, r = canvas.getBoundingClientRect();
  for (const k of d.kids(E.page)) {
    const n = node(k);
    if (n.grids && n.vis !== false) s += grids(k, n);
  }
  for (const p of E.people)
    if (p.page === E.page)
      for (const i of p.sel || [])
        if (node(i)) s += outline(i, 'o-remote').replace('/>', ` style="stroke:${p.color}"/>`);
  if (E.hover && !E.sel.has(E.hover) && !act && node(E.hover))
    s += outline(E.hover, isComp(E.hover) ? 'o-hover comp' : 'o-hover');
  if (E.vedit && node(E.vedit)) s += vecOverlay(); else if (pen?.id && node(pen.id)) s += vecOverlay(pen.id);
  else if (!E.editing) {
    const ids = sel();
    for (const i of ids) if (node(i)) s += outline(i, isComp(i) ? 'o-sel comp' : 'o-sel');
    const b = selBox();
    if (b) {
      const m = scr(b.m), cs = corners(m, b.w, b.h);
      if (ids.length > 1) s += poly(cs, 'o-sel');
      if (E.canEdit && E.tool !== 'comment' && !ids.some((i) => d.isVirtual(i) || node(i)?.lock))
        for (const [x, y] of HANDLES) {
          if ((x === 0.5 && b.w * E.z < 24) || (y === 0.5 && b.h * E.z < 24)) continue;
          const p = pt(m, x * b.w, y * b.h);
          if (x !== 0.5 && y !== 0.5)
            s += `<rect class="hd" x="${p.x - 4}" y="${p.y - 4}" width="8" height="8" rx="1.5"/>`;
        }
      const low = cs.reduce((a, p) => (p.y > a ? p.y : a), -1e9),
        mid = (Math.min(...cs.map((p) => p.x)) + Math.max(...cs.map((p) => p.x))) / 2,
        t = `${+r2(b.w).toFixed(1)} × ${+r2(b.h).toFixed(1)}`;
      s += `<g class="badge${ids.every(isComp) ? ' comp' : ''}"><rect x="${mid - t.length * 3.4 - 6}" y="${low + 8}" width="${t.length * 6.8 + 12}" height="19" rx="4"/><text x="${mid}" y="${low + 21.500}">${t}</text></g>`;
    }
  }
  if (E.tab === 'proto') s += noodles();
  if (alt && E.sel.size && E.hover && !E.sel.has(E.hover) && !act) s += measure(E.hover);
  for (const g of snaps) {
    const a = toScreen(g.a), b = toScreen(g.b);
    s += `<line class="snap" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
  }
  for (const g of node(E.page).guides || [])
    s += g.v
      ? `<line class="guide" x1="${g.p * E.z + E.x}" x2="${g.p * E.z + E.x}" y1="0" y2="${r.height}"/>`
      : `<line class="guide" y1="${g.p * E.z + E.y}" y2="${g.p * E.z + E.y}" x1="0" x2="${r.width}"/>`;
  if (marquee) {
    const a = toScreen(marquee);
    s += `<rect class="marquee" x="${a.x}" y="${a.y}" width="${marquee.w * E.z}" height="${marquee.h * E.z}"/>`;
  }
  if (E.drop && node(E.drop)) s += outline(E.drop, 'o-drop');
  for (const p of E.people)
    if (p.page === E.page && p.x !== undefined) {
      const q = toScreen(p), w = p.name.length * 6.6 + 14;
      s += `<g transform="translate(${r2(q.x)} ${r2(q.y)})"><path d="M0 0l5 14 3-6 6-3z" fill="${p.color}" stroke="#fff"/><rect x="10" y="13" width="${w}" height="18" rx="9" fill="${p.color}"/><text class="cur" x="${10 + w / 2}" y="26">${p.name.replace(/[<&>]/g, '')}</text></g>`;
    }
  over.innerHTML = s;
  drawLabels();
  drawPins();
  rulers(r);
  placeEditor();
}

const isComp = (i) => {
  const n = node(i);
  return !!n
    && (['component', 'instance', 'set'].includes(n.type) || E.doc.isVirtual(i));
};

function grids(id, n) {
  const m = scr(E.doc.world(id)), w0 = +n.w || 0, h0 = +n.h || 0;
  let s = `<g transform="matrix(${m.join(' ')})" class="lgrid">`;
  for (const g of n.grids) {
    if (g.off) continue;
    if (g.t === 'grid') {
      if (g.size * E.z < 4) continue;
      const z0 = +g.size;
      if (!(z0 > 0)) continue;
      for (let x = z0; x < w0; x += z0)
        s += `<rect x="${x}" width="${1 / E.z}" height="${h0}"/>`;
      for (let y = z0; y < h0; y += z0)
        s += `<rect y="${y}" height="${1 / E.z}" width="${w0}"/>`;
    }
    else {
      const L = g.t === 'rows' ? h0 : w0, w = (L - 2 * g.margin - g.gutter * (g.count - 1)) / g.count;
      if (w > 0)
        for (let i = 0; i < g.count; i++) {
          const p = r2(+g.margin + i * (w + +g.gutter));
          s += g.t === 'rows'
            ? `<rect y="${p}" height="${w}" width="${w0}"/>`
            : `<rect x="${p}" width="${w}" height="${h0}"/>`;
        }
    }
  }
  return `${s}</g>`;
}

function measure(to) {
  const a = union(sel().map((i) => E.doc.box(i))),
    b = E.doc.box(to),
    out = [],
    L = (x1, y1, x2, y2) => {
      const v = Math.round(Math.abs(x2 - x1) + Math.abs(y2 - y1));
      if (!v) return;
      const p = toScreen({ x: x1, y: y1 }),
        q = toScreen({ x: x2, y: y2 }),
        t = String(v);
      out.push(`<line class="meas" x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}"/><rect class="mb" x="${(p.x + q.x) / 2 - t.length * 3.5 - 5}" y="${(p.y + q.y) / 2 - 9}" width="${t.length * 7 + 10}" height="18" rx="4"/><text class="mt" x="${(p.x + q.x) / 2}" y="${(p.y + q.y) / 2 + 4}">${t}</text>`);
    };
  const cx = a.x + a.w / 2, cy = a.y + a.h / 2;
  if (inside(a, b) || inside(b, a)) {
    L(a.x, cy, b.x, cy);
    L(a.x + a.w, cy, b.x + b.w, cy);
    L(cx, a.y, cx, b.y);
    L(cx, a.y + a.h, cx, b.y + b.h);
  }
  else {
    if (b.x > a.x + a.w) L(a.x + a.w, cy, b.x, cy); else if (b.x + b.w < a.x) L(b.x + b.w, cy, a.x, cy);
    if (b.y > a.y + a.h)
      L(cx, a.y + a.h, cx, b.y);
    else if (b.y + b.h < a.y) L(cx, b.y + b.h, cx, a.y);
  }
  return outline(to, 'o-meas') + out.join('');
}

function drawLabels() {
  const d = E.doc,
    want = d.kids(E.page).filter((k) => {
      const n = node(k);
      return ['frame', 'component', 'set', 'instance', 'html'].includes(n.type)
        && n.vis !== false;
    });
  const have = new Map([...labels.children].map((e) => [e.dataset.label, e]));
  const flows = new Set(want.filter((k) => node(k).flow));
  for (const k of want) {
    const n = node(k),
      b = corners(d.world(k), n.w, n.h).reduce((a, p) => (p.y < a.y || (p.y === a.y && p.x < a.x) ? p : a)),
      p = toScreen(b);
    let e = have.get(k);
    have.delete(k);
    if (!e) labels.append((e = h('div.flabel', { 'data-label': k }, h('span.nm'), h('i.st'))));
    const st = n.status || '';
    if (e.firstChild.textContent !== n.name) e.firstChild.textContent = n.name;
    e.lastChild.dataset.s = st;
    e.lastChild.title = st;
    e.classList.toggle('flow', flows.has(k));
    e.className = `flabel${E.sel.has(k) ? ' on' : ''}${isComp(k) ? ' comp' : ''}${flows.has(k) ? ' flow' : ''}`;
    e.style.transform = `translate(${r2(p.x)}px,${r2(p.y - 20)}px)`;
    e.style.maxWidth = `${Math.max(24, n.w * E.z)}px`;
  }
  have.forEach((e) => e.remove());
}

function rulers(r) {
  const c = $('#rulers');
  if (!E.rulers) {
    c.hidden = true;
    return;
  }
  c.hidden = false;
  const D = devicePixelRatio || 1;
  if (c.width !== Math.round(r.width * D)
    || c.height !== Math.round(r.height * D)) {
    c.width = r.width * D;
    c.height = r.height * D;
  }
  const g = c.getContext('2d'), cs = getComputedStyle(document.documentElement), S = 20;
  g.setTransform(D, 0, 0, D, 0, 0);
  g.clearRect(0, 0, r.width, r.height);
  g.fillStyle = cs.getPropertyValue('--panel');
  g.fillRect(0, 0, r.width, S);
  g.fillRect(0, 0, S, r.height);
  g.fillStyle = cs.getPropertyValue('--sub');
  g.font = '9px Inter';
  g.strokeStyle = cs.getPropertyValue('--line');
  let step = 1;
  for (const s of [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]) {
    step = s;
    if (s * E.z >= 55)
      break;
  }
  for (let v = Math.ceil(-E.x / E.z / step) * step; v * E.z + E.x < r.width; v += step) {
    const x = v * E.z + E.x;
    if (x < S)
      continue;
    g.fillRect(x, 14, 1, 6);
    g.fillText(v, x + 3, 11);
  }
  for (let v = Math.ceil(-E.y / E.z / step) * step; v * E.z + E.y < r.height; v += step) {
    const y = v * E.z + E.y;
    if (y < S)
      continue;
    g.fillRect(14, y, 6, 1);
    g.save();
    g.translate(11, y - 3);
    g.rotate(-Math.PI / 2);
    g.fillText(v, 0, 0);
    g.restore();
  }
  g.fillStyle = cs.getPropertyValue('--panel');
  g.fillRect(0, 0, S, S);
}

/* ---------- Prototype connections ---------- */
export const linksOnPage = () => {
  const out = [];
  E.doc.walk(E.page, (n) => {
    for (const [i, a] of (n.proto || []).entries())
      if (a.to && node(a.to)) out.push({ from: n.id, i, a });
  });
  return out;
};

function noodles() {
  let s = '';
  const d = E.doc;
  const line = (a, b, cls) => {
    const k = Math.max(40, Math.abs(b.x - a.x) / 2);
    return `<path class="noodle ${cls}" d="M${a.x} ${a.y}C${a.x + k} ${a.y} ${b.x - k} ${b.y} ${b.x} ${b.y}"/><circle class="nd ${cls}" cx="${a.x}" cy="${a.y}" r="4"/><path class="nh ${cls}" d="M${b.x - 8} ${b.y - 5}L${b.x} ${b.y}L${b.x - 8} ${b.y + 5}"/>`;
  };
  for (const l of linksOnPage()) {
    if (d.pageOf(l.a.to) !== E.page) continue;
    const a = d.box(l.from),
      b = d.box(l.a.to);
    s += line(
      toScreen({ x: a.x + a.w, y: a.y + a.h / 2 }),
      toScreen({ x: b.x, y: b.y + Math.min(b.h / 2, 60) }),
      E.sel.has(l.from) || E.sel.has(l.a.to) ? 'on' : ''
    );
  }
  if (act?.wire) s += line(act.wire.a, act.wire.b, 'on');
  const n = one();
  if (n && E.canEdit && !act?.wire) {
    const p = protoKnob(n);
    s += `<circle class="knob" cx="${p.x}" cy="${p.y}" r="7"/><path class="knobp" d="M${p.x - 3} ${p.y}h6M${p.x} ${p.y - 3}v6"/>`;
  }
  return s;
}

const protoKnob = (n) => {
  const b = E.doc.box(n.id);
  return toScreen({ x: b.x + b.w, y: b.y + b.h / 2 });
};

/* ---------- Hit testing ---------- */
function deepest(cx, cy, skip) {
  for (const el of document.elementsFromPoint(cx, cy)) {
    if (!stage.contains(el)) continue;
    const g = el.closest('[data-id]');
    if (!g)
      continue;
    const id = g.dataset.id,
      path = [id, ...E.doc.up(id)];
    if (path.some((k) => node(k)?.lock) || (skip && path.some((k) => skip.has(k))))
      continue;
    return id;
  }
  return null;
}

// Which layer a click means: the outermost one, unless its container is already "open" because something inside is selected
function pickAt(cx, cy, { deep, enter } = {}) {
  const id = deepest(cx, cy);
  if (!id || deep) return id;
  const d = E.doc, path = [id, ...d.up(id)].reverse().slice(1);
  let i = 0;
  if (path.length > 1 && ['frame', 'set'].includes(node(path[0]).type)) i = 1;
  const open = new Set(sel().flatMap((s) => d.up(s)));
  while (i < path.length - 1 && open.has(path[i])) i++;
  if (enter) {
    const at = path.findIndex((p) => E.sel.has(p));
    if (at >= 0) i = Math.min(path.length - 1, at + 1);
  }
  return path[i];
}

function dropAt(cx, cy, skip) {
  let id = deepest(cx, cy, skip);
  while (id && id !== E.page) {
    const n = node(id);
    if (DROPPABLE.has(n.type) && !E.doc.isVirtual(id))
      return id;
    id = n.parent;
  }
  return E.page;
}

function handleAt(x, y) {
  if (!E.canEdit || E.vedit || E.editing || !E.sel.size || sel().some((i) => E.doc.isVirtual(i) || node(i)?.lock))
    return null;
  const b = selBox();
  if (!b)
    return null;
  const m = scr(b.m),
    q = pt(inv(m), x, y),
    kx = Math.hypot(m[0], m[1]),
    ky = Math.hypot(m[2], m[3]),
    X = q.x * kx,
    Y = q.y * ky,
    W = b.w * kx,
    H = b.h * ky,
    T = 6;
  const flat = H < 2 && b.id && node(b.id).type === 'vector';
  if (X < -T - 14 || Y < -T - 14 || X > W + T + 14 || Y > H + T + 14) return null;
  const l = Math.abs(X) <= T,
    r = Math.abs(X - W) <= T,
    t = Math.abs(Y) <= T,
    bt = Math.abs(Y - H) <= T,
    inX = X > -T && X < W + T,
    inY = Y > -T && Y < H + T;
  if (flat) return l && inY ? { x: 0, y: 0.5 } : r && inY ? { x: 1, y: 0.5 } : null;
  if ((l || r) && (t || bt)) return { x: r ? 1 : 0, y: bt ? 1 : 0 };
  if (inY && (l || r) && W > 14)
    return { x: r ? 1 : 0, y: 0.5 };
  if (inX && (t || bt) && H > 14)
    return { x: 0.5, y: bt ? 1 : 0 };
  if ((X < -T || X > W + T) && (Y < -T || Y > H + T)) return { rot: true };
  return null;
}

const cursorFor = (hd) => {
  if (hd.rot) return 'grab';
  const b = selBox(),
    a = (Math.atan2(b.m[1], b.m[0]) * 180 / Math.PI + ({
      '0,0': 45,
      '1,1': 45,
      '1,0': 135,
      '0,1': 135,
      '0.5,0': 90,
      '0.5,1': 90,
      '0,0.5': 0,
      '1,0.5': 0
    })[`${hd.x},${hd.y}`] + 360) % 180;
  return a < 22.5 || a > 157.5
    ? 'ew-resize'
    : a < 67.5 ? 'nwse-resize' : a < 112.5 ? 'ns-resize' : 'nesw-resize';
};

/* ---------- Snapping ---------- */
function snapper(skip, parent) {
  const d = E.doc,
    xs = [],
    ys = [],
    add = (b) => {
      xs.push([b.x, b], [b.x + b.w / 2, b], [b.x + b.w, b]);
      ys.push([b.y, b], [b.y + b.h / 2, b], [
        b.y + b.h,
        b
      ]);
    };
  const view0 = toWorld(0, 0),
    r = canvas.getBoundingClientRect(),
    vis = { ...view0, w: r.width / E.z, h: r.height / E.z };
  for (const k of d.kids(parent))
    if (!skip.has(k) && node(k).vis !== false) {
      const b = d.box(k);
      if (hits(b, vis)) add(b);
    }
  if (parent !== E.page)
    add(d.box(parent));
  for (const g of node(E.page).guides || []) (g.v ? xs : ys).push([g.p, null]);
  const near = (list, vals) => {
    let best = null;
    for (const v of vals)
      for (const [t, b] of list) {
        const q = t - v;
        if (Math.abs(q) < 6 / E.z && (!best || Math.abs(q) < Math.abs(best.d)))
          best = { d: q, at: t, b };
      }
    return best;
  };
  return (box, useX = [0, 0.5, 1], useY = [0, 0.5, 1]) => {
    snaps = [];
    if (E.nosnap) return { x: 0, y: 0 };
    const sx = near(xs, useX.map((k) => box.x + box.w * k)),
      sy = near(ys, useY.map((k) => box.y + box.h * k)),
      dx = sx?.d || 0,
      dy = sy?.d || 0,
      b = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
    if (sx) {
      const o = sx.b || { y: vis.y, h: vis.h };
      snaps.push({
        a: { x: sx.at, y: Math.min(b.y, o.y) },
        b: { x: sx.at, y: Math.max(b.y + b.h, o.y + o.h) }
      });
    }
    if (sy) {
      const o = sy.b || {
        x: vis.x,
        w: vis.w
      };
      snaps.push({
        a: { x: Math.min(b.x, o.x), y: sy.at },
        b: { x: Math.max(b.x + b.w, o.x + o.w), y: sy.at }
      });
    }
    return { x: dx, y: dy };
  };
}

/* ---------- Drags. Each returns { move(e), up(e) } ---------- */
let gesture = 0;
const G = (label, fn, key) => edit(label, fn, { merge: key, hold: true });

function dragMove(e, start) {
  const key = `g${++gesture}`, d = E.doc;
  let ids = roots(), begun = false, orig, box0, snap, skip, home;
  if (ids.some((i) => d.isVirtual(i)))
    return null;
  return {
    cursor: 'default', move(ev) {
      const p = at(ev);
      if (!begun) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
        begun = true;
        if (ev.altKey) {
          const made = G('Duplicate', () => cmd.cloneInPlace(ids), key);
          if (made) {
            ids = made;
            select(ids);
          }
        }
        orig = ids.map((i) => {
          const b = node(i), c = pt(d.world(i), b.w / 2, b.h / 2);
          return { i, c };
        });
        box0 = union(ids.map((i) => d.box(i)));
        skip = new Set(ids);
        home = nearestFrame(node(ids[0]).parent);
      }
      let dx = p.x - start.x, dy = p.y - start.y;
      if (ev.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy))
          dy = 0;
        else dx = 0;
      }
      const over = ev.ctrlKey || ev.metaKey ? home : dropAt(ev.clientX, ev.clientY, skip);
      const target = d.nests(ids, over)
        || (over !== E.page && ids.some((i) => ['component', 'set'].includes(node(i).type)))
        ? home
        : over;
      if (snap?.p !== target) snap = { p: target, f: snapper(skip, target) };
      // Layers inside a group are free to move, even when the frame around the group uses auto layout
      const flow = !!node(target).al
        && !ids.every((i) => node(i).abs)
        && (target !== home || ids.every((i) => node(i).parent === target));
      snaps = [];
      E.drop = target !== E.page && target !== home
        ? target
        : null;
      G('Move', () => {
        if (target !== home) {
          ids.forEach((i) => cmd.putIn(i, target));
          home = target;
        }
        if (flow) {
          const al = node(target).al,
            H = al.dir !== 'v',
            q = pt(inv(d.world(target)), p.x, p.y),
            sib = d.kids(target).filter((k) => !skip.has(k));
          let n = 0;
          for (const k of sib) {
            const s = node(k);
            if (s.abs || s.vis === false) {
              n++;
              continue;
            }
            if (al.wrap && H
              ? q.y > s.y + s.h || (q.y > s.y && q.x > s.x + s.w / 2)
              : H ? q.x > s.x + s.w / 2 : q.y > s.y + s.h / 2)
              n++;
            else break;
          }
          const now = d.kids(target),
            cur = now.indexOf(ids[0]);
          if (cur !== n || ids.some((i, j) => now[n + j] !== i))
            ids.forEach((i, j) => d.move(i, target, n + j));
          return;
        }
        let b = { ...box0, x: box0.x + dx, y: box0.y + dy };
        const rx = Math.round(b.x) - b.x,
          ry = Math.round(b.y) - b.y;
        b.x += rx;
        b.y += ry;
        const s = snap.f(b);
        const ox = dx + rx + s.x,
          oy = dy + ry + s.y;
        for (const o of orig) {
          const n = node(o.i), c = pt(inv(d.world(n.parent)), o.c.x + ox, o.c.y + oy);
          d.set(o.i, {
            x: r2(c.x - n.w / 2),
            y: r2(c.y - n.h / 2)
          });
        }
      }, key);
      emit('live');
    }, up() {
      snaps = [];
      E.drop = null;
    }
  };
}

const nearestFrame = (id) => {
  while (id !== E.page && !DROPPABLE.has(node(id).type)) id = node(id).parent;
  return id;
};

function dragResize(hd, e, start) {
  const key = `g${++gesture}`,
    d = E.doc,
    b = selBox(),
    ids = roots(),
    single = b.id && node(b.id),
    im = inv(b.m),
    scaling = E.tool === 'scale',
    snap = snapper(new Set(ids), single ? node(b.id).parent : E.page),
    straight = Math.abs(b.m[1]) < 1e-6 && b.m[0] > 0;
  const orig = ids.map((i) => {
    const n = structuredClone(node(i));
    return {
      i,
      n,
      pm: d.world(n.parent),
      tree: scaling ? snapTree(i) : null
    };
  });
  return {
    cursor: cursorFor(hd), move(ev) {
      let p = at(ev);
      snaps = [];
      if (straight && !ev.ctrlKey) {
        p = { x: Math.round(p.x), y: Math.round(p.y) };
        const s = snap(
          { x: p.x, y: p.y, w: 0, h: 0 },
          hd.x === 0.5 ? [] : [0],
          hd.y === 0.5 ? [] : [0]
        );
        p.x += s.x;
        p.y += s.y;
      }
      const q = pt(im, p.x, p.y), c = ev.altKey;
      let x0 = 0, y0 = 0, x1 = b.w, y1 = b.h;
      if (hd.x === 0)
        x0 = Math.min(q.x, x1 - 1);
      if (hd.x === 1)
        x1 = Math.max(q.x, 1);
      if (hd.y === 0)
        y0 = Math.min(q.y, y1 - 1);
      if (hd.y === 1)
        y1 = Math.max(q.y, 1);
      if (c) {
        if (hd.x !== 0.5) {
          const w = Math.max(1, 2 * Math.abs((hd.x ? x1 : x0) - b.w / 2));
          x0 = (b.w - w) / 2;
          x1 = x0 + w;
        }
        if (hd.y !== 0.5) {
          const h2 = Math.max(1, 2 * Math.abs((hd.y
            ? y1
            : y0) - b.h / 2));
          y0 = (b.h - h2) / 2;
          y1 = y0 + h2;
        }
      }
      let w = x1 - x0, h2 = y1 - y0;
      if ((ev.shiftKey || scaling || single?.ratio2) && b.w && b.h) {
        const k = hd.x === 0.5 ? h2 / b.h : hd.y === 0.5 ? w / b.w : Math.max(w / b.w, h2 / b.h),
          W = b.w * k,
          H = b.h * k;
        if (c || hd.x === 0.5)
          x0 -= (W - w) / 2;
        else if (hd.x === 0) x0 -= W - w;
        if (c || hd.y === 0.5)
          y0 -= (H - h2) / 2;
        else if (hd.y === 0) y0 -= H - h2;
        w = W;
        h2 = H;
      }
      const kx = b.w ? w / b.w : 1, ky = b.h ? h2 / b.h : 1;
      G(scaling ? 'Scale' : 'Resize', () => {
        for (const o of orig) {
          const n = o.n;
          let nw, nh, mid;
          if (single) {
            nw = w;
            nh = b.h ? h2 : n.h;
            mid = pt(b.m, x0 + w / 2, y0 + nh / 2);
          } else {
            const wb = boxOf(corners(mul(o.pm, local(n)), n.w, n.h));
            nw = n.w * kx;
            nh = n.h * ky;
            mid = {
              x: b.m[4] + x0 + (wb.x - b.m[4] + wb.w / 2) * kx,
              y: b.m[5] + y0 + (wb.y - b.m[5] + wb.h / 2) * ky
            };
          }
          const m = pt(inv(o.pm), mid.x, mid.y),
            box = { x: r2(m.x - nw / 2), y: r2(m.y - nh / 2), w: r2(nw), h: r2(nh) };
          if (scaling) {
            cmd.scaleTree(o.tree, kx, box);
            continue;
          }
          const mode = {};
          if (hd.x !== 0.5 && (n.sx === 'hug' || n.sx === 'fill')) mode.sx = 'fixed';
          if (hd.y !== 0.5 && (n.sy === 'hug' || n.sy === 'fill'))
            mode.sy = 'fixed';
          if (n.type === 'text') {
            if (hd.y !== 0.5)
              mode.tsize = 'fixed';
            else if (n.tsize === 'auto') mode.tsize = 'height';
          }
          if (Object.keys(mode).length)
            d.set(o.i, mode);
          resize(d, o.i, box);
        }
      }, key);
      emit('live');
    }, up() { snaps = []; }
  };
}

const snapTree = (id) => {
  const out = {},
    go = (k) => {
      out[k] = structuredClone(E.doc.nodes[k]);
      E.doc.kids(k).forEach((c) => E.doc.nodes[c] && go(c));
    };
  go(id);
  return {
    id,
    nodes: out
  };
};

function dragRotate(e, start) {
  const key = `g${++gesture}`,
    d = E.doc,
    b = selBox(),
    c = pt(b.m, b.w / 2, b.h / 2),
    a0 = Math.atan2(start.y - c.y, start.x - c.x),
    orig = roots().map((i) => {
      const n = node(i);
      return { i, rot: n.rot || 0, c: pt(d.world(i), n.w / 2, n.h / 2) };
    });
  return {
    cursor: 'grabbing', move(ev) {
      const p = at(ev);
      let a = (Math.atan2(p.y - c.y, p.x - c.x) - a0) * 180 / Math.PI;
      if (orig.length === 1) {
        a = Math.round(orig[0].rot + a);
        if (ev.shiftKey)
          a = Math.round(a / 15) * 15;
        a -= orig[0].rot;
      } else if (ev.shiftKey)
        a = Math.round(a / 15) * 15;
      const t = a * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t);
      G(
        'Rotate',
        () => orig.forEach((o) => {
          const n = node(o.i),
            x = o.c.x - c.x,
            y = o.c.y - c.y,
            m = pt(inv(d.world(n.parent)), c.x + x * cs - y * sn, c.y + x * sn + y * cs);
          d.set(o.i, {
            rot: r2(((o.rot + a + 540) % 360) - 180) || undefined,
            x: r2(m.x - n.w / 2),
            y: r2(m.y - n.h / 2)
          });
        }),
        key
      );
      emit('live');
    }, up() { }
  };
}

function dragMarquee(e, start, within) {
  const base = e.shiftKey ? sel() : [];
  let moved = false;
  return {
    move(ev) {
      const p = at(ev);
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
      moved = true;
      marquee = boxOf([
        start,
        p
      ]);
      const d = E.doc,
        out = [];
      const scan = (par) => {
        for (const k of d.kids(par)) {
          const n = node(k);
          if (n.vis === false || n.lock)
            continue;
          const b = d.box(k);
          if (!hits(b, marquee))
            continue;
          if (['frame', 'set'].includes(n.type) && par === E.page && d.kids(k).length && !inside(b, marquee))
            scan(k);
          else out.push(k);
        }
      };
      scan(within || E.page);
      select([...new Set([
        ...base,
        ...out
      ])]);
    },
    up() {
      marquee = null;
      if (!moved && !e.shiftKey) select(within || []);
      overlay();
    }
  };
}

function dragPan(e) {
  const x = E.x, y = E.y;
  return {
    cursor: 'grabbing',
    move(ev) {
      E.x = x + ev.clientX - e.clientX;
      E.y = y + ev.clientY - e.clientY;
      view();
    },
    up() { }
  };
}

/* ---------- Drawing shapes ---------- */
const DEF = {
  frame: { fills: [{ t: 'solid', c: '#ffffff' }], clip: true },
  rect: { fills: [{ t: 'solid', c: '#d9d9e3' }] },
  ellipse: { fills: [{ t: 'solid', c: '#d9d9e3' }] },
  polygon: { fills: [{ t: 'solid', c: '#d9d9e3' }], count: 3 },
  star: { fills: [{ t: 'solid', c: '#d9d9e3' }], count: 5, ratio: 0.45 }
};

export const label = (t) => {
  const names = { rect: 'Rectangle', html: 'HTML screen', vector: 'Vector' },
    base = names[t] || t[0].toUpperCase() + t.slice(1);
  let n = 1;
  const re = new RegExp(`^${base} (\\d+)$`);
  for (const k in E.doc.nodes) {
    const m = re.exec(E.doc.nodes[k].name || '');
    if (m)
      n = Math.max(n, +m[1] + 1);
  }
  return `${base} ${n}`;
};

function dragDraw(type, e, start) {
  const key = `g${++gesture}`,
    d = E.doc,
    parent = dropAt(e.clientX, e.clientY),
    im = inv(d.world(parent)),
    snap = snapper(new Set(), parent),
    lineish = type === 'line' || type === 'arrow';
  let id = null;
  const s0 = {
    x: Math.round(start.x),
    y: Math.round(start.y)
  };
  const make = (b, path) => G(
    'Draw',
    () => {
      if (!id)
        id = d.add(
          lineish
            ? {
              type: 'vector',
              name: label(type),
              ...b,
              path,
              strokes: [{ t: 'solid', c: '#1b1b2f' }],
              sw: 2,
              cap: 'round',
              ...(type === 'arrow' ? { arrowB: true } : {})
            }
            : { type, name: label(type), ...DEF[type], ...b },
          parent
        );
      else d.set(id, path ? { ...b, path } : b);
    },
    key
  );
  return {
    move(ev) {
      let p = at(ev);
      if (!id && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3)
        return;
      p = {
        x: Math.round(p.x),
        y: Math.round(p.y)
      };
      const s = snap({
        x: p.x,
        y: p.y,
        w: 0,
        h: 0
      }, [0], [0]);
      p.x += s.x;
      p.y += s.y;
      if (lineish) {
        if (ev.shiftKey) {
          const L = Math.hypot(p.x - s0.x, p.y - s0.y),
            a = Math.round(Math.atan2(p.y - s0.y, p.x - s0.x) / (Math.PI / 4)) * Math.PI / 4;
          p = {
            x: s0.x + L * Math.cos(a),
            y: s0.y + L * Math.sin(a)
          };
        }
        const a = pt(im, s0.x, s0.y),
          b = pt(im, p.x, p.y),
          bx = boxOf([a, b]);
        make(
          { x: r2(bx.x), y: r2(bx.y), w: r2(bx.w), h: r2(bx.h) },
          [{
            closed: false,
            pts: [{ x: r2(a.x - bx.x), y: r2(a.y - bx.y) }, { x: r2(b.x - bx.x), y: r2(b.y - bx.y) }]
          }]
        );
      }
      else {
        let w = p.x - s0.x, h2 = p.y - s0.y;
        if (ev.shiftKey) {
          const m = Math.max(Math.abs(w), Math.abs(h2));
          w = m * (Math.sign(w) || 1);
          h2 = m * (Math.sign(h2) || 1);
        }
        let x = s0.x,
          y = s0.y;
        if (ev.altKey) {
          x -= w;
          y -= h2;
          w *= 2;
          h2 *= 2;
        }
        const bx = boxOf([{ x, y }, { x: x + w, y: y + h2 }]),
          o = pt(im, bx.x, bx.y);
        make({
          x: r2(o.x),
          y: r2(o.y),
          w: Math.max(1, bx.w),
          h: Math.max(1, bx.h)
        });
      }
      select(id);
      emit('live');
    }, up() {
      snaps = [];
      if (!id && !lineish) {
        const o = pt(im, s0.x, s0.y);
        make({
          x: r2(o.x),
          y: r2(o.y),
          w: 100,
          h: 100
        });
      }
      if (id) {
        if (type === 'frame')
          cmd.adopt(id);
        select(id);
      }
      setTool('move');
    }
  };
}

function dragText(e, start) {
  const d = E.doc, parent = dropAt(e.clientX, e.clientY), im = inv(d.world(parent));
  let box = null;
  return {
    cursor: 'text', move(ev) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 4) {
        box = marquee = boxOf([
          start,
          at(ev)
        ]);
        overlay();
      }
    }, up() {
      marquee = null;
      const o = pt(im, box ? box.x : start.x, box ? box.y : start.y - 10);
      const id = edit(
        'Text',
        () => d.add(
          {
            type: 'text',
            name: 'Text',
            text: '',
            x: Math.round(o.x),
            y: Math.round(o.y),
            w: box ? Math.max(20, Math.round(box.w)) : 1,
            h: 20,
            fs: 16,
            fw: 400,
            ff: 'Inter',
            tsize: box ? 'height' : 'auto',
            fills: [{ t: 'solid', c: '#1b1b2f' }]
          },
          parent
        ),
        { merge: 'newtext', hold: true }
      );
      setTool('move');
      if (id) {
        select(id);
        editText(id, true);
      }
    }
  };
}

function dragPencil(e, start) {
  const pts = [start], d = E.doc, parent = dropAt(e.clientX, e.clientY);
  let line = document.createElementNS(NS, 'polyline');
  line.setAttribute('class', 'pencil');
  over.append(line);
  const draw = () => {
    if (!line.isConnected) over.append(line);
    line.setAttribute(
      'points',
      pts.map((p) => {
        const q = toScreen(p);
        return `${q.x},${q.y}`;
      }).join(' ')
    );
  };
  return {
    move(ev) {
      for (const c of ev.getCoalescedEvents?.() || [ev]) pts.push(at(c));
      draw();
    }, up() {
      line.remove();
      if (pts.length < 3) return;
      const keep = simplify(pts, 1.2 / E.z),
        n = keep.length,
        im = inv(d.world(parent)),
        q = keep.map((p) => pt(im, p.x, p.y));
      const path = [{
        closed: false,
        pts: q.map((p, i) => {
          const a = q[Math.max(0, i - 1)],
            b = q[Math.min(n - 1, i + 1)],
            tx = (b.x - a.x) / 6,
            ty = (b.y - a.y) / 6;
          return {
            ...p,
            ...(i ? { ix: -tx, iy: -ty } : {}),
            ...(i < n - 1 ? { ox: tx, oy: ty } : {})
          };
        })
      }];
      const id = edit('Pencil', () => {
        const k = d.add(
          {
            type: 'vector',
            name: label('vector'),
            x: 0,
            y: 0,
            w: 0,
            h: 0,
            path,
            strokes: [{ t: 'solid', c: '#1b1b2f' }],
            sw: 2,
            cap: 'round',
            join: 'round'
          },
          parent
        );
        refit(k);
        return k;
      });
      if (id)
        select(id);
    }
  };
}

function simplify(p, tol) {
  if (p.length < 3) return p;
  const a = p[0],
    b = p[p.length - 1],
    L = Math.hypot(b.x - a.x, b.y - a.y) || 1e-9;
  let m = 0,
    k = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const q = L < 1e-6
      ? Math.hypot(p[i].x - a.x, p[i].y - a.y)
      : Math.abs((b.x - a.x) * (a.y - p[i].y) - (a.x - p[i].x) * (b.y - a.y)) / L;
    if (q > m) {
      m = q;
      k = i;
    }
  }
  return m > tol
    ? [...simplify(p.slice(0, k + 1), tol).slice(0, -1), ...simplify(p.slice(k), tol)]
    : [a, b];
}

/* ---------- Vector editing and the pen ---------- */
// Makes a vector's box match its points again, without moving it on the page
export function refit(id) {
  const n = node(id), b = vecBox(n.path);
  if (!isFinite(b.w)) return;
  const m = pt(local(n), b.x + b.w / 2, b.y + b.h / 2),
    path = n.path.map((s) => ({ ...s, pts: s.pts.map((p) => ({ ...p, x: r2(p.x - b.x), y: r2(p.y - b.y) })) }));
  E.doc.set(id, { path, x: r2(m.x - b.w / 2), y: r2(m.y - b.h / 2), w: r2(b.w), h: r2(b.h) });
}

function vecOverlay(id = E.vedit) {
  const n = node(id), m = scr(E.doc.world(id));
  let s = '';
  const seg = (a, b) => {
    const A = pt(m, a.x, a.y),
      B = pt(m, a.x + (a.ox || 0), a.y + (a.oy || 0)),
      C = pt(m, b.x + (b.ix || 0), b.y + (b.iy || 0)),
      D = pt(m, b.x, b.y);
    return `M${A.x} ${A.y}C${B.x} ${B.y} ${C.x} ${C.y} ${D.x} ${D.y}`;
  };
  for (const u of n.path) {
    const p = u.pts;
    let q = '';
    for (let i = 0; i < p.length - (u.closed ? 0 : 1); i++)
      q += seg(p[i], p[(i + 1) % p.length]);
    s += `<path class="o-sel" d="${q}"/>`;
  }
  n.path.forEach((u, si) => u.pts.forEach((p, i) => {
    const P0 = pt(m, p.x, p.y),
      on = E.vpt && E.vpt.s === si && E.vpt.i === i;
    if (on)
      for (const [a, b] of [['ix', 'iy'], ['ox', 'oy']])
        if (p[a] || p[b]) {
          const H = pt(m, p.x + p[a], p.y + p[b]);
          s += `<line class="hl" x1="${P0.x}" y1="${P0.y}" x2="${H.x}" y2="${H.y}"/><circle class="hd" cx="${H.x}" cy="${H.y}" r="3.500"/>`;
        }
    s += `<circle class="hd${on ? ' on' : ''}" cx="${P0.x}" cy="${P0.y}" r="4"/>`;
  }));
  return s;
}

const setPt = (id, s, i, f) => E.doc.set(id, {
  path: node(id).path.map((u, a) => (a !== s
    ? u
    : { ...u, pts: u.pts.map((p, b) => (b !== i ? p : f({ ...p }))) }))
});

function vecDown(e, p) {
  const id = E.vedit,
    n = node(id),
    M = E.doc.world(id),
    im = inv(M),
    T = 7 / E.z,
    key = `g${++gesture}`,
    near = (x, y) => {
      const q = pt(M, x, y);
      return Math.hypot(q.x - p.x, q.y - p.y) < T;
    };
  const drag = (s, i, what) => ({
    move(ev) {
      const q = pt(im, at(ev).x, at(ev).y);
      G(
        'Edit points',
        () => setPt(id, s, i, (o) => {
          if (what === 'p') {
            o.x = r2(q.x);
            o.y = r2(q.y);
          } else {
            const [a, b, c, d2] = what === 'i'
              ? ['ix', 'iy', 'ox', 'oy']
              : ['ox', 'oy', 'ix', 'iy'];
            o[a] = r2(q.x - o.x);
            o[b] = r2(q.y - o.y);
            if (!ev.altKey && (o[c] || o[d2])) {
              const L = Math.hypot(o[c], o[d2]),
                k = L / (Math.hypot(o[a], o[b]) || 1);
              o[c] = r2(-o[a] * k);
              o[d2] = r2(-o[b] * k);
            }
          }
          return o;
        }),
        key
      );
    },
    up() { G('Edit points', () => refit(id), key); }
  });
  if (E.vpt) {
    const o = n.path[E.vpt.s]?.pts[E.vpt.i];
    if (o)
      for (const [w, a, b] of [['i', 'ix', 'iy'], ['o', 'ox', 'oy']])
        if ((o[a] || o[b]) && near(o.x + o[a], o.y + o[b])) return drag(E.vpt.s, E.vpt.i, w);
  }
  for (const [s, u] of n.path.entries())
    for (const [i, o] of u.pts.entries()) if (near(o.x, o.y)) {
      E.vpt = { s, i };
      overlay();
      return drag(s, i, 'p');
    }
  for (const [s, u] of n.path.entries())
    for (let i = 0; i < u.pts.length - (u.closed ? 0 : 1); i++) {
      const a = u.pts[i],
        b = u.pts[(i + 1) % u.pts.length];
      for (let t = 0.04; t < 1; t += 0.04) {
        const q = bez(a, b, t);
        if (near(q.x, q.y)) {
          G(
            'Add point',
            () => {
              const pts = [...u.pts], c = splitAt(a, b, t);
              pts[i] = c[0];
              pts[(i + 1) % pts.length] = c[2];
              pts.splice(i + 1, 0, c[1]);
              E.doc.set(id, {
                path: node(id).path.map((x, k) => (k === s
                  ? { ...x, pts }
                  : x))
              });
            },
            key
          );
          E.vpt = {
            s,
            i: i + 1
          };
          return drag(s, i + 1, 'p');
        }
      }
    }
  if (deepest(e.clientX, e.clientY) !== id) {
    E.vedit = null;
    E.vpt = null;
    overlay();
    emit('select');
  } else {
    E.vpt = null;
    overlay();
  }
  return null;
}

function splitAt(a, b, t) {
  if (!(a.ox || a.oy || b.ix || b.iy)) return [a, { x: r2(a.x + (b.x - a.x) * t), y: r2(a.y + (b.y - a.y) * t) }, b];
  const L = (p, q) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }),
    c1 = { x: a.x + (a.ox || 0), y: a.y + (a.oy || 0) },
    c2 = { x: b.x + (b.ix || 0), y: b.y + (b.iy || 0) },
    p = L(a, c1),
    q = L(c1, c2),
    r = L(c2, b),
    s = L(p, q),
    u = L(q, r),
    m = L(s, u);
  return [
    { ...a, ox: r2(p.x - a.x), oy: r2(p.y - a.y) },
    { x: r2(m.x), y: r2(m.y), ix: r2(s.x - m.x), iy: r2(s.y - m.y), ox: r2(u.x - m.x), oy: r2(u.y - m.y) },
    { ...b, ix: r2(r.x - b.x), iy: r2(r.y - b.y) }
  ];
}

export function deletePoint() {
  if (!E.vedit || !E.vpt) return false;
  const { s, i } = E.vpt, id = E.vedit;
  edit('Delete point', () => {
    const path = node(id).path.map((u, k) => (k === s
      ? { ...u, pts: u.pts.filter((_, j) => j !== i) }
      : u)).filter((u) => u.pts.length > 1);
    if (path.length) {
      E.doc.set(id, { path });
      refit(id);
    } else
      E.doc.remove(id);
  });
  E.vpt = null;
  if (!node(id))
    select([]);
  overlay();
  return true;
}

function togglePointCurve() {
  const { s, i } = E.vpt, id = E.vedit;
  edit('Point type', () => {
    const u = node(id).path[s],
      a = u.pts[(i - 1 + u.pts.length) % u.pts.length],
      b = u.pts[(i + 1) % u.pts.length];
    setPt(id, s, i, (o) => {
      if (o.ix || o.iy || o.ox || o.oy)
        return { x: o.x, y: o.y };
      const x = (b.x - a.x) / 5,
        y = (b.y - a.y) / 5;
      return {
        ...o,
        ix: r2(-x),
        iy: r2(-y),
        ox: r2(x),
        oy: r2(y)
      };
    });
    refit(id);
  });
}

function penDown(e, p) {
  const d = E.doc, key = pen?.key || `g${++gesture}`;
  if (e.shiftKey && pen?.last) {
    const a = Math.round(Math.atan2(p.y - pen.last.y, p.x - pen.last.x) / (Math.PI / 4)) * Math.PI / 4,
      L = Math.hypot(p.x - pen.last.x, p.y - pen.last.y);
    p = {
      x: pen.last.x + L * Math.cos(a),
      y: pen.last.y + L * Math.sin(a)
    };
  }
  p = {
    x: Math.round(p.x * 2) / 2,
    y: Math.round(p.y * 2) / 2
  };
  if (!pen) {
    const parent = dropAt(e.clientX, e.clientY), o = pt(inv(d.world(parent)), p.x, p.y);
    const id = G(
      'Pen',
      () => d.add(
        {
          type: 'vector',
          name: label('vector'),
          x: r2(o.x),
          y: r2(o.y),
          w: 0,
          h: 0,
          path: [{ closed: false, pts: [{ x: 0, y: 0 }] }],
          strokes: [{ t: 'solid', c: '#1b1b2f' }],
          sw: 2
        },
        parent
      ),
      key
    );
    if (!id)
      return null;
    pen = {
      id,
      key,
      i: 0
    };
  }
  else {
    const first = node(pen.id).path[0].pts[0], f = pt(d.world(pen.id), first.x, first.y);
    if (node(pen.id).path[0].pts.length > 1
      && Math.hypot(f.x - p.x, f.y - p.y) < 8 / E.z) {
      G(
        'Pen',
        () => d.set(pen.id, {
          path: [{ ...node(pen.id).path[0], closed: true }],
          fills: [{ t: 'solid', c: '#d9d9e3' }]
        }),
        key
      );
      pen.i = 0;
      pen.closing = true;
    } else {
      const q = pt(inv(d.world(pen.id)), p.x, p.y);
      G(
        'Pen',
        () => {
          const u = node(pen.id).path[0];
          d.set(pen.id, {
            path: [{
              ...u,
              pts: [...u.pts, { x: r2(q.x), y: r2(q.y) }]
            }]
          });
        },
        key
      );
      pen.i = node(pen.id).path[0].pts.length - 1;
    }
  }
  pen.last = p;
  E.vpt = { s: 0, i: pen.i };
  const me = pen;
  overlay();
  return {
    move(ev) {
      const q = pt(inv(d.world(me.id)), at(ev).x, at(ev).y);
      G(
        'Pen',
        () => setPt(me.id, 0, me.i, (o) => {
          const x = r2(q.x - o.x), y = r2(q.y - o.y);
          return Math.hypot(x, y) * E.z < 3
            ? { x: o.x, y: o.y }
            : { ...o, ox: x, oy: y, ix: -x, iy: -y };
        }),
        key
      );
    },
    up() { if (me.closing) endPen(); }
  };
}

export function endPen() {
  if (!pen) return false;
  const { id, key } = pen;
  pen = null;
  E.vpt = null;
  if (node(id)) {
    if (node(id).path[0].pts.length < 2)
      G('Pen', () => E.doc.remove(id), key);
    else {
      G('Pen', () => refit(id), key);
      select(id);
    }
  }
  setTool('move');
  return true;
}

/* ---------- Text editing ---------- */
export function editText(id, fresh) {
  if (!E.canEdit) return;
  const n = node(id);
  if (n?.type !== 'text') return;
  finishText();
  const key = fresh
    ? 'newtext'
    : `t${++gesture}`;
  const el = h('div', {
    id: 'textedit',
    contenteditable: 'plaintext-only',
    spellcheck: 'false',
    role: 'textbox',
    'aria-label': 'Edit text'
  });
  el.textContent = n.text;
  canvas.append(el);
  E.editing = id;
  const read = () => el.innerText.replace(/\r/g, '').replace(/\n$/, (m) => (el.textContent.endsWith('\n\n') ? m : ''));
  el.addEventListener('input', () => {
    const t = read();
    G(
      'Text',
      () => {
        const c = node(id), auto = !c.renamed && (c.name === 'Text' || c.name === c.text?.slice(0, 40));
        E.doc.set(id, {
          text: t,
          ...(auto && !E.doc.isVirtual(id) ? { name: t.trim().slice(0, 40).replace(/\n/g, ' ') || 'Text' } : {})
        });
      },
      key
    );
  });
  el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      finishText();
    }
  });
  el.addEventListener('blur', () => finishText());
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  hideEdited();
  overlay();
  el.focus();
  const r = document.createRange();
  r.selectNodeContents(el);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

export function finishText() {
  const id = E.editing, el = $('#textedit');
  if (!id) return;
  E.editing = null;
  el?.remove();
  if (node(id) && !node(id).text?.trim() && !E.doc.isVirtual(id)) {
    edit(
      'Text',
      () => E.doc.remove(id),
      { merge: 'newtext', hold: true }
    );
    select([]);
  }
  redraw([id]);
  emit('select');
}

function hideEdited() {
  world.querySelectorAll('.editing').forEach((e) => e.classList.remove('editing'));
  if (E.editing)
    world.querySelector(`[data-id="${CSS.escape(E.editing)}"]`)?.classList.add('editing');
}

function placeEditor() {
  const el = $('#textedit');
  if (!el || !E.editing) return;
  const n = node(E.editing);
  if (!n) return finishText();
  const m = scr(E.doc.world(E.editing)),
    c = n.fills?.find((f) => !f.off),
    auto = n.tsize === 'auto';
  Object.assign(el.style, {
    transform: `matrix(${m.join(',')})`,
    width: auto ? 'max-content' : `${n.w}px`,
    minWidth: `${n.w}px`,
    minHeight: `${n.h}px`,
    font: `${n.italic ? 'italic ' : ''}${n.fw || 400} ${n.fs}px ${fontStack(n.ff)}`,
    lineHeight: `${lineH(n)}px`,
    letterSpacing: `${n.ls || 0}px`,
    textAlign: n.ta || 'left',
    whiteSpace: auto ? 'pre' : 'pre-wrap',
    textTransform: { upper: 'uppercase', lower: 'lowercase', title: 'capitalize' }[n.tcase] || 'none',
    color: c && (!c.t || c.t === 'solid') ? colorOf(E.doc, c, E.doc.modeOf(E.editing)) : '#111',
    paddingTop: n.tva === 'middle' || n.tva === 'bottom'
      ? `${Math.max(0, (n.h - Math.max(1, n.text.split('\n').length) * lineH(n)) / (n.tva === 'middle' ? 2 : 1))}px`
      : 0
  });
}

/* ---------- Tools and pointer events ---------- */
const DRAW = new Set(['frame', 'rect', 'ellipse', 'polygon', 'star', 'line', 'arrow']);

export function setTool(t) {
  if (!E.canEdit && !['move', 'hand', 'comment'].includes(t))
    return toast('You have view access to this file');
  if (t !== 'pen' && pen)
    endPen();
  E.tool = t;
  canvas.dataset.tool = t;
  if (t === 'comment')
    emit('tab', 'comments');
  emit('tool');
  overlay();
}

const at = (e) => {
  const r = canvas.getBoundingClientRect();
  return toWorld(e.clientX - r.left, e.clientY - r.top);
};

function down(e) {
  if (act || e.target.closest('.pin,.thread,#textedit')) return;
  finishText();
  if (!pen) E.doc.seal();
  if (document.activeElement !== document.body)
    document.activeElement.blur?.();
  const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, p = at(e);
  let a = null;
  if (e.button === 1 || space || (E.tool === 'hand' && e.button === 0)) a = dragPan(e);
  else if (e.button === 2) return;
  else if (E.rulers && (sx < 20 || sy < 20) && E.canEdit) a = dragGuide(sx < 20);
  else if (E.tool === 'comment') {
    newCommentAt(p, deepest(e.clientX, e.clientY), e);
    return;
  }
  else if (DRAW.has(E.tool)) a = dragDraw(E.tool, e, p);
  else if (E.tool === 'text') {
    const hit = deepest(e.clientX, e.clientY);
    if (hit && node(hit).type === 'text') {
      e.preventDefault();
      select(hit);
      setTool('move');
      editText(hit);
      return;
    }
    a = dragText(e, p);
  }
  else if (E.tool === 'pen') a = penDown(e, p); else if (E.tool === 'pencil') a = dragPencil(e, p);
  else {
    const n1 = one(), hd = handleAt(sx, sy);
    if (E.tab === 'proto' && n1 && E.canEdit) {
      const k = protoKnob(n1);
      if (Math.hypot(k.x - sx, k.y - sy) < 10)
        a = dragWire(n1, k);
    }
    if (a) { /* connecting */ } else if (E.vedit) {
      a = vecDown(e, p);
      if (!a && E.vedit) return;
      if (!a) return;
    }
    else if (hd) a = hd.rot ? dragRotate(e, p) : dragResize(hd, e, p);
    else {
      const gd = (node(E.page).guides || []).findIndex((g) => Math.abs((g.v
        ? sx - (g.p * E.z + E.x)
        : sy - (g.p * E.z + E.y))) < 4);
      if (gd >= 0 && E.rulers && E.canEdit) a = dragGuide(node(E.page).guides[gd].v, gd);
      else {
        const lab = e.target.closest('.flabel')?.dataset.label,
          id = lab || pickAt(e.clientX, e.clientY, { deep: e.ctrlKey || e.metaKey }),
          n = id && node(id),
          bare = !lab
            && n
            && ['frame', 'set'].includes(n.type)
            && n.parent === E.page
            && E.doc.kids(id).length
            && !E.sel.has(id);
        if (!id || bare) a = dragMarquee(e, p, bare ? id : null);
        else {
          // Shift on a selected layer may start a straight drag, so it is only taken out when the pointer didn't move
          const drop = e.shiftKey && E.sel.has(id);
          if (e.shiftKey && !drop) select([...E.sel, id]);
          else if (!e.shiftKey && !E.sel.has(id)
            && !sel().some((s) => E.doc.contains(s, id) && s !== id && !(e.ctrlKey || e.metaKey)))
            select(id);
          const was = E.sel.has(id) || E.sel.size;
          if (was && E.canEdit && !sel().some((i) => node(i).lock))
            a = dragMove(e, p);
          if (a) {
            const up = a.up;
            a.up = (ev, moved) => {
              up(ev);
              if (!moved && drop) select(sel().filter((s) => s !== id));
              else if (!moved && !e.shiftKey && E.sel.size > 1)
                select(id);
            };
          }
        }
      }
    }
  }
  if (a) {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    act = { ...a, x: e.clientX, y: e.clientY };
    if (a.cursor)
      canvas.style.cursor = a.cursor;
  }
}

function dragGuide(v, i) {
  const key = `g${++gesture}`;
  let made = i, off = false;
  return {
    move(ev) {
      const p = at(ev), r = canvas.getBoundingClientRect(), pos = Math.round(v ? p.x : p.y);
      off = v
        ? ev.clientX - r.left < 20
        : ev.clientY - r.top < 20;
      G(
        'Guide',
        () => {
          const g = [...(node(E.page).guides || [])];
          if (made === undefined)
            made = g.push({ v, p: pos }) - 1;
          else g[made] = { v, p: pos };
          E.doc.set(E.page, { guides: g });
        },
        key
      );
      overlay();
    },
    up() {
      if (off && made !== undefined)
        G('Guide', () => E.doc.set(E.page, { guides: node(E.page).guides.filter((_, k) => k !== made) }), key);
    }
  };
}

function dragWire(n, k) {
  const r = canvas.getBoundingClientRect();
  const a = {
    cursor: 'crosshair', wire: { a: k, b: k }, move(ev) {
      act.wire.b = {
        x: ev.clientX - r.left,
        y: ev.clientY - r.top
      };
      let t = deepest(ev.clientX, ev.clientY);
      while (t && node(t).parent !== E.page)
        t = node(t).parent;
      E.drop = t && FRAMEISH.has(node(t).type) && !E.doc.contains(t, n.id)
        ? t
        : null;
      overlay();
    },
    up() {
      const to = E.drop;
      E.drop = null;
      if (to) {
        edit('Connect', () => E.doc.set(n.id, {
          proto: [
            ...(n.proto || []),
            { on: 'click', do: 'go', to, anim: 'instant', ms: 300 }
          ]
        }));
        emit('select');
      }
    }
  };
  return a;
}

function move(e) {
  const p = at(e);
  presence({ x: r2(p.x), y: r2(p.y) });
  if (act) {
    act.moved ||= Math.hypot(e.clientX - act.x, e.clientY - act.y) >= 3;
    act.move(e);
    return;
  }
  if (alt !== e.altKey) alt = e.altKey;
  const r = canvas.getBoundingClientRect(),
    hd = E.tool === 'move' || E.tool === 'scale' ? handleAt(e.clientX - r.left, e.clientY - r.top) : null;
  canvas.style.cursor = space
    ? 'grab'
    : hd ? cursorFor(hd) : '';
  const h0 = E.hover;
  E.hover = !hd && ['move', 'scale', 'comment'].includes(E.tool) && !E.vedit
    ? e.target.closest('.flabel')?.dataset.label || pickAt(e.clientX, e.clientY, { deep: e.ctrlKey || e.metaKey })
    : null;
  if (E.hover !== h0 || alt)
    overlay();
}

function up(e) {
  if (!act) return;
  const a = act;
  act = null;
  canvas.style.cursor = '';
  a.up(e, a.moved);
  emit('select');
  overlay();
}

function dbl(e) {
  if (E.tool !== 'move' || e.target.closest('.pin,.thread,#textedit')) return;
  const lab = e.target.closest('.flabel')?.dataset.label;
  if (lab) {
    cmd.rename(lab);
    return;
  }
  if (E.vedit) {
    if (E.vpt) togglePointCurve();
    return;
  }
  if (!E.sel.size) return;
  const cur = one();
  if (cur?.type === 'text') {
    editText(cur.id);
    return;
  }
  if (cur?.type === 'vector' && E.canEdit) {
    E.vedit = cur.id;
    E.vpt = null;
    overlay();
    emit('select');
    return;
  }
  if (cur?.type === 'html') {
    emit('edit-html', cur.id);
    return;
  }
  const id = pickAt(e.clientX, e.clientY, { enter: true });
  if (id) {
    select(id);
    if (node(id).type === 'text' && E.canEdit)
      editText(id);
  }
}

export const isBusy = () => !!act;

export const setSpace = (v) => {
  space = v;
  canvas.style.cursor = v ? 'grab' : '';
};

export const setAlt = (v) => {
  if (alt !== v) {
    alt = v;
    overlay();
  }
};

export const center = () => {
  const r = canvas.getBoundingClientRect();
  return toWorld(r.width / 2, r.height / 2);
};

export function init() {
  canvas = $('#canvas');
  stage = $('#stage');
  world = $('#world');
  over = $('#over');
  labels = $('#labels');
  if (E.canEdit === false)
    canvas.classList.add('ro');
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('dblclick', dbl);
  canvas.addEventListener('pointerleave', () => {
    if (E.hover && !act) {
      E.hover = null;
      overlay();
    }
  });
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (e.target.closest('.thread')) return;
      e.preventDefault();
      const r = canvas.getBoundingClientRect(),
        k = e.deltaMode ? 20 : 1;
      if (e.ctrlKey || e.metaKey)
        zoomAt(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * k)) * 0.008), e.clientX - r.left, e.clientY - r.top);
      else {
        E.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * k;
        E.y -= (e.shiftKey && !e.deltaX
          ? 0
          : e.deltaY) * k;
        view();
      }
    },
    { passive: false }
  );
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (e.target.closest('.thread')) return;
    const id = e.target.closest('.flabel')?.dataset.label
      || pickAt(e.clientX, e.clientY);
    if (id && !E.sel.has(id))
      select(id);
    else if (!id) select([]);
    cmd.contextMenu({
      x: e.clientX,
      y: e.clientY
    }, at(e));
  });
  canvas.addEventListener('dragover', (e) => e.preventDefault());
  canvas.addEventListener('drop', (e) => {
    e.preventDefault();
    cmd.dropped(e, at(e), dropAt(e.clientX, e.clientY));
  });
  new ResizeObserver(() => overlay()).observe(canvas);
  on('select', () => {
    presence({});
    overlay();
  });
  on('people', overlay);
  on('cursor', overlay);
}
