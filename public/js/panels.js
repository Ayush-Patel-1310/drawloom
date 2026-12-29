/* Left panel (pages, layers, assets) and right panel (design, prototype, inspect, comments). */
import { E, on, emit, select, sel, one, edit, setAll, GOOGLE, SYSTEM, loadFont } from './state.js';
import { $, h, icon, hasIcon, ibtn, menu, toast, ask, copy, attempt } from './ui.js';
import { openPicker, paintCss, parseHex } from './picker.js';
import { colorOf, renderNode } from './render.js';
import { FRAMEISH, uid } from './model.js';
import { resize, lineH } from './layout.js';
import { r2, union } from './geom.js';
import { fit, asset, redraw, editText, linksOnPage } from './canvas.js';
import * as cmd from './commands.js';
import { css, exportIds, tokensCss, exportDialog } from './exporter.js';
import { commentsPane } from './comments.js';

const d = () => E.doc, node = (i) => E.doc.get(i);
export const STATUS = ['Draft', 'Ready for review', 'Changes requested', 'Approved'];

export const PRESETS = [
  [
    'Phone',
    [
      ['iPhone 16', 393, 852],
      ['iPhone 16 Pro Max', 440, 956],
      ['Android compact', 412, 917],
      ['Small phone', 360, 640]
    ]
  ],
  ['Tablet', [['iPad mini', 744, 1133], ['iPad Pro 11"', 834, 1194], ['Android tablet', 1280, 800]]],
  ['Desktop', [['Desktop', 1440, 1024], ['Laptop', 1280, 832], ['Wide', 1920, 1080]]],
  ['Presentation', [['Slide 16:9', 1920, 1080], ['Slide 4:3', 1024, 768]]],
  ['Social', [['Square post', 1080, 1080], ['Story', 1080, 1920], ['Link preview', 1200, 630]]],
  ['Paper', [['A4', 595, 842], ['Letter', 612, 792]]]
];

/* ---------- Left ---------- */
const openRows = new Set();
let q = '';

const ICON = {
  frame: 'frame',
  component: 'component',
  set: 'component',
  instance: 'instance',
  group: 'group',
  bool: 'union',
  rect: 'rect',
  ellipse: 'ellipse',
  polygon: 'polygon',
  star: 'star',
  vector: 'pen',
  text: 'text',
  html: 'code'
};

const iconOf = (n) => (n.al && n.type === 'frame'
  ? (n.al.dir === 'v' ? 'col' : 'row')
  : n.type === 'rect' && n.fills?.some((f) => f.t === 'image')
    ? 'image'
    : n.type === 'bool' ? n.op2 || 'union' : ICON[n.type] || 'rect');

export function left() {
  const box = $('#left');
  if (box.contains(document.activeElement) && document.activeElement.matches('input')) {
    if (E.left === 'layers')
      layerTree();
    return;
  }
  box.replaceChildren(
    h(
      'div.tabs',
      { role: 'tablist' },
      [['layers', 'Layers'], ['assets', 'Assets']].map(([k, l]) => h(
        `button${E.left === k ? '.on' : ''}`,
        {
          role: 'tab', 'aria-selected': String(E.left === k), onclick: () => {
            E.left = k;
            q = '';
            left();
          }
        },
        l
      ))
    ),
    E.left === 'layers'
      ? h(
        'div.lwrap',
        null,
        pages(),
        h(
          'div.search',
          null,
          icon('search', 14),
          h('input', {
            placeholder: 'Find a layer',
            'aria-label': 'Find a layer',
            value: q,
            oninput: (e) => {
              q = e.target.value;
              layerTree();
            }
          })
        ),
        h('div', { id: 'tree', role: 'tree', 'aria-label': 'Layers' })
      )
      : assets()
  );
  if (E.left === 'layers')
    layerTree();
}

function pages() {
  const l = d().pages();
  return h(
    'div.pages',
    null,
    h('div.sh', null, h('b', null, 'Pages'), E.canEdit && ibtn('plus', 'Add page', cmd.addPage, { size: 14 })),
    l.map((p, i) => h(
      `button.prow${p.id === E.page ? '.on' : ''}`,
      {
        onclick: () => emit('goto-page', p.id),
        ondblclick: () => E.canEdit
          && ask('Rename page', { value: p.name }).then((v) => v && edit('Rename page', () => d().set(p.id, { name: v }))),
        oncontextmenu: (e) => {
          e.preventDefault();
          if (!E.canEdit) return;
          menu(
            { x: e.clientX, y: e.clientY },
            [
              {
                label: 'Rename',
                run: async () => {
                  const v = await ask('Rename page', { value: p.name });
                  if (v)
                    edit('Rename page', () => d().set(p.id, { name: v }));
                }
              },
              { label: 'Duplicate', run: () => cmd.dupPage(p.id) },
              { label: 'Move up', disabled: !i, run: () => swapPage(l, i, i - 1) },
              { label: 'Move down', disabled: i === l.length - 1, run: () => swapPage(l, i, i + 1) },
              '-',
              { label: 'Delete', danger: true, run: () => cmd.delPage(p.id) }
            ]
          );
        }
      },
      icon('page', 14),
      h('span', null, p.name)
    ))
  );
}

const swapPage = (l, a, b) => edit('Move page', () => {
  const o = [...l];
  [o[a], o[b]] = [o[b], o[a]];
  o.forEach((p, i) => d().set(p.id, { i: i + 1 }));
});

let dragging = null, lastSel = null;

export function layerTree() {
  const box = $('#tree');
  if (!box) return;
  const rows = [], s = q.trim().toLowerCase();
  for (const i of E.sel)
    d().up(i).forEach((u) => openRows.add(u));
  const go = (id, depth) => {
    for (const k of [...d().kids(id)].reverse()) {
      const n = node(k), kids = d().kids(k);
      if (s) {
        if (n.name?.toLowerCase().includes(s) || n.text?.toLowerCase().includes(s))
          rows.push([n, 0, false]);
        go(k, 0);
      } else {
        rows.push([
          n,
          depth,
          kids.length > 0
        ]);
        if (kids.length && openRows.has(k))
          go(k, depth + 1);
      }
      if (rows.length > 1500)
        return;
    }
  };
  go(E.page, 0);
  const range = rows.map((r) => r[0].id);
  if (!rows.length)
    return box.replaceChildren(h(
      'div.empty',
      null,
      icon('layers', 22),
      h('p', null, s ? 'No layers match.' : 'This page is empty. Press F to draw a frame, or R for a rectangle.')
    ));
  box.replaceChildren(...rows.map(([n, depth, kids]) => {
    const comp = ['component', 'instance', 'set'].includes(n.type) || d().isVirtual(n.id),
      dim = !d().shown(n.id);
    return h(`div.lrow${E.sel.has(n.id) ? '.on' : ''}${comp ? '.comp' : ''}${dim ? '.dim' : ''}${depth === 0 && kids ? '.top' : ''}`, {
      role: 'treeitem', 'aria-selected': String(E.sel.has(n.id)), 'data-l': n.id, style: { paddingLeft: `${6 + depth * 14}px` }, draggable: E.canEdit && !d().isVirtual(n.id) && !s
        ? 'true'
        : undefined,
      onclick: (e) => {
        if (e.shiftKey && lastSel) {
          const a = range.indexOf(lastSel), b = range.indexOf(n.id);
          if (a >= 0)
            return select(range.slice(Math.min(a, b), Math.max(a, b) + 1));
        }
        if (e.ctrlKey || e.metaKey) {
          const x = new Set(E.sel);
          if (x.has(n.id)) x.delete(n.id); else x.add(n.id);
          select([...x]);
        } else
          select(n.id);
        lastSel = n.id;
      }, ondblclick: (e) => {
        if (e.target.closest('.li'))
          fit([n.id], 2);
        else cmd.rename(n.id);
      }, onpointerenter: () => {
        E.hover = n.id;
        emit('hover');
      }, onpointerleave: () => {
        E.hover = null;
        emit('hover');
      }, oncontextmenu: (e) => {
        e.preventDefault();
        if (!E.sel.has(n.id))
          select(n.id);
        cmd.contextMenu({
          x: e.clientX,
          y: e.clientY
        });
      },
      ondragstart: (e) => {
        dragging = E.sel.has(n.id) ? sel() : [n.id];
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/x-layer', '1');
      }, ondragend: () => {
        dragging = null;
        box.querySelectorAll('.db,.da,.di').forEach((x) => x.classList.remove('db', 'da', 'di'));
      },
      ondragover: (e) => {
        if (!dragging || dragging.some((x) => d().contains(x, n.id)) || d().isVirtual(n.id))
          return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect(),
          y = (e.clientY - r.top) / r.height,
          can = ['frame', 'component', 'group', 'set', 'bool'].includes(n.type);
        e.currentTarget.classList.remove('db', 'da', 'di');
        e.currentTarget.classList.add(
          can && y > 0.28 && y < 0.72 ? 'di' : y < 0.5 ? 'db' : 'da'
        );
      }, ondragleave: (e) => e.currentTarget.classList.remove('db', 'da', 'di'),
      ondrop: (e) => {
        if (!dragging) return;
        e.preventDefault();
        const c = e.currentTarget.classList,
          into = c.contains('di'),
          above = c.contains('db'),
          ids = dragging.filter((x) => !d().isVirtual(x));
        const par = into
          ? n.id
          : n.parent;
        if (ids.some((x) => ['component', 'set'].includes(node(x).type)
          && (['component'].includes(node(par).type) || d().up(par).some((u) => node(u).type === 'component')))
          || d().nests(ids, par))
          return toast('A component can’t contain itself or another main component');
        edit('Move layer', () => {
          let at = into
            ? undefined
            : d().kids(par).filter((x) => !ids.includes(x)).indexOf(n.id) + (above ? 1 : 0);
          ids.forEach((x) => {
            cmd.putIn(x, par, at);
            if (at !== undefined)
              at++;
          });
        });
        if (into)
          openRows.add(n.id);
      }
    },
      kids && !s
        ? h(
          'button.tw',
          {
            'aria-label': openRows.has(n.id) ? 'Collapse' : 'Expand',
            onclick: (e) => {
              e.stopPropagation();
              if (openRows.has(n.id))
                openRows.delete(n.id);
              else openRows.add(n.id);
              layerTree();
            }
          },
          icon(openRows.has(n.id) ? 'down' : 'right', 12)
        )
        : h('span.tw'), h('span.li', null, icon(iconOf(n), 14)), h('span.ln', null, n.name || n.type), n.mask && icon('mask', 12), E.canEdit
    && h(
      'span.la',
      null,
      ibtn(
        n.lock ? 'lock' : 'unlock',
        n.lock ? 'Unlock' : 'Lock',
        (e) => {
          e.stopPropagation();
          edit('Lock', () => d().set(n.id, { lock: n.lock ? undefined : true }));
        },
        { size: 13, cls: n.lock ? 'keep' : '' }
      ),
      ibtn(
        n.vis === false ? 'eyeoff' : 'eye',
        n.vis === false ? 'Show' : 'Hide',
        (e) => {
          e.stopPropagation();
          edit('Visibility', () => d().set(n.id, {
            vis: n.vis === false
              ? undefined
              : false
          }));
        },
        { size: 13, cls: n.vis === false ? 'keep' : '' }
      )
    ));
  }));
}

