/* Small interface toolkit: element builder, icons, menus, dialogs, toasts, fields. */
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function h(tag, props, ...kids) {
  const [name, ...cls] = tag.split('.'), el = document.createElement(name || 'div');
  if (cls.length)
    el.className = cls.join(' ');
  for (const k in props || {}) {
    const v = props[k];
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'class') el.className += ` ${v}`; else if (k === 'style' && typeof v === 'object') for (const p in v) {
      if (p.startsWith('--'))
        el.style.setProperty(p, v[p]);
      else el.style[p] = v[p];
    }
    else if (k === 'value' || k === 'checked' || k === 'selected')
      el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}

const P = {
  move: 'M5 3l14 7-6 2.2L10.500 19z', scale: 'M4 20L20 4M13 4h7v7M4 13v7h7', hand: 'M8 13V6.500a1.500 1.500 0 013 0V11m0-5.500V5a1.500 1.500 0 013 0v6m0-4.500a1.500 1.500 0 013 0V14c0 4-2.500 6.500-6 6.500-2.800 0-4.200-1.300-5.500-3.500L4 13.600c-.8-1.400 1-2.800 2.200-1.600L8 13.800',
  frame: 'M7 3v18M17 3v18M3 7h18M3 17h18', section: 'M4 8h16v12H4zM4 8V4h8v4', rect: 'M4 5h16v14H4z', ellipse: 'M12 4a8 8 0 100 16 8 8 0 000-16z', line: 'M5 19L19 5', arrow: 'M5 19L19 5M10 5h9v9', polygon: 'M12 4l9 16H3z', star: 'M12 3l2.700 5.800 6.300.8-4.600 4.300 1.200 6.300L12 17l-5.600 3.200 1.200-6.300L3 9.600l6.300-.8z',
  pen: 'M4 20l3.500-9L15 5l4 4-6 7.500zM4 20l6-6M15 5l1.500-1.500 4 4L19 9', pencil: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4', text: 'M5 7V4h14v3M12 4v16M9 20h6', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.500 9h.01', code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.500 5l-3 14',
  comment: 'M4 5h16v11H10l-4 4v-4H4z', play: 'M7 4l13 8-13 8z', share: 'M12 15V3M8 7l4-4 4 4M5 12v8h14v-8', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', x: 'M6 6l12 12M18 6L6 18', check: 'M5 12.500l4.500 4.500L19 7', down: 'M7 10l5 5 5-5', right: 'M10 7l5 5-5 5', left: 'M14 7l-5 5 5 5', up: 'M7 14l5-5 5 5', more: 'M6 12h.01M12 12h.01M18 12h.01',
  eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 9.500a2.500 2.500 0 100 5 2.500 2.500 0 000-5z', eyeoff: 'M4 4l16 16M9.500 6A9.500 9.500 0 0112 5.500c6 0 9.500 6.500 9.500 6.500a16 16 0 01-2.700 3.300M6.200 7.700A15.500 15.500 0 002.500 12S6 18.500 12 18.500c1.500 0 2.900-.4 4-1', lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 017 0v3', unlock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 016.500-1.800', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5', layers: 'M12 3l9 5-9 5-9-5zM3 12.500l9 5 9-5M3 17l9 5 9-5',
  component: 'M12 3l4 4-4 4-4-4zM12 13l4 4-4 4-4-4zM7 8l4 4-4 4-4-4zM17 8l4 4-4 4-4-4z', instance: 'M12 3l9 9-9 9-9-9z', group: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 8h8v8H8z', union: 'M4 4h11v5h5v11H9v-5H4z', subtract: 'M4 4h11v5H9v6H4z', intersect: 'M9 9h6v6H9zM4 4h11v5M20 20H9v-5M4 4v11h5M20 20V9h-5', exclude: 'M4 4h11v11H4zM9 9h11v11H9z', page: 'M6 3h8l4 4v14H6zM14 3v4h4',
  al: 'M4 4v16M8 7h12v4H8zM8 14h7v3H8z', ac: 'M12 3v18M5 7h14v4H5zM8 14h8v3H8z', ar: 'M20 4v16M4 7h12v4H4zM9 14h7v3H9z', at: 'M4 4h16M7 8h4v12H7zM14 8h3v7h-3z', am: 'M3 12h18M7 5h4v14H7zM14 8h3v8h-3z', ab: 'M4 20h16M7 4h4v12H7zM14 9h3v7h-3z', dh: 'M4 4v16M20 4v16M10 8h4v8h-4z', dv: 'M4 4h16M4 20h16M8 10h8v4H8z', tidy: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  row: 'M4 6h6v12H4zM14 6h6v12h-6z', col: 'M6 4h12v6H6zM6 14h12v6H6z', wrap: 'M4 7h13a3.500 3.500 0 010 7h-7M13 11l-3 3 3 3M4 14h2', gap: 'M4 4v16M20 4v16M9 12h6', pad: 'M4 4h16v16H4zM9 9h6v6H9z', radius: 'M4 20V12a8 8 0 018-8h8', angle: 'M5 5v14h14M5 11a8 8 0 018 8', opacity: 'M4 4h16v16H4zM4 14l10-10M4 20L20 4M10 20L20 10', fliph: 'M12 3v18M9 7v10H3zM15 7v10h6z', flipv: 'M3 12h18M7 9h10V3zM7 15h10v6z', mask: 'M4 5h16v14H4zM12 8a4 4 0 100 8 4 4 0 000-8z',
  tl: 'M4 6h16M4 12h10M4 18h13', tc: 'M4 6h16M7 12h10M5.500 18h13', tr: 'M4 6h16M10 12h10M7 18h13', vt: 'M4 4h16M12 20V8M8 12l4-4 4 4', vm: 'M4 12h16M12 3v5M12 21v-5', vb: 'M4 20h16M12 4v12M8 12l4 4 4-4', dropper: 'M4 20l1-4 9-9 3 3-9 9zM13 6l2-2.500a2.100 2.100 0 013.500 3.500L16 9', home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z', clock: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4.500l3 2', file: 'M6 3h8l4 4v14H6zM14 3v4h4', folder: 'M3 6h6l2 2h10v11H3z', trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', people: 'M9 5a3.500 3.500 0 100 7 3.500 3.500 0 000-7zM2.500 20c.5-4 3-6 6.500-6s6 2 6.500 6M16 5.500a3.200 3.200 0 010 6M18 14.500c2 .8 3.200 2.500 3.500 5.500',
  sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400', moon: 'M20 14A8.500 8.500 0 0110 4a8.500 8.500 0 1010 10z', undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3', redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3', download: 'M12 4v12M7 11l5 5 5-5M5 20h14', upload: 'M12 16V4M7 9l5-5 5 5M5 20h14', expand: 'M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5', panelL: 'M3 5h18v14H3zM9 5v14', panelR: 'M3 5h18v14H3zM15 5v14', spark: 'M12 3l1.800 5.200L19 10l-5.200 1.800L12 17l-1.800-5.200L5 10l5.200-1.800zM19 16l.8 2.200L22 19l-2.200.8L19 22l-.8-2.200L16 19l2.200-.8z', link: 'M10 14a4 4 0 006 0l3-3a4.200 4.200 0 00-6-6l-1.500 1.500M14 10a4 4 0 00-6 0l-3 3a4.200 4.200 0 006 6l1.500-1.500', var: 'M12 3l8 4.500v9L12 21l-8-4.500v-9zM12 9a3 3 0 100 6 3 3 0 000-6z', reset: 'M4 12a8 8 0 108-8c-3 0-5 1.300-6.500 3.500M5 3v5h5', flag: 'M6 21V4M6 4h12l-3 4 3 4H6', help: 'M12 4a8 8 0 100 16 8 8 0 000-16zM9.800 9.700c.2-1.300 1.100-2 2.300-2 1.300 0 2.300.8 2.300 2 0 1.700-2.300 1.900-2.300 3.500M12 16.300h.01', logout: 'M14 4H5v16h9M10 12h11M17 8l4 4-4 4', starf: 'M12 3l2.700 5.800 6.300.8-4.600 4.300 1.200 6.300L12 17l-5.600 3.200 1.200-6.300L3 9.600l6.300-.8z', settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
};

