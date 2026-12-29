/* Turns nodes into SVG. The canvas, the prototype player, thumbnails and every export use this one renderer. */
import { shapePath, rectPath, local, r2 } from './geom.js';
import { FRAMEISH } from './model.js';
import { lines, lineH, fontStack } from './layout.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const HEX = /^#[0-9a-f]{6}$/i,
  hex = (c) => (HEX.test(c) ? c : '#000000'),
  N = (v, d = 0) => (Number.isFinite(+v) ? r2(+v) : d);

const BLENDS = new Set([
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
]);

let counter = 0;

export function colorOf(doc, paint, mode) {
  if (paint?.var) {
    const v = doc.nodes[paint.var];
    if (v?.values)
      return v.values[mode] || v.values[doc.settings().modes[0].id] || Object.values(v.values)[0] || paint.c;
  }
  return paint?.c || '#000000';
}

/* ctx: { doc, asset(id) -> url, play } */
export function renderNode(ctx, id, mode) {
  const { doc } = ctx, n = doc.get(id);
  if (!n || n.vis === false) return '';
  mode = n.mode || mode;
  const u = `r${(counter++).toString(36)}`, defs = [];
  let body = '';
  if (n.type === 'text') body = text(ctx, n, mode, u, defs);
  else if (n.type === 'html') body = html(ctx, n);
  else if (n.type === 'group') body = children(ctx, id, mode, u);
  else if (n.type === 'bool') body = bool(ctx, id, n, mode, u, defs);
  else {
    const d = shapePath(n);
    body = fills(ctx, n, d, mode, u, defs);
    if (FRAMEISH.has(n.type)) {
      const kids = children(ctx, id, mode, u, ctx.play && n.scroll);
      if (n.clip !== false && kids) {
        defs.push(`<clipPath id="${u}c"><path d="${d}"/></clipPath>`);
        body += `<g clip-path="url(#${u}c)">${kids}</g>`;
      } else
        body += kids;
      if (n.missing)
        body += `<rect width="${N(n.w)}" height="${N(n.h)}" fill="#fde8e8" stroke="#e5484d" stroke-dasharray="4 4"/>`;
    }
    body += strokes(ctx, n, d, mode, u, defs);
  }
  const fx = effects(ctx, n, mode, u, defs), m = local(n).map((v) => +v.toFixed(5)).join(' ');
  const style = BLENDS.has(n.blend) ? ` style="mix-blend-mode:${n.blend}"` : '';
  return `<g data-id="${esc(id)}" transform="matrix(${m})"${n.op !== undefined && n.op !== 1 ? ` opacity="${N(n.op, 1)}"` : ''}${style}${fx ? ` filter="url(#${u}f)"` : ''}>${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${body}</g>`;
}

export function children(ctx, id, mode, u, scroll) {
  const { doc } = ctx;
  let out = '', open = 0;
  for (const k of doc.kids(id)) {
    const n = doc.get(k);
    if (n.vis === false) continue;
    if (n.mask) {
      const mu = `${u}m${open++}`;
      out += `<mask id="${mu}" style="mask-type:alpha" maskUnits="userSpaceOnUse" x="-10000" y="-10000" width="30000" height="30000">${renderNode(ctx, k, mode)}</mask><g mask="url(#${mu})">`;
      continue;
    }
    out += renderNode(ctx, k, mode);
  }
  out += '</g>'.repeat(open);
  return scroll ? `<g data-scroll="${esc(id)}">${out}</g>` : out;
}

