/* Colour picker: solid, gradient and image paints, opacity, variables and the colours already in the file. */
import { E } from './state.js';
import { h, popover, icon, ibtn, pick, attempt, toast } from './ui.js';
import { colorOf } from './render.js';
import { assetUrl, uploadImage } from './exporter.js';

export const hsv2hex = (H, S, V) => {
  const f = (n) => {
    const k = (n + H / 60) % 6;
    return Math.round(
      255 * (V - V * S * Math.max(0, Math.min(k, 4 - k, 1)))
    ).toString(16).padStart(2, '0');
  };
  return `#${f(5)}${f(3)}${f(1)}`;
};

export const hex2hsv = (x) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16) / 255),
    V = Math.max(r, g, b),
    d = V - Math.min(r, g, b);
  let H = 0;
  if (d)
    H = 60 * (V === r ? ((g - b) / d + 6) % 6 : V === g ? (b - r) / d + 2 : (r - g) / d + 4);
  return [
    H,
    V ? d / V : 0,
    V
  ];
};

export const parseHex = (s) => {
  let x = String(s).trim().replace(/^#/, '');
  const m = /^rgba?\((\d+)\D+(\d+)\D+(\d+)/.exec(s);
  if (m)
    return `#${[1, 2, 3].map((i) => Math.min(255, +m[i]).toString(16).padStart(2, '0')).join('')}`;
  if (/^[0-9a-f]{3}$/i.test(x))
    x = [...x].map((c) => c + c).join('');
  if (/^[0-9a-f]{1,2}$/i.test(x))
    x = x.repeat(6).slice(0, 6);
  return /^[0-9a-f]{6}/i.test(x)
    ? `#${x.slice(0, 6).toLowerCase()}`
    : null;
};

export const paintCss = (doc, f, mode) => {
  const a = (c, o = 1) =>
    `${c}${Math.round(Math.max(0, Math.min(1, o)) * 255).toString(16).padStart(2, '0')}`;
  if (f.t === 'image')
    return f.img ? `center/cover url("${assetUrl(f.img)}")` : '#ccc';
  if (f.t === 'linear' || f.t === 'radial') {
    const s = f.stops.map((x) => `${a(colorOf(doc, x, mode), x.o)} ${x.p * 100}%`).join(',');
    return f.t === 'linear'
      ? `linear-gradient(${f.a ?? 90}deg,${s})`
      : `radial-gradient(${s})`;
  }
  const c = a(colorOf(doc, f, mode), f.o);
  return `linear-gradient(${c},${c})`;
};

export function fileColors() {
  const m = new Map(), add = (c) => c && m.set(c, (m.get(c) || 0) + 1);
  for (const n of Object.values(E.doc.nodes))
    for (const f of [...(n.fills || []), ...(n.strokes || [])]) if (!f.var && (!f.t || f.t === 'solid')) add(f.c);
  return [...m].sort((a, b) => b[1] - a[1]).slice(0, 24).map((x) => x[0]);
}

/* set(paint) is called while dragging; modes limits the kinds of paint offered */
export function openPicker(at, paint, set, { kinds = ['solid', 'linear', 'radial', 'image'], mode = 'light', vars = true, onclose } = {}) {
  E.doc.seal(); // each visit to the picker is its own undo step
  let p = structuredClone(paint), si = 0, hsv;
  const root = h('div.picker'),
    cur = () => (p.stops ? p.stops[si] : p),
    push = () => set(structuredClone(p));
  const sync = () => {
    hsv = hex2hsv(colorOf(E.doc, cur(), mode));
  };
  sync();
  const solidSet = (c) => {
    const x = cur();
    x.c = c;
    delete x.var;
    push();
  };
  const track = (el, fn) => el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const go = (v) => {
      const r = el.getBoundingClientRect();
      fn(
        Math.max(0, Math.min(1, (v.clientX - r.left) / r.width)),
        Math.max(0, Math.min(1, (v.clientY - r.top) / r.height))
      );
    };
    go(e);
    el.onpointermove = go;
    el.onpointerup = () => {
      el.onpointermove = el.onpointerup = null;
      draw();
    };
  });
  function draw() {
    const kind = p.t || 'solid', kids = [];
    if (kinds.length > 1)
      kids.push(h(
        'div.seg',
        { role: 'group', 'aria-label': 'Paint type' },
        kinds.map((k) => h(
          `button${k === kind ? '.on' : ''}`,
          {
            onclick: () => {
              if (k === kind) return;
              const c = colorOf(E.doc, cur(), mode);
              p = k === 'solid'
                ? { t: 'solid', c, o: p.o }
                : k === 'image'
                  ? { t: 'image', fit: 'fill', o: p.o }
                  : { t: k, a: p.a ?? 90, o: p.o, stops: p.stops || [{ p: 0, c }, { p: 1, c, o: 0 }] };
              si = 0;
              sync();
              if (k !== 'image')
                push();
              draw();
              if (k === 'image')
                choose();
            }
          },
          { solid: 'Solid', linear: 'Linear', radial: 'Radial', image: 'Image' }[k]
        ))
      ));
    if (kind === 'image') {
      kids.push(
        h('div.imgp', { style: { background: paintCss(E.doc, p, mode) } }),
        h(
          'div.frow',
          null,
          h('button.btn.grow', { onclick: choose }, icon('image', 14), p.img ? 'Replace image' : 'Choose image'),
          h(
            'select',
            {
              'aria-label': 'Image fit',
              onchange: (e) => {
                p.fit = e.target.value;
                if (p.fit === 'tile') p.scale ??= 0.5;
                push();
              }
            },
            [['fill', 'Fill'], ['fit', 'Fit'], ['stretch', 'Stretch'], ['tile', 'Tile']].map(([v, l]) => h('option', {
              value: v,
              selected: p.fit === v
            }, l))
          )
        )
      );
    }
    else {
      if (p.stops) {
        const bar = h('div.gbar', { style: { background: `linear-gradient(90deg,${p.stops.map((s) => `${colorOf(E.doc, s, mode)} ${s.p * 100}%`).join(',')})` } });
        p.stops.forEach((s, i) => {
          const k = h(`button.gstop${i === si ? '.on' : ''}`, {
            'aria-label': `Colour stop ${i + 1}`,
            style: { left: `${s.p * 100}%`, background: colorOf(E.doc, s, mode) }
          });
          k.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            e.preventDefault();
            si = i;
            sync();
            const r = bar.getBoundingClientRect();
            k.setPointerCapture(e.pointerId);
            k.onpointermove = (v) => {
              s.p = Math.round(
                Math.max(0, Math.min(1, (v.clientX - r.left) / r.width)) * 100
              ) / 100;
              k.style.left = `${s.p * 100}%`;
              push();
            };
            k.onpointerup = () => {
              const me = p.stops[si];
              p.stops.sort((a, b) => a.p - b.p);
              si = p.stops.indexOf(me);
              push();
              draw();
            };
          });
          bar.append(k);
        });
        bar.addEventListener('pointerdown', (e) => {
          const r = bar.getBoundingClientRect(),
            x = Math.round((e.clientX - r.left) / r.width * 100) / 100,
            near = p.stops.reduce((a, b) => (Math.abs(b.p - x) < Math.abs(a.p - x) ? b : a));
          const s = {
            ...structuredClone(near),
            p: x
          };
          p.stops.push(s);
          p.stops.sort((a, b) => a.p - b.p);
          si = p.stops.indexOf(s);
          sync();
          push();
          draw();
        });
        kids.push(
          bar,
          h(
            'div.frow',
            null,
            kind === 'linear'
            && h(
              'label.mini',
              null,
              icon('angle', 14),
              h('input', {
                value: `${p.a ?? 90}°`,
                'aria-label': 'Angle',
                onchange: (e) => {
                  p.a = ((parseFloat(e.target.value) || 0) % 360 + 360) % 360;
                  push();
                  draw();
                }
              })
            ),
            h('span.grow'),
            h(
              'button.btn',
              {
                onclick: () => {
                  p.stops = p.stops.map((s) => ({ ...s, p: Math.round((1 - s.p) * 100) / 100 })).reverse();
                  si = p.stops.length - 1 - si;
                  push();
                  draw();
                }
              },
              'Reverse'
            ),
            ibtn('minus', 'Remove colour stop', () => {
              if (p.stops.length < 3)
                return toast('A gradient needs two colours');
              p.stops.splice(si, 1);
              si = 0;
              sync();
              push();
              draw();
            })
          )
        );
      }
      const dot = h('i.dot', { style: { left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%` } }),
        sv = h(
          'div.sv',
          { style: { background: `linear-gradient(transparent,#000),linear-gradient(90deg,#fff,hsl(${hsv[0]} 100% 50%))` } },
          dot
        ),
        hd = h('i.dot', { style: { left: `${hsv[0] / 3.6}%` } }),
        hue = h('div.hue', null, hd),
        c = colorOf(E.doc, cur(), mode),
        op = p.stops ? cur() : p,
        od = h('i.dot', { style: { left: `${(op.o ?? 1) * 100}%` } }),
        al = h('div.alpha', { style: { '--c': c } }, od);
      al.style.setProperty('--c', c);
      const hx = h('input', {
        value: c.slice(1).toUpperCase(),
        'aria-label': 'Hex colour',
        onchange: (e) => {
          const v = parseHex(e.target.value);
          if (v) {
            solidSet(v);
            sync();
          }
          draw();
        }
      }),
        oi = h('input.pct', {
          value: `${Math.round((op.o ?? 1) * 100)}%`,
          'aria-label': 'Opacity',
          onchange: (e) => {
            op.o = Math.max(0, Math.min(1, (parseFloat(e.target.value) || 0) / 100));
            push();
            draw();
          }
        }),
        live = () => {
          const v = hsv2hex(...hsv);
          solidSet(v);
          hx.value = v.slice(1).toUpperCase();
          al.style.setProperty('--c', v);
        };
      track(sv, (x, y) => {
        hsv[1] = x;
        hsv[2] = 1 - y;
        dot.style.left = `${x * 100}%`;
        dot.style.top = `${y * 100}%`;
        live();
      });
      track(hue, (x) => {
        hsv[0] = Math.min(359.9, x * 360);
        hd.style.left = `${x * 100}%`;
        sv.style.background = `linear-gradient(transparent,#000),linear-gradient(90deg,#fff,hsl(${hsv[0]} 100% 50%))`;
        live();
      });
      track(al, (x) => {
        op.o = Math.round(x * 100) / 100;
        od.style.left = `${x * 100}%`;
        oi.value = `${Math.round(x * 100)}%`;
        push();
      });
      kids.push(
        sv,
        h(
          'div.frow',
          null,
          window.EyeDropper
          && ibtn('dropper', 'Pick a colour from the screen', async () => {
            try {
              const r = await new window.EyeDropper().open();
              const v = parseHex(r.sRGBHex);
              if (v) {
                solidSet(v);
                sync();
                draw();
              }
            } catch { /* cancelled */ }
          }),
          h('div.grow', null, hue, al)
        ),
        h('div.frow', null, h('label.mini.grow', null, '#', hx), oi)
      );
      const vs = vars ? E.doc.ofType('var').sort((a, b) => a.i - b.i) : [];
      if (vs.length)
        kids.push(
          h('h4', null, 'Variables'),
          h(
            'div.vlist',
            null,
            vs.map((v) => h(
              `button.row${cur().var === v.id ? '.on' : ''}`,
              {
                onclick: () => {
                  const x = cur();
                  x.var = v.id;
                  x.c = colorOf(E.doc, { var: v.id }, mode);
                  sync();
                  push();
                  draw();
                }
              },
              h('i.sw', { style: { background: colorOf(E.doc, { var: v.id }, mode) } }),
              v.name
            ))
          )
        );
      const cs = fileColors();
      if (cs.length)
        kids.push(
          h('h4', null, 'In this file'),
          h(
            'div.sws',
            null,
            cs.map((x) => h('button.sw', {
              title: x,
              'aria-label': `Use ${x}`,
              style: { background: x },
              onclick: () => {
                solidSet(x);
                sync();
                draw();
              }
            }))
          )
        );
    }
    root.replaceChildren(...kids);
  }
  const choose = () => attempt(async () => {
    const [f] = await pick('image/*');
    if (!f) return;
    const im = await uploadImage(f);
    Object.assign(p, {
      img: im.id,
      iw: im.w,
      ih: im.h
    });
    push();
    draw();
  });
  draw();
  popover(at, root, {
    side: 'left',
    onclose
  });
}
