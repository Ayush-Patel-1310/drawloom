/* Everything you can do to a selection, plus the list of actions behind menus, shortcuts and the command palette. */
import { E, emit, select, sel, one, edit, setAll, roots, loadFonts } from './state.js';
import { h, menu, modal, ask, toast, copy, pick, save, attempt, api, pref, theme, $, confirmBox } from './ui.js';
import { pack, unpack, uid, CONTAINERS, FRAMEISH } from './model.js';
import { resize } from './layout.js';
import { boxOf, corners, local, union, inv, mul, turn, pt, scaleSubs, r2 } from './geom.js';
import { fit, zoomAt, setTool, redraw, center, view, label, editText, deletePoint, endPen, overlay } from './canvas.js';
import * as X from './exporter.js';
import { flushNow } from './sync.js';

const d = () => E.doc, node = (i) => E.doc.get(i), MAC = /Mac/.test(navigator.platform);
const real = (ids = roots()) => ids.filter((i) => !d().isVirtual(i));
const solid = (c) => [{ t: 'solid', c }];

/* ---------- Structure ---------- */
export function putIn(id, parent, index) {
  const n = node(id), m = d().world(id), c = pt(m, n.w / 2, n.h / 2);
  d().move(id, parent, index);
  const to = inv(d().world(parent)), q = pt(to, c.x, c.y), t = turn(mul(to, m), n.flipY);
  d().set(id, {
    ...(Math.abs((t.rot || 0) - (n.rot || 0)) > 0.02 || !!t.flipX !== !!n.flipX ? t : {}),
    x: r2(q.x - n.w / 2),
    y: r2(q.y - n.h / 2)
  });
}

const parentBox = (ids) => boxOf(ids.flatMap((i) => {
  const n = node(i);
  return corners(local(n), n.w, n.h);
}));

function wrap(ids, props) {
  const parent = node(ids[0]).parent, sib = d().kids(parent), at = Math.max(...ids.map((i) => sib.indexOf(i))) + 1;
  ids.filter((i) => node(i).parent !== parent).forEach((i) => putIn(i, parent));
  const b = parentBox(ids);
  const flow = node(parent).al ? sib.indexOf(ids[0]) : at,
    w = d().add({ x: r2(b.x), y: r2(b.y), w: r2(b.w), h: r2(b.h), ...props }, parent, flow);
  ids.forEach((i) => {
    const n = node(i);
    d().move(i, w);
    d().set(i, {
      x: r2(n.x - b.x),
      y: r2(n.y - b.y),
      abs: undefined
    });
  });
  return w;
}

const wrapCmd = (name, props) => {
  const ids = real();
  if (!ids.length) return;
  const w = edit(name, () => wrap(ids, {
    name: label(props.type),
    ...props
  }));
  if (w)
    select(w);
  return w;
};

export const group = () => wrapCmd('Group', { type: 'group' });
export const frameSel = () => wrapCmd('Frame selection', { type: 'frame', clip: true });

export function bool(op2) {
  const ids = real();
  if (ids.length === 1 && node(ids[0]).type === 'bool')
    return setAll('Boolean', { op2, name: op2[0].toUpperCase() + op2.slice(1) });
  if (ids.length < 2)
    return toast('Select two or more shapes first');
  const f = node(ids[0]).fills;
  return wrapCmd('Boolean', {
    type: 'bool',
    op2,
    name: op2[0].toUpperCase() + op2.slice(1),
    fills: f?.length ? structuredClone(f) : solid('#d9d9e3')
  });
}

export function ungroup() {
  const ids = real().filter((i) => CONTAINERS.has(node(i).type));
  if (!ids.length) return;
  const out = [];
  edit('Ungroup', () => ids.forEach((i) => {
    if (node(i).type === 'instance') {
      out.push(detach(i));
      return;
    }
    d().release([i]);
    const p = node(i).parent;
    let at = d().kids(p).indexOf(i);
    for (const k of [...d().kids(i)]) {
      putIn(k, p, at++);
      out.push(k);
    }
    d().remove(i);
  }));
  select(out);
}

export function autoLayout() {
  let ids = real();
  if (!ids.length) return;
  const f1 = ids.length === 1 && node(ids[0]);
  if (f1 && f1.al) return setAll('Remove auto layout', { al: undefined, sx: 'fixed', sy: 'fixed' });
  const id = edit('Auto layout', () => {
    const f = f1 && FRAMEISH.has(f1.type) ? ids[0] : wrap(ids, { type: 'frame', name: label('frame') }),
      kids = [...d().kids(f)].filter((k) => node(k).vis !== false),
      n = node(f);
    if (!kids.length) {
      d().set(f, {
        al: {
          dir: 'h',
          gap: 10,
          pt: 10,
          pr: 10,
          pb: 10,
          pl: 10,
          align: 'min',
          just: 'min'
        }
      });
      return f;
    }
    const bs = kids.map((k) => ({ k, ...parentBox([k]) })),
      u = union(bs),
      xs = [...bs].sort((a, b) => a.x - b.x),
      over = xs.some((b, i) => i && b.x < xs[i - 1].x + xs[i - 1].w - 1),
      H = !over,
      s = H ? xs : [...bs].sort((a, b) => a.y - b.y);
    const gaps = s.slice(1).map((b, i) => (H ? b.x - s[i].x - s[i].w : b.y - s[i].y - s[i].h)),
      gap = gaps.length ? Math.max(0, Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)) : 10,
      P = (v) => Math.max(0, Math.round(v)),
      virtual = n.type === 'instance';
    if (!virtual) s.forEach((b, i) => d().move(b.k, f, i));
    const mids = s.map((b) => (H ? b.y + b.h / 2 - u.y - u.h / 2 : b.x + b.w / 2 - u.x - u.w / 2)),
      mid = s.length > 1 && mids.every((m) => Math.abs(m) < 1.5);
    d().set(f, {
      al: {
        dir: H ? 'h' : 'v',
        gap,
        pl: P(u.x),
        pt: P(u.y),
        pr: P(n.w - u.x - u.w),
        pb: P(n.h - u.y - u.h),
        align: mid ? 'center' : 'min',
        just: 'min'
      },
      sx: 'hug',
      sy: 'hug'
    });
    return f;
  });
  if (id) select(id);
}