/* ---------- Paint ---------- */
function paint(ctx, f, n, mode, u, defs, i) {
  const op = f.o ?? 1;
  if (f.t === 'image') {
    const src = f.img && ctx.asset(f.img);
    if (!src) return null;
    const iw = f.iw || n.w, ih = f.ih || n.h, w = Math.max(n.w, 0.01), h = Math.max(n.h, 0.01);
    if (f.fit === 'tile') {
      const s = f.scale || 1;
      defs.push(`<pattern id="${u}p${i}" patternUnits="userSpaceOnUse" width="${N(iw * s, 1)}" height="${N(ih * s, 1)}"><image href="${esc(src)}" width="${N(iw * s, 1)}" height="${N(ih * s, 1)}" preserveAspectRatio="none"/></pattern>`);
    }
    else defs.push(`<pattern id="${u}p${i}" patternUnits="userSpaceOnUse" width="${w}" height="${h}"><image href="${esc(src)}" width="${w}" height="${h}" preserveAspectRatio="${f.fit === 'stretch' ? 'none' : `xMidYMid ${f.fit === 'fit' ? 'meet' : 'slice'}`}"/></pattern>`);
    return { p: `url(#${u}p${i})`, op };
  }
  if (f.t === 'linear' || f.t === 'radial') {
    const st = (f.stops || []).map((s) =>
      `<stop offset="${N(s.p)}" stop-color="${hex(colorOf(ctx.doc, s, mode))}" stop-opacity="${N(s.o ?? 1, 1)}"/>`).join('');
    if (f.t === 'linear') {
      const a = ((f.a ?? 90) - 90) * Math.PI / 180,
        x = Math.cos(a) / 2,
        y = Math.sin(a) / 2,
        k = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
      defs.push(`<linearGradient id="${u}p${i}" x1="${r2(0.5 - x * k)}" y1="${r2(0.5 - y * k)}" x2="${r2(0.5 + x * k)}" y2="${r2(0.5 + y * k)}">${st}</linearGradient>`);
    }
    else defs.push(`<radialGradient id="${u}p${i}">${st}</radialGradient>`);
    return { p: `url(#${u}p${i})`, op };
  }
  return { p: hex(colorOf(ctx.doc, f, mode)), op };
}

const fills = (ctx, n, d, mode, u, defs) => (n.fills || []).map((f, i) => {
  if (f.off) return '';
  const p = paint(ctx, f, n, mode, u, defs, i);
  if (!p) return '';
  // Gradients use the shape's box; a straight line has none, so those fall back to nothing rather than an error
  return `<path d="${d}" fill="${p.p}"${p.op !== 1 ? ` fill-opacity="${N(p.op, 1)}"` : ''} fill-rule="${n.rule === 'evenodd' ? 'evenodd' : 'nonzero'}"/>`;
}).join('');

function strokes(ctx, n, d, mode, u, defs) {
  const w = +n.sw || 0;
  if (!w || !(n.strokes || []).length) return '';
  const open = n.type === 'vector' && !(n.path || []).every((s) => s.closed), al = open ? 'center' : n.sa || 'inside';
  let wrap = ['', ''], sw = w;
  if (al !== 'center') {
    sw = w * 2;
    if (al === 'inside') {
      defs.push(`<clipPath id="${u}s"><path d="${d}"/></clipPath>`);
      wrap = [
        `<g clip-path="url(#${u}s)">`,
        '</g>'
      ];
    }
    else {
      const p = w * 6 + 10;
      defs.push(`<mask id="${u}s" maskUnits="userSpaceOnUse" x="${-p}" y="${-p}" width="${r2(n.w + 2 * p)}" height="${r2(n.h + 2 * p)}"><rect x="${-p}" y="${-p}" width="${r2(n.w + 2 * p)}" height="${r2(n.h + 2 * p)}" fill="#fff"/><path d="${d}" fill="#000"/></mask>`);
      wrap = [
        `<g mask="url(#${u}s)">`,
        '</g>'
      ];
    }
  }
  const dash = n.dash ? ` stroke-dasharray="${N(n.dash)} ${N(n.gapd ?? n.dash)}"` : '',
    cap = ['round', 'square'].includes(n.cap) ? n.cap : 'butt',
    join = ['round', 'bevel'].includes(n.join) ? n.join : 'miter';
  return n.strokes.map((s, i) => {
    if (s.off) return '';
    const p = paint(ctx, s, n, mode, u, defs, `s${i}`);
    if (!p) return '';
    let mk = '';
    if (open && (n.arrowA || n.arrowB)) {
      const head = (id, back) =>
        `<marker id="${u}${id}${i}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="${back ? 'auto-start-reverse' : 'auto'}"><path d="M2 1.5L8 5L2 8.5" fill="none" stroke="${p.p.startsWith('url') ? '#000000' : p.p}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker>`;
      if (n.arrowA) {
        defs.push(head('a', true));
        mk += ` marker-start="url(#${u}a${i})"`;
      }
      if (n.arrowB) {
        defs.push(head('b'));
        mk += ` marker-end="url(#${u}b${i})"`;
      }
    }
    return `${wrap[0]}<path d="${d}" fill="none" stroke="${p.p}" stroke-width="${N(sw)}"${p.op !== 1 ? ` stroke-opacity="${N(p.op, 1)}"` : ''} stroke-linecap="${cap}" stroke-linejoin="${join}"${dash}${mk}/>${wrap[1]}`;
  }).join('');
}

