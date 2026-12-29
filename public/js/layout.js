/* Sizes and positions that follow from rules: text, groups, auto layout and constraints.
 * Results are written back to x, y, w, h so everything else can simply read them. */
import { local, pt, scaleSubs, r2 } from './geom.js';
import { FRAMEISH } from './model.js';

/* ---------- Text ---------- */
let ctx = null;
export const setMeasure = (fn) => { measureFn = fn; };

let measureFn = (t, n) => {
  ctx ||= document.createElement('canvas').getContext('2d');
  ctx.font = `${n.italic ? 'italic ' : ''}${n.fw || 400} ${n.fs}px ${fontStack(n.ff)}`;
  ctx.letterSpacing = '0px';
  return ctx.measureText(t).width + (n.ls || 0) * t.length;
};

export const fontStack = (ff) => `"${(ff || 'Inter').replace(/["\\<>]/g, '')}", Inter, system-ui, sans-serif`;
export const lineH = (n) => (n.lh ? n.lh : Math.round(n.fs * 1.4));

export const cased = (n) => {
  const t = n.text || '';
  return n.tcase === 'upper'
    ? t.toUpperCase()
    : n.tcase === 'lower' ? t.toLowerCase() : n.tcase === 'title' ? t.replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : t;
};

const memo = new Map();
export const clearTextCache = () => memo.clear();

export function lines(n) {
  const wrap = n.tsize === 'auto' ? 0 : n.w,
    key = `${n.ff}|${n.fw}|${n.italic ? 1 : 0}|${n.fs}|${n.ls || 0}|${n.tcase || ''}|${wrap}|${n.text}`;
  let out = memo.get(key);
  if (out) return out;
  const W = (t) => measureFn(t, n);
  out = [];
  for (const para of cased(n).split('\n')) {
    if (!wrap) {
      out.push({ t: para, w: W(para) });
      continue;
    }
    let cur = '';
    for (const word of para.split(/(?<=\s)/)) {
      if (W((cur + word).trimEnd()) <= wrap + 0.01) {
        cur += word;
        continue;
      }
      if (cur) {
        out.push(trim(cur));
        cur = '';
      }
      if (W(word.trimEnd()) <= wrap) {
        cur = word;
        continue;
      }
      for (const ch of word) {
        if (cur && W(cur + ch) > wrap) {
          out.push(trim(cur));
          cur = '';
        }
        cur += ch;
      }
    }
    out.push(trim(cur));
  }
  function trim(t) {
    t = t.trimEnd();
    return { t, w: W(t) };
  }
  if (memo.size > 5000) memo.clear();
  memo.set(key, out);
  return out;
}

function fitText(doc, id, n) {
  if (n.tsize === 'fixed') return;
  const l = lines(n), h = Math.max(1, l.length) * lineH(n), p = { h: r2(h) };
  if (n.tsize === 'auto') {
    const w = Math.max(1, Math.ceil(Math.max(...l.map((x) => x.w))));
    p.w = w;
    if (n.w && w !== n.w && !inAuto(doc, n))
      p.x = r2(n.x + (n.ta === 'center' ? (n.w - w) / 2 : n.ta === 'right' ? n.w - w : 0));
  }
  put(doc, id, n, p);
}

const inAuto = (doc, n) => !n.abs && !!doc.get(n.parent)?.al;

/* ---------- Writing results ---------- */
// Inside instances, computed sizes go to `lay`, apart from what the user changed, so they can be recomputed at any time.
function put(doc, id, n, p) {
  const d = {};
  let any = false;
  for (const k in p)
    if (Math.abs((n[k] ?? -1e9) - p[k]) > 0.005) {
      d[k] = p[k];
      any = true;
    }
  if (!any) return false;
  const s = id.indexOf(';');
  if (s < 0) {
    doc.raw({ [id]: d });
    return true;
  }
  const inst = doc.nodes[id.slice(0, s)], rest = id.slice(s + 1);
  doc.raw({ [inst.id]: { lay: { ...inst.lay, [rest]: { ...inst.lay?.[rest], ...d } } } });
  return true;
}