// A new frame drawn around existing layers takes them in
export function adopt(id) {
  const b = d().box(id), p = node(id).parent;
  for (const k of [...d().kids(p)]) {
    if (k === id || node(k).type === 'frame' || node(k).lock)
      continue;
    const c = d().box(k);
    if (c.x >= b.x && c.y >= b.y && c.x + c.w <= b.x + b.w && c.y + c.h <= b.y + b.h)
      edit('Frame', () => putIn(k, id), { merge: d().undos.at(-1)?.merge, hold: true });
  }
}

export function order(where) {
  edit('Reorder', () => {
    const ids = real();
    (where === 'front' || where === 'back1'
      ? ids
      : [...ids].reverse()).forEach((i) => {
        const p = node(i).parent,
          k = d().kids(p),
          at = k.indexOf(i);
        // Selected layers keep their order: one never passes another
        if ((where === 'up' && ids.includes(k[at + 1])) || (where === 'back1' && ids.includes(k[at - 1]))) return;
        d().move(
          i,
          p,
          { front: k.length, back: 0, up: at + 1, back1: Math.max(0, at - 1) }[where]
        );
      });
  });
}

export function del() {
  if (deletePoint()) return;
  const ids = roots();
  if (!ids.length) return;
  const freed = edit('Delete', () => d().remove(ids));
  if (freed)
    toast(`Component deleted. ${freed === 1 ? 'Its instance is now an ordinary frame' : `${freed} instances are now ordinary frames`}.`);
  select([]);
}

export const rename = async (id = sel()[0]) => {
  if (!id || !E.canEdit) return;
  const v = await ask('Rename layer', { value: node(id).name });
  if (v)
    edit('Rename', () => d().set(id, { name: v, renamed: true }));
};

const toggle = (label2, k, off, onv) => {
  const allOff = sel().every((i) => node(i)[k] === off);
  setAll(label2, {
    [k]: allOff
      ? undefined
      : off
  });
  void onv;
};

export const hide = () => toggle('Show or hide', 'vis', false);
export const lock = () => toggle('Lock or unlock', 'lock', true);
export const flip = (k) => setAll('Flip', (n) => ({ [k]: n[k] ? undefined : true }));

export const mask = () => {
  const ids = real();
  if (ids.length > 1) {
    const g = edit('Mask', () => {
      const w = wrap(ids, { type: 'group', name: 'Mask group' });
      d().set(d().kids(w)[0], { mask: true });
      return w;
    });
    if (g)
      select(g);
  } else
    setAll('Mask', (n) => ({ mask: n.mask ? undefined : true }));
};

/* ---------- Align ---------- */
const nudgeWorld = (i, dx, dy) => {
  const m = inv(d().world(node(i).parent));
  const n = node(i);
  d().set(i, {
    x: r2(n.x + m[0] * dx + m[2] * dy),
    y: r2(n.y + m[1] * dx + m[3] * dy)
  });
};

export function align(how) {
  const ids = real();
  if (!ids.length) return;
  const p = node(ids[0]).parent;
  if (ids.length === 1 && p === E.page)
    return toast('Select two or more layers, or a layer inside a frame');
  const t = ids.length === 1
    ? d().box(p)
    : union(ids.map((i) => d().box(i)));
  edit('Align', () => ids.forEach((i) => {
    const b = d().box(i),
      g = {
        l: [t.x - b.x, 0],
        c: [t.x + t.w / 2 - b.x - b.w / 2, 0],
        r: [t.x + t.w - b.x - b.w, 0],
        t: [0, t.y - b.y],
        m: [0, t.y + t.h / 2 - b.y - b.h / 2],
        b: [0, t.y + t.h - b.y - b.h]
      }[how];
    nudgeWorld(i, ...g);
  }));
}

export function distribute(ax) {
  const ids = real();
  if (ids.length < 3) return toast('Select three or more layers');
  const s = ax === 'x' ? 'w' : 'h',
    bs = ids.map((i) => ({ i, ...d().box(i) })).sort((a, b) => a[ax] - b[ax]),
    last = bs.at(-1),
    gap = (last[ax] + last[s] - bs[0][ax] - bs.reduce((a, b) => a + b[s], 0)) / (bs.length - 1);
  let at = bs[0][ax];
  edit('Distribute', () => bs.forEach((b) => {
    nudgeWorld(
      b.i,
      ax === 'x' ? at - b.x : 0,
      ax === 'y' ? at - b.y : 0
    );
    at += b[s] + gap;
  }));
}

export function tidy() {
  const ids = real();
  if (ids.length < 2) return;
  const bs = ids.map((i) => ({ i, ...d().box(i) })).sort((a, b) => a.y - b.y),
    rows = [];
  for (const b of bs) {
    const r = rows.at(-1);
    if (r && b.y < r[0].y + r[0].h * 0.6)
      r.push(b);
    else rows.push([b]);
  }
  const u = union(bs);
  let y = u.y;
  edit('Tidy up', () => rows.forEach((r) => {
    let x = u.x;
    r.sort((a, b) => a.x - b.x).forEach((b) => {
      nudgeWorld(b.i, x - b.x, y - b.y);
      x += b.w + 20;
    });
    y += Math.max(...r.map((b) => b.h)) + 20;
  }));
}

export function nudge(dx, dy) {
  const ids = real();
  if (!ids.length) return;
  const p = node(node(ids[0]).parent);
  if (p.al && !node(ids[0]).abs) {
    const f = (p.al.dir !== 'v' ? dx : dy) > 0
      ? 'up'
      : 'back1';
    if (p.al.dir !== 'v' ? dx : dy)
      order(f);
    return;
  }
  edit(
    'Nudge',
    () => ids.forEach((i) => nudgeWorld(i, dx, dy)),
    { merge: 'nudge' }
  );
}

/* ---------- Components ---------- */
export function component() {
  const ids = real();
  if (!ids.length) return;
  if (ids.some((i) => d().up(i).some((u) => ['component', 'set'].includes(node(u).type))))
    return toast('A component can’t contain another component. Use an instance instead.');
  if (ids.some((i) => ['component', 'set'].includes(node(i).type)))
    return toast('That is already a component');
  if (ids.some(holds))
    return toast('Move the component inside this frame out first');
  const id = edit('Create component', () => {
    const one1 = ids.length === 1 && node(ids[0]).type === 'frame',
      c = one1 ? ids[0] : wrap(ids, { type: 'frame', name: node(ids[0]).name });
    d().set(c, { type: 'component' });
    return c;
  });
  if (id)
    select(id);
}

