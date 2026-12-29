import test from 'node:test';
import assert from 'node:assert/strict';
import { Doc, pack, unpack } from '../public/js/model.js';
import { relayout, resize, setMeasure } from '../public/js/layout.js';
import { renderNode } from '../public/js/render.js';
import { parsePath, vecPath, vecBox } from '../public/js/geom.js';

setMeasure((t, n) => t.length * n.fs * 0.5);

const make = (nodes = {}) => {
  const d = new Doc({ p: { id: 'p', type: 'page', name: 'Page', i: 1 }, ...nodes });
  d.afterEdit = (ids) => relayout(d, ids);
  return d;
};

const rect = (o = {}) => ({ type: 'rect', name: 'R', x: 0, y: 0, w: 50, h: 20, fills: [{ c: '#ff0000' }], ...o });

const text = (t, o = {}) => ({
  type: 'text',
  name: 'T',
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  text: t,
  fs: 10,
  tsize: 'auto',
  fills: [{ c: '#000000' }],
  ...o
});

const ctx = (doc) => ({ doc, asset: () => '' });

test('undo and redo restore create, change and delete', () => {
  const d = make();
  const id = d.edit('add', () => d.add(rect(), 'p'));
  d.edit('move', () => d.set(id, { x: 30 }));
  d.edit('del', () => d.remove(id));
  assert.equal(d.get(id), undefined);
  d.undo();
  assert.equal(d.get(id).x, 30);
  d.undo();
  assert.equal(d.get(id).x, 0);
  d.undo();
  assert.equal(d.get(id), undefined);
  d.redo();
  d.redo();
  assert.equal(d.get(id).x, 30);
});

test('a failed edit leaves the document unchanged', () => {
  const d = make();
  const id = d.edit('add', () => d.add(rect(), 'p'));
  assert.throws(() => d.edit('x', () => {
    d.set(id, { x: 9 });
    throw new Error('no');
  }));
  assert.equal(d.get(id).x, 0);
  assert.equal(d.undos.length, 1);
});

test('merged edits undo in one step', () => {
  const d = make();
  const id = d.edit('add', () => d.add(rect(), 'p'));
  for (let x = 1; x < 6; x++) d.edit('nudge', () => d.set(id, { x }), { merge: 'n' });
  assert.equal(d.undos.length, 2);
  d.undo();
  assert.equal(d.get(id).x, 0);
});

test('auto layout: gap, padding, hug and fill', () => {
  const d = make();
  let f, a, b;
  d.edit('x', () => {
    f = d.add(
      {
        type: 'frame',
        x: 0,
        y: 0,
        w: 300,
        h: 100,
        al: { dir: 'h', gap: 10, pl: 20, pr: 20, pt: 5, pb: 5 },
        sx: 'hug',
        sy: 'hug'
      },
      'p'
    );
    a = d.add(rect(), f);
    b = d.add(rect({ h: 40 }), f);
  });
  assert.deepEqual([d.get(f).w, d.get(f).h, d.get(a).x, d.get(b).x], [150, 50, 20, 80]);
  d.edit('x', () => {
    d.set(f, { sx: 'fixed', w: 340 });
    d.set(b, { sx: 'fill' });
  });
  assert.equal(d.get(b).w, 240);
  d.edit('x', () => d.set(b, { vis: false }));
  assert.equal(d.get(f).h, 30);
});

test('auto layout: wrap, space between and nested text growth', () => {
  const d = make();
  let f, ks, o, t;
  d.edit('x', () => {
    f = d.add(
      { type: 'frame', x: 0, y: 0, w: 120, h: 10, al: { dir: 'h', gap: 10, wrap: true }, sx: 'fixed', sy: 'hug' },
      'p'
    );
    ks = [0, 1, 2].map(() => d.add(rect(), f));
  });
  assert.deepEqual([d.get(ks[2]).x, d.get(ks[2]).y, d.get(f).h], [0, 30, 50]);
  d.edit('x', () => d.set(f, { al: { dir: 'h', gap: 'auto' }, w: 250 }));
  assert.deepEqual(ks.map((k) => d.get(k).x), [0, 100, 200]);
  d.edit('x', () => {
    o = d.add(
      { type: 'frame', x: 0, y: 0, w: 1, h: 1, al: { dir: 'v', gap: 0, pl: 5, pr: 5 }, sx: 'hug', sy: 'hug' },
      'p'
    );
    t = d.add(text('hello'), o);
  });
  assert.equal(d.get(o).w, 35);
  d.edit('x', () => d.set(t, { text: 'hello there' }));
  assert.equal(d.get(o).w, 65);
});