export const hasIcon = (name) => name in P;

export function icon(name, size = 16) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: name === 'starf' ? 'currentColor' : 'none',
    stroke: 'currentColor',
    'stroke-width': name === 'more' ? 3 : 1.7,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  }))
    s.setAttribute(k, v);
  const p = document.createElementNS(s.namespaceURI, 'path');
  p.setAttribute('d', P[name] || P.rect);
  s.append(p);
  return s;
}

export const ibtn = (name, title, onclick, opts = {}) => h(
  `button.ib${opts.on ? '.on' : ''}${opts.cls ? `.${opts.cls}` : ''}`,
  {
    type: 'button',
    title,
    'aria-label': title,
    'aria-pressed': opts.on === undefined ? undefined : String(!!opts.on),
    disabled: opts.disabled,
    onclick
  },
  icon(name, opts.size)
);

/* ---------- Toast ---------- */
let toastT;

export function toast(msg, act) {
  let t = $('#toast');
  if (!t) document.body.append((t = h('div', { id: 'toast', role: 'status' })));
  t.replaceChildren(
    msg,
    ...(act ? [h('button', {
      onclick: () => {
        t.classList.remove('on');
        act.run();
      }
    }, act.label)] : [])
  );
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), act ? 6000 : 2800);
}

export const attempt = async (fn) => {
  try { return await fn(); } catch (e) {
    console.error(e);
    toast(e.message || 'Something went wrong');
  }
};

