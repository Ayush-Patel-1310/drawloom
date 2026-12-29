/* Starter files. Everything here is made-up sample content for a fictional product. */
import { uid } from './model.js';
const S = (c, o) => [{ t: 'solid', c, ...(o !== undefined ? { o } : {}) }];

function maker() {
  const nodes = {};
  let i = 0;
  const add = (type, parent, p) => {
    const id = uid();
    nodes[id] = {
      type,
      name: type,
      i: ++i,
      ...(parent ? { parent } : {}),
      ...(['page', 'var', 'tstyle'].includes(type) ? {} : { x: 0, y: 0, w: 100, h: 100 }),
      ...p
    };
    return id;
  };
  const V = (name, light, dark) => add('var', null, { name, values: { light, dark } }),
    col = (v, o) => [{ t: 'solid', var: v, c: nodes[v].values.light, ...(o !== undefined ? { o } : {}) }];
  const text = (parent, t, p = {}) => add('text', parent, {
    name: t.slice(0, 40),
    text: t,
    ff: 'Inter',
    fs: 16,
    fw: 400,
    tsize: 'auto',
    w: 1,
    h: 1,
    fills: S('#10182b'),
    ...p
  }),
    al = (dir, gap, pad = 0, x = {}) => {
      const [t, r, b, l] = Array.isArray(pad) ? pad : [pad, pad, pad, pad];
      return {
        al: {
          dir,
          gap,
          pt: t,
          pr: r,
          pb: b,
          pl: l,
          align: 'min',
          just: 'min',
          ...x
        }
      };
    };
  return {
    nodes,
    add,
    V,
    col,
    text,
    al
  };
}

export const blank = () => {
  const m = maker();
  m.add('page', null, { name: 'Page 1' });
  return m.nodes;
};