/* ---------- Text ---------- */
function text(ctx, n, mode, u, defs) {
  const l = lines(n),
    lh = lineH(n),
    total = l.length * lh,
    top = n.tva === 'middle' ? (n.h - total) / 2 : n.tva === 'bottom' ? n.h - total : 0,
    anchor = n.ta === 'center' ? 'middle' : n.ta === 'right' ? 'end' : 'start';
  const x = n.ta === 'center' ? n.w / 2 : n.ta === 'right' ? n.w : 0, base = lh / 2 + n.fs * 0.3635; // puts Inter's capitals in the middle of the line
  const spans = l.map((s, i) => (s.t ? `<tspan x="${r2(x)}" y="${r2(top + base + i * lh)}">${esc(s.t)}</tspan>` : '')).join('');
  const attrs = `font-family="${esc(fontStack(n.ff))}" font-size="${N(n.fs, 14)}" font-weight="${N(n.fw, 400)}"${n.italic ? ' font-style="italic"' : ''}${n.ls ? ` letter-spacing="${N(n.ls)}"` : ''}${[
    'underline',
    'line-through'
  ].includes(n.deco) ? ` text-decoration="${n.deco}"` : ''} text-anchor="${anchor}" xml:space="preserve"`;
  const one = (f, i, extra = '') => {
    const p = paint(ctx, f, n, mode, u, defs, i);
    return p && !f.off
      ? `<text ${attrs} ${extra || `fill="${p.p}" fill-opacity="${N(p.op, 1)}"`}>${spans}</text>`
      : '';
  };
  return `<rect width="${N(n.w)}" height="${N(n.h)}" fill="#000" fill-opacity="0"/>${(n.fills || []).map((f, i) => one(f, i)).join('')}${n.sw ? (n.strokes || []).map((s, i) => {
    const p = paint(ctx, s, n, mode, u, defs, `s${i}`);
    return p && !s.off
      ? `<text ${attrs} fill="none" stroke="${p.p}" stroke-width="${N(n.sw)}">${spans}</text>`
      : '';
  }).join('') : ''}`;
}

/* ---------- HTML screens ---------- */
// Live view: a sandboxed frame with no scripts and no access to this page. Export: cleaned markup drawn as part of the image.
function html(ctx, n) {
  const w = N(n.w), h = N(n.h);
  if (ctx.flat)
    return `<foreignObject width="${w}" height="${h}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;height:${h}px;overflow:hidden;background:#fff">${ctx.flat(n.html || '')}</div></foreignObject>`;
  return `<rect width="${w}" height="${h}" fill="#fff"/><foreignObject width="${w}" height="${h}" style="pointer-events:none"><iframe xmlns="http://www.w3.org/1999/xhtml" sandbox="" title="${esc(n.name)}" style="width:${w}px;height:${h}px;border:0;background:#fff" srcdoc="${esc(n.html || '')}"></iframe></foreignObject><rect width="${w}" height="${h}" fill="#000" fill-opacity="0"/>`;
}