export const revealLayer = () => $('#tree .on')?.scrollIntoView({ block: 'nearest' });

const preview = (id, size = 64) => {
  const n = node(id),
    k = Math.min(1, (size - 8) / Math.max(n.w, n.h)),
    w = r2(n.w * k),
    hh = r2(n.h * k),
    t = h('span.pv');
  t.innerHTML = `<svg width="${w}" height="${hh}" viewBox="0 0 ${r2(n.w)} ${r2(n.h)}">${renderNode({
    doc: d(),
    asset
  }, id, d().modeOf(id)).replace(/transform="matrix\([^)]*\)"/, '')}</svg>`;
  return t;
};

function assets() {
  const list = h('div.alist'), draw = () => {
    const s = q.trim().toLowerCase(),
      cs = d().ofType('component').filter((c) => c.name.toLowerCase().includes(s)
        || node(c.parent)?.name?.toLowerCase().includes(s)),
      sets = new Map();
    cs.forEach((c) => {
      const set = node(c.parent)?.type === 'set'
        ? c.parent
        : null;
      if (set) { if (!sets.has(set)) sets.set(set, c); } else
        sets.set(c.id, c);
    });
    const card = ([id, c]) => h(
      'button.acard',
      {
        draggable: 'true',
        title: 'Click to insert, or drag onto the canvas',
        ondragstart: (e) => e.dataTransfer.setData('text/x-component', c.id),
        onclick: () => {
          const s1 = one(),
            into = s1 && s1.type === 'frame' && !d().isVirtual(s1.id) ? s1.id : E.page,
            r = $('#canvas').getBoundingClientRect(),
            b = into !== E.page && d().box(into);
          cmd.addInstance(
            c.id,
            b
              ? { x: b.x + b.w / 2, y: b.y + b.h / 2 }
              : { x: (r.width / 2 - E.x) / E.z, y: (r.height / 2 - E.y) / E.z },
            into
          );
        }
      },
      preview(c.id),
      h('span', null, node(id).name)
    ),
      groups = new Map();
    [...sets].forEach((x) => {
      const g = node(d().pageOf(x[0]))?.name || '';
      if (!groups.has(g))
        groups.set(g, []);
      groups.get(g).push(x);
    });
    list.replaceChildren(...(sets.size
      ? [...groups].flatMap(([g, l]) => [h('h4', null, g), h('div.agrid', null, l.map(card))])
      : [h(
        'div.empty',
        null,
        icon('component', 22),
        h(
          'p',
          null,
          s ? 'No components match.' : 'No components yet. Select a layer and press Ctrl+Alt+K to make one.'
        )
      )]));
  };
  draw();
  return h(
    'div.lwrap',
    null,
    h(
      'div.search',
      null,
      icon('search', 14),
      h('input', {
        placeholder: 'Find a component',
        'aria-label': 'Find a component',
        value: q,
        oninput: (e) => {
          q = e.target.value;
          draw();
        }
      })
    ),
    list
  );
}

/* ---------- Field helpers ---------- */
const MIX = 'Mixed',
  shared = (k, dflt) => {
    const vs = sel().map((i) => {
      const v = typeof k === 'function' ? k(node(i)) : node(i)[k];
      return v === undefined || v === null
        ? dflt
        : v;
    });
    return vs.every((v) => JSON.stringify(v) === JSON.stringify(vs[0]))
      ? vs[0]
      : MIX;
  };

const calc = (s) => {
  s = String(s).replace(/[^\d.+\-*/() ]/g, '').trim();
  if (!s) return NaN;
  let i = 0;
  const ex = () => {
    let v = tm();
    while (s[i] === '+' || s[i] === '-') {
      const o = s[i++], w = tm();
      v = o === '+'
        ? v + w
        : v - w;
    }
    return v;
  },
    tm = () => {
      let v = fa();
      while (s[i] === '*' || s[i] === '/') {
        const o = s[i++], w = fa();
        v = o === '*'
          ? v * w
          : v / w;
      }
      return v;
    },
    fa = () => {
      if (s[i] === '-') {
        i++;
        return -fa();
      }
      if (s[i] === '(') {
        i++;
        const v = ex();
        i++;
        return v;
      }
      const m = /^\d*\.?\d+|^\d+\.?/.exec(s.slice(i));
      if (!m)
        return NaN;
      i += m[0].length;
      return parseFloat(m[0]);
    };
  s = s.replace(/ /g, '');
  return ex();
};

// A number box: type a value or a sum, use the arrow keys, or drag its label
function num(lab, value, set, { min = -Infinity, max = Infinity, step = 1, unit = '', title, disabled } = {}) {
  let cur = typeof value === 'number' ? r2(value) : 0;
  const show = (v) => (v === MIX
    ? MIX
    : v === undefined || v === '' ? '' : typeof v === 'number' ? `${r2(v)}${unit}` : v),
    inp = h('input', { value: show(value), 'aria-label': title || String(lab), disabled: disabled || !E.canEdit }),
    lb = h('span.nl', { title: title || undefined }, typeof lab === 'string' && lab.length > 2 ? icon(lab, 14) : lab),
    go = (v, o) => {
      v = Math.max(min, Math.min(max, r2(v)));
      cur = v;
      inp.value = show(v);
      set(v, o);
    };
  inp.onfocus = () => inp.select();
  inp.onchange = () => {
    const v = calc(inp.value);
    if (Number.isNaN(v))
      inp.value = show(value);
    else go(v);
  };
  inp.onkeydown = (e) => {
    if (e.key === 'Enter')
      inp.blur();
    else if (e.key === 'Escape') {
      inp.value = show(value);
      inp.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const b = calc(inp.value);
      go(
        (Number.isNaN(b) ? cur : b) + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1),
        { merge: `num${lab}${title}` }
      );
    }
  };
  if (E.canEdit && !disabled)
    lb.onpointerdown = (e) => {
      e.preventDefault();
      lb.setPointerCapture(e.pointerId);
      let acc = cur;
      const key = `scrub${Date.now()}`;
      lb.onpointermove = (v) => {
        acc += v.movementX * step;
        go(Math.round(acc / step) * step, {
          merge: key,
          hold: true
        });
      };
      lb.onpointerup = () => {
        lb.onpointermove = lb.onpointerup = null;
        right();
      };
    };
  return h('label.num', null, lb, inp);
}