/* ---------- Popovers and menus ---------- */
let openPop = [];

export function closePops(from = 0) {
  openPop.splice(from).forEach((p) => {
    p.el.remove();
    p.onclose?.();
  });
}

export const popOpen = () => openPop.length > 0;

export function popover(at, content, { cls = '', onclose, side, keep } = {}) {
  const base = keep ? openPop.length : 0;
  closePops(base);
  const el = h(`div.pop${cls ? `.${cls}` : ''}`, null, content);
  document.body.append(el);
  const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y };
  const place = () => {
    const b = el.getBoundingClientRect(),
      x = side === 'left' ? r.left - b.width - 8 : side === 'right' ? r.right + 2 : r.left,
      y = side ? r.top - 4 : r.bottom + 4;
    el.style.left = `${Math.max(8, Math.min(innerWidth - b.width - 8, x < 8 && side === 'left' ? r.right + 8 : x))}px`;
    el.style.top = `${Math.max(8, Math.min(innerHeight - b.height - 8, y))}px`;
  };
  place();
  new ResizeObserver(place).observe(el); // the colour picker grows and shrinks with the kind of paint
  openPop.push({ el, onclose, at });
  return el;
}

addEventListener('pointerdown', (e) => {
  if (!openPop.length || e.target.closest?.('.modal-bg')) return;
  const i = openPop.findLastIndex((p) => p.el.contains(e.target));
  if (i < 0
    && openPop.some((p) => p.at instanceof Element && p.at.contains(e.target))) {
    return;
  }
  closePops(i + 1);
}, true);

/* items: { label, icon, key, run, on, disabled, sub:[items], danger } or '-' */
export function menu(at, items, opts = {}) {
  if (at instanceof Element && openPop[0]?.at === at && !opts.keep) {
    closePops();
    return;
  }
  const depth = opts.keep ? openPop.length : 0;
  const list = h('div.menu', { role: 'menu' }, items.filter(Boolean).map((it) => {
    if (it === '-') return h('hr');
    if (it.head) return h('div.mh', null, it.head);
    const b = h(
      `button${it.danger ? '.danger' : ''}`,
      { type: 'button', role: 'menuitem', disabled: it.disabled },
      h('span.mi', null, it.on ? icon('check', 14) : it.icon ? icon(it.icon, 14) : ''),
      h('span.ml', null, it.label),
      it.key && h('kbd', null, it.key),
      it.sub && icon('right', 14)
    );
    if (it.sub) {
      const open = () => menu(b, it.sub, { side: 'right', keep: true, depth });
      b.addEventListener('pointerenter', () => {
        closePops(depth + 1);
        open();
      });
      b.addEventListener('click', () => {
        closePops(depth + 1);
        open();
      });
    }
    else {
      b.addEventListener('pointerenter', () => closePops(depth + 1));
      b.addEventListener('click', () => {
        closePops();
        it.run?.();
      });
    }
    return b;
  }));
  list.addEventListener('keydown', (e) => {
    const bs = $$('button:not(:disabled)', list),
      i = bs.indexOf(document.activeElement);
    if (e.key === 'ArrowDown')
      bs[(i + 1) % bs.length]?.focus();
    else if (e.key === 'ArrowUp') bs[(i - 1 + bs.length) % bs.length]?.focus(); else return;
    e.preventDefault();
    e.stopPropagation();
  });
  const el = popover(at, list, { ...opts, cls: 'menu-pop' });
  if (!opts.keep)
    $('button', el)?.focus({ preventScroll: true });
  return el;
}

