/* The one rule for changing a document, used by the browser and the server alike.
 * A patch is { nodeId: null | { prop: value } }. null deletes the node; a null value deletes the property.
 * A patch for an unknown node is ignored unless it carries a `type`, so late edits can't revive deleted layers.
 *
 * `$new: true` replaces the node instead of changing it.
 * `ov/<child>/<prop>` changes one override of an instance, so two people can edit the same instance at once.
 * An override may itself be null ("clear what the component has"), which is written as { $null: 1 }. */
const BAD = new Set(['__proto__', 'constructor', 'prototype']);
const isOv = (k) => k.startsWith('ov/');

const splitOv = (k) => {
  const at = k.lastIndexOf('/');
  return [k.slice(3, at), k.slice(at + 1)];
};

export function applyPatch(nodes, patch) {
  for (const id of Object.keys(patch)) {
    if (BAD.has(id)) continue;
    const p = patch[id];
    if (p === null) {
      delete nodes[id];
      continue;
    }
    if (typeof p !== 'object' || Array.isArray(p)) continue;
    const cur = p.$new ? null : nodes[id];
    if (!cur && !p.type) continue;
    const next = cur ? { ...cur } : { id };
    for (const k of Object.keys(p)) {
      if (BAD.has(k) || k === 'id' || k === '$new' || isOv(k)) continue;
      if (p[k] === null) delete next[k]; else next[k] = p[k];
    }
    for (const k of Object.keys(p)) if (isOv(k)) setOv(next, k, p[k]);
    nodes[id] = next;
  }
  return nodes;
}

function setOv(n, k, v) {
  const [child, prop] = splitOv(k);
  if (!child || !prop || BAD.has(child) || BAD.has(prop)) return;
  const ov = { ...n.ov }, o = { ...ov[child] };
  if (v === null) delete o[prop]; else o[prop] = v?.$null ? null : v;
  if (Object.keys(o).length) ov[child] = o; else delete ov[child];
  if (Object.keys(ov).length) n.ov = ov; else delete n.ov;
}

// Reads the current value of a patch key, in the form a patch would use to set it back
export function readKey(n, k) {
  if (!isOv(k)) return n[k] === undefined ? null : n[k];
  const [child, prop] = splitOv(k), o = n.ov?.[child];
  if (!o || !(prop in o)) return null;
  return o[prop] === null ? { $null: 1 } : o[prop];
}

// Turns a whole new `ov` value into only the overrides that differ
export function splitOverrides(cur, patch) {
  if (!cur || !patch?.ov) return patch;
  const { ov, ...out } = patch, old = cur.ov || {};
  for (const child of new Set([...Object.keys(old), ...Object.keys(ov)])) {
    const a = old[child] || {}, b = ov[child] || {};
    for (const prop of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (prop in a && prop in b && JSON.stringify(a[prop]) === JSON.stringify(b[prop])) continue;
      out[`ov/${child}/${prop}`] = !(prop in b) || b[prop] === undefined
        ? null
        : b[prop] === null ? { $null: 1 } : b[prop];
    }
  }
  return out;
}

const dropOv = (o) => {
  for (const k of Object.keys(o)) if (isOv(k)) delete o[k];
};

export function mergePatch(into, patch) {
  for (const id of Object.keys(patch)) {
    const p = patch[id];
    if (p === null) into[id] = null;
    else if (into[id] === null) {
      if (p.type) into[id] = { ...p, $new: true }; // anything else would be a late edit to a deleted layer
    }
    else if (!into[id] || p.$new) into[id] = { ...p };
    else {
      if ('ov' in p) dropOv(into[id]);
      Object.assign(into[id], p);
    }
  }
  return into;
}

// Older "before" values win, because they describe the state before the whole merged step
export function mergeBefore(old, next) {
  const out = { ...old };
  for (const id in next) {
    if (!(id in out)) out[id] = next[id];
    else if (out[id] && next[id]) {
      const n = { ...next[id] };
      if ('ov' in out[id]) dropOv(n);
      out[id] = { ...n, ...out[id] };
    }
  }
  return out;
}

/* What the nodes `ids` look like here: the server's copy with our own unconfirmed edits (`mine`, oldest first) on top.
 * Working from the server's copy each time means everyone ends up with the same document, whatever the timing. */
export function rebuild(server, ids, mine) {
  const r = {};
  for (const id of ids) {
    const one = server[id] ? { [id]: server[id] } : {};
    for (const m of mine) if (id in m) applyPatch(one, { [id]: m[id] });
    r[id] = one[id] || null;
  }
  return r;
}

const pageLess = (nodes) => !Object.values(nodes).some((n) => n.type === 'page');

export function hasLoop(nodes, id) {
  const seen = new Set();
  for (let k = id; k && nodes[k]; k = nodes[k].parent) {
    if (seen.has(k)) return true;
    seen.add(k);
  }
  return false;
}

/* Two valid edits can add up to a broken document. Given the nodes as they were for the ids in `patch`,
 * returns the patch that repairs it, or null when nothing is wrong. */
export function repair(nodes, patch, was) {
  const fix = {}, test = { ...nodes };
  for (const id of Object.keys(patch)) {
    if (!patch[id] || !('parent' in patch[id]) || !hasLoop(test, id)) continue;
    fix[id] = was[id] ? { parent: was[id].parent ?? null, i: was[id].i ?? null } : null;
    applyPatch(test, { [id]: fix[id] });
  }
  if (pageLess(test)) {
    const pg = Object.keys(patch).find((k) => was[k]?.type === 'page');
    if (pg) fix[pg] = { ...was[pg], $new: true };
  }
  return Object.keys(fix).length ? fix : null;
}

export const ensurePage = (nodes) => {
  if (pageLess(nodes)) nodes.page1 = { id: 'page1', type: 'page', name: 'Page 1', i: 1 };
  return nodes;
};