const drop = (value, opts, set, title) => h(
  'select',
  { 'aria-label': title, title, disabled: !E.canEdit, onchange: (e) => set(e.target.value) },
  value === MIX && h('option', { selected: true, disabled: true }, MIX),
  opts.map(([v, l]) => h('option', { value: v, selected: v === value }, l))
);

const seg = (value, opts, set, title) => h(
  'div.seg',
  { role: 'group', 'aria-label': title },
  opts.map(([v, ic, t]) => h(
    `button${v === value ? '.on' : ''}`,
    { title: t, 'aria-label': t, 'aria-pressed': String(v === value), disabled: !E.canEdit, onclick: () => set(v) },
    hasIcon(ic) ? icon(ic, 15) : ic
  ))
);

const sec = (title, acts, ...body) => h(
  'section.sec',
  null,
  title && h('div.sh', null, h('b', null, title), h('span.grow'), acts),
  ...body
);

const g2 = (...k) => h('div.g2', null, k), P = (k, label2) => (v, o) => setAll(label2 || 'Change', { [k]: v }, o);

/* ---------- Right ---------- */
let queued = false;

export function right() {
  const box = $('#right');
  if (box.contains(document.activeElement)
    && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)
    && document.activeElement.type !== 'checkbox') {
    queued = true;
    return;
  }
  queued = false;
  draw();
}

export const initRight = () => $('#right').addEventListener('focusout', () => setTimeout(() => {
  if (queued) right();
}, 0));

function draw() {
  const box = $('#right'),
    top = $('.rbody', box)?.scrollTop || 0,
    openC = E.comments.filter((c) => c.status === 'open').length;
  const T = [
    ['design', 'Design'],
    ['proto', 'Prototype'],
    ['inspect', 'Inspect'],
    ['comments', openC ? `Comments ${openC}` : 'Comments']
  ];
  box.replaceChildren(
    h(
      'div.tabs',
      { role: 'tablist' },
      T.map(([k, l]) => h(
        `button${E.tab === k ? '.on' : ''}`,
        { role: 'tab', 'aria-selected': String(E.tab === k), onclick: () => emit('tab', k) },
        l
      ))
    ),
    h('div.rbody', null, { design, proto, inspect, comments: commentsPane }[E.tab]())
  );
  $('.rbody', box).scrollTop = top;
}

const design = () => (E.sel.size ? props() : pageProps());

function pageProps() {
  const p = node(E.page),
    ms = d().settings().modes,
    mode = d().modeOf(E.page),
    vs = d().ofType('var').sort((a, b) => a.i - b.i),
    ts = d().ofType('tstyle').sort((a, b) => a.i - b.i);
  const setModes = (m) => {
    if (d().nodes.doc)
      d().set('doc', { modes: m });
    else d().raw({ doc: { type: 'doc', modes: m } });
  },
    addVar = () => edit('Add variable', () => d().raw({
      [uid()]: {
        type: 'var',
        name: `color/${vs.length + 1}`,
        values: Object.fromEntries(ms.map((m) => [m.id, '#1d4fd8'])),
        i: (vs.at(-1)?.i || 0) + 1
      }
    }));
  if (E.tool === 'frame')
    return h(
      'div',
      null,
      PRESETS.map(([g, l]) => sec(
        g,
        null,
        l.map(([n, w, hh]) => h(
          'button.row',
          {
            onclick: () => {
              const ks = d().kids(E.page),
                b = ks.length ? union(ks.map((k) => d().box(k))) : null,
                x = b ? b.x + b.w + 80 : 0,
                y = b ? b.y : 0;
              const id = edit('Add frame', () => d().add(
                {
                  type: 'frame',
                  name: n,
                  x: Math.round(x),
                  y: Math.round(y),
                  w,
                  h: hh,
                  clip: true,
                  fills: [{ t: 'solid', c: '#ffffff' }]
                },
                E.page
              ));
              if (id) {
                select(id);
                fit([id], 1);
                emit('set-tool', 'move');
              }
            }
          },
          n,
          h('small', null, `${w} × ${hh}`)
        ))
      ))
    );
  return h('div', null, sec(
    'Page',
    null,
    h(
      'div.frow',
      null,
      swatch(
        p.bg || { t: 'solid', c: '#f0f0f5' },
        (f) => edit('Page colour', () => d().set(E.page, { bg: f }), { merge: 'pagebg', hold: false }),
        { kinds: ['solid'] }
      ),
      h('span.grow', null, 'Background')
    ),
    ms.length > 1 && vs.length
      ? h(
        'label.fl',
        null,
        'Mode',
        drop(
          p.mode || ms[0].id,
          ms.map((m) => [m.id, m.name]),
          (v) => edit('Mode', () => d().set(E.page, { mode: v })),
          'Page mode'
        )
      )
      : null
  ),
    sec(
      'Colour variables',
      E.canEdit
      && [
        ibtn(
          'settings',
          'Edit modes',
          (e) => menu(
            e.currentTarget,
            [
              { head: 'Modes' },
              ...ms.map((m, i) => ({
                label: m.name,
                sub: [
                  {
                    label: 'Rename',
                    run: async () => {
                      const v = await ask('Rename mode', { value: m.name });
                      if (v)
                        edit('Rename mode', () => setModes(ms.map((x) => (x.id === m.id ? { ...x, name: v } : x))));
                    }
                  },
                  {
                    label: 'Delete',
                    disabled: ms.length < 2 || !i,
                    danger: true,
                    run: () => edit('Delete mode', () => setModes(ms.filter((x) => x.id !== m.id)))
                  }
                ]
              })),
              '-',
              {
                label: 'Add mode',
                icon: 'plus',
                run: async () => {
                  const v = await ask('New mode', { label: 'Name, for example High contrast' });
                  if (v)
                    edit('Add mode', () => {
                      const id = uid();
                      vs.forEach((x) => d().set(x.id, {
                        values: {
                          ...x.values,
                          [id]: x.values[ms[0].id]
                        }
                      }));
                      setModes([
                        ...ms,
                        { id, name: v }
                      ]);
                    });
                }
              }
            ]
          ),
          { size: 14 }
        ),
        ibtn('plus', 'Add variable', addVar, { size: 14 })
      ],
      vs.length
        ? h(
          'div.vars',
          { style: { '--n': ms.length } },
          h('div.vr.vh', null, h('span', null, 'Name'), ms.map((m) => h('span', null, m.name))),
          vs.map((v) => h(
            'div.vr',
            {
              oncontextmenu: (e) => {
                e.preventDefault();
                if (E.canEdit)
                  menu(
                    { x: e.clientX, y: e.clientY },
                    [{ label: 'Delete variable', danger: true, run: () => delVar(v) }]
                  );
              }
            },
            h('input', {
              value: v.name,
              'aria-label': 'Variable name',
              disabled: !E.canEdit,
              onchange: (e) => edit('Rename variable', () => d().set(v.id, { name: e.target.value.trim() || v.name }))
            }),
            ms.map((m) => {
              const c = v.values[m.id] || v.values[ms[0].id];
              return h('button.sw', {
                title: c,
                'aria-label': `${v.name}, ${m.name}: ${c}`,
                disabled: !E.canEdit,
                style: { background: c },
                onclick: (e) => openPicker(
                  e.currentTarget,
                  { t: 'solid', c },
                  (f) => edit(
                    'Variable colour',
                    () => d().set(v.id, { values: { ...node(v.id).values, [m.id]: f.c } }),
                    { merge: `var${v.id}${m.id}` }
                  ),
                  { kinds: ['solid'], vars: false, onclose: right }
                )
              });
            })
          ))
        )
        : h('p.hint', null, 'Name your brand colours once, give them light and dark values, and use them anywhere.'),
      vs.length
        ? h('button.btn', { onclick: () => copy(tokensCss(), 'CSS variables copied') }, 'Copy as CSS variables')
        : null
    ),
    sec(
      'Text styles',
      null,
      ts.length
        ? ts.map((t) => h(
          'div.row.tsr',
          null,
          h('span', { style: { fontFamily: `"${t.v.ff}"`, fontWeight: t.v.fw } }, t.name),
          h('small', null, `${t.v.fs}/${t.v.lh || Math.round(t.v.fs * 1.4)}`),
          E.canEdit
          && ibtn(
            'trash',
            'Delete style',
            () => edit('Delete style', () => {
              Object.values(d().nodes).filter((n) => n.ts === t.id).forEach((n) => d().set(n.id, { ts: undefined }));
              d().remove(t.id);
            }),
            { size: 13 }
          )
        ))
        : h('p.hint', null, 'Select a text layer to save its look as a style.')
    ),
    sec(
      'Local components',
      null,
      h('p.hint', null, `${d().ofType('component').length} in this file. Open Assets on the left to use them.`)
    ), sec(
      'Export',
      null,
      h('button.btn', { onclick: exportDialog }, icon('download', 14), 'Export frames…')
    ));
}