/* ---------- Boolean shapes: children are combined with masks and painted with the group's own fill ---------- */
function bool(ctx, id, n, mode, u, defs) {
  const { doc } = ctx, kids = doc.kids(id).filter((k) => doc.get(k).vis !== false);
  if (!kids.length) return '';
  const area = `x="-1" y="-1" width="${r2(n.w + 2)}" height="${r2(n.h + 2)}"`,
    units = `maskUnits="userSpaceOnUse" ${area}`,
    full = (c) => `<rect ${area} fill="${c}"/>`;
  const solid = (k, c) => {
    const x = doc.get(k),
      m = `transform="matrix(${local(x).map((v) => +v.toFixed(5)).join(' ')})"`;
    if (x.type === 'group' || x.type === 'bool')
      return `<g ${m}>${doc.kids(k).map((j) => solid(j, c)).join('')}</g>`;
    return x.type === 'text'
      ? `<g ${m}>${text(ctx, { ...x, fills: [{ c }], sw: 0 }, mode, u + k.length, [])}</g>`
      : `<path ${m} d="${shapePath(x)}" fill="${c}"/>`;
  };
  let mask;
  if (n.op2 === 'subtract') mask = solid(kids[0], '#ffffff') + kids.slice(1).map((k) => solid(k, '#000000')).join('');
  else if (n.op2 === 'intersect') {
    mask = solid(kids[0], '#ffffff');
    kids.slice(1).forEach((k, i) => {
      defs.push(`<mask id="${u}i${i}" ${units}>${solid(k, '#ffffff')}</mask>`);
      mask = `<g mask="url(#${u}i${i})">${mask}</g>`;
    });
  }
  else if (n.op2 === 'exclude') mask = `<g style="isolation:isolate">${full('#000000')}${kids.map((k) =>
    `<g style="mix-blend-mode:difference">${solid(k, '#ffffff')}</g>`).join('')}</g>`;
  else mask = kids.map((k) => solid(k, '#ffffff')).join('');
  defs.push(`<mask id="${u}b" ${units}>${mask}</mask>`);
  return `<g mask="url(#${u}b)">${fills(ctx, n, rectPath(n.w, n.h, 0), mode, u, defs)}</g>`;
}

/* ---------- Effects ---------- */
function effects(ctx, n, mode, u, defs) {
  const fx = (n.fx || []).filter((e) => !e.off);
  if (!fx.length) return false;
  let s = '', last = 'SourceGraphic', pad = 0;
  const under = [];
  fx.forEach((e, i) => {
    const b = Math.max(0, N(e.blur)),
      sp = N(e.spread),
      x = N(e.x),
      y = N(e.y),
      col = `flood-color="${hex(colorOf(ctx.doc, e, mode))}" flood-opacity="${N(e.o ?? 0.25, 0.25)}"`;
    pad = Math.max(
      pad,
      b * 2 + Math.abs(sp) + Math.max(Math.abs(x), Math.abs(y))
    );
    if (e.t === 'drop') {
      s += `${sp ? `<feMorphology in="SourceAlpha" operator="${sp > 0 ? 'dilate' : 'erode'}" radius="${Math.abs(sp)}" result="m${i}"/>` : ''}<feGaussianBlur in="${sp ? `m${i}` : 'SourceAlpha'}" stdDeviation="${b / 2}"/><feOffset dx="${x}" dy="${y}" result="o${i}"/><feFlood ${col}/><feComposite in2="o${i}" operator="in" result="d${i}"/>`;
      under.push(`d${i}`);
    }
    else if (e.t === 'inner') {
      s += `<feComponentTransfer in="SourceAlpha"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>${sp > 0 ? `<feMorphology operator="dilate" radius="${sp}"/>` : ''}<feGaussianBlur stdDeviation="${b / 2}"/><feOffset dx="${x}" dy="${y}" result="q${i}"/><feFlood ${col}/><feComposite in2="q${i}" operator="in"/><feComposite in2="SourceAlpha" operator="in" result="n${i}"/><feMerge result="k${i}"><feMergeNode in="${last}"/><feMergeNode in="n${i}"/></feMerge>`;
      last = `k${i}`;
    }
    else if (e.t === 'blur') {
      s += `<feGaussianBlur in="${last}" stdDeviation="${b / 2}" result="k${i}"/>`;
      last = `k${i}`;
    }
  });
  s += `<feMerge>${under.reverse().map((k) => `<feMergeNode in="${k}"/>`).join('')}<feMergeNode in="${last}"/></feMerge>`;
  pad += 10 + (n.sa !== 'inside' ? +n.sw || 0 : 0);
  defs.push(`<filter id="${u}f" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB" x="${-r2(pad)}" y="${-r2(pad)}" width="${r2(n.w + 2 * pad)}" height="${r2(n.h + 2 * pad)}">${s}</filter>`);
  return true;
}