export function mobile() {
  const m = maker(),
    { add, V, col, text, al, nodes } = m,
    page = add('page', null, { name: 'App' }),
    lib = add('page', null, { name: 'Components' });
  const bg = V('surface/page', '#f6f6fb', '#0d0f1c'),
    card = V('surface/card', '#ffffff', '#191c2e'),
    ink = V('text/main', '#10182b', '#f4f4fb'),
    sub = V('text/muted', '#5a6078', '#a6abc4'),
    brand = V('brand/main', '#1d4fd8', '#5b8cff'),
    on1 = V('brand/on', '#ffffff', '#ffffff'),
    line = V('line', '#e4e5ef', '#2b2f47');
  const set = add('set', lib, {
    name: 'Button',
    x: 0,
    y: 0,
    ...al('v', 20, 24),
    sx: 'hug',
    sy: 'hug',
    fills: [],
    strokes: S('#5b8cff'),
    sw: 1,
    dash: 6,
    r: 8
  }),
    btn = (name, f, tc, st) => {
      const c = add('component', set, {
        name,
        ...al('h', 8, [14, 22, 14, 22], { align: 'center', just: 'center' }),
        sx: 'hug',
        sy: 'hug',
        r: 12,
        fills: f,
        ...(st || {})
      });
      text(c, 'Continue', {
        name: 'Label',
        fw: 600,
        fills: tc
      });
      return c;
    };
  const b1 = btn('Style=Primary', col(brand), col(on1));
  btn('Style=Secondary', col(card), col(ink), {
    strokes: col(line),
    sw: 1
  });
  btn('Style=Quiet', [], col(brand));
  const row = add('component', lib, {
    name: 'List row',
    x: 280,
    y: 0,
    w: 345,
    h: 72,
    ...al('h', 14, [14, 16, 14, 16], { align: 'center' }),
    sx: 'fixed',
    sy: 'hug',
    r: 16,
    fills: col(card)
  }),
    ic = add('ellipse', row, { name: 'Icon', w: 44, h: 44, fills: col(brand, 0.14) }),
    mid = add('frame', row, { name: 'Text', ...al('v', 2), sx: 'fill', sy: 'hug', fills: [], clip: false }),
    t1 = text(mid, 'Title', { name: 'Title', fw: 600, fills: col(ink) }),
    t2 = text(mid, 'Supporting text', { name: 'Detail', fs: 13, fills: col(sub) }),
    t3 = text(row, '0', { name: 'Value', fw: 600, fills: col(ink) });
  void ic;
  const phone = (name, x, p = {}) => add('frame', page, {
    name,
    x,
    y: 0,
    w: 393,
    h: 852,
    r: 36,
    clip: true,
    fills: col(bg),
    ...p
  }),
    inst = (parent, main, ov, p = {}) => add('instance', parent, {
      name: nodes[main].name.includes('=') ? 'Button' : nodes[main].name,
      main,
      w: undefined,
      h: undefined,
      ov,
      ...p
    });
  const label = (c, t) => {
    const id = Object.keys(nodes).find((k) => nodes[k].parent === c && nodes[k].type === 'text');
    return { [id]: { text: t } };
  };
  const w = phone('Welcome', 0, { flow: 'First run', status: 'Approved' }),
    g = add('ellipse', w, {
      name: 'Glow',
      x: -60,
      y: -140,
      w: 513,
      h: 513,
      fills: [{ t: 'linear', a: 150, stops: [{ p: 0, c: '#1d4fd8' }, { p: 1, c: '#9db8ff' }] }],
      fx: [{ t: 'blur', blur: 60 }]
    }),
    hero = add('star', w, {
      name: 'Spark',
      x: 131,
      y: 150,
      w: 130,
      h: 130,
      count: 4,
      ratio: 0.32,
      r: 10,
      fills: S('#ffffff')
    });
  void g;
  text(w, 'Plan the week\nin five minutes', {
    name: 'Headline',
    x: 32,
    y: 440,
    w: 329,
    fs: 36,
    fw: 700,
    lh: 42,
    ls: -0.8,
    tsize: 'height',
    ta: 'center',
    fills: col(ink)
  });
  text(w, 'One calm list for everything you and your team need to do.', {
    name: 'Intro',
    x: 48,
    y: 540,
    w: 297,
    fs: 17,
    lh: 26,
    tsize: 'height',
    ta: 'center',
    fills: col(sub)
  });
  const h1 = phone('Home', 473, { scroll: 'v', status: 'Ready for review' }),
    start1 = inst(w, b1, label(b1, 'Get started'), {
      x: 32,
      y: 700,
      w: 329,
      sx: 'fixed',
      proto: [{ on: 'click', do: 'go', to: h1, anim: 'smart', ms: 500 }]
    });
  void start1;
  text(w, 'I already have an account', {
    x: 100,
    y: 770,
    fs: 15,
    fw: 500,
    fills: col(brand)
  });
  add('star', h1, { name: 'Spark', x: 329, y: 66, w: 40, h: 40, count: 4, ratio: 0.32, r: 3, fills: col(brand) });
  text(h1, 'Good morning', {
    x: 24,
    y: 64,
    fs: 15,
    fills: col(sub)
  });
  text(h1, 'Monday', {
    name: 'Headline',
    x: 24,
    y: 84,
    fs: 32,
    fw: 700,
    lh: 40,
    ls: -0.6,
    fills: col(ink)
  });
  const sum = add('frame', h1, {
    name: 'Summary',
    x: 24,
    y: 148,
    w: 345,
    h: 132,
    ...al('v', 6, 20),
    sx: 'fixed',
    sy: 'hug',
    r: 20,
    fills: [{ t: 'linear', a: 120, stops: [{ p: 0, c: '#1d4fd8' }, { p: 1, c: '#5b8cff' }] }],
    fx: [{ t: 'drop', x: 0, y: 12, blur: 28, spread: 0, c: '#1d4fd8', o: 0.28 }]
  });
  text(sum, 'This week', {
    fs: 14,
    fw: 500,
    fills: S('#ffffff', 0.86)
  });
  text(sum, '12 of 18 done', {
    fs: 26,
    fw: 700,
    fills: S('#ffffff')
  });
  const tr = add('frame', sum, {
    name: 'Progress',
    w: 305,
    sx: 'fill',
    h: 8,
    r: 4,
    fills: S('#ffffff', 0.3)
  });
  add('rect', tr, {
    name: 'Bar',
    w: 203,
    h: 8,
    r: 4,
    fills: S('#ffffff'),
    cx: 'scale'
  });
  const d2 = phone('Task', 946),
    list = add('frame', h1, {
      name: 'Tasks',
      x: 24,
      y: 312,
      w: 345,
      h: 100,
      ...al('v', 10),
      sx: 'fixed',
      sy: 'hug',
      fills: [],
      clip: false
    });
  [
    ['Send the launch notes', 'Due today', '10:00'],
    ['Review new sign-up flow', 'With the design team', '11:30'],
    ['Book the workshop room', 'Eight people', '14:00'],
    ['Write customer update', 'Draft ready', '15:15'],
    ['Plan the next sprint', 'Bring open questions', '16:30'],
    ['Tidy the backlog', 'Half an hour', '17:00'],
    ['Share the weekly summary', 'Everyone', '17:30']
  ].forEach(([a, b, c], k) => inst(
    list,
    row,
    { [t1]: { text: a }, [t2]: { text: b }, [t3]: { text: c } },
    { sx: 'fill', ...(k === 1 ? { proto: [{ on: 'click', do: 'go', to: d2, anim: 'push-left', ms: 350 }] } : {}) }
  ));
  const back = add('frame', d2, {
    name: 'Back',
    x: 16,
    y: 56,
    w: 44,
    h: 44,
    r: 22,
    fills: col(card),
    proto: [{ on: 'click', do: 'back' }]
  });
  add('vector', back, {
    name: 'Chevron',
    x: 17,
    y: 14,
    w: 8,
    h: 16,
    path: [{ closed: false, pts: [{ x: 8, y: 0 }, { x: 0, y: 8 }, { x: 8, y: 16 }] }],
    strokes: col(ink),
    sw: 2,
    cap: 'round',
    join: 'round'
  });
  text(d2, 'Review new sign-up flow', {
    name: 'Headline',
    x: 24,
    y: 124,
    w: 345,
    fs: 28,
    fw: 700,
    lh: 34,
    ls: -0.5,
    tsize: 'height',
    fills: col(ink)
  });
  text(
    d2,
    'Check the three new screens, leave comments on anything unclear, and mark them ready when you are happy.',
    { x: 24, y: 176, w: 345, lh: 24, tsize: 'height', fills: col(sub) }
  );
  inst(d2, b1, label(b1, 'Mark as done'), {
    x: 24,
    y: 760,
    w: 345,
    sx: 'fixed',
    proto: [{ on: 'click', do: 'back' }]
  });
  const dk = phone('Home, dark', 1419, { mode: 'dark' });
  text(dk, 'Good morning', {
    x: 24,
    y: 64,
    fs: 15,
    fills: col(sub)
  });
  text(dk, 'Monday', {
    x: 24,
    y: 84,
    fs: 32,
    fw: 700,
    lh: 40,
    fills: col(ink)
  });
  [
    ['Send the launch notes', 'Due today', '10:00'],
    ['Review new sign-up flow', 'With the design team', '11:30']
  ].forEach(([a, b, c], k) => inst(
    dk,
    row,
    { [t1]: { text: a }, [t2]: { text: b }, [t3]: { text: c } },
    { x: 24, y: 148 + k * 82 }
  ));
  void hero;
  return nodes;
}