test('constraints follow the frame', () => {
  const d = make();
  let f, a, b, c;
  d.edit('x', () => {
    f = d.add({ type: 'frame', x: 0, y: 0, w: 200, h: 100 }, 'p');
    a = d.add(rect({
      x: 140,
      cx: 'max'
    }), f);
    b = d.add(rect({
      x: 10,
      w: 180,
      cx: 'stretch'
    }), f);
    c = d.add(rect({
      y: 40,
      cy: 'center'
    }), f);
  });
  d.edit('x', () => resize(d, f, { w: 300, h: 200 }));
  assert.equal(d.get(a).x, 240);
  assert.equal(d.get(b).w, 280);
  assert.equal(d.get(c).y, 90);
});

test('groups hug children without moving them on the page', () => {
  const d = make();
  let g, a;
  d.edit('x', () => {
    g = d.add({ type: 'group', x: 10, y: 10, w: 50, h: 20 }, 'p');
    a = d.add(rect(), g);
  });
  d.edit('x', () => d.set(a, { x: 15, y: 5 }));
  assert.deepEqual([d.get(g).x, d.get(g).y, d.get(a).x], [25, 15, 0]);
  assert.equal(d.box(a).x, 25);
});

function button(d) {
  const o = {};
  d.edit('x', () => {
    o.c = d.add(
      {
        type: 'component',
        name: 'Button',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        al: { dir: 'h', gap: 0, pl: 10, pr: 10, pt: 5, pb: 5 },
        sx: 'hug',
        sy: 'hug',
        fills: [{ c: '#111111' }]
      },
      'p'
    );
    o.t = d.add(text('Go'), o.c);
    o.i = d.add(
      { type: 'instance', name: 'Button', main: o.c, x: 100, y: 0 },
      'p'
    );
  });
  return o;
}

test('instances follow the component, keep overrides and resize to them', () => {
  const d = make(), o = button(d), it = `${o.i};${o.t}`;
  assert.equal(d.get(o.i).w, 30);
  d.edit('x', () => d.set(it, { text: 'Continue' }));
  assert.equal(d.get(o.i).w, 60);
  assert.equal(d.get(o.c).w, 30);
  d.edit('x', () => {
    d.set(o.c, { fills: [{ c: '#222222' }] });
    d.set(o.t, { fs: 20, text: 'Stop' });
  });
  assert.equal(d.get(o.i).fills[0].c, '#222222');
  assert.equal(d.get(it).text, 'Continue');
  assert.equal(d.get(it).fs, 20);
  assert.equal(d.get(o.i).w, 100);
});

test('nested instances resolve and render', () => {
  const d = make(), o = button(d);
  let card, ni, ci;
  d.edit('x', () => {
    card = d.add({ type: 'component', name: 'Card', x: 0, y: 100, w: 200, h: 100 }, 'p');
    ni = d.add(
      { type: 'instance', main: o.c, x: 10, y: 10 },
      card
    );
    ci = d.add(
      { type: 'instance', main: card, x: 300, y: 0 },
      'p'
    );
  });
  const deep = `${ci};${ni};${o.t}`;
  assert.equal(d.get(deep).text, 'Go');
  assert.equal(d.get(deep).parent, `${ci};${ni}`);
  d.edit('x', () => d.set(deep, { text: 'Deep' }));
  assert.equal(d.get(`${ni};${o.t}`).text, 'Go');
  assert.match(renderNode(ctx(d), ci, 'light'), /Deep/);
  assert.equal(d.cyclic(card, card), true);
  assert.equal(d.cyclic(card, o.c), true);
  assert.equal(d.cyclic(o.c, card), false);
});

test('a resized instance applies constraints, and still follows the component', () => {
  const d = make();
  let c, a, i;
  d.edit('x', () => {
    c = d.add({ type: 'component', x: 0, y: 0, w: 200, h: 100 }, 'p');
    a = d.add(rect({
      x: 140,
      cx: 'max'
    }), c);
    i = d.add({
      type: 'instance',
      main: c,
      x: 300,
      y: 0
    }, 'p');
  });
  d.edit('x', () => resize(d, i, { w: 300 }));
  assert.equal(d.get(`${i};${a}`).x, 240);
  d.edit('x', () => d.set(a, { x: 130 }));
  assert.equal(d.get(`${i};${a}`).x, 230);
});