const delVar = (v) => edit('Delete variable', () => {
  for (const n of Object.values(d().nodes))
    for (const k of ['fills', 'strokes', 'fx'])
      if (n[k]?.some((f) => f.var === v.id || f.stops?.some((s) => s.var === v.id)))
        d().set(n.id, {
          [k]: n[k].map((f) => {
            const m = d().modeOf(n.id),
              un = (x) => {
                if (x.var !== v.id) return x;
                const { var: _, ...r } = x;
                return {
                  ...r,
                  c: colorOf(d(), x, m)
                };
              };
            return f.stops
              ? { ...f, stops: f.stops.map(un) }
              : un(f);
          })
        });
  d().remove(v.id);
});

const swatch = (f, set, o = {}) => h('button.sw', {
  'aria-label': 'Edit colour',
  disabled: !E.canEdit,
  style: { background: paintCss(d(), f, d().modeOf(sel()[0] || E.page)) },
  onclick: (e) => openPicker(e.currentTarget, f, set, { mode: d().modeOf(sel()[0] || E.page), onclose: right, ...o })
});

function paints(title, key, dflt) {
  const v = shared(key, []),
    add = () => setAll(`Add ${title.toLowerCase()}`, (n) => ({
      [key]: [...(v === MIX ? [] : n[key] || []), dflt],
      ...(key === 'strokes' && !n.sw ? { sw: 1 } : {})
    }));
  if (v === MIX)
    return sec(
      title,
      ibtn('plus', `Replace ${title.toLowerCase()}`, add, { size: 14 }),
      h('p.hint', null, 'Mixed. Press + to replace them all.')
    );
  const ids = sel(), // an image can finish uploading after something else is selected
    up = (i, f, o) => setAll(
      title,
      (n) => ({ [key]: (n[key] || []).map((x, j) => (j === i ? f : x)) }),
      { ...o, ids }
    );
  return sec(
    title,
    E.canEdit && ibtn('plus', `Add ${title.toLowerCase()}`, add, { size: 14 }),
    [...v].map((f, i) => [f, i]).reverse().map(([f, i]) => {
      const isVar = f.var && node(f.var),
        lab = isVar
          ? node(f.var).name
          : f.t === 'image'
            ? 'Image'
            : f.t === 'linear'
              ? 'Linear gradient'
              : f.t === 'radial' ? 'Radial gradient' : (f.c || '#000000').slice(1).toUpperCase();
      return h(
        `div.paint${f.off ? '.dim' : ''}`,
        null,
        swatch(f, (x) => up(i, x, { merge: `paint${key}${i}`, hold: true })),
        h('input.grow', {
          value: lab,
          'aria-label': `${title} colour`,
          readonly: isVar || (f.t && f.t !== 'solid') || !E.canEdit ? true : undefined,
          class: isVar ? 'isvar' : '',
          onfocus: (e) => e.target.select(),
          onchange: (e) => {
            const c = parseHex(e.target.value);
            if (c)
              up(i, { ...f, c, var: undefined });
            else e.target.value = lab;
          }
        }),
        h('input.pct', {
          value: `${Math.round((f.o ?? 1) * 100)}%`,
          'aria-label': `${title} opacity`,
          disabled: !E.canEdit,
          onchange: (e) => up(i, { ...f, o: Math.max(0, Math.min(1, (parseFloat(e.target.value) || 0) / 100)) })
        }),
        E.canEdit
        && ibtn(
          f.off ? 'eyeoff' : 'eye',
          f.off ? 'Show' : 'Hide',
          () => up(i, { ...f, off: f.off ? undefined : true }),
          { size: 14 }
        ),
        E.canEdit
        && ibtn(
          'minus',
          'Remove',
          () => setAll(`Remove ${title.toLowerCase()}`, (n) => ({ [key]: n[key].filter((_, j) => j !== i) })),
          { size: 14 }
        )
      );
    }),
    key === 'strokes' && v.length ? strokeOpts() : null
  );
}

function strokeOpts() {
  const n = one(), open = n?.type === 'vector' && !n.path?.every((s) => s.closed);
  return h(
    'div',
    null,
    g2(
      num('W', shared('sw', 0), P('sw', 'Stroke'), { min: 0, step: 1, title: 'Stroke width' }),
      open
        ? drop(
          shared('cap', 'butt'),
          [['butt', 'Flat ends'], ['round', 'Round ends'], ['square', 'Square ends']],
          P('cap'),
          'Line ends'
        )
        : drop(
          shared('sa', 'inside'),
          [['inside', 'Inside'], ['center', 'Centre'], ['outside', 'Outside']],
          P('sa'),
          'Stroke position'
        )
    ),
    g2(
      num(
        '–',
        shared('dash', 0),
        (v, o) => setAll('Dash', { dash: v || undefined }, o),
        { min: 0, title: 'Dash length (0 for solid)' }
      ),
      shared('dash', 0)
        ? num('··', shared((x) => x.gapd ?? x.dash, 0), P('gapd'), { min: 0, title: 'Dash gap' })
        : drop(
          shared('join', 'miter'),
          [['miter', 'Sharp corners'], ['round', 'Round corners'], ['bevel', 'Cut corners']],
          P('join'),
          'Corner join'
        )
    ),
    open
    && g2(
      h(
        'label.check',
        null,
        h('input', {
          type: 'checkbox',
          checked: !!n.arrowA,
          onchange: (e) => setAll('Arrow', { arrowA: e.target.checked || undefined })
        }),
        ' Start arrow'
      ),
      h(
        'label.check',
        null,
        h('input', {
          type: 'checkbox',
          checked: !!n.arrowB,
          onchange: (e) => setAll('Arrow', { arrowB: e.target.checked || undefined })
        }),
        ' End arrow'
      )
    )
  );
}

