/* Prototype player. Works for signed-in people (?id=) and for public view-only links (?s=). */
import { E, loadFonts } from './state.js';
import { $, h, icon, ibtn, api, theme, logo, toast } from './ui.js';
import { Doc } from './model.js';
import { renderNode, colorOf } from './render.js';
import { FRAMEISH } from './model.js';
import { assetUrl, setShare } from './exporter.js';

theme();

const q = new URLSearchParams(location.search),
  P = { stack: [], over: [], cur: null, flow: null, scale: 'fit', timer: null, busy: false };

let doc;

const node = (i) => doc.get(i),
  mode = (i) => doc.modeOf(i),
  ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const topOf = (i) => {
  let k = i;
  while (node(k) && node(node(k).parent)?.type !== 'page') k = node(k).parent;
  return k;
};

function screen(id) {
  const n = node(id),
    el = h('div.scr', { 'data-screen': id, style: { width: `${n.w}px`, height: `${n.h}px` } });
  el.innerHTML = svg(id);
  return el;
}

// Sizes come from the file, so make sure they are numbers before they become HTML
const svg = (id) => {
  const n = node(id), w = +n.w || 0, hh = +n.h || 0;
  return `<svg width="${w}" height="${hh}" viewBox="0 0 ${w} ${hh}">${inner(id)}</svg>`;
};

const inner = (id) => {
  const keep = doc.tmp;
  doc.tmp = { ...keep, [id]: { ...keep?.[id], x: 0, y: 0, rot: 0 } };
  doc.cache = new Map();
  const s = renderNode(
    { doc, asset: assetUrl, play: true },
    id,
    mode(id)
  );
  doc.tmp = keep;
  doc.cache = new Map();
  return s;
};

const flows = () => doc.pages().flatMap((p) => doc.kids(p.id).map(node).filter((n) => n.flow));

const framesOf = (pg) => doc.kids(pg).map(node).filter((n) => (FRAMEISH.has(n.type) || n.type === 'html') && n.vis !== false).sort((a, b) => (Math.abs(a.y - b.y) > 60
  ? a.y - b.y
  : a.x - b.x));

function layout() {
  const n = node(P.cur);
  if (!n) return;
  const r = $('#stagep').getBoundingClientRect(),
    k = P.scale === 'fit'
      ? Math.min(1, (r.width - 48) / n.w, (r.height - 48) / n.h)
      : P.scale === 'width' ? (r.width - 48) / n.w : 1,
    d = $('#device');
  Object.assign(d.style, {
    width: `${n.w}px`,
    height: `${n.h}px`,
    transform: `scale(${k})`
  });
  Object.assign($('#fitbox').style, {
    width: `${n.w * k}px`,
    height: `${n.h * k}px`
  });
}

function scrolls(root) {
  root.querySelectorAll('[data-scroll]').forEach((g) => {
    const id = g.dataset.scroll,
      n = node(id),
      ks = doc.kids(id).map(node).filter((x) => x.vis !== false),
      W = Math.max(n.w, ...ks.map((k) => k.x + k.w)),
      H = Math.max(n.h, ...ks.map((k) => k.y + k.h)),
      mx = n.scroll !== 'v' ? W - n.w : 0,
      my = n.scroll !== 'h' ? H - n.h : 0;
    let x = 0,
      y = 0,
      drag = null;
    const host = g.closest('[data-id]'),
      put = (a, b) => {
        x = Math.max(0, Math.min(mx, a));
        y = Math.max(0, Math.min(my, b));
        g.setAttribute('transform', `translate(${-x} ${-y})`);
      };
    if (mx <= 0 && my <= 0)
      return;
    host.addEventListener(
      'wheel',
      (e) => {
        const px = x, py = y;
        put(x + (e.shiftKey ? e.deltaY : e.deltaX), y + (e.shiftKey ? 0 : e.deltaY));
        if (px !== x || py !== y) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      { passive: false }
    );
    host.addEventListener('pointerdown', (e) => { drag = { cx: e.clientX, cy: e.clientY, x, y }; });
    addEventListener('pointermove', (e) => {
      if (!drag || !host.isConnected)
        return;
      const k = $('#device').getBoundingClientRect().width / node(P.cur).w;
      if (Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy) > 4)
        P.dragged = true;
      put(
        drag.x - (e.clientX - drag.cx) / k,
        drag.y - (e.clientY - drag.cy) / k
      );
    });
    addEventListener('pointerup', () => {
      drag = null;
    });
  });
}

function mount(id, el = screen(id)) {
  P.cur = id;
  $('#base').replaceChildren(el);
  scrolls(el);
  layout();
  after(id);
  head();
}

