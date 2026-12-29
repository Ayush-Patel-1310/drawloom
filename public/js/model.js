/* The document: a flat map of nodes, changed only through small patches. Undo, live sync and saving all use them.
 *
 * Node types: page, frame, component, set (variants), instance, group, bool, rect, ellipse, polygon, star, vector, text, html,
 * and non-visual ones: var (colour variable), tstyle (text style), decision, doc (settings).
 *
 * Instances hold only their differences from the component. Their children are not stored: they are read through the
 * instance as virtual nodes with ids like "inst;child", and edits to those land in inst.ov["child"]. */
import { applyPatch, mergePatch, mergeBefore, readKey, splitOverrides } from './patch.js';
import { I, mul, local, corners, boxOf } from './geom.js';

let seq = 0;
const rnd = Math.random().toString(36).slice(2, 7);
export const uid = () => `n${rnd}${Date.now().toString(36).slice(-5)}${(seq++).toString(36)}`;
export const CONTAINERS = new Set(['page', 'frame', 'component', 'set', 'instance', 'group', 'bool']);
export const FRAMEISH = new Set(['frame', 'component', 'set', 'instance']);
export const DROPPABLE = new Set(['frame', 'component']);
const NOT_INHERITED = ['main', 'parent', 'i', 'x', 'y', 'desc', 'status', 'flow', 'rot', 'lock', 'vis'];

const same = (a, b) => a === b
  || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

export class Doc {
  constructor(nodes) {
    for (const id in nodes) nodes[id].id = id;
    this.nodes = nodes;
    this.undos = [];
    this.redos = [];
    this.tx = null;
    this.tmp = null;
    this.onChange = () => { };
    this.onPatch = () => { };
    this.afterEdit = () => { };
    this.touch();
  }
  touch() {
    this.cache = new Map();
    this.index = null;
  }