const holds = (c) => {
  let f = false;
  d().walk(c, (n) => {
    if (['component', 'set'].includes(n.type)) f = true;
    return !f && n.type !== 'instance';
  });
  return f;
};

const detach = (id) => d().detach(id);

export const detachAll = () => {
  const ids = real().filter((i) => node(i).type === 'instance');
  if (!ids.length)
    return;
  const o = edit('Detach', () => ids.map(detach));
  if (o)
    select(o);
};

export const resetInst = () => edit('Reset overrides', () => sel().forEach((i) => {
  const n = d().nodes[i];
  if (n?.type !== 'instance')
    return;
  const p = { ov: undefined };
  for (const k in n)
    if (!['id', 'type', 'name', 'main', 'parent', 'i', 'x', 'y', 'proto', 'sx', 'sy', 'abs', 'cx', 'cy', 'rot'].includes(k))
      p[k] = undefined;
  d().raw({
    [i]: Object.fromEntries(Object.entries(p).map(([k]) => [
      k,
      null
    ]))
  });
}));

export function goMain(id = sel()[0]) {
  const n = node(id);
  if (!n?.main || !node(n.main)) return;
  const pg = d().pageOf(n.main);
  if (pg !== E.page)
    emit('goto-page', pg);
  select(n.main);
  fit([n.main], 1.5);
}

export function addInstance(main, at, parent = E.page) {
  if (d().cyclic(main, parent))
    return toast('A component can’t contain itself');
  const m = node(main);
  const id = edit('Insert component', () => {
    const o = pt(inv(d().world(parent)), at.x, at.y);
    return d().add(
      {
        type: 'instance',
        name: node(m.parent)?.type === 'set' ? node(m.parent).name : m.name,
        main,
        x: Math.round(o.x - m.w / 2),
        y: Math.round(o.y - m.h / 2),
        sx: m.al ? m.sx : undefined,
        sy: m.al ? m.sy : undefined
      },
      parent
    );
  });
  if (id)
    select(id);
  return id;
}

export const variantProps = (name) => Object.fromEntries((name || '').split(',').map((s) => s.split('=').map((x) => x.trim())).filter((x) => x.length === 2 && x[0]));

export function variants() {
  const ids = real();
  if (ids.length === 1
    && node(ids[0]).type === 'component'
    && node(node(ids[0]).parent).type === 'set') {
    const c = node(ids[0]),
      set = c.parent;
    const id = edit('Add variant', () => {
      const r = unpack(d(), pack(d(), [ids[0]]), set)[0],
        pr = variantProps(c.name),
        k = Object.keys(pr)[0] || 'Property';
      pr[k] = `Variant ${d().kids(set).length}`;
      d().set(r, { name: Object.entries(pr).map((x) => x.join('=')).join(', ') });
      return r;
    });
    if (id)
      select(id);
    return;
  }
  if (!ids.length || ids.some((i) => node(i).type !== 'component'))
    return toast('Select one or more components first');
  const id = edit('Create variants', () => {
    const list = [...ids];
    const nm = node(ids[0]).name.split('/')[0].trim();
    if (list.length === 1) {
      const r = unpack(d(), pack(d(), ids), node(ids[0]).parent)[0];
      d().set(r, {
        x: node(ids[0]).x,
        y: node(ids[0]).y + node(ids[0]).h + 20
      });
      list.push(r);
    }
    const s = wrap(list, {
      type: 'set',
      name: nm,
      fills: [],
      strokes: solid('#5b8cff'),
      sw: 1,
      dash: 6,
      r: 8,
      al: { dir: 'v', gap: 20, pt: 20, pr: 20, pb: 20, pl: 20, align: 'min', just: 'min' },
      sx: 'hug',
      sy: 'hug'
    });
    list.forEach((c, i) => {
      const n = node(c).name;
      if (!Object.keys(variantProps(n)).length)
        d().set(c, { name: `State=${i ? (n.includes('/') ? n.split('/').at(-1).trim() : `Variant ${i + 1}`) : 'Default'}` });
    });
    return s;
  });
  if (id)
    select(id);
}

// Changing which component an instance points at keeps text and colour changes on layers with the same names
export function swap(id, main) {
  if (d().cyclic(main, node(id).parent)) return toast('A component can’t contain itself');
  edit('Swap component', () => {
    const n = node(id),
      ov = d().isVirtual(id) ? null : d().nodes[id].ov,
      paths = (c) => {
        const m = new Map(),
          go = (k, p) => d().kids(k).forEach((x) => {
            const q = `${p}/${node(x).name}|${node(x).type}`;
            if (!m.has(q))
              m.set(q, x);
            if (node(x).type !== 'instance')
              go(x, q);
          });
        go(c, '');
        return m;
      };
    const p = { main };
    if (ov && d().nodes[n.main]) {
      const a = new Map([...paths(n.main)].map(([k, v]) => [v, k])),
        b = paths(main),
        next = {};
      for (const k in ov) {
        const [head, ...rest] = k.split(';'),
          t = b.get(a.get(head));
        if (t) {
          const { x, y, w, h: hh, ...keep } = ov[k];
          next[[
            t,
            ...rest
          ].join(';')] = keep;
        }
      }
      p.ov = next;
    }
    if (!d().isVirtual(id)) {
      p.lay = undefined;
      if (n.w === node(n.main)?.w)
        p.w = undefined;
      if (n.h === node(n.main)?.h)
        p.h = undefined;
    }
    d().set(id, p);
    if (!d().isVirtual(id)) {
      const clear = {};
      for (const k of ['w', 'h'])
        if (k in p) clear[k] = null;
      if (Object.keys(clear).length)
        d().raw({ [id]: clear });
    }
  });
}