function after(id) {
  clearTimeout(P.timer);
  const find = [id];
  doc.walk(id, (n) => { find.push(n.id); });
  for (const i of find) {
    const a = (node(i).proto || []).find((x) => x.on === 'delay');
    if (a) {
      P.timer = setTimeout(() => run(a, i), a.wait || 0);
      break;
    }
  }
}

function head() {
  const n = node(P.cur);
  $('#title').textContent = n.name;
  const fr = framesOf(doc.pageOf(P.cur));
  $('#count').textContent = `${fr.findIndex((f) => f.id === P.cur) + 1} / ${fr.length}`;
  document.title = `${n.name} · ${E.file.name}`;
}

async function to(id, anim = 'instant', ms = 300, back) {
  if (!node(id) || P.busy) return;
  closeOverlays();
  if (id === P.cur) return;
  const from = P.cur;
  if (!back)
    P.stack.push({ id: from, anim, ms });
  if (calm)
    anim = 'instant';
  if (anim === 'instant')
    return mount(id);
  P.busy = true;
  const base = $('#base'),
    a = base.firstElementChild;
  try {
    if (anim === 'smart') {
      await smart(from, id, ms);
      mount(id);
      return;
    }
    const b = screen(id),
      W = node(id).w,
      H = node(id).h;
    base.append(b);
    P.cur = id;
    layout();
    const dir = anim.split('-')[1],
      [dx, dy] = { left: [W, 0], right: [-W, 0], up: [0, H], down: [0, -H] }[dir] || [0, 0],
      opt = { duration: ms, easing: 'cubic-bezier(.3,0,.15,1)', fill: 'both' };
    const run1 = [];
    if (anim === 'dissolve')
      run1.push(b.animate([{ opacity: 0 }, { opacity: 1 }], opt));
    else {
      run1.push(b.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], opt));
      if (anim.startsWith('push'))
        run1.push(a.animate([{ transform: 'none' }, { transform: `translate(${-dx}px,${-dy}px)` }], opt));
    }
    await Promise.all(run1.map((r) => r.finished.catch(() => { })));
    mount(id);
  } finally {
    P.busy = false;
  }
}

/* Smart animate: layers with the same name and place in the tree move, resize, fade and change colour between the two frames */
function smart(from, id, ms) {
  const keys = (root) => {
    const m = new Map(),
      go = (k, p) => {
        const seen = {};
        for (const c of doc.kids(k)) {
          const n = node(c),
            b = `${p}/${n.name}`,
            i = (seen[b] = (seen[b] || 0) + 1);
          m.set(`${b}#${i}`, c);
          go(c, `${b}#${i}`);
        }
      };
    go(root, '');
    m.set('', root);
    return m;
  },
    A = keys(from),
    B = keys(id),
    pairs = [],
    mix = (a, b, t) => a + (b - a) * t,
    rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)),
    col = (a, b, t) =>
      `#${rgb(a).map((v, i) => Math.round(mix(v, rgb(b)[i], t)).toString(16).padStart(2, '0')).join('')}`;
  for (const [k, b] of B) {
    const a = A.get(k), y = { ...node(b) };
    if (a)
      pairs.push([b, { ...node(a) }, y, mode(a), mode(b)]);
    else pairs.push([b, { ...y, op: 0 }, y, mode(b), mode(b)]);
  }
  const t0 = performance.now();
  return new Promise((res) => {
    const step = (now) => {
      const t = Math.min(1, (now - t0) / Math.max(1, ms)),
        e = ease(t),
        tmp = {};
      for (const [b, x, y, ma, mb] of pairs) {
        const o = {};
        for (const k of ['x', 'y', 'w', 'h', 'rot', 'fs', 'sw'])
          if (typeof y[k] === 'number' || typeof x[k] === 'number') o[k] = mix(x[k] || 0, y[k] || 0, e);
        o.op = mix(x.op ?? 1, y.op ?? 1, e);
        if (typeof (x.r || 0) === 'number' && typeof (y.r || 0) === 'number')
          o.r = mix(x.r || 0, y.r || 0, e);
        if (x.fills?.length === y.fills?.length && y.fills)
          o.fills = y.fills.map((f, i) => {
            const g = x.fills[i];
            return (!f.t || f.t === 'solid') && (!g.t || g.t === 'solid')
              ? {
                t: 'solid',
                c: col(colorOf(doc, g, ma), colorOf(doc, f, mb), e),
                o: mix(g.o ?? 1, f.o ?? 1, e),
                off: f.off
              }
              : f;
          });
        if (y.type === 'vector') {
          delete o.w;
          delete o.h;
        }
        if (y.type === 'text') {
          o.w = y.w;
          o.h = y.h;
          if (x.fs === y.fs)
            delete o.fs;
        }
        tmp[b] = o;
      }
      doc.tmp = tmp;
      doc.cache = new Map();
      $('#base').firstElementChild.innerHTML = svg(id);
      if (t < 1)
        requestAnimationFrame(step);
      else {
        doc.tmp = null;
        doc.cache = new Map();
        res();
      }
    };
    requestAnimationFrame(step);
  });
}