  /* ----- reading ----- */
  get(id) {
    if (!id) return undefined;
    let n = this.cache.get(id);
    if (n) return n;
    const s = id.indexOf(';');
    if (s < 0) {
      n = this.nodes[id];
      if (!n) return undefined;
      if (n.type === 'instance') n = this.inherit(n, n.main);
    } else {
      const head = id.slice(0, s), rest = id.slice(s + 1), inst = this.nodes[head], base = this.get(rest);
      if (!inst || !base) return undefined;
      const ov = inst.ov?.[rest], p = base.parent;
      n = {
        ...(ov?.main && base.type === 'instance'
          ? {
            ...this.inherit({ type: 'instance', main: ov.main }, ov.main),
            x: base.x,
            y: base.y,
            i: base.i,
            name: base.name,
            sx: base.sx,
            sy: base.sy
          }
          : base),
        ...ov,
        ...inst.lay?.[rest],
        id
      };
      n.parent = !rest.includes(';') && this.nodes[p]?.type === 'component' ? head : `${head};${p}`;
    }
    if (this.tmp?.[id]) n = { ...n, ...this.tmp[id] };
    this.cache.set(id, n);
    return n;
  }
  inherit(n, mainId) {
    const m = this.nodes[mainId];
    if (!m) return { ...n, w: n.w ?? 100, h: n.h ?? 100, missing: true };
    const base = { ...m };
    for (const k of NOT_INHERITED) delete base[k];
    return { ...base, ...n, type: 'instance', w: n.w ?? m.w, h: n.h ?? m.h };
  }
  kids(id) {
    const n = this.get(id);
    if (!n) return [];
    if (n.type === 'instance')
      return this.nodes[n.main] && id.split(';').length < 12 ? this.kids(n.main).map((k) => `${id};${k}`) : [];
    const s = id.indexOf(';');
    if (s >= 0) return this.kids(id.slice(s + 1)).map((k) => `${id.slice(0, s)};${k}`);
    return this.stored(id);
  }
  stored(id) {
    if (!this.index) {
      this.index = new Map();
      for (const k in this.nodes) {
        const x = this.nodes[k];
        if (x.parent) {
          const l = this.index.get(x.parent);
          if (l)
            l.push(k);
          else this.index.set(x.parent, [k]);
        }
      }
      for (const l of this.index.values())
        l.sort((a, b) => (this.nodes[a].i || 0) - (this.nodes[b].i || 0) || (a < b ? -1 : 1));
    }
    return this.index.get(id) || [];
  }
  ofType(t) { return Object.values(this.nodes).filter((n) => n.type === t); }
  pages() { return this.ofType('page').sort((a, b) => a.i - b.i || (a.id < b.id ? -1 : 1)); }
  settings() { return this.nodes.doc || { modes: [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }] }; }
  isVirtual(id) { return id.includes(';'); }
  up(id) {
    const out = [];
    let n = this.get(id);
    while (n?.parent) {
      out.push(n.parent);
      n = this.get(n.parent);
      if (out.length > 200)
        break;
    }
    return out;
  }
  pageOf(id) {
    const u = [id, ...this.up(id)];
    return u[u.length - 1];
  }
  contains(a, b) { return a === b || this.up(b).includes(a); }
  walk(id, fn) { for (const k of this.kids(id)) if (fn(this.get(k), k) !== false) this.walk(k, fn); }
  world(id) {
    const n = this.get(id);
    return !n || n.type === 'page' ? I : mul(this.world(n.parent), local(n));
  }
  box(id) {
    const n = this.get(id);
    return boxOf(corners(this.world(id), n.w, n.h));
  }
  modeOf(id) {
    for (const k of [id, ...this.up(id)]) {
      const m = this.get(k)?.mode;
      if (m) return m;
    }
    return this.settings().modes[0].id;
  }
  shown(id) { return [id, ...this.up(id)].every((k) => this.get(k)?.vis !== false); }
  usesOf(mainId) {
    return Object.values(this.nodes).filter((n) => n.type === 'instance'
      && (n.main === mainId || Object.values(n.ov || {}).some((o) => o.main === mainId)));
  }
  // Would putting component `mainId` under `parentId` make a component contain itself?
  cyclic(mainId, parentId) {
    const seen = new Set(), hostIds = new Set([parentId, ...this.up(parentId)]);
    const visit = (m) => {
      if (hostIds.has(m)) return true;
      if (seen.has(m)) return false;
      seen.add(m);
      let bad = false;
      this.walk(m, (n) => {
        if (n.type === 'instance' && !this.isVirtual(n.id) && visit(n.main))
          bad = true;
        return !bad;
      });
      return bad;
    };
    return visit(mainId);
  }

  // The same question for whole layers: is any instance inside them one that can't go there?
  nests(ids, parentId) {
    return [...this.under(ids)].some((k) => {
      const n = this.nodes[k];
      return n?.type === 'instance'
        && [n.main, ...Object.values(n.ov || {}).map((o) => o.main)].some((m) => m && this.nodes[m] && this.cyclic(m, parentId));
    });
  }

  /* ----- writing (inside edit) ----- */
  // Groups several changes into one undo step. `merge` joins repeated small edits (dragging, nudging) into one step.
  edit(label, fn, { merge, hold } = {}) {
    if (this.tx) return fn();
    this.tx = { label, before: {}, patch: {} };
    let out;
    try {
      out = fn();
      const ids = new Set(Object.keys(this.tx.patch));
      for (const b of Object.values(this.tx.before))
        if (b?.parent) ids.add(b.parent); /* the parent a layer left also needs a new layout */
      this.afterEdit([...ids]);
    } catch (e) {
      const t = this.tx;
      this.tx = null;
      applyPatch(this.nodes, t.before);
      this.touch();
      this.onChange(Object.keys(t.patch));
      throw e;
    }
    const t = this.tx;
    this.tx = null;
    if (!Object.keys(t.patch).length) return out;
    const last = this.undos[this.undos.length - 1];
    if (merge && last?.merge === merge && (hold || Date.now() - last.time < 800)) {
      last.undo = mergeBefore(last.undo, t.before);
      mergePatch(last.redo, structuredClone(t.patch));
      last.time = Date.now();
    }
    else {
      this.undos.push({ label, undo: t.before, redo: structuredClone(t.patch), merge, time: Date.now() });
      if (this.undos.length > 300)
        this.undos.shift();
    }
    this.redos = [];
    this.onPatch(t.patch);
    this.onChange(Object.keys(t.patch));
    return out;
  }
  raw(patch) {
    const { before, patch: all } = this.tx;
    patch = { ...patch };
    for (const id in patch) {
      patch[id] = splitOverrides(this.nodes[id], patch[id]);
      const cur = this.nodes[id], p = patch[id];
      if (p === null) {
        if (!cur) continue;
        before[id] = before[id] === undefined
          ? cur
          : before[id] === null ? null : { ...cur, ...undoneProps(cur, before[id]) };
      } else if (!cur) { if (before[id] === undefined) before[id] = null; } else if (before[id] !== null) {
        const b = (before[id] ||= {});
        for (const k in p)
          if (!(k in b) && !(k.startsWith('ov/') && 'ov' in b)) b[k] = readKey(cur, k);
      }
    }
    applyPatch(this.nodes, patch);
    mergePatch(all, patch);
    this.touch();
  }
  set(id, patch) {
    const n = this.get(id);
    if (!n) return;
    const p = {};
    for (const k in patch) {
      const v = patch[k] === undefined ? null : patch[k];
      if (!same(v, n[k] === undefined ? null : n[k]))
        p[k] = v;
    }
    if (!Object.keys(p).length) return;
    const s = id.indexOf(';');
    if (s < 0) return this.raw({ [id]: p });
    const o = {};
    for (const k in p)
      o[`ov/${id.slice(s + 1)}/${k}`] = p[k] === null ? { vis: true, op: 1 }[k] ?? { $null: 1 } : p[k];
    this.raw({ [id.slice(0, s)]: o });
  }
  add(node, parent, index) {
    const id = node.id || uid(), sib = this.kids(parent).filter((k) => k !== id);
    const at = index === undefined ? sib.length : Math.max(0, Math.min(sib.length, index));
    this.raw({ [id]: { ...node, id: undefined, parent, i: this.between(sib, at) } });
    return id;
  }
  between(sib, at) {
    const a = sib[at - 1] && this.nodes[sib[at - 1]].i, b = sib[at] && this.nodes[sib[at]].i;
    if (a === undefined && b === undefined) return 1;
    if (a === undefined) return b - 1;
    if (b === undefined)
      return a + 1;
    const mid = (a + b) / 2;
    if (mid > a && mid < b && b - a > 1e-9) return mid;
    const p = {};
    sib.forEach((k, j) => (p[k] = { i: (j + 1) * 2 }));
    this.raw(p);
    return at * 2 + 1;
  }
  move(id, parent, index) {
    const sib = this.kids(parent).filter((k) => k !== id);
    this.raw({
      [id]: {
        parent,
        i: this.between(sib, index === undefined ? sib.length : Math.max(0, Math.min(sib.length, index)))
      }
    });
  }
  under(ids) {
    const out = new Set();
    const go = (k) => {
      out.add(k);
      this.stored(k).forEach(go);
    };
    ids.forEach(go);
    return out;
  }
  // Turns one instance into ordinary layers, keeping its id
  detach(id) {
    const out = {}, n = this.nodes[id], top = solidify(this, id, out), add = {};
    for (const k in out) {
      const { id: _, ...rest } = out[k];
      if (rest.parent === top) rest.parent = id;
      add[k === top
        ? id
        : k] = rest;
    }
    const me = add[id];
    me.parent = n.parent;
    me.i = n.i;
    for (const k in n)
      if (k !== 'id' && !(k in me)) me[k] = null;
    this.raw(add);
    return id;
  }
  // Before components go away, instances elsewhere become ordinary layers so nobody's work disappears
  release(ids) {
    const gone = this.under(ids), mains = new Set([...gone].filter((k) => this.nodes[k]?.type === 'component'));
    let c = 0;
    if (!mains.size)
      return 0;
    for (const n of Object.values(this.nodes))
      if (n.type === 'instance'
        && !gone.has(n.id)
        && !mains.has(n.main)
        && Object.values(n.ov || {}).some((o) => mains.has(o.main)))
        this.raw({
          [n.id]: {
            ov: Object.fromEntries(Object.entries(n.ov).map(([k, o]) => {
              if (!mains.has(o.main))
                return [k, o];
              const { main, ...rest } = o;
              return [
                k,
                rest
              ];
            }))
          }
        });
    for (let u; c < 5000
      && (u = Object.values(this.nodes).find((n) => n.type === 'instance' && !gone.has(n.id) && mains.has(n.main))); c++)
      this.detach(u.id);
    return c;
  }
  remove(ids) {
    const l = [].concat(ids);
    l.filter((i) => this.isVirtual(i)).forEach((i) => this.set(i, { vis: false })); // layers inside an instance can only be hidden
    const real = l.filter((i) => this.nodes[i]), freed = this.release(real);
    this.raw(Object.fromEntries([...this.under(real)].map((k) => [
      k,
      null
    ])));
    return freed;
  }

  /* ----- history and remote edits ----- */
  jump(from, to, key, back) {
    const e = from.pop();
    if (!e) return null;
    const ids = Object.keys(e[key]);
    applyPatch(this.nodes, e[key]);
    this.touch();
    to.push(e);
    if (back)
      e.merge = null;
    this.onPatch(structuredClone(e[key]));
    this.onChange(ids);
    return e.label;
  }
  // Ends the current undo step, so the next edit starts a new one
  seal() {
    const last = this.undos.at(-1);
    if (last) last.merge = null;
  }
  undo() { return this.jump(this.undos, this.redos, 'undo', true); }
  redo() { return this.jump(this.redos, this.undos, 'redo', true); }
  remote(patch) {
    this.put(Object.fromEntries(Object.keys(patch).map((k) =>
      [k, applyPatch({ [k]: this.nodes[k] }, { [k]: patch[k] })[k] || null])));
  }
  // Takes over whole nodes ({ id: node or null }) as the server has them. Not an edit, so nothing to undo or send.
  put(nodes) {
    const ids = Object.keys(nodes).filter((k) => !same(this.nodes[k] || null, nodes[k]));
    if (!ids.length) return;
    for (const k of ids) if (nodes[k]) this.nodes[k] = nodes[k]; else delete this.nodes[k];
    this.touch();
    this.onChange(ids, true);
  }
}