test('variables resolve by mode', () => {
  const d = make({ v: { id: 'v', type: 'var', name: 'bg', values: { light: '#ffffff', dark: '#101010' } } });
  let f;
  d.edit('x', () => (f = d.add(
    { type: 'frame', x: 0, y: 0, w: 10, h: 10, fills: [{ var: 'v' }] },
    'p'
  )));
  assert.match(renderNode(ctx(d), f, 'light'), /#ffffff/);
  d.edit('x', () => d.set(f, { mode: 'dark' }));
  assert.match(renderNode(ctx(d), f, 'light'), /#101010/);
});

test('copying a whole component pastes working instances and new ids', () => {
  const d = make(), o = button(d), data = pack(d, [o.c, o.i]);
  let r;
  d.edit('x', () => (r = unpack(d, data, 'p')));
  assert.equal(d.nodes[r[1]].main, r[0]);
  assert.notEqual(r[0], o.c);
  assert.equal(d.kids(r[1]).length, 1);
});

test('copying a layer out of an instance makes a real layer', () => {
  const d = make(), o = button(d);
  d.edit('x', () => d.set(`${o.i};${o.t}`, { text: 'Hey' }));
  const data = pack(d, [`${o.i};${o.t}`]);
  let r;
  d.edit('x', () => (r = unpack(d, data, 'p')));
  assert.equal(d.nodes[r[0]].text, 'Hey');
});

test('SVG paths: arcs, relative commands and packed flags', () => {
  const b = vecBox(parsePath('M10 0a10 10 0 1 1-.01 0z'));
  assert.ok(
    Math.abs(b.w - 20) < 0.3 && Math.abs(b.h - 20) < 0.3
  );
  assert.equal(vecPath(parsePath('m1 1h4v4h-4z')), 'M1 1L5 1L5 5L1 5L1 1Z');
  assert.equal(parsePath('M0 0a1 1 0 012 0').length, 1);
  assert.equal(parsePath('garbage 1 2').length, 0);
});

test('rendered markup escapes names, text and colours', () => {
  const d = make();
  let t;
  d.edit('x', () => (t = d.add(
    text('<img src=x onerror=alert(1)>', { ff: '"><script>', fills: [{ c: '"/><script>' }] }),
    'p'
  )));
  const s = renderNode(ctx(d), t, 'light');
  assert.ok(!/<script|<img/.test(s));
});

/* Found by random testing in the browser */
test('deleting a component keeps its instances as ordinary layers, and undo is exact', () => {
  const d = make(), o = button(d);
  d.edit('x', () => d.set(`${o.i};${o.t}`, { text: 'Kept' }));
  const before = structuredClone(d.nodes);
  d.edit('Delete', () => d.remove(o.c));
  assert.equal(d.nodes[o.i].type, 'frame');
  assert.equal(d.nodes[o.i].main, undefined);
  assert.equal(d.get(d.kids(o.i)[0]).text, 'Kept');
  d.undo();
  assert.deepEqual(d.nodes, before);
  d.redo();
  assert.equal(d.nodes[o.i].type, 'frame');
});

test('deleting a frame or set that holds a component also frees instances elsewhere', () => {
  const d = make(), o = button(d);
  let f;
  d.edit('x', () => {
    f = d.add(
      { type: 'frame', x: 0, y: 0, w: 500, h: 500 },
      'p'
    );
    d.move(o.c, f);
  });
  d.edit('x', () => d.remove(f));
  assert.equal(d.nodes[o.i].type, 'frame');
  assert.equal(d.kids(o.i).length, 1);
});

test('removing or moving a layer lays out the parent it left', () => {
  const d = make();
  let f, a, b;
  d.edit('x', () => {
    f = d.add(
      {
        type: 'frame',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        sx: 'hug',
        sy: 'hug',
        al: { dir: 'h', gap: 10, pt: 0, pr: 0, pb: 0, pl: 0, align: 'min', just: 'min' }
      },
      'p'
    );
    a = d.add(rect({
      w: 50,
      h: 20
    }), f);
    b = d.add(rect({
      w: 50,
      h: 20
    }), f);
  });
  assert.equal(d.get(f).w, 110);
  d.edit('x', () => d.move(b, 'p'));
  assert.equal(d.get(f).w, 50);
  d.edit('x', () => d.move(b, f));
  d.edit('x', () => d.remove(a));
  assert.equal(d.get(f).w, 50);
  assert.equal(d.get(b).x, 0);
});

test('a frame that hugs its width settles before its text wraps', () => {
  const d = make();
  let f, t;
  d.edit('x', () => {
    f = d.add(
      {
        type: 'frame',
        x: 0,
        y: 0,
        w: 40,
        h: 10,
        sx: 'hug',
        sy: 'hug',
        al: { dir: 'v', gap: 0, pt: 0, pr: 0, pb: 0, pl: 0, align: 'min', just: 'min' }
      },
      'p'
    );
    d.add(rect({
      w: 400,
      h: 20
    }), f);
    t = d.add(
      text('a few words that wrap', { w: 40, tsize: 'height', sx: 'fill' }),
      f
    );
  });
  const h = d.get(f).h;
  assert.equal(d.get(t).w, 400);
  d.edit('again', () => relayout(d, Object.keys(d.nodes)));
  assert.equal(d.get(f).h, h);
});