function overlayOpen(id, anim, ms) {
  if (!node(id)) return;
  const n = node(id),
    c = node(P.cur),
    el = screen(id),
    up = /up$/.test(anim || ''),
    wrap = h('div.ovl', {
      onclick: (e) => {
        if (e.target === wrap) {
          e.stopPropagation();
          closeOverlays();
        }
      }
    }, el);
  if (n.h < c.h * 0.9 && (up || n.w >= c.w * 0.98))
    wrap.classList.add('sheet');
  $('#overs').append(wrap);
  P.over.push(wrap);
  scrolls(el);
  after(id);
  if (!calm && anim && anim !== 'instant')
    el.animate(
      anim === 'dissolve' || anim === 'smart'
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
          {
            transform: `translate(${{ left: '100%', right: '-100%' }[anim.split('-')[1]] || 0},${{
              up: '100%',
              down: '-100%'
            }[anim.split('-')[1]] || 0})`
          },
          { transform: 'none' }
        ],
      { duration: ms || 300, easing: 'cubic-bezier(.2,0,0,1)' }
    );
}

const closeOverlays = () => { P.over.splice(0).forEach((e) => e.remove()); };

function goBack() {
  if (P.over.length) return P.over.pop().remove();
  if (P.busy) return;
  const s = P.stack.pop();
  if (s) {
    const f = { left: 'right', right: 'left', up: 'down', down: 'up' },
      [a, b] = (s.anim || '').split('-');
    to(s.id, b
      ? `${a}-${f[b]}`
      : s.anim, s.ms, true);
  }
}

function run(a) {
  if (a.do === 'go')
    to(a.to, a.anim, a.ms);
  else if (a.do === 'overlay')
    overlayOpen(a.to, a.anim, a.ms);
  else if (a.do === 'close')
    P.over.pop()?.remove();
  else if (a.do === 'back')
    goBack();
  else if (a.do === 'url' && /^(https?:|mailto:|tel:)/i.test(a.url || ''))
    window.open(a.url, '_blank', 'noopener,noreferrer');
}

function findAct(el, on) {
  let g = el.closest('[data-id]');
  while (g) {
    const a = (node(g.dataset.id)?.proto || []).find((x) => x.on === on);
    if (a)
      return [a, g.dataset.id];
    g = g.parentNode.closest?.('[data-id]');
  }
  return null;
}

function hints() {
  const d = $('#device').getBoundingClientRect(), k = d.width / node(P.cur).w;
  const top = P.over.at(-1) || $('#base');
  top.querySelectorAll('[data-id]').forEach((g) => {
    if (!(node(g.dataset.id)?.proto || []).some((x) => x.on === 'click'))
      return;
    const r = g.getBoundingClientRect(),
      e = h('i.hint', {
        style: {
          left: `${(r.left - d.left) / k}px`,
          top: `${(r.top - d.top) / k}px`,
          width: `${r.width / k}px`,
          height: `${r.height / k}px`
        }
      });
    $('#hints').append(e);
    setTimeout(() => e.remove(), 650);
  });
}

let hov = null;
const within = (r, e) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;

function unhover() {
  const h1 = hov;
  hov = null;
  if (h1.ov) {
    P.over = P.over.filter((o) => o !== h1.ov);
    h1.ov.remove();
  } else if (h1.shown === P.cur) {
    P.stack.pop();
    to(h1.back, 'instant', 0, true);
  }
}