/* ---------- Resizing with constraints ---------- */
export function resize(doc, id, box, write = (i, n, p) => doc.set(i, p)) {
  const n = doc.get(id), ow = n.w, oh = n.h, w = box.w ?? ow, h = box.h ?? oh, p = {};
  for (const k of ['x', 'y', 'w', 'h']) if (box[k] !== undefined) p[k] = r2(box[k]);
  if (n.type === 'vector' && (w !== ow || h !== oh)) p.path = scaleSubs(n.path, ow ? w / ow : 1, oh ? h / oh : 1);
  if (n.type === 'group' || n.type === 'bool') {
    write(id, n, p);
    const kx = ow ? w / ow : 1, ky = oh ? h / oh : 1;
    if (kx !== 1 || ky !== 1)
      for (const k of doc.kids(id)) {
        const c = doc.get(k);
        resize(
          doc,
          k,
          { x: c.x * kx, y: c.y * ky, w: c.w * kx, h: c.h * ky },
          write
        );
      }
    return;
  }
  write(id, n, p);
  if (!FRAMEISH.has(n.type) || (w === ow && h === oh) || doc.nodes[id]?.type === 'instance') return; // instances place their own children
  for (const k of doc.kids(id)) {
    const c = doc.get(k);
    if (n.al && !c.abs) continue;
    const q = {};
    axis(c.cx, c.x, c.w, ow, w, 'x', 'w', q);
    axis(c.cy, c.y, c.h, oh, h, 'y', 'h', q);
    if (Object.keys(q).length) resize(doc, k, q, write);
  }
}

function axis(c, pos, len, o, n, kp, kl, q) {
  const d = n - o;
  if (!d || !c || c === 'min') return;
  if (c === 'max') q[kp] = pos + d; else if (c === 'center') q[kp] = pos + d / 2; else if (c === 'stretch') q[kl] = Math.max(1, len + d);
  else if (c === 'scale' && o) {
    q[kp] = pos * n / o;
    q[kl] = Math.max(1, len * n / o);
  }
}

const layWrite = (doc) =>
  (id, n, p) => {
    const { path, ...num } = p;
    put(doc, id, n, num);
    if (path) doc.set(id, { path });
  };

/* ---------- Groups hug their children ---------- */
function fitGroup(doc, id, n) {
  if (doc.isVirtual(id)) return;
  const kids = doc.kids(id);
  if (!kids.length) return;
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const k of kids) {
    const x = doc.get(k), m = local(x);
    for (const [px, py] of [
      [0, 0],
      [x.w, 0],
      [x.w, x.h],
      [0, x.h]
    ]) {
      const q = pt(m, px, py);
      a = Math.min(a, q.x);
      b = Math.min(b, q.y);
      c = Math.max(c, q.x);
      d = Math.max(d, q.y);
    }
  }
  const w = c - a, h = d - b;
  if (Math.abs(a) < 0.01 && Math.abs(b) < 0.01 && Math.abs(w - n.w) < 0.01 && Math.abs(h - n.h) < 0.01)
    return;
  const mid = pt(local(n), a + w / 2, b + h / 2);
  for (const k of kids) {
    const x = doc.get(k);
    put(doc, k, x, { x: r2(x.x - a), y: r2(x.y - b) });
  }
  put(doc, id, n, { x: r2(mid.x - w / 2), y: r2(mid.y - h / 2), w: r2(w), h: r2(h) });
}

/* ---------- Auto layout ---------- */
function autoLayout(doc, id) {
  let n = doc.get(id);
  const al = n.al, H = al.dir !== 'v';
  const [pt_, pr, pb, pl] = [al.pt || 0, al.pr || 0, al.pb || 0, al.pl || 0];
  const [M, C, m, c, sM, sC, pM0, pM1, pC0, pC1] = H
    ? ['w', 'h', 'x', 'y', 'sx', 'sy', pl, pr, pt_, pb]
    : ['h', 'w', 'y', 'x', 'sy', 'sx', pt_, pb, pl, pr];
  const ids = doc.kids(id).filter((k) => {
    const x = doc.get(k);
    return x.vis !== false && !x.abs;
  });
  const g = (k) => doc.get(k),
    gap = al.gap === 'auto' ? 0 : al.gap || 0,
    cgap = al.cgap ?? gap,
    hugM = n[sM] === 'hug',
    hugC = n[sC] === 'hug';
  const wrap = al.wrap && H && !hugM,
    sizeKid = (k, p) => {
      const x = g(k);
      if (Object.keys(p).some((q) => Math.abs(x[q] - p[q]) > 0.005)) {
        resize(doc, k, p, layWrite(doc));
        compute(doc, k, false);
      }
    };
  const fillM = (k) => g(k)[sM] === 'fill' && !hugM && !wrap, fillC = (k) => g(k)[sC] === 'fill';
  const span = (r) => r.reduce((a, k) => a + g(k)[M], 0) + gap * Math.max(0, r.length - 1),
    high = (r) => Math.max(0, ...r.map((k) => g(k)[C]));
  const setMe = (p) => {
    const o = n;
    resize(doc, id, p, (i, x, q) => (i === id
      ? put(doc, i, o, p)
      : layWrite(doc)(i, x, q)));
    n = doc.get(id);
  };
  // Across the layout direction. Filling layers follow the others, so they don't decide the size unless they are alone.
  const across = () => {
    if (hugC && ids.length) {
      const lead = ids.filter((k) => !fillC(k));
      setMe({ [C]: r2(high(lead.length ? lead : ids) + pC0 + pC1) });
    }
    for (const k of ids) if (fillC(k)) sizeKid(k, { [C]: Math.max(1, r2(n[C] - pC0 - pC1)) });
  };
  if (!H) across(); // widths settle before heights, because text wraps
  const rows = [[]];
  if (wrap) {
    let used = 0;
    const room = n[M] - pM0 - pM1;
    for (const k of ids) {
      const s = g(k)[M],
        r = rows[rows.length - 1];
      if (r.length && used + gap + s > room + 0.01) {
        rows.push([k]);
        used = s;
      } else {
        used += (r.length
          ? gap
          : 0) + s;
        r.push(k);
      }
    }
  } else
    rows[0] = ids;
  const fills = ids.filter(fillM);
  if (fills.length) {
    const free = n[M] - pM0 - pM1 - ids.filter((k) => !fillM(k)).reduce((a, k) => a + g(k)[M], 0) - gap * (ids.length - 1);
    for (const k of fills)
      sizeKid(k, { [M]: Math.max(1, r2(free / fills.length)) });
  }
  if (hugM && ids.length) setMe({ [M]: r2(span(ids) + pM0 + pM1) });
  if (wrap) {
    if (hugC && ids.length)
      setMe({ [C]: r2(rows.reduce((a, r) => a + high(r), 0) + cgap * (rows.length - 1) + pC0 + pC1) });
  } else if (H)
    across();
  let cy = pC0;
  const inner = n[C] - pC0 - pC1;
  for (const r of rows) {
    const rh = wrap ? high(r) : inner, free = n[M] - pM0 - pM1 - span(r), auto = al.gap === 'auto' && r.length > 1;
    let pos = pM0 + (auto ? 0 : al.just === 'center' ? free / 2 : al.just === 'max' ? free : 0);
    const step = auto
      ? Math.max(0, free / (r.length - 1))
      : gap;
    for (const k of r) {
      const x = g(k);
      put(doc, k, x, {
        [m]: r2(pos),
        [c]: r2(cy + (al.align === 'center' ? (rh - x[C]) / 2 : al.align === 'max' ? rh - x[C] : 0))
      });
      pos += x[M] + step;
    }
    cy += rh + cgap;
  }
}