/* ---------- Copy, paste, duplicate ---------- */
export function cloneInPlace(ids) {
  return ids.filter((i) => !d().isVirtual(i)).map((i) => {
    const n = node(i),
      at = d().kids(n.parent).indexOf(i) + 1;
    if (n.type === 'component' && node(n.parent).type !== 'set')
      return d().add(
        {
          type: 'instance',
          main: i,
          name: n.name,
          x: n.x,
          y: n.y,
          sx: n.al ? n.sx : undefined,
          sy: n.al ? n.sy : undefined
        },
        n.parent,
        at
      );
    return unpack(d(), pack(d(), [i]), n.parent, at)[0];
  });
}

export function duplicate() {
  const ids = real();
  if (!ids.length) return;
  const top = node(ids[0]).parent === E.page,
    u = union(ids.map((i) => d().box(i))),
    made = edit('Duplicate', () => {
      const m = cloneInPlace(ids);
      m.forEach((i) => {
        const p = node(node(i).parent);
        if (!p.al)
          nudgeWorld(i, top ? Math.round(u.w + 40) : 10, top ? 0 : 10);
      });
      return m;
    });
  if (made)
    select(made);
}

function clip(ids) {
  const data = pack(d(), ids), comps = { roots: [], nodes: {} };
  const need = (m) => {
    if (!m || comps.nodes[m] || data.nodes[m] || !d().nodes[m])
      return;
    const p = pack(d(), [m]);
    comps.roots.push(m);
    Object.assign(comps.nodes, p.nodes);
    Object.values(p.nodes).forEach((n) => {
      need(n.main);
    });
  };
  Object.values(data.nodes).forEach((n) => {
    need(n.main);
    Object.values(n.ov || {}).forEach((o) => need(o.main));
  });
  // Remember where each copied layer was, and turn variable colours into plain ones for files that don't have the variable
  return {
    drawloom: 1,
    file: E.file.id,
    at: union(ids.map((i) => d().box(i))),
    parent: node(ids[0]).parent,
    ...data,
    comps
  };
}

export function onCopy(e, cut) {
  if (typing() || !getSelection().isCollapsed) return;
  const ids = roots();
  if (!ids.length) return;
  e.preventDefault();
  e.clipboardData.setData('text/plain', JSON.stringify(clip(ids)));
  if (cut)
    del();
}

const typing = () => {
  const a = document.activeElement;
  return a && (/INPUT|TEXTAREA|SELECT/.test(a.tagName) || a.isContentEditable);
};

let mouse = null;
export const setMouse = (p) => { mouse = p; };

export async function onPaste(e) {
  if (typing() || !E.canEdit) return;
  e.preventDefault();
  const files = [...e.clipboardData.files],
    text = e.clipboardData.getData('text/plain');
  if (files.length)
    return addFiles(files, mouse || center());
  if (text.startsWith('{"drawloom"')) {
    let j;
    try { j = JSON.parse(text); } catch { return; }
    return pasteData(j);
  }
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text)) return X.importSvg(text, center());
  if (/^\s*<(!doctype|html|div|section|main|body|style)/i.test(text))
    return addHtml(text);
  if (text.trim()) {
    const c = center(),
      id = edit('Paste text', () => d().add(
        {
          type: 'text',
          name: text.trim().slice(0, 40),
          text: text.replace(/\r/g, ''),
          x: Math.round(c.x - 100),
          y: Math.round(c.y),
          w: 1,
          h: 20,
          fs: 16,
          fw: 400,
          ff: 'Inter',
          tsize: 'auto',
          fills: solid('#1b1b2f')
        },
        E.page
      ));
    if (id)
      select(id);
  }
}

export async function pasteData(j, inPlace) {
  if (!j.roots?.length || !j.nodes) return;
  await loadFonts({ nodes: j.nodes });
  const s = one(),
    into = s && ['frame', 'component'].includes(s.type) && !d().isVirtual(s.id) && !(j.roots.includes(s.id))
      ? s.id
      : s && !d().isVirtual(s.id) ? s.parent : E.page;
  const inside = (m) => m && d().nodes[m] && d().cyclic(m, into);
  if (Object.values(j.nodes).some((n) => inside(n.main) || Object.values(n.ov || {}).some((o) => inside(o.main)))
    || j.roots.some((r) => j.nodes[r].type === 'component' && inside(r)))
    return toast('A component can’t contain itself');
  const made = edit('Paste', () => {
    const ids = [];
    for (const r of j.roots) {
      const n = j.nodes[r];
      if (n.type === 'component' && d().nodes[r])
        ids.push(d().add({ type: 'instance', main: r, name: n.name, x: n.x, y: n.y }, into));
      else ids.push(...unpack(d(), { roots: [r], nodes: j.nodes, comps: j.comps }, into));
    }
    if (!node(into).al) {
      const same = into === j.parent && !inPlace,
        b = union(ids.map((i) => d().box(i))),
        c = into === E.page ? center() : null;
      let dx = same ? 10 : 0,
        dy = dx;
      if (!same && c) {
        dx = Math.round(c.x - b.x - b.w / 2);
        dy = Math.round(c.y - b.y - b.h / 2);
      } else if (!same) {
        const pb = d().box(into);
        dx = Math.round(pb.x + (pb.w - b.w) / 2 - b.x);
        dy = Math.round(pb.y + (pb.h - b.h) / 2 - b.y);
      }
      ids.forEach((i) => nudgeWorld(i, dx, dy));
    }
    return ids;
  });
  if (made)
    select(made);
}

const STYLE = [
  'fills',
  'strokes',
  'sw',
  'sa',
  'dash',
  'gapd',
  'cap',
  'join',
  'r',
  'fx',
  'op',
  'blend',
  'ff',
  'fs',
  'fw',
  'lh',
  'ls',
  'ta',
  'tcase',
  'deco',
  'italic',
  'ts'
];

let styleClip = null;

export const copyStyle = () => {
  const n = one();
  if (!n) return toast('Select one layer');
  styleClip = Object.fromEntries(STYLE.map((k) => [
    k,
    structuredClone(n[k])
  ]));
  toast('Style copied');
};

export const pasteStyle = () => styleClip
  && setAll('Paste style', (n) => Object.fromEntries(Object.entries(styleClip).filter(([k, v]) => (n.type === 'text'
    ? k !== 'r'
    : !['ff', 'fs', 'fw', 'lh', 'ls', 'ta', 'tcase', 'deco', 'italic', 'ts'].includes(k))
    && (v !== undefined || !['ff', 'fs', 'fw'].includes(k)))));