function events() {
  const dev = $('#device');
  dev.addEventListener('pointerdown', (e) => {
    P.dragged = false;
    const f = findAct(e.target, 'down');
    if (f)
      run(f[0]);
  });
  dev.addEventListener('click', (e) => {
    if (P.dragged)
      return;
    const f = findAct(e.target, 'click');
    if (f)
      run(f[0]);
    else if (!e.target.closest('.ovl') || e.target.closest('.scr')) hints();
  });
  dev.addEventListener('pointermove', (e) => {
    dev.style.cursor = findAct(e.target, 'click') ? 'pointer' : '';
    const f = findAct(e.target, 'hover'),
      id = f?.[1];
    if (hov && !P.busy && !within(hov.r, e)) unhover();
    if (f && !hov && !P.busy) {
      // The layer itself may be gone once the next frame shows, so remember the area it covered
      const r = e.target.closest(`[data-id="${CSS.escape(id)}"]`).getBoundingClientRect();
      if (f[0].do === 'overlay') {
        const had = P.over.length;
        overlayOpen(f[0].to, f[0].anim, f[0].ms);
        if (P.over.length > had) {
          hov = { r, ov: P.over.at(-1) };
          hov.ov.style.pointerEvents = 'none';
        }
      } else if (f[0].do === 'go' && node(f[0].to) && f[0].to !== P.cur) {
        hov = { r, back: P.cur, shown: f[0].to };
        to(f[0].to, f[0].anim, f[0].ms);
      }
    }
  });
  dev.addEventListener('pointerleave', () => { if (hov && !P.busy) unhover(); });
  document.addEventListener('keydown', (e) => {
    if (/SELECT|INPUT/.test(document.activeElement?.tagName)) return;
    const fr = framesOf(doc.pageOf(P.cur)),
      i = fr.findIndex((f) => f.id === P.cur);
    if ([
      'ArrowRight',
      ' ',
      'PageDown'
    ].includes(e.key)) {
      e.preventDefault();
      if (fr[i + 1])
        to(fr[i + 1].id);
    } else if ([
      'ArrowLeft',
      'PageUp'
    ].includes(e.key)) {
      if (fr[i - 1])
        to(fr[i - 1].id);
    } else if (e.key.toLowerCase() === 'r')
      restart();
    else if (e.key === 'Backspace')
      goBack();
    else if (e.key.toLowerCase() === 'f')
      full();
    else if (e.key === 'Escape' && !document.fullscreenElement && P.over.length) closeOverlays();
  });
}

const restart = () => {
  P.stack = [];
  closeOverlays();
  mount(P.start);
},
  full = () => (document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen().catch(() => toast('Full screen is not available')));

async function start() {
  const s = q.get('s'), id = q.get('id');
  let f;
  try {
    f = s
      ? await api('GET', `share/${encodeURIComponent(s)}`)
      : await api('GET', `files/${encodeURIComponent(id || '')}`);
  } catch (e) {
    $('#load').replaceChildren(
      h('img', { src: '/img/mark.svg', alt: '', width: 44 }),
      h('p', null, e.message)
    );
    return;
  }
  if (s)
    setShare(s);
  E.file = f.file;
  doc = E.doc = new Doc(f.nodes);
  await loadFonts(doc);
  const pg = q.get('page'), want = q.get('start'), fl = flows(), all = doc.pages().flatMap((p) => framesOf(p.id));
  P.start = (want && node(want) && topOf(want))
    || (pg && fl.find((x) => x.parent === pg)?.id)
    || fl[0]?.id
    || (pg && framesOf(pg)[0]?.id)
    || all[0]?.id;
  if (!P.start) {
    $('#load').replaceChildren(h(
      'p',
      null,
      'There are no frames to play yet. Draw a frame first.'
    ));
    return;
  }
  const sel1 = h(
    'select',
    {
      'aria-label': 'Flow or frame', onchange: (e) => {
        P.start = e.target.value;
        restart();
        e.target.blur();
      }
    },
    fl.length
    && h(
      'optgroup',
      { label: 'Flows' },
      fl.map((x) => h('option', { value: x.id, selected: x.id === P.start }, x.flow))
    ),
    h(
      'optgroup',
      { label: 'Frames' },
      all.filter((x) => !x.flow).map((x) => h('option', { value: x.id, selected: x.id === P.start }, x.name))
    )
  ),
    fit1 = h(
      'select',
      {
        'aria-label': 'Size', onchange: (e) => {
          P.scale = e.target.value;
          layout();
          e.target.blur();
        }
      },
      [['fit', 'Fit screen'], ['width', 'Fit width'], ['full', 'Actual size']].map(([v, l]) => h('option', { value: v }, l))
    );
  $('#pbar').append(
    h('span', null, logo()),
    h('b.pfile', null, E.file.name),
    sel1,
    h('span.grow'),
    h('span', { id: 'title' }),
    h('small', { id: 'count' }),
    h('span.grow'),
    fit1,
    ibtn('left', 'Back (Backspace)', goBack),
    ibtn('reset', 'Restart (R)', restart),
    ibtn('expand', 'Full screen (F)', full),
    s ? '' : h('a.btn', { href: `/file?id=${encodeURIComponent(id)}` }, icon('pen', 14), 'Edit')
  );
  mount(P.start);
  events();
  new ResizeObserver(layout).observe($('#stagep'));
  $('#load').remove();
}

start().catch((e) => {
  console.error(e);
  toast('The prototype could not start. Reload the page to try again.');
});