export function web() {
  const m = maker(),
    { add, V, col, text, al, nodes } = m,
    page = add('page', null, { name: 'Website' }),
    ink = V('text/main', '#10182b', '#f4f4fb'),
    sub = V('text/muted', '#5a6078', '#a6abc4'),
    bg = V('surface/page', '#ffffff', '#0d0f1c'),
    soft = V('surface/soft', '#f4f2ff', '#191c2e'),
    brand = V('brand/main', '#1d4fd8', '#5b8cff');
  const f = add('frame', page, {
    name: 'Landing page',
    w: 1440,
    h: 1200,
    ...al('v', 0),
    sx: 'fixed',
    sy: 'hug',
    fills: col(bg),
    clip: true,
    grids: [{ t: 'cols', count: 12, gutter: 24, margin: 120, off: true }]
  }),
    nav = add('frame', f, {
      name: 'Navigation',
      ...al('h', 'auto', [24, 120, 24, 120], { align: 'center' }),
      sx: 'fill',
      sy: 'hug',
      fills: []
    });
  text(nav, 'Northwind', {
    fs: 20,
    fw: 700,
    fills: col(ink)
  });
  const links = add('frame', nav, {
    name: 'Links',
    ...al('h', 32, 0, { align: 'center' }),
    sx: 'hug',
    sy: 'hug',
    fills: []
  });
  [
    'Product',
    'Pricing',
    'Customers'
  ].forEach((t) => text(links, t, {
    fs: 15,
    fw: 500,
    fills: col(sub)
  }));
  const cta = (p, t, main) => {
    const b = add('frame', p, {
      name: t,
      ...al('h', 8, [14, 24, 14, 24], { align: 'center' }),
      sx: 'hug',
      sy: 'hug',
      r: 10,
      fills: main ? col(brand) : [],
      ...(main ? {} : { strokes: col(sub, 0.4), sw: 1 })
    });
    text(b, t, {
      fw: 600,
      fills: main ? S('#ffffff') : col(ink)
    });
    return b;
  };
  cta(links, 'Start free', true);
  const hero = add('frame', f, {
    name: 'Hero',
    ...al('v', 28, [110, 120, 110, 120], { align: 'center' }),
    sx: 'fill',
    sy: 'hug',
    fills: []
  });
  text(hero, 'Reports your team\nwill actually read', {
    name: 'Headline',
    fs: 76,
    fw: 700,
    lh: 82,
    ls: -2.4,
    ta: 'center',
    fills: col(ink)
  });
  text(
    hero,
    'Turn messy numbers into one clear page, ready to share in minutes.',
    { fs: 21, lh: 32, ta: 'center', fills: col(sub) }
  );
  const bs = add('frame', hero, {
    name: 'Actions',
    ...al('h', 12),
    sx: 'hug',
    sy: 'hug',
    fills: []
  });
  cta(bs, 'Start free', true);
  cta(bs, 'See an example');
  const fe = add('frame', f, {
    name: 'Features',
    ...al('h', 24, [0, 120, 120, 120]),
    sx: 'fill',
    sy: 'hug',
    fills: []
  });
  [
    ['Connect once', 'Link the tools you already use. Numbers refresh on their own.'],
    ['Write in plain words', 'Ask a question and get a chart with a sentence that explains it.'],
    ['Share with a link', 'Everyone sees the same page, always up to date.']
  ].forEach(([a, b]) => {
    const c = add('frame', fe, {
      name: a,
      ...al('v', 12, 32),
      sx: 'fill',
      sy: 'hug',
      r: 20,
      fills: col(soft)
    });
    add('polygon', c, {
      name: 'Mark',
      w: 32,
      h: 32,
      count: 6,
      r: 4,
      fills: col(brand)
    });
    text(c, a, {
      fs: 22,
      fw: 600,
      fills: col(ink)
    });
    text(c, b, {
      w: 200,
      lh: 25,
      tsize: 'height',
      sx: 'fill',
      fills: col(sub)
    });
  });
  return nodes;
}