function props() {
  const n = one(),
    ids = sel(),
    many = ids.length > 1,
    virt = ids.some((i) => d().isVirtual(i)),
    types = new Set(ids.map((i) => node(i).type)),
    all = (f) => ids.every((i) => f(node(i))),
    par = node(node(ids[0]).parent),
    flow = par?.al && all((x) => !x.abs),
    out = [];
  const A = (k, ic, t) => ibtn(ic, t, () => cmd.align(k), { size: 15, disabled: !E.canEdit });
  const size = (k) =>
    (v, o) => edit(
      'Resize',
      () => ids.forEach((i) => {
        const x = node(i), m = {};
        const s = k === 'w' ? 'sx' : 'sy';
        if (['hug', 'fill'].includes(x[s]))
          m[s] = 'fixed';
        if (x.type === 'text')
          m.tsize = k === 'h' ? 'fixed' : x.tsize === 'auto' ? 'height' : x.tsize;
        if (Object.keys(m).length)
          d().set(i, m);
        const b = { [k]: Math.max(v, x.type === 'vector' ? 0 : 1) },
          ok = k === 'w' ? 'h' : 'w';
        if (x.ratio2 && x[k])
          b[ok] = x[ok] * v / x[k];
        resize(d(), i, b);
      }),
      o
    );
  out.push(h(
    'div.selh',
    null,
    icon(many ? 'layers' : iconOf(n), 16),
    h('b', null, many ? `${ids.length} layers` : n.name),
    h('span.grow'),
    E.canEdit
    && (n?.type === 'instance'
      ? ibtn('component', 'Go to main component', () => cmd.goMain())
      : !virt && !['component', 'set'].includes(n?.type) && ibtn('component', 'Create component', cmd.component)),
    E.canEdit
    && !virt
    && ibtn('more', 'More actions', (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      cmd.contextMenu({
        x: r.left,
        y: r.bottom
      });
    })
  ));
  if (E.canEdit && !virt)
    out.push(h(
      'div.aligns',
      null,
      A('l', 'al', 'Align left'),
      A('c', 'ac', 'Align horizontal centres'),
      A('r', 'ar', 'Align right'),
      A('t', 'at', 'Align top'),
      A('m', 'am', 'Align vertical centres'),
      A('b', 'ab', 'Align bottom'),
      ibtn('dh', 'Distribute horizontally', () => cmd.distribute('x'), { size: 15, disabled: ids.length < 3 }),
      ibtn('tidy', 'Tidy up', cmd.tidy, { size: 15, disabled: ids.length < 2 })
    ));
  if (types.has('instance') && !many) out.push(instanceSec(n));
  if (n?.type === 'component' && node(n.parent)?.type === 'set')
    out.push(variantSec(n));
  else if (n?.type === 'component' && E.canEdit)
    out.push(sec(
      'Component',
      null,
      h('input', {
        value: n.desc || '',
        placeholder: 'Describe when to use it',
        'aria-label': 'Description',
        onchange: (e) => d() && edit('Description', () => d().set(n.id, { desc: e.target.value.trim() || undefined }))
      }),
      h('button.btn', { onclick: cmd.variants }, icon('plus', 14), 'Add variant')
    ));
  if (n?.type === 'set' && E.canEdit)
    out.push(sec(
      'Variants',
      null,
      h(
        'p.hint',
        null,
        `${d().kids(n.id).length} variants. Name them like “State=Hover, Size=Large” to create choices.`
      )
    ));
  if (many && all((x) => x.type === 'component') && E.canEdit)
    out.push(sec('Component', null, h('button.btn', { onclick: cmd.variants }, 'Combine as variants')));
  const pos = (k) => (v, o) => edit('Move', () => ids.forEach((i) => d().set(i, { [k]: v })), o),
    sizing = (k, t) => {
      const o = [['fixed', 'Fixed']];
      if (all((x) => x.al || (x.type === 'text')))
        o.push(['hug', 'Hug contents']);
      if (flow)
        o.push(['fill', 'Fill space']);
      const val = shared(
        (x) => (x.type === 'text' && x[k] !== 'fill'
          ? (k === 'sx' ? (x.tsize === 'auto' ? 'hug' : 'fixed') : x.tsize === 'fixed' ? 'fixed' : 'hug')
          : x[k]),
        'fixed'
      );
      return o.length > 1
        ? drop(
          val,
          o,
          (v) => setAll('Sizing', (x) => (x.type === 'text'
            ? (v === 'fill'
              ? {
                [k]: 'fill',
                ...(k === 'sx' && x.tsize === 'auto' ? { tsize: 'height' } : {}),
                ...(k === 'sy' ? { tsize: 'fixed' } : {})
              }
              : {
                [k]: 'fixed',
                tsize: k === 'sx'
                  ? (v === 'hug' ? 'auto' : x.tsize === 'auto' ? 'height' : x.tsize)
                  : v === 'hug' ? (x.tsize === 'fixed' ? 'height' : x.tsize) : 'fixed'
              })
            : { [k]: v })),
          t
        )
        : null;
    };
  const sx = sizing('sx', 'Width behaviour'), sy = sizing('sy', 'Height behaviour');
  out.push(sec('Position and size', E.canEdit
    && par?.al
    && !virt
    && ibtn(
      'move',
      'Absolute position (ignore auto layout)',
      () => setAll('Absolute position', (x) => ({ abs: x.abs ? undefined : true })),
      { size: 14, on: all((x) => x.abs) }
    ), g2(
      num('X', shared('x', 0), pos('x'), { title: 'X', disabled: virt || flow }),
      num('Y', shared('y', 0), pos('y'), { title: 'Y', disabled: virt || flow })
    ), g2(
      num('W', shared('w', 0), size('w'), { min: 0, title: 'Width' }),
      num('H', shared('h', 0), size('h'), { min: 0, title: 'Height' })
    ), (sx || sy) && g2(sx || h('span'), sy || h('span')), g2(
      num(
        'angle',
        shared('rot', 0),
        (v, o) => setAll('Rotate', { rot: (((v + 180) % 360) + 360) % 360 - 180 || undefined }, o),
        { unit: '°', title: 'Rotation' }
      ),
      h(
        'div.frow',
        null,
        ibtn(
          'lock',
          'Keep proportions',
          () => setAll('Proportions', (x) => ({ ratio2: x.ratio2 ? undefined : true })),
          { size: 14, on: all((x) => x.ratio2), disabled: !E.canEdit }
        ),
        ibtn('fliph', 'Flip horizontal', () => cmd.flip('flipX'), { size: 15, disabled: !E.canEdit }),
        ibtn('flipv', 'Flip vertical', () => cmd.flip('flipY'), { size: 15, disabled: !E.canEdit })
      )
    ),
    par && par.type !== 'page' && !flow && !['group', 'bool', 'set'].includes(par.type)
      ? g2(...[['cx', 'Left', 'Right', 'Horizontal'], ['cy', 'Top', 'Bottom', 'Vertical']].map(([k, a, b, t]) => drop(
        shared(k, 'min'),
        [['min', a], ['max', b], ['stretch', `${a} and ${b.toLowerCase()}`], ['center', 'Centre'], ['scale', 'Scale']],
        P(k, 'Constraints'),
        `${t} constraint`
      )))
      : null));
  if (all((x) => ['frame', 'component', 'instance', 'set'].includes(x.type)))
    out.push(autoSec(n || node(ids[0]), all));
  if (E.canEdit || shared('op', 1) !== 1) out.push(sec('Appearance', null, g2(
    num(
      'opacity',
      shared((x) => (x.op ?? 1) * 100, 100),
      (v, o) => setAll('Opacity', { op: v / 100 === 1 ? undefined : r2(v / 100) }, o),
      { min: 0, max: 100, unit: '%', title: 'Layer opacity' }
    ),
    all((x) => ['rect', 'polygon', 'star', ...FRAMEISH].includes(x.type))
      ? num(
        'radius',
        shared((x) => (Array.isArray(x.r) ? MIX : x.r), 0),
        (v, o) => setAll('Corner radius', { r: v || undefined }, o),
        { min: 0, title: 'Corner radius' }
      )
      : h('span')
  ), all((x) => ['rect', ...FRAMEISH].includes(x.type)) && !many
    ? h(
      'div.g4',
      null,
      ['Top left', 'Top right', 'Bottom right', 'Bottom left'].map((t, i) => num(
        '◜◝◞◟'[i],
        Array.isArray(n.r) ? n.r[i] : n.r || 0,
        (v, o) => setAll(
          'Corner radius',
          (x) => {
            const r = Array.isArray(x.r) ? [...x.r] : Array(4).fill(x.r || 0);
            r[i] = v;
            return {
              r: r.every((y) => y === r[0])
                ? r[0] || undefined
                : r
            };
          },
          o
        ),
        { min: 0, title: `${t} radius` }
      ))
    )
    : null, (n?.type === 'polygon' || n?.type === 'star')
  && g2(
    num('#', n.count, P('count'), { min: 3, max: 60, title: 'Points' }),
    n.type === 'star'
      ? num(
        '%',
        (n.ratio ?? 0.45) * 100,
        (v, o) => setAll('Ratio', { ratio: v / 100 }, o),
        { min: 5, max: 100, title: 'Inner radius' }
      )
      : h('span')
  ),
    n?.type === 'bool'
    && seg(
      n.op2,
      [
        ['union', 'union', 'Union'],
        ['subtract', 'subtract', 'Subtract'],
        ['intersect', 'intersect', 'Intersect'],
        ['exclude', 'exclude', 'Exclude']
      ],
      (v) => cmd.bool(v),
      'Boolean'
    ), drop(
      shared('blend', 'normal'),
      [
        'normal',
        'multiply',
        'screen',
        'overlay',
        'darken',
        'lighten',
        'color-dodge',
        'color-burn',
        'hard-light',
        'soft-light',
        'difference',
        'exclusion',
        'hue',
        'saturation',
        'color',
        'luminosity'
      ].map((b) => [
        b,
        b[0].toUpperCase() + b.slice(1).replace('-', ' ')
      ]),
      (v) => setAll('Blend mode', { blend: v === 'normal' ? undefined : v }),
      'Blend mode'
    ), all((x) => FRAMEISH.has(x.type))
  && h(
    'label.check',
    null,
    h('input', {
      type: 'checkbox',
      checked: shared((x) => x.clip !== false, true) === true,
      disabled: !E.canEdit,
      onchange: (e) => setAll('Clip content', { clip: e.target.checked ? true : false })
    }),
    ' Clip content'
  ), d().ofType('var').length && all((x) => FRAMEISH.has(x.type))
    ? h(
      'label.fl',
      null,
      'Colour mode',
      drop(
        shared('mode', ''),
        [['', 'Same as parent'], ...d().settings().modes.map((m) => [m.id, m.name])],
        (v) => setAll('Mode', { mode: v || undefined }),
        'Colour mode'
      )
    )
    : null));
  if (all((x) => x.type === 'text')) out.push(textSec(n || node(ids[0])));
  if (all((x) => !['group', 'html'].includes(x.type))) {
    out.push(paints('Fill', 'fills', { t: 'solid', c: '#d9d9e3' }));
    if (all((x) => x.type !== 'bool'))
      out.push(paints('Stroke', 'strokes', { t: 'solid', c: '#1b1b2f' }));
  }
  if (n?.type === 'html' && E.canEdit)
    out.push(sec(
      'HTML',
      null,
      h('button.btn', { onclick: () => cmd.htmlDialog(n.id) }, icon('code', 14), 'Edit HTML…')
    ));
  out.push(effectSec());
  if (all((x) => FRAMEISH.has(x.type)) && !virt) out.push(gridSec());
  if (E.canEdit && !virt && all((x) => x.parent === E.page && (FRAMEISH.has(x.type) || x.type === 'html')))
    out.push(sec(
      'Review status',
      null,
      drop(
        shared('status', 'Draft'),
        STATUS.map((s) => [s, s]),
        (v) => setAll('Status', { status: v === 'Draft' ? undefined : v }),
        'Review status'
      )
    ));
  out.push(exportSec(ids));
  return h('div', null, out);
}