export function scaleTree(t, k, box) {
  for (const id in t.nodes) {
    const n = t.nodes[id],
      root = id === t.id,
      m = (v) => (typeof v === 'number' ? r2(v * k) : v),
      p = root ? { ...box } : { x: m(n.x), y: m(n.y), w: m(n.w), h: m(n.h) };
    for (const q of ['fs', 'lh', 'ls', 'sw', 'dash', 'gapd'])
      if (n[q] !== undefined) p[q] = m(n[q]);
    if (n.r)
      p.r = Array.isArray(n.r) ? n.r.map(m) : m(n.r);
    if (n.path)
      p.path = scaleSubs(n.path, k, k);
    if (n.al)
      p.al = Object.fromEntries(Object.entries(n.al).map(([a, v]) => [a, m(v)]));
    if (n.fx)
      p.fx = n.fx.map((f) => ({ ...f, x: m(f.x), y: m(f.y), blur: m(f.blur), spread: m(f.spread) }));
    if (n.type === 'instance' && !root) {
      delete p.w;
      delete p.h;
    }
    d().set(id, p);
  }
}

/* ---------- Bringing things in ---------- */
export async function addFiles(files, at, parent = E.page) {
  let x = at.x;
  const made = [];
  for (const f of files) await attempt(async () => {
    if (f.type === 'image/svg+xml' || /\.svg$/i.test(f.name)) {
      made.push(X.importSvg(
        await f.text(),
        { x, y: at.y },
        f.name.replace(/\.svg$/i, '')
      ));
      return;
    }
    if (/\.html?$/i.test(f.name)) {
      addHtml(
        await f.text(),
        f.name.replace(/\.html?$/i, ''),
        at
      );
      return;
    }
    if (!/^image\//.test(f.type)) {
      toast(`${f.name}: use an image, SVG or HTML file`);
      return;
    }
    const im = await X.uploadImage(f),
      k = Math.min(1, 1200 / Math.max(im.w, im.h)),
      w = Math.round(im.w * k),
      hh = Math.round(im.h * k),
      o = pt(inv(d().world(parent)), x, at.y);
    const id = edit('Place image', () => d().add(
      {
        type: 'rect',
        name: f.name.replace(/\.\w+$/, ''),
        x: Math.round(o.x - w / 2),
        y: Math.round(o.y - hh / 2),
        w,
        h: hh,
        fills: [{ t: 'image', img: im.id, iw: im.w, ih: im.h, fit: 'fill' }]
      },
      parent
    ));
    if (id)
      made.push(id);
    x += w + 20;
  });
  if (made.filter(Boolean).length) select(made.filter(Boolean));
}

export const placeImage = async () => {
  const f = await pick(
    'image/png,image/jpeg,image/webp,image/gif,image/svg+xml',
    true
  );
  if (f.length)
    addFiles(f, center());
};

export function dropped(e, at, parent) {
  const c = e.dataTransfer.getData('text/x-component');
  if (c)
    return addInstance(c, at, parent);
  if (e.dataTransfer.files.length)
    return addFiles([...e.dataTransfer.files], at, parent);
}

const HTML_MAX = 2e6;

const fits = (html) => {
  if (html.length <= HTML_MAX) return true;
  toast('This HTML is longer than 2 million characters. Link to its images instead of embedding them, then try again.');
  return false;
};

export function addHtml(html, name = 'HTML screen', at = center()) {
  if (!fits(html)) return null;
  const id = edit('HTML screen', () => d().add(
    {
      type: 'html',
      name,
      html,
      x: Math.round(at.x - 195),
      y: Math.round(at.y - 422),
      w: 390,
      h: 844
    },
    E.page
  ));
  if (id) {
    select(id);
    fit([id], 1);
  }
  return id;
}

export function htmlDialog(id) {
  const n = id && node(id),
    ta = h('textarea.code', {
      rows: 18,
      spellcheck: 'false',
      placeholder: '<div style="padding:24px;font-family:Inter">\n  <h1>Hello</h1>\n</div>',
      value: n?.html || ''
    });
  const m = modal(
    n ? 'Edit HTML screen' : 'Add an HTML screen',
    h(
      'div',
      null,
      h(
        'p.hint',
        null,
        'Paste HTML and CSS to review a coded screen next to your designs. Scripts don’t run, and images need full web addresses.'
      ),
      ta,
      h(
        'div.acts',
        null,
        h(
          'button.btn',
          {
            onclick: async () => {
              const [f] = await pick('.html,.htm,text/html');
              if (f) ta.value = await f.text();
            }
          },
          'Open file…'
        ),
        h('span.grow'),
        h('button.btn', { onclick: () => m.close() }, 'Cancel'),
        h(
          'button.btn.primary',
          {
            onclick: () => {
              if (!ta.value.trim() || !fits(ta.value)) return;
              if (n)
                edit('Edit HTML', () => d().set(id, { html: ta.value }));
              else addHtml(ta.value);
              m.close();
            }
          },
          n ? 'Save' : 'Add screen'
        )
      )
    ),
    { wide: true }
  );
}

/* ---------- Pages, selection, find ---------- */
export const addPage = () => {
  const id = edit('Add page', () => {
    const p = uid(), l = d().pages();
    d().raw({
      [p]: {
        type: 'page',
        name: `Page ${l.length + 1}`,
        i: (l.at(-1)?.i || 0) + 1
      }
    });
    return p;
  });
  if (id)
    emit('goto-page', id);
};

export const dupPage = (pg) => {
  const id = edit('Duplicate page', () => {
    const p = uid();
    d().raw({
      [p]: {
        ...structuredClone(d().nodes[pg]),
        id: undefined,
        name: `${node(pg).name} copy`,
        i: node(pg).i + 0.5
      }
    });
    unpack(d(), pack(d(), d().kids(pg)), p);
    return p;
  });
  if (id)
    emit('goto-page', id);
};

export const delPage = async (pg) => {
  if (d().pages().length < 2) return toast('A file needs at least one page');
  if (!(await confirmBox(
    'Delete this page?',
    `“${node(pg).name}” and everything on it will be removed. You can undo this.`
  )))
    return;
  if (E.page === pg)
    emit('goto-page', d().pages().find((p) => p.id !== pg).id);
  edit('Delete page', () => d().remove(pg));
};