function compute(doc, id, deep) {
  if (doc.nodes[id]?.type === 'instance') return layoutInstance(doc, id);
  if (deep) for (const k of doc.kids(id)) compute(doc, k, true);
  const n = doc.get(id);
  if (!n) return;
  if (n.type === 'text')
    fitText(doc, id, n);
  else if (n.type === 'group' || n.type === 'bool')
    fitGroup(doc, id, n);
  else if (n.al && FRAMEISH.has(n.type)) autoLayout(doc, id);
}

/* Called after every edit with the changed node ids: recompute them, their parents, and any instances of changed components. */
export function relayout(doc, ids) {
  const seen = new Set();
  const pass = (list) => {
    const todo = new Set();
    for (const id of list) {
      if (!doc.nodes[id]) continue;
      todo.add(id);
      for (const u of doc.up(id)) todo.add(u);
    }
    const depth = (k) => doc.up(k).length,
      order = [...todo].filter((k) => doc.nodes[k].type !== 'page').sort((a, b) => depth(b) - depth(a));
    for (const id of order) {
      compute(doc, id, false);
    }
    const mains = [...todo].filter((k) => doc.nodes[k]?.type === 'component' && !seen.has(k));
    mains.forEach((k) => seen.add(k));
    const uses = new Set(mains.flatMap((k) => doc.usesOf(k).map((n) => n.id)));
    if (uses.size) pass([...uses]);
  };
  // Children pushed to a new parent, or removed, also change the parent they left: ids include it via the caller
  pass(ids);
}

function layoutInstance(doc, id) {
  const m = doc.nodes[doc.nodes[id].main];
  if (!m) return;
  if (doc.nodes[id].lay) doc.raw({ [id]: { lay: null } });
  // An instance with its own size: place the component's children for that size before anything else
  const me = doc.get(id);
  if (!me.al && (me.w !== m.w || me.h !== m.h)) fitInstance(doc, id, m);
  for (const k of doc.kids(id)) compute(doc, k, true);
  if (doc.get(id).al) autoLayout(doc, id);
}

function fitInstance(doc, id, m) {
  const me = doc.get(id);
  for (const k of doc.kids(id)) {
    const rest = k.slice(id.length + 1), c = doc.get(k), own = doc.nodes[id].ov?.[rest] || {}, q = {};
    axis(c.cx, c.x, c.w, m.w, me.w, 'x', 'w', q);
    axis(c.cy, c.y, c.h, m.h, me.h, 'y', 'h', q);
    for (const p of ['x', 'y', 'w', 'h']) if (p in own) delete q[p];
    if (Object.keys(q).length) resize(doc, k, q, layWrite(doc));
  }
}