const undoneProps = (cur, b) => {
  const o = {};
  for (const k in b) if (b[k] !== null) o[k] = b[k];
  for (const k in b)
    if (b[k] === null) o[k] = null;
  return o;
};

/* Copies a subtree into plain data and back, giving every node a new id. Used by copy/paste, duplicate and templates. */
export function pack(doc, ids) {
  const nodes = {};
  const go = (id) => {
    nodes[id] = structuredClone(doc.nodes[id]);
    doc.kids(id).forEach((k) => doc.nodes[k] && go(k));
  };
  const roots = ids.map((id) => {
    if (!doc.isVirtual(id)) {
      if (doc.nodes[id].type === 'instance')
        nodes[id] = structuredClone(doc.nodes[id]);
      else go(id);
      return id;
    }
    return solidify(doc, id, nodes); // copying out of an instance makes real layers
  });
  return { roots, nodes };
}

// Turns an instance (or part of one) into ordinary layers. Nested instances stay linked, with their overrides kept.
export function solidify(doc, id, out, top = true) {
  const n = structuredClone(doc.get(id)), nid = uid();
  if (n.type === 'instance' && !top) {
    // keep nested instances linked: collect overrides that reach into it
    const s = id.indexOf(';'),
      rest = id.slice(s + 1),
      host = doc.nodes[id.slice(0, s)],
      base = doc.nodes[rest.split(';').pop()],
      keep = { ...base, ...host?.ov?.[rest], x: n.x, y: n.y, w: n.w, h: n.h };
    const ov = { ...base?.ov };
    for (const k in host?.ov || {})
      if (k.startsWith(`${rest};`)) ov[k.slice(rest.length + 1)] = { ...ov[k.slice(rest.length + 1)], ...host.ov[k] };
    out[nid] = structuredClone({ ...keep, id: nid, ov });
    return nid;
  }
  const kids = doc.kids(id);
  for (const k of ['main', 'ov', 'lay', 'missing']) delete n[k];
  if (n.type === 'instance') n.type = 'frame';
  out[nid] = { ...n, id: nid };
  kids.forEach((k, i) => {
    const c = solidify(doc, k, out, false);
    out[c].parent = nid;
    out[c].i = i + 1;
  });
  return nid;
}