export const selectAll = () => {
  const s = one(), p = s ? s.parent : E.page;
  select(d().kids(p).filter((k) => node(k).vis !== false && !node(k).lock));
};

const deeper = () => {
  const k = sel().flatMap((i) => d().kids(i)).filter((i) => node(i).vis !== false);
  if (k.length)
    select(k);
  else if (one()?.type === 'text') editText(one().id);
};

const shallower = () => {
  const p = one()?.parent;
  if (p && p !== E.page) select(p);
};

export const sibling = (n) => {
  const s = one();
  if (!s) return;
  const k = d().kids(s.parent);
  select(k[(k.indexOf(s.id) + n + k.length) % k.length]);
};

const selectSame = (k) => {
  const n = one();
  if (!n) return;
  const v = JSON.stringify(n[k]), out = [];
  d().walk(E.page, (x) => {
    if (JSON.stringify(x[k]) === v && (k !== 'main' || x.main) && !d().isVirtual(x.id))
      out.push(x.id);
  });
  select(out);
  toast(`${out.length} layers selected`);
};

export function findBox() {
  const q = h('input', { placeholder: 'Layer name or text', autofocus: true }),
    rep = h('input', { placeholder: 'Replace text with' }),
    list = h('div.flist'),
    all = h('input', { type: 'checkbox' });
  let hitsL = [];
  const run = () => {
    const s = q.value.trim().toLowerCase();
    hitsL = [];
    if (s)
      for (const p of all.checked ? d().pages() : [node(E.page)])
        d().walk(p.id, (n) => {
          if (n.name?.toLowerCase().includes(s) || n.text?.toLowerCase().includes(s))
            hitsL.push(n.id);
        });
    list.replaceChildren(
      h('p.hint', null, s ? `${hitsL.length} found` : 'Type to search'),
      ...hitsL.slice(0, 200).map((i) => h(
        'button.row',
        {
          onclick: () => {
            const pg = d().pageOf(i);
            if (pg !== E.page) emit('goto-page', pg);
            select(i);
            fit([i], 1.5);
          }
        },
        node(i).name,
        h('small', null, node(i).text ? node(i).text.slice(0, 60) : node(node(i).parent)?.name)
      ))
    );
  };
  q.oninput = run;
  all.onchange = run;
  const go = () => {
    const s = q.value.trim();
    if (!s) return;
    const re = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    let c = 0;
    edit('Replace text', () => hitsL.forEach((i) => {
      const n = node(i);
      if (n.type === 'text' && re.test(n.text)) {
        re.lastIndex = 0;
        d().set(i, { text: n.text.replace(re, () => rep.value) });
        c++;
      }
      re.lastIndex = 0;
    }));
    toast(`Replaced in ${c} text layers`);
    run();
  };
  modal(
    'Find and replace',
    h(
      'div',
      null,
      h('div.frow', null, q),
      h('label.check', null, all, ' Search every page'),
      E.canEdit && h('div.frow', null, rep, h('button.btn', { onclick: go }, 'Replace all')),
      list
    )
  );
  run();
}

/* ---------- Actions: menus, shortcuts and the command palette all read this list ---------- */
const has = () => E.sel.size > 0, ed = () => E.canEdit;