function instanceSec(n) {
  const m = d().nodes[n.main],
    setId = m && node(m.parent)?.type === 'set' ? m.parent : null,
    vs = setId ? d().kids(setId).map((k) => ({ id: k, p: cmd.variantProps(node(k).name) })) : [],
    keys = [...new Set(vs.flatMap((v) => Object.keys(v.p)))],
    mine = m ? cmd.variantProps(m.name) : {};
  if (!m)
    return sec('Instance', null, h('p.hint', null, 'The main component was deleted.'));
  const choose = (k, val) => {
    const want = { ...mine, [k]: val },
      best = vs.filter((v) => v.p[k] === val).sort((a, b) => keys.filter((x) => b.p[x] === want[x]).length - keys.filter((x) => a.p[x] === want[x]).length)[0];
    if (best)
      cmd.swap(n.id, best.id);
  };
  return sec(
    setId ? node(setId).name : m.name,
    E.canEdit
    && [
      ibtn(
        'instance',
        'Swap component',
        (e) => {
          const list = d().ofType('component');
          menu(
            e.currentTarget,
            list.slice(0, 60).map((c) => ({
              label: node(c.parent)?.type === 'set' ? `${node(c.parent).name}: ${c.name}` : c.name,
              on: c.id === n.main,
              run: () => cmd.swap(n.id, c.id)
            }))
          );
        },
        { size: 14 }
      ),
      ibtn('reset', 'Reset overrides', cmd.resetInst, { size: 14 }),
      !d().isVirtual(n.id) && ibtn('link', 'Detach', cmd.detachAll, { size: 14 })
    ],
    m.desc && h('p.hint', null, m.desc),
    keys.map((k) => {
      const vals = [...new Set(vs.map((v) => v.p[k]).filter(Boolean))],
        b = vals.length === 2 && vals.every((v) => /^(true|false|on|off|yes|no)$/i.test(v));
      return h(
        'label.fl',
        null,
        k,
        b
          ? h('input', {
            type: 'checkbox',
            checked: /true|on|yes/i.test(mine[k]),
            disabled: !E.canEdit,
            onchange: () => choose(k, vals.find((v) => v !== mine[k]))
          })
          : drop(mine[k], vals.map((v) => [v, v]), (v) => choose(k, v), k)
      );
    }),
    texts(n.id)
  );
}

// The text inside an instance, editable without hunting for the layer
function texts(id) {
  const l = [];
  d().walk(id, (x) => {
    if (x.type === 'text' && x.vis !== false) l.push(x);
    return l.length < 8;
  });
  return l.slice(0, 8).map((x) => h(
    'label.fl',
    null,
    x.name.slice(0, 24),
    h('input', {
      value: x.text,
      disabled: !E.canEdit,
      onchange: (e) => edit('Text', () => d().set(x.id, { text: e.target.value }))
    })
  ));
}

function variantSec(n) {
  const pr = cmd.variantProps(n.name),
    write = (p) => edit('Variant', () => d().set(n.id, { name: Object.entries(p).map((x) => x.join('=')).join(', ') }));
  return sec(
    'Variant',
    E.canEdit && ibtn('plus', 'Add another variant', cmd.variants, { size: 14 }),
    Object.entries(pr).map(([k, v]) => h(
      'div.frow',
      null,
      h('input', {
        value: k,
        'aria-label': 'Property',
        disabled: !E.canEdit,
        onchange: (e) => {
          const nk = e.target.value.replace(/[=,]/g, '').trim();
          if (nk)
            edit('Variant property', () => d().kids(n.parent).forEach((c) => {
              const p = cmd.variantProps(node(c).name);
              if (k in p)
                d().set(c, { name: Object.entries(p).map(([a, b]) => `${a === k ? nk : a}=${b}`).join(', ') });
            }));
        }
      }),
      h('input', {
        value: v,
        'aria-label': 'Value',
        disabled: !E.canEdit,
        onchange: (e) => {
          const nv = e.target.value.replace(/[=,]/g, '').trim();
          if (nv) write({ ...pr, [k]: nv });
        }
      })
    )),
    E.canEdit
    && h(
      'button.btn',
      {
        onclick: async () => {
          const k = await ask('New property', { label: 'Name, for example Size' });
          if (k)
            edit('Add property', () => d().kids(n.parent).forEach((c) => d().set(c, { name: `${node(c).name}, ${k.replace(/[=,]/g, '')}=Default` })));
        }
      },
      'Add property'
    )
  );
}

function autoSec(n, all) {
  const has = all((x) => !!x.al),
    al = n.al || {},
    S = (p, o) => setAll('Auto layout', (x) => ({ al: { ...x.al, ...p } }), o);
  if (!has)
    return sec('Auto layout', E.canEdit && ibtn('plus', 'Add auto layout (Shift+A)', cmd.autoLayout, { size: 14 }));
  const cell = (r, c) => {
    const H = al.dir !== 'v', V = ['min', 'center', 'max'], j = V[H ? c : r], a = V[H ? r : c];
    return h(
      `button${(al.just || 'min') === j && (al.align || 'min') === a ? '.on' : ''}`,
      {
        'aria-label': `Align ${['top', 'middle', 'bottom'][r]} ${['left', 'centre', 'right'][c]}`,
        disabled: !E.canEdit,
        onclick: () => S({ just: j, align: a })
      }
    );
  };
  return sec(
    'Auto layout',
    E.canEdit && ibtn('minus', 'Remove auto layout', cmd.autoLayout, { size: 14 }),
    h(
      'div.frow',
      null,
      seg(
        al.wrap ? 'wrap' : al.dir || 'h',
        [['h', 'row', 'Horizontal'], ['v', 'col', 'Vertical'], ['wrap', 'wrap', 'Wrap']],
        (v) => {
          S({ dir: v === 'v' ? 'v' : 'h', wrap: v === 'wrap' || undefined });
          if (v === 'wrap')
            setAll('Auto layout', { sx: 'fixed' });
        },
        'Direction'
      ),
      h('div.agrid9', null, [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => cell(r, c))))
    ),
    g2(
      num('gap', al.gap === 'auto' ? 'Auto' : al.gap || 0, (v, o) => S({ gap: v }, o), { title: 'Gap between items' }),
      drop(
        al.gap === 'auto' ? 'auto' : 'fixed',
        [['fixed', 'Packed'], ['auto', 'Space between']],
        (v) => S({ gap: v === 'auto' ? 'auto' : 10 }),
        'Spacing'
      )
    ),
    h(
      'div.g4',
      null,
      [['pl', 'L', 'Left'], ['pt', 'T', 'Top'], ['pr', 'R', 'Right'], ['pb', 'B', 'Bottom']].map(([k, l, t]) => num(
        l,
        al[k] || 0,
        (v, o) => S({ [k]: v }, o),
        { min: 0, title: `${t} padding` }
      ))
    )
  );
}