export function wireframe() {
  const m = maker(),
    { add, text, nodes } = m,
    page = add('page', null, { name: 'Wireframes' }),
    ids = ['Sign in', 'Home', 'Detail', 'Settings'].map((n, i) => {
      const f = add('frame', page, {
        name: n,
        x: i * 473,
        y: 0,
        w: 393,
        h: 852,
        fills: S('#ffffff'),
        strokes: S('#c9cad8'),
        sw: 1,
        ...(i ? {} : { flow: 'Main flow' })
      });
      text(f, n, {
        x: 24,
        y: 64,
        fs: 28,
        fw: 700,
        fills: S('#3a3d52')
      });
      [0, 1, 2, 3].forEach((k) => add('rect', f, {
        name: `Block ${k + 1}`,
        x: 24,
        y: 130 + k * 116,
        w: 345,
        h: 100,
        r: 8,
        fills: S('#ececf2')
      }));
      add('rect', f, {
        name: 'Button',
        x: 24,
        y: 756,
        w: 345,
        h: 52,
        r: 8,
        fills: S('#3a3d52')
      });
      return f;
    });
  ids.slice(0, -1).forEach((f, i) => {
    const b = Object.keys(nodes).find((k) => nodes[k].parent === f && nodes[k].name === 'Button');
    nodes[b].proto = [{
      on: 'click',
      do: 'go',
      to: ids[i + 1],
      anim: 'instant',
      ms: 300
    }];
  });
  return nodes;
}

export const TEMPLATES = [
  ['blank', 'Blank file', 'Start from nothing', blank],
  ['mobile', 'Mobile app', 'Components, dark mode and a prototype', mobile],
  ['web', 'Landing page', 'Auto layout web page', web],
  ['wire', 'Wireframes', 'Four linked grey screens', wireframe]
];