export const ACTIONS = [
  [
    'Tools',
    [
      ['Move', 'V', () => setTool('move')],
      ['Scale', 'K', () => setTool('scale'), ed],
      ['Hand', 'H', () => setTool('hand')],
      ['Frame', 'F', () => setTool('frame'), ed],
      ['Rectangle', 'R', () => setTool('rect'), ed],
      ['Ellipse', 'O', () => setTool('ellipse'), ed],
      ['Line', 'L', () => setTool('line'), ed],
      ['Arrow', 'Shift+L', () => setTool('arrow'), ed],
      ['Polygon', '', () => setTool('polygon'), ed],
      ['Star', '', () => setTool('star'), ed],
      ['Pen', 'P', () => setTool('pen'), ed],
      ['Pencil', 'Shift+P', () => setTool('pencil'), ed],
      ['Text', 'T', () => setTool('text'), ed],
      ['Comment', 'C', () => setTool('comment')],
      ['Place image…', 'Ctrl+Shift+K', () => placeImage(), ed],
      ['Add HTML screen…', '', () => htmlDialog(), ed]
    ]
  ],
  [
    'Edit',
    [
      ['Undo', 'Ctrl+Z', () => {
        endPen();
        const l = E.canEdit && d().undo();
        if (!l) toast('Nothing to undo');
      }, ed],
      ['Redo', 'Ctrl+Shift+Z', () => { if (E.canEdit && !d().redo()) toast('Nothing to redo'); }, ed],
      ['Copy', 'Ctrl+C', () => document.execCommand('copy'), has],
      ['Cut', 'Ctrl+X', () => document.execCommand('cut'), has],
      [
        'Paste',
        'Ctrl+V',
        async () => {
          try {
            const t = await navigator.clipboard.readText();
            if (t.startsWith('{"drawloom"'))
              pasteData(JSON.parse(t));
            else toast('Press Ctrl+V to paste this');
          } catch {
            toast('Press Ctrl+V to paste');
          }
        },
        ed
      ],
      ['Duplicate', 'Ctrl+D', duplicate, has],
      ['Delete', 'Delete', del, has],
      ['Copy style', 'Ctrl+Alt+C', copyStyle, has],
      ['Paste style', 'Ctrl+Alt+V', pasteStyle, has],
      ['Copy as PNG', 'Ctrl+Shift+C', () => X.copyPng(), has],
      ['Copy as SVG', '', () => X.copySvg(), has],
      ['Copy as CSS', '', () => copy(sel().map((i) => X.css(i)).join('\n\n'), 'CSS copied'), has],
      [
        'Copy link to selection',
        '',
        () => copy(
          `${location.origin}/file?id=${E.file.id}&node=${encodeURIComponent(sel()[0] || '')}`,
          'Link copied'
        ),
        has
      ],
      ['Find and replace…', 'Ctrl+F', findBox],
      ['Select all', 'Ctrl+A', selectAll],
      ['Select none', 'Escape', () => select([]), has],
      ['Select layers with same fill', '', () => selectSame('fills'), has],
      ['Select layers with same font', '', () => selectSame('ff'), has],
      ['Select all instances of this', '', () => selectSame('main'), has],
      ['Select children', 'Enter', deeper, has],
      ['Select parent', 'Shift+Enter', shallower, has],
      ['Next layer', 'Tab', () => sibling(1), has],
      ['Previous layer', 'Shift+Tab', () => sibling(-1), has]
    ]
  ],
  [
    'Object',
    [
      ['Group', 'Ctrl+G', group, has],
      ['Ungroup', 'Ctrl+Shift+G', ungroup, has],
      ['Frame selection', 'Ctrl+Alt+G', frameSel, has],
      ['Auto layout', 'Shift+A', autoLayout, has],
      ['Create component', 'Ctrl+Alt+K', component, has],
      ['Create or add variant', '', variants, has],
      ['Detach instance', 'Ctrl+Alt+B', detachAll, has],
      ['Reset instance', '', resetInst, has],
      ['Go to main component', '', () => goMain(), has],
      ['Use as mask', 'Ctrl+Alt+M', mask, has],
      ['Union', 'Alt+Shift+U', () => bool('union'), has],
      ['Subtract', 'Alt+Shift+S', () => bool('subtract'), has],
      ['Intersect', 'Alt+Shift+I', () => bool('intersect'), has],
      ['Exclude', 'Alt+Shift+E', () => bool('exclude'), has],
      ['Bring to front', ']', () => order('front'), has],
      ['Send to back', '[', () => order('back'), has],
      ['Bring forward', 'Ctrl+]', () => order('up'), has],
      ['Send backward', 'Ctrl+[', () => order('back1'), has],
      ['Flip horizontal', 'Shift+H', () => flip('flipX'), has],
      ['Flip vertical', 'Shift+V', () => flip('flipY'), has],
      ['Show or hide', 'Ctrl+Shift+H', hide, has],
      ['Lock or unlock', 'Ctrl+Shift+L', lock, has],
      ['Rename', 'Ctrl+R', () => rename(), has]
    ]
  ],
  [
    'Arrange',
    [
      ['Align left', 'Alt+A', () => align('l'), has],
      ['Align horizontal centres', 'Alt+H', () => align('c'), has],
      ['Align right', 'Alt+D', () => align('r'), has],
      ['Align top', 'Alt+W', () => align('t'), has],
      ['Align vertical centres', 'Alt+V', () => align('m'), has],
      ['Align bottom', 'Alt+S', () => align('b'), has],
      ['Distribute horizontally', 'Alt+Shift+H', () => distribute('x'), has],
      ['Distribute vertically', 'Alt+Shift+V', () => distribute('y'), has],
      ['Tidy up', 'Ctrl+Alt+T', tidy, has]
    ]
  ],
  [
    'View',
    [
      ['Zoom in', '+', () => zoomAt(1.25)],
      ['Zoom out', '-', () => zoomAt(0.8)],
      ['Zoom to 100%', 'Shift+0', () => zoomAt(1 / E.z)],
      ['Zoom to fit', 'Shift+1', () => fit()],
      ['Zoom to selection', 'Shift+2', () => fit(sel(), 8)],
      ['Rulers and guides', 'Shift+R', () => {
        E.rulers = !E.rulers;
        pref('rulers', E.rulers);
        overlay();
      }],
      ['Snapping', '', () => {
        E.nosnap = !E.nosnap;
        toast(E.nosnap ? 'Snapping is off' : 'Snapping is on');
      }],
      ['Remove all guides', '', () => edit('Remove guides', () => d().set(E.page, { guides: undefined })), ed],
      ['Show or hide panels', 'Ctrl+\\', () => emit('panels')],
      [
        'Light or dark interface',
        '',
        () => {
          pref('theme', theme() === 'dark' ? 'light' : 'dark');
          theme();
          view();
        }
      ]
    ]
  ],
  [
    'File',
    [
      ['Play prototype', 'Ctrl+Alt+Enter', () => play()],
      ['Export…', 'Ctrl+Shift+E', () => X.exportDialog()],
      ['Save to version history…', 'Ctrl+Alt+S', () => emit('save-version'), ed],
      ['Version history', '', () => emit('versions')],
      ['Decisions', '', () => emit('decisions')],
      ['Download a copy (.json)', '', () => X.saveJson()],
      ['Share…', '', () => emit('share')],
      ['Keyboard shortcuts', 'Ctrl+Shift+?', shortcuts],
      ['Back to files', '', async () => {
        await flushNow();
        location.href = '/';
      }]
    ]
  ],
];

export const play = async (from) => {
  const w = window.open('', '_blank');
  await flushNow();
  const s = from
    || roots().map((i) => {
      let k = i;
      while (node(k).parent !== E.page) k = node(k).parent;
      return k;
    })[0];
  const u = `/play?id=${E.file.id}&page=${E.page}${s ? `&start=${encodeURIComponent(s)}` : ''}`;
  if (w)
    w.location = u;
  else location.href = u;
};

export const keyLabel = (k) => (MAC
  ? k.replace('Ctrl', '⌘').replace('Alt', '⌥').replace('Shift', '⇧').replace(/\+(?=.)/g, '')
  : k);

export const actionItems = (g, only) => ACTIONS.find((x) => x[0] === g)[1].filter((a) => !only || only.includes(a[0])).map(([label2, key, run, when]) => ({
  label: label2,
  key: key && keyLabel(key),
  run,
  disabled: when && !when()
}));

const byKey = new Map(ACTIONS.flatMap(([, l]) => l).filter((a) => a[1]).map((a) => [a[1].toLowerCase(), a]));

export function runKey(e) {
  const code = /^Key/.test(e.code)
    ? e.code.slice(3)
    : /^Digit/.test(e.code)
      ? e.code.slice(5)
      : {
        BracketLeft: '[',
        BracketRight: ']',
        Backslash: '\\',
        Slash: e.shiftKey ? '?' : '/',
        Equal: '+',
        NumpadAdd: '+',
        Minus: '-',
        NumpadSubtract: '-',
        Backspace: 'Delete'
      }[e.code]
      || e.key,
    c = [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && code !== '+' && 'Shift', code].filter(Boolean).join('+').toLowerCase(),
    a = byKey.get(c)
      || (c === 'ctrl+y' && byKey.get('ctrl+shift+z'))
      || (c === 'ctrl++' && byKey.get('+'))
      || (c === 'ctrl+-' && byKey.get('-'))
      || (c === 'ctrl+0' && byKey.get('shift+0'));
  if (!a || ['ctrl+c', 'ctrl+x', 'ctrl+v'].includes(c)) return false;
  if (a[3] && !a[3]())
    return ['tab', 'enter', 'shift+tab'].includes(c) ? false : true;
  a[2]();
  return true;
}