export function unpack(doc, data, parent, index, tweak) {
  const map = {};
  // Components used by the copied layers but missing here come along, keeping their ids so later pastes reuse them
  for (const id of Object.keys(data.comps?.nodes || {})) if (!doc.nodes[id]) {
    const n = structuredClone(data.comps.nodes[id]);
    if (data.comps.roots.includes(id)) {
      let pg = doc.pages().find((p) => p.imported)?.id;
      if (!pg) {
        pg = uid();
        doc.raw({
          [pg]: {
            type: 'page',
            name: 'Imported components',
            imported: true,
            i: (doc.pages().at(-1)?.i || 0) + 1
          }
        });
      }
      n.parent = pg;
    }
    doc.raw({ [id]: n });
  }
  for (const id in data.nodes) map[id] = uid();
  const relink = (n) => {
    const c = structuredClone(n);
    if (c.main && map[c.main]) c.main = map[c.main];
    if (c.ov)
      c.ov = Object.fromEntries(Object.entries(c.ov).map(([k, v]) => [
        k.split(';').map((x) => map[x] || x).join(';'),
        v
      ]));
    if (c.lay) delete c.lay;
    if (c.proto) c.proto = c.proto.map((a) => (a.to && map[a.to] ? { ...a, to: map[a.to] } : a));
    return c;
  };
  const place = (id, par, idx, root) => {
    const n = relink(data.nodes[id]);
    n.id = map[id];
    delete n.parent;
    delete n.i;
    if (root) tweak?.(n);
    doc.add(n, par, idx);
    Object.values(data.nodes).filter((k) => k.parent === id).sort((a, b) => a.i - b.i).forEach((k) => place(k.id, map[id]));
    return map[id];
  };
  return data.roots.map((id, j) => place(id, parent, index === undefined ? undefined : index + j, true));
}