/* ---------- Dialogs ---------- */
export function modal(title, body, { wide, foot, onclose } = {}) {
  const prev = document.activeElement;
  const close = () => {
    bg.remove();
    onclose?.();
    prev?.focus?.();
  };
  const box = h(
    `div.modal${wide ? '.wide' : ''}`,
    { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', null, h('h2', null, title), ibtn('x', 'Close', () => close())),
    h('div.mbody', null, body),
    foot && h('footer', null, foot)
  );
  const bg = h('div.modal-bg', {
    onpointerdown: (e) => { if (e.target === bg) close(); }, onkeydown: (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') {
        const f = $$('button:not(:disabled),input,textarea,select,a[href]', box);
        if (!f.length)
          return;
        if (e.shiftKey && document.activeElement === f[0]) {
          e.preventDefault();
          f[f.length - 1].focus();
        } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
          e.preventDefault();
          f[0].focus();
        }
      }
    }
  }, box);
  document.body.append(bg);
  const first = $('[autofocus]', box) || $('input,textarea,.primary', box) || $('button', box);
  first?.focus();
  if (first?.tagName === 'TEXTAREA') {
    first.setSelectionRange(0, 0);
    first.scrollTop = 0;
  }
  return {
    close,
    box
  };
}

export const ask = (title, { label = 'Name', value = '', ok = 'Save', hint } = {}) => new Promise((res) => {
  let out = null;
  const inp = h('input', { value, autofocus: true, maxlength: 120 }),
    go = (e) => {
      e.preventDefault();
      const v = inp.value.trim();
      if (!v) return;
      out = v;
      m.close();
    };
  const m = modal(
    title,
    h(
      'form',
      { onsubmit: go },
      h('label.fl', null, label, inp),
      hint && h('p.hint', null, hint),
      h(
        'div.acts',
        null,
        h('button.btn', { type: 'button', onclick: () => m.close() }, 'Cancel'),
        h('button.btn.primary', null, ok)
      )
    ),
    { onclose: () => res(out) }
  );
  inp.select();
});

export const confirmBox = (title, text, ok = 'Delete') =>
  new Promise((res) => {
    let v = false;
    const m = modal(
      title,
      h(
        'div',
        null,
        h('p', null, text),
        h(
          'div.acts',
          null,
          h('button.btn', { onclick: () => m.close() }, 'Cancel'),
          h('button.btn.primary.danger', {
            autofocus: true, onclick: () => {
              v = true;
              m.close();
            }
          }, ok)
        )
      ),
      { onclose: () => res(v) }
    );
  });

/* ---------- Misc ---------- */
export const save = (blob, name) => {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(
    () => {
      URL.revokeObjectURL(a.href);
      a.remove();
    },
    2000
  );
};

export const pick = (accept, multiple) =>
  new Promise((res) => {
    const i = h('input', { type: 'file', accept, multiple });
    i.onchange = () => res([...i.files]);
    i.oncancel = () => res([]);
    i.click();
  });

export const copy = async (t, msg = 'Copied') => {
  try {
    await navigator.clipboard.writeText(t);
    toast(msg);
  } catch {
    modal(
      'Copy this text',
      h('textarea.code', { rows: 12, readonly: true, value: t })
    );
  }
};

export const ago = (iso) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  return s < 60
    ? 'just now'
    : s < 3600
      ? `${Math.floor(s / 60)} min ago`
      : s < 86400
        ? `${Math.floor(s / 3600)} h ago`
        : s < 604800
          ? `${Math.floor(s / 86400)} d ago`
          : new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export const avatar = (p, size = 26) => h(
  'span.av',
  { title: p.name, style: { background: p.color, width: `${size}px`, height: `${size}px` } },
  (p.name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
);

export const pref = (k, v) => {
  const key = `drawloom.${k}`;
  try {
    if (v === undefined)
      return JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    return null;
  }
};

export function theme(t) {
  t = t
    || pref('theme')
    || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = t;
  return t;
}

export const logo = () => h(
  'span.logo',
  null,
  h('img', { src: '/img/mark.svg', alt: '', width: 24, height: 24 }),
  h('span', null, 'Drawloom')
);

export async function api(method, path, data, { raw } = {}) {
  const r = await fetch(`/api/${path}`, {
    method,
    headers: data !== undefined && !raw ? { 'Content-Type': 'application/json' } : {},
    body: data === undefined ? undefined : raw ? data : JSON.stringify(data)
  }).catch(() => {
    throw Object.assign(new Error('You are offline. Check your connection.'), { offline: true });
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok)
    throw Object.assign(new Error(j.error || 'Something went wrong.'), { status: r.status });
  return j;
}