export function palette() {
  const q = h('input', {
    placeholder: 'Search actions, components and pages',
    autofocus: true,
    'aria-label': 'Search actions'
  }),
    list = h('div.flist');
  let items = [],
    at = 0;
  const all = [
    ...ACTIONS.flatMap(([g, l]) => l.map(([label2, key, run, when]) => ({
      label: label2,
      g,
      key,
      run,
      off: when && !when()
    }))),
    ...d().pages().map((p) => ({ label: p.name, g: 'Page', run: () => emit('goto-page', p.id) })),
    ...d().ofType('component').map((c) => ({
      label: node(c.parent)?.type === 'set' ? `${node(c.parent).name}: ${c.name}` : c.name,
      g: 'Component',
      run: () => addInstance(c.id, center())
    }))
  ];
  const run = (i) => {
    m.close();
    i.run();
  },
    draw = () => {
      const s = q.value.trim().toLowerCase();
      items = all.filter((i) => !i.off && (!s || i.label.toLowerCase().includes(s))).sort((a, b) => (s
        ? a.label.toLowerCase().indexOf(s) - b.label.toLowerCase().indexOf(s)
        : 0)).slice(0, 40);
      at = Math.min(at, Math.max(0, items.length - 1));
      list.replaceChildren(...items.map((i, k) => h(
        `button.row${k === at ? '.on' : ''}`,
        { onclick: () => run(i) },
        i.label,
        h('small', null, i.g),
        i.key && h('kbd', null, keyLabel(i.key))
      )));
      $('.on', list)?.scrollIntoView({ block: 'nearest' });
      if (!items.length)
        list.append(h('p.hint', null, 'No match'));
    };
  q.oninput = () => {
    at = 0;
    draw();
  };
  q.onkeydown = (e) => {
    if (e.key === 'ArrowDown')
      at = Math.min(items.length - 1, at + 1);
    else if (e.key === 'ArrowUp')
      at = Math.max(0, at - 1);
    else if (e.key === 'Enter' && items[at]) {
      e.preventDefault();
      return run(items[at]);
    } else return;
    e.preventDefault();
    draw();
  };
  const m = modal(
    'Quick actions',
    h('div', null, h('div.frow', null, q), list)
  );
  draw();
}

export function shortcuts() {
  modal(
    'Keyboard shortcuts',
    h(
      'div.keys',
      null,
      ACTIONS.map(([g, l]) => h(
        'section',
        null,
        h('h3', null, g),
        l.filter((a) => a[1]).map((a) => h('div.k', null, h('span', null, a[0]), h('kbd', null, keyLabel(a[1]))))
      )),
      h(
        'section',
        null,
        h('h3', null, 'Canvas'),
        [
          ['Pan', 'Space + drag'],
          ['Zoom', 'Ctrl + scroll'],
          ['Select inside', 'Double-click'],
          ['Select deepest layer', 'Ctrl + click'],
          ['Duplicate while dragging', 'Alt + drag'],
          ['Measure distances', 'Alt + hover'],
          ['Keep proportions', 'Shift + drag'],
          ['Nudge', 'Arrows'],
          ['Nudge by 10', 'Shift + arrows'],
          ['Quick actions', 'Ctrl+K']
        ].map(([a, b]) => h(
          'div.k',
          null,
          h('span', null, a),
          h('kbd', null, keyLabel(b))
        ))
      )
    ),
    { wide: true }
  );
}

export function contextMenu(at) {
  const n = one(), O = (l) => actionItems('Object', l), under = [];
  let t = null;
  for (const e of document.elementsFromPoint(at.x, at.y)) {
    const g = e.closest?.('#world [data-id]');
    if (g && !under.includes(g.dataset.id))
      under.push(g.dataset.id);
  }
  void t;
  if (!E.sel.size)
    return menu(
      at,
      [
        ...actionItems('Edit', ['Paste', 'Select all', 'Find and replace…']),
        '-',
        ...actionItems('View', ['Zoom to fit', 'Rulers and guides', 'Show or hide panels'])
      ]
    );
  const STAT = ['Draft', 'Ready for review', 'Changes requested', 'Approved'],
    frame = n && n.parent === E.page && (FRAMEISH.has(n.type) || n.type === 'html');
  menu(
    at,
    [
      ...actionItems('Edit', ['Copy', 'Paste', 'Duplicate', 'Delete']),
      under.length > 1
      && {
        label: 'Select layer',
        sub: under.slice(0, 14).map((i) => ({ label: node(i)?.name, run: () => select(i) }))
      },
      {
        label: 'Copy as',
        sub: actionItems(
          'Edit',
          ['Copy as PNG', 'Copy as SVG', 'Copy as CSS', 'Copy link to selection', 'Copy style']
        )
      },
      ...actionItems('Edit', ['Paste style']),
      '-',
      ...O(['Group', 'Frame selection', 'Ungroup', 'Auto layout', 'Use as mask']),
      '-',
      n?.type === 'component' && O(['Create or add variant'])[0],
      n?.type === 'instance' && O(['Go to main component'])[0],
      n?.type === 'instance' && O(['Detach instance'])[0],
      n?.type === 'instance' && O(['Reset instance'])[0],
      !['component', 'instance', 'set'].includes(n?.type) && O(['Create component'])[0],
      '-',
      ...O(['Bring to front', 'Send to back', 'Show or hide', 'Lock or unlock', 'Rename']),
      frame && '-',
      frame
      && E.canEdit
      && {
        label: 'Review status',
        sub: STAT.map((s) => ({
          label: s,
          on: (n.status || 'Draft') === s,
          run: () => setAll('Status', { status: s === 'Draft' ? undefined : s })
        }))
      },
      n?.type === 'html' && { label: 'Edit HTML…', run: () => htmlDialog(n.id) }
    ]
  );
}
