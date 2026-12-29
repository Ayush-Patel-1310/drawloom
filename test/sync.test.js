import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc } from '../public/js/model.js';
import { applyPatch, mergePatch, rebuild, repair } from '../public/js/patch.js';

const page = { p: { id: 'p', type: 'page', name: 'Page', i: 1 } };
const rect = (o = {}) => ({ type: 'rect', x: 0, y: 0, w: 10, h: 10, ...o });

test('a delete and an undo sent together replace the whole layer', () => {
  const server = { ...page, r: { id: 'r', parent: 'p', op: 0.5, ...rect() } };
  const out = {};
  mergePatch(out, { r: { op: null } });
  mergePatch(out, { r: null });
  mergePatch(out, { r: { parent: 'p', ...rect() } });
  applyPatch(server, JSON.parse(JSON.stringify(out)));
  assert.equal(server.r.op, undefined);
  assert.equal('$new' in server.r, false);
});

test('undo in an instance leaves a colleague’s override alone', () => {
  const d = new Doc(structuredClone(page));
  const [title, price, inst] = d.edit('make', () => {
    const c = d.add({ type: 'component', name: 'Card', ...rect(), type: 'component' }, 'p');
    return [
      d.add(rect({ name: 'T' }), c),
      d.add(rect({ name: 'P' }), c),
      d.add({ type: 'instance', main: c, x: 50, y: 0 }, 'p')
    ];
  });
  d.edit('mine', () => d.set(`${inst};${title}`, { name: 'Mine' }));
  d.remote({ [inst]: { [`ov/${price}/name`]: 'Theirs' } });
  d.undo();
  assert.equal(d.get(`${inst};${title}`).name, 'T');
  assert.equal(d.get(`${inst};${price}`).name, 'Theirs');
  d.redo();
  assert.deepEqual(d.nodes[inst].ov, { [title]: { name: 'Mine' }, [price]: { name: 'Theirs' } });
});

test('locking or hiding a main component leaves its instances alone', () => {
  const d = new Doc(structuredClone(page));
  const [c, i] = d.edit('make', () => {
    const m = d.add({ ...rect(), type: 'component' }, 'p');
    return [m, d.add({ type: 'instance', main: m, x: 0, y: 0 }, 'p')];
  });
  d.edit('lock', () => d.set(c, { lock: true, vis: false }));
  assert.equal(d.get(i).lock, undefined);
  assert.equal(d.get(i).vis, undefined);
});

test('an instance inside a group is found before it goes into its own component', () => {
  const d = new Doc(structuredClone(page));
  const [c, g] = d.edit('make', () => {
    const m = d.add({ ...rect(), type: 'component' }, 'p'), w = d.add({ ...rect(), type: 'group' }, 'p');
    d.add({ type: 'instance', main: m, x: 0, y: 0 }, w);
    return [m, w];
  });
  assert.equal(d.nests([g], c), true);
  assert.equal(d.nests([g], 'p'), false);
});

test('repair undoes a parent loop and keeps the last page', () => {
  const nodes = {
    ...page,
    a: { id: 'a', type: 'frame', parent: 'p', i: 1 },
    b: { id: 'b', type: 'frame', parent: 'a', i: 1 }
  };
  const loop = { a: { parent: 'b', i: 1 } }, next = applyPatch({ ...nodes }, loop);
  assert.deepEqual(repair(next, loop, { a: nodes.a }), { a: { parent: 'p', i: 1 } });
  const gone = { p: null }, bare = applyPatch({ ...nodes }, gone);
  applyPatch(bare, repair(bare, gone, { p: nodes.p }));
  assert.equal(bare.p.type, 'page');
  assert.equal(repair({ ...nodes }, { a: { x: 1 } }, {}), null);
});

/* Three people edit the same few layers at random over slow connections. The rules are those of sync.js:
 * one save at a time, and an edit counts as unseen until it comes back on the live stream. */
test('everyone ends up with the same document as the server', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 150; round++) {
    const base = {
      ...page,
      m: { id: 'm', type: 'component', parent: 'p', i: 1, ...rect(), type: 'component' },
      k: { id: 'k', parent: 'm', i: 1, ...rect() },
      l: { id: 'l', parent: 'm', i: 2, ...rect() },
      n: { id: 'n', type: 'instance', main: 'm', parent: 'p', i: 2, x: 0, y: 0 },
      r: { id: 'r', parent: 'p', i: 3, op: 0.5, ...rect() }
    };
    const server = structuredClone(base);
    const all = [0, 1, 2].map((id) => {
      const c = {
        id,
        doc: new Doc(structuredClone(base)),
        seen: structuredClone(base),
        out: {},
        unseen: [],
        flying: null,
        inbox: []
      };
      c.doc.onPatch = (p) => mergePatch(c.out, structuredClone(p));
      return c;
    });
    const send = (c) => {
      if (c.flying || !Object.keys(c.out).length) return;
      c.flying = { patch: c.out };
      c.unseen.push(c.flying);
      c.out = {};
    };
    const arrive = (c) => { // at the server, which tells everyone; the reply to the sender is handled separately
      if (!c.flying || c.flying.sent) return;
      c.flying.sent = true;
      applyPatch(server, structuredClone(c.flying.patch));
      for (const x of all) x.inbox.push({ from: c.id, ref: c.flying, patch: structuredClone(c.flying.patch) });
    };
    const read = (c) => {
      const o = c.inbox.shift();
      if (!o) return;
      applyPatch(c.seen, o.patch);
      if (o.from === c.id) c.unseen = c.unseen.filter((u) => u !== o.ref);
      c.doc.put(rebuild(c.seen, Object.keys(o.patch), [...c.unseen.map((u) => u.patch), c.out]));
    };
    const act = (c) => {
      const d = c.doc, ids = ['r', 'n', 'n;k', 'n;l'], id = ids[rnd(4)];
      const what = rnd(7);
      if (what === 0) d.undo();
      else if (what === 1) d.redo();
      else if (what === 2) d.edit('del', () => d.remove('r'));
      else if (what === 3) d.edit('reset', () => d.nodes.n && d.raw({ n: { ov: null } }));
      else if (what === 4) d.edit('op', () => d.set(id, { op: undefined }));
      else d.edit('x', () => d.set(id, { [['x', 'y', 'name'][rnd(3)]]: rnd(1000) }));
    };
    const step = (c, k) => {
      if (k === 0) send(c);
      else if (k === 1) arrive(c);
      else if (k === 2) read(c);
      else if (k === 3 && c.flying?.sent) c.flying = null;
    };
    for (let t = 0; t < 120; t++) {
      const c = all[rnd(3)];
      if (rnd(3) === 0) act(c); else step(c, rnd(4));
    }
    for (let t = 0; t < 40; t++) for (const c of all) for (const k of [0, 1, 2, 3, 2, 2]) step(c, k);
    const plain = (x) => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(x).sort().map(([k, v]) =>
      [k, Object.fromEntries(Object.entries(v).sort())]))));
    for (const c of all) assert.deepEqual(plain(c.doc.nodes), plain(server), `round ${round}, person ${c.id}`);
  }
});