function textSec(n) {
  const ts = d().ofType('tstyle').sort((a, b) => a.i - b.i),
    ids = sel(), // fonts load first, and something else may be selected by then
    T = (k) => (v, o) => setAll('Text', { [k]: v, ts: undefined }, { ...o, ids }),
    W = { 400: 'Regular', 500: 'Medium', 600: 'Semi bold', 700: 'Bold' },
    KEYS = ['ff', 'fs', 'fw', 'lh', 'ls', 'tcase', 'deco', 'italic'];
  return sec('Text', E.canEdit
    && ibtn(
      'plus',
      'Save as text style',
      async () => {
        const v = await ask('New text style', { value: n.name.slice(0, 30) });
        if (v)
          edit('Text style', () => {
            const id = uid();
            d().raw({
              [id]: {
                type: 'tstyle',
                name: v,
                i: Date.now(),
                v: Object.fromEntries(KEYS.map((k) => [k, n[k] ?? null]))
              }
            });
            d().set(n.id, { ts: id });
          });
      },
      { size: 14 }
    ), ts.length
    ? drop(
      shared('ts', ''),
      [['', 'No style'], ...ts.map((t) => [t.id, t.name])],
      async (v) => {
        if (!v) return setAll('Text style', { ts: undefined });
        const s = node(v).v;
        await loadFont(s.ff);
        setAll('Text style', {
          ...Object.fromEntries(KEYS.map((k) => [k, s[k] ?? undefined])),
          ts: v
        }, { ids });
      },
      'Text style'
    )
    : null,
    drop(
      shared('ff', 'Inter'),
      [['Inter', 'Inter'], ...Object.keys(GOOGLE).sort().map((f) => [f, f]), ...SYSTEM.map((f) => [f, f])],
      async (v) => {
        await loadFont(v);
        T('ff')(v);
      },
      'Font'
    ), g2(
      drop(String(shared('fw', 400)), Object.entries(W), (v) => T('fw')(+v), 'Weight'),
      num('S', shared('fs', 16), T('fs'), { min: 1, max: 999, title: 'Font size' })
    ), g2(
      num('↕', shared((x) => lineH(x), 20), T('lh'), { min: 1, title: 'Line height' }),
      num('↔', shared('ls', 0), T('ls'), { step: 0.1, title: 'Letter spacing' })
    ),
    h(
      'div.frow',
      null,
      seg(
        shared('ta', 'left'),
        [['left', 'tl', 'Align left'], ['center', 'tc', 'Align centre'], ['right', 'tr', 'Align right']],
        P('ta', 'Text align'),
        'Text align'
      ),
      seg(
        shared('tva', 'top'),
        [['top', 'vt', 'Top'], ['middle', 'vm', 'Middle'], ['bottom', 'vb', 'Bottom']],
        P('tva', 'Text align'),
        'Vertical align'
      )
    ), g2(
      drop(
        shared('tcase', ''),
        [['', 'As typed'], ['upper', 'UPPERCASE'], ['lower', 'lowercase'], ['title', 'Title Case']],
        (v) => T('tcase')(v || undefined),
        'Letter case'
      ),
      drop(
        shared((x) => (x.italic ? 'italic' : x.deco || ''), ''),
        [['', 'Plain'], ['italic', 'Italic'], ['underline', 'Underline'], ['line-through', 'Strikethrough']],
        (v) => setAll('Text', {
          italic: v === 'italic' || undefined,
          deco: v && v !== 'italic' ? v : undefined,
          ts: undefined
        }),
        'Decoration'
      )
    ), E.sel.size === 1
    && E.canEdit
  && h('button.btn', { onclick: () => editText(n.id) }, 'Edit text'));
}

function effectSec() {
  const v = shared('fx', []),
    ids = sel(),
    up = (i, f, o) => setAll('Effect', (n) => ({ fx: (n.fx || []).map((x, j) => (j === i ? f : x)) }), { ...o, ids }),
    add = (e) => menu(
      e.currentTarget,
      [
        ['drop', 'Drop shadow', { x: 0, y: 4, blur: 16, spread: 0, c: '#10182b', o: 0.16 }],
        ['inner', 'Inner shadow', { x: 0, y: 2, blur: 4, spread: 0, c: '#10182b', o: 0.2 }],
        ['blur', 'Layer blur', { blur: 8 }]
      ].map(([t, l, f]) => ({
        label: l,
        run: () => setAll('Add effect', (n) => ({ fx: [...(n.fx || []), { t, ...f }] }))
      }))
    );
  return sec(
    'Effects',
    E.canEdit && ibtn('plus', 'Add effect', add, { size: 14 }),
    v === MIX
      ? h('p.hint', null, 'Mixed')
      : v.map((f, i) => h(
        `div.fx${f.off ? '.dim' : ''}`,
        null,
        h(
          'div.paint',
          null,
          f.t !== 'blur'
          && swatch(
            { t: 'solid', c: f.c, o: f.o, var: f.var },
            (x) => up(i, { ...f, c: x.c, o: x.o, var: x.var }, { merge: `fx${i}`, hold: true }),
            { kinds: ['solid'] }
          ),
          h('span.grow', null, { drop: 'Drop shadow', inner: 'Inner shadow', blur: 'Layer blur' }[f.t]),
          E.canEdit
          && ibtn(
            f.off ? 'eyeoff' : 'eye',
            f.off ? 'Show' : 'Hide',
            () => up(i, { ...f, off: f.off ? undefined : true }),
            { size: 14 }
          ),
          E.canEdit
          && ibtn(
            'minus',
            'Remove effect',
            () => setAll('Remove effect', (n) => ({ fx: n.fx.filter((_, j) => j !== i) })),
            { size: 14 }
          )
        ),
        h(
          'div.g4',
          null,
          (f.t === 'blur'
            ? [['B', 'blur', 'Blur']]
            : [['X', 'x', 'X'], ['Y', 'y', 'Y'], ['B', 'blur', 'Blur'], ['S', 'spread', 'Spread']]).map(([l, k, t]) => num(
              l,
              f[k] || 0,
              (x, o) => up(i, { ...f, [k]: x }, o),
              { min: k === 'blur' ? 0 : -999, title: `${t} (effect ${i + 1})` }
            ))
        )
      ))
  );
}

function gridSec() {
  const v = shared('grids', []),
    up = (i, g, o) => setAll('Layout grid', (n) => ({ grids: n.grids.map((x, j) => (j === i ? g : x)) }), o);
  return sec(
    'Layout grid',
    E.canEdit
    && ibtn(
      'plus',
      'Add layout grid',
      () => setAll('Layout grid', (n) => ({
        grids: [
          ...(n.grids || []),
          { t: 'cols', count: n.w > 700 ? 12 : 4, gutter: 16, margin: 16 }
        ]
      })),
      { size: 14 }
    ),
    v === MIX
      ? h('p.hint', null, 'Mixed')
      : v.map((g, i) => h(
        'div.fx',
        null,
        h(
          'div.paint',
          null,
          drop(
            g.t,
            [['cols', 'Columns'], ['rows', 'Rows'], ['grid', 'Grid']],
            (t) => up(i, t === 'grid' ? { t, size: 8 } : { count: 4, gutter: 16, margin: 16, ...g, t }),
            'Grid type'
          ),
          h('span.grow'),
          E.canEdit
          && ibtn(
            g.off ? 'eyeoff' : 'eye',
            'Show or hide',
            () => up(i, { ...g, off: g.off ? undefined : true }),
            { size: 14 }
          ),
          E.canEdit
          && ibtn(
            'minus',
            'Remove grid',
            () => setAll('Remove grid', (n) => ({ grids: n.grids.filter((_, j) => j !== i) })),
            { size: 14 }
          )
        ),
        h(
          'div.g3',
          null,
          (g.t === 'grid'
            ? [['#', 'size', 'Size', 1]]
            : [['#', 'count', 'Count', 1], ['G', 'gutter', 'Gutter', 0], ['M', 'margin', 'Margin', 0]]).map(([l, k, t, mn]) => num(
              l,
              g[k],
              (x, o) => up(i, { ...g, [k]: x }, o),
              { min: mn, title: `${t} (grid ${i + 1})` }
            ))
        )
      ))
  );
}

let exp = { fmt: 'png', scale: 2 };

const exportSec = (ids) => sec(
  'Export',
  null,
  h(
    'div.frow',
    null,
    h(
      'select',
      { 'aria-label': 'Size', onchange: (e) => { exp.scale = +e.target.value; } },
      [0.5, 1, 2, 3, 4].map((s) => h('option', { value: s, selected: exp.scale === s }, `${s}x`))
    ),
    h(
      'select',
      { 'aria-label': 'Format', onchange: (e) => { exp.fmt = e.target.value; } },
      ['png', 'jpg', 'svg', 'pdf'].map((f) => h('option', { value: f, selected: exp.fmt === f }, f.toUpperCase()))
    ),
    h(
      'button.btn.grow',
      { onclick: () => attempt(() => exportIds(ids, exp.fmt, exp.scale)) },
      icon('download', 14),
      ids.length > 1 ? `Export ${ids.length}` : 'Export'
    )
  )
);

/* ---------- Prototype ---------- */
const TRIG = [['click', 'On click'], ['hover', 'While hovering'], ['down', 'On press'], ['delay', 'After delay']],
  DO = [
    ['go', 'Go to'],
    ['overlay', 'Open overlay'],
    ['close', 'Close overlay'],
    ['back', 'Go back'],
    ['url', 'Open link']
  ],
  ANIM = [
    ['instant', 'Instant'],
    ['dissolve', 'Dissolve'],
    ['smart', 'Smart animate'],
    ['push-left', 'Push left'],
    ['push-right', 'Push right'],
    ['push-up', 'Push up'],
    ['push-down', 'Push down'],
    ['slide-left', 'Slide in from right'],
    ['slide-right', 'Slide in from left'],
    ['slide-up', 'Slide in from bottom'],
    ['slide-down', 'Slide in from top']
  ];

function proto() {
  const n = one(), flows = d().pages().flatMap((p) => d().kids(p.id).map(node).filter((x) => x.flow));
  if (!n)
    return h(
      'div',
      null,
      sec(
        'Flows',
        null,
        flows.length
          ? flows.map((f) => h(
            'div.row.tsr',
            null,
            h(
              'button.lnk.grow',
              {
                onclick: () => {
                  const pg = d().pageOf(f.id);
                  if (pg !== E.page) emit('goto-page', pg);
                  select(f.id);
                  fit([f.id], 1);
                }
              },
              icon('flag', 14),
              f.flow
            ),
            ibtn('play', `Play ${f.flow}`, () => cmd.play(f.id), { size: 14 })
          ))
          : h('p.hint', null, 'Select a frame to start a flow from it.')
      ),
      sec(
        'Connections',
        null,
        h(
          'p.hint',
          null,
          `${linksOnPage().length} on this page. Select a layer and drag its round handle to another frame to connect them.`
        )
      )
    );
  const top = n.parent === E.page && FRAMEISH.has(n.type),
    list = n.proto || [],
    S = (p) => edit('Prototype', () => d().set(n.id, { proto: p.length ? p : undefined })),
    up = (i, p) => S(list.map((x, j) => (j === i ? { ...x, ...p } : x))),
    targets = d().pages().flatMap((p) => d().kids(p.id).map(node).filter((x) => FRAMEISH.has(x.type) || x.type === 'html').map((x) =>
      [x.id, d().pages().length > 1 ? `${p.name} / ${x.name}` : x.name]));
  return h('div', null, h('div.selh', null, icon(iconOf(n), 16), h('b', null, n.name)), top
    && sec(
      'Flow start',
      E.canEdit
      && ibtn(
        n.flow ? 'minus' : 'plus',
        n.flow ? 'Remove flow' : 'Start a flow here',
        () => edit('Flow', () => d().set(n.id, { flow: n.flow ? undefined : `Flow ${flows.length + 1}` })),
        { size: 14 }
      ),
      n.flow
      && h(
        'div.frow',
        null,
        h('input', {
          value: n.flow,
          'aria-label': 'Flow name',
          disabled: !E.canEdit,
          onchange: (e) => edit('Flow', () => d().set(n.id, { flow: e.target.value.trim() || n.flow }))
        }),
        ibtn('play', 'Play', () => cmd.play(n.id))
      )
    ),
    sec(
      'Interactions',
      E.canEdit
      && ibtn(
        'plus',
        'Add interaction',
        () => S([
          ...list,
          {
            on: 'click',
            do: 'go',
            to: targets.find((t) => t[0] !== n.id && !d().contains(t[0], n.id))?.[0],
            anim: 'instant',
            ms: 300
          }
        ]),
        { size: 14 }
      ),
      list.length
        ? list.map((a, i) => h(
          'div.fx',
          null,
          h(
            'div.paint',
            null,
            drop(a.on, TRIG, (v) => up(i, { on: v, ...(v === 'delay' ? { wait: a.wait || 800 } : {}) }), 'Trigger'),
            a.on === 'delay'
            && num('⏱', a.wait || 0, (v) => up(i, { wait: v }), { min: 0, step: 100, unit: 'ms', title: 'Delay' }),
            E.canEdit && ibtn('minus', 'Remove interaction', () => S(list.filter((_, j) => j !== i)), { size: 14 })
          ),
          g2(
            drop(a.do, DO, (v) => up(i, { do: v }), 'Action'),
            ['go', 'overlay'].includes(a.do)
              ? drop(
                a.to || '',
                [['', 'Choose a frame'], ...targets],
                (v) => up(i, { to: v || undefined }),
                'Destination'
              )
              : a.do === 'url'
                ? h('input', {
                  value: a.url || '',
                  placeholder: 'https://',
                  'aria-label': 'Link',
                  onchange: (e) => up(i, { url: e.target.value.trim() })
                })
                : h('span')
          ),
          ['go', 'overlay'].includes(a.do)
          && g2(
            drop(a.anim || 'instant', ANIM, (v) => up(i, { anim: v }), 'Animation'),
            a.anim && a.anim !== 'instant'
              ? num(
                '⏱',
                a.ms || 300,
                (v) => up(i, { ms: v }),
                { min: 0, max: 5000, step: 50, unit: 'ms', title: 'Duration' }
              )
              : h('span')
          )
        ))
        : h('p.hint', null, 'Add an interaction, or drag the round handle on the canvas to another frame.')
    ), FRAMEISH.has(n.type)
  && sec(
    'Scrolling',
    null,
    drop(
      n.scroll || '',
      [['', 'No scrolling'], ['v', 'Vertical'], ['h', 'Horizontal'], ['both', 'Both']],
      (v) => edit('Scrolling', () => d().set(n.id, { scroll: v || undefined })),
      'Scrolling'
    ),
    h('p.hint', null, 'Content that is larger than the frame scrolls when you play.')
  ));
}

/* ---------- Inspect ---------- */
function inspect() {
  const n = one();
  if (!n)
    return h(
      'div.empty',
      null,
      icon('code', 22),
      h(
        'p',
        null,
        E.sel.size
          ? 'Select one layer to inspect it.'
          : 'Select a layer to see its size, colours and CSS. Hold Alt and point at another layer to measure the distance.'
      )
    );
  const kv = (k, v) => v !== undefined
    && v !== ''
    && h(
      'div.kv',
      null,
      h('span', null, k),
      h('button', { title: 'Copy', onclick: () => copy(String(v)) }, String(v))
    ),
    cs = new Map(),
    mode = d().modeOf(n.id),
    add = (x) => [...(x.fills || []), ...(x.strokes || [])].forEach((f) => {
      if (!f.off && (!f.t || f.t === 'solid')) {
        const c = colorOf(d(), f, mode);
        cs.set(c + (f.var || ''), {
          c,
          name: f.var && node(f.var)?.name
        });
      }
    });
  add(n);
  d().walk(n.id, (x) => {
    add(x);
    return cs.size < 40;
  });
  const main = n.main && d().nodes[n.main],
    code = css(n.id),
    up = d().up(n.id).slice(0, -1).reverse().map((i) => node(i).name);
  return h(
    'div',
    null,
    h('div.selh', null, icon(iconOf(n), 16), h('b', null, n.name)),
    sec(
      'Layer',
      null,
      up.length ? h('p.hint', null, up.join(' / ')) : null,
      kv(
        'Type',
        { rect: 'Rectangle', html: 'HTML screen', set: 'Variants', bool: 'Boolean group' }[n.type]
        || n.type[0].toUpperCase() + n.type.slice(1)
      ),
      main && kv('Component', main.name),
      kv('Size', `${r2(n.w)} × ${r2(n.h)}`),
      kv('Position', `${r2(n.x)}, ${r2(n.y)}`),
      n.al && kv('Padding', [n.al.pt, n.al.pr, n.al.pb, n.al.pl].map((x) => x || 0).join(' ')),
      n.al && kv('Gap', n.al.gap === 'auto' ? 'Space between' : n.al.gap || 0),
      n.r && kv('Radius', Array.isArray(n.r) ? n.r.join(' ') : n.r),
      n.parent === E.page && FRAMEISH.has(n.type) && kv('Status', n.status || 'Draft')
    ),
    n.type === 'text'
    && sec(
      'Text',
      null,
      kv('Content', n.text),
      kv('Font', `${n.ff || 'Inter'} ${n.fw || 400}`),
      kv('Size / line', `${n.fs} / ${lineH(n)}`),
      n.ts && node(n.ts) && kv('Style', node(n.ts).name)
    ),
    cs.size
      ? sec(
        'Colours',
        null,
        [...cs.values()].map((c) => h(
          'button.row',
          { title: 'Copy', onclick: () => copy(c.c) },
          h('i.sw', { style: { background: c.c } }),
          c.name || c.c.toUpperCase(),
          c.name && h('small', null, c.c.toUpperCase())
        ))
      )
      : null,
    sec(
      'CSS',
      ibtn('file', 'Copy CSS', () => copy(code, 'CSS copied'), { size: 14 }),
      h('pre.code', { tabindex: 0 }, code)
    ),
    exportSec([n.id])
  );
}

on('hover', () => redraw([]));
