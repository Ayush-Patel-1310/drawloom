/* Getting work in and out: PNG, JPG, SVG, PDF, zip, CSS, images and SVG import. */
import { E, sel, roots, edit, select, GOOGLE, fontCss } from './state.js';
import { h, modal, toast, copy, save, attempt, api, pref } from './ui.js';
import { renderNode, colorOf, esc } from './render.js';
import { corners, boxOf, union, mul, r2, parsePath, vecBox, scaleSubs } from './geom.js';
import { lineH } from './layout.js';

const node = (i) => E.doc.get(i), enc = new TextEncoder();

const dataUrl = (blob) =>
  new Promise((res, rej) => {
    const f = new FileReader();
    f.onload = () => res(f.result);
    f.onerror = rej;
    f.readAsDataURL(blob);
  });

const memo = new Map(),
  grab = (url) => {
    if (!memo.has(url))
      memo.set(
        url,
        fetch(url).then((r) => {
          if (!r.ok) throw new Error('An image or font could not be loaded.');
          return r.blob();
        }).then(dataUrl).catch((e) => {
          memo.delete(url);
          throw e;
        })
      );
    return memo.get(url);
  };

const FILES = { 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold' };
let shareToken = '';
export const setShare = (t) => { shareToken = t; };

export const assetUrl = (id) =>
  `/api/assets/${encodeURIComponent(id)}${shareToken ? `?s=${encodeURIComponent(shareToken)}` : ''}`;

/* ---------- One picture of some layers, with fonts and images inside it ---------- */
export async function svgOf(ids, { embed = true, bg } = {}) {
  const d = E.doc,
    box = union(ids.map((i) => d.box(i))),
    imgs = new Set(),
    fonts = new Map(),
    seen = (n) => {
      for (const f of [...(n.fills || []), ...(n.strokes || [])])
        if (f.t === 'image' && f.img) imgs.add(f.img);
      if (n.type === 'text') {
        const k = n.ff || 'Inter';
        if (!fonts.has(k))
          fonts.set(k, new Set());
        fonts.get(k).add(n.fw || 400);
      }
    };
  for (const i of ids) {
    seen(node(i));
    d.walk(i, seen);
  }
  let lost = 0;
  const src = new Map(await Promise.all([...imgs].map(async (i) => [
    i,
    await grab(assetUrl(i)).catch(() => {
      lost++;
      return '';
    })
  ])));
  if (lost)
    toast(
      lost === 1
        ? 'One image could not be loaded, so it is missing here'
        : `${lost} images could not be loaded, so they are missing here`
    );
  // Shadows and outside strokes may reach past the layer's box
  let pad = 0;
  const reach = (n) => Math.max(
    0,
    ...(n.fx || []).filter((f) => !f.off && f.t !== 'inner').map((f) => (f.blur || 0) + Math.abs(f.spread || 0) + Math.max(Math.abs(f.x || 0), Math.abs(f.y || 0))),
    n.sa === 'outside'
      ? n.sw || 0
      : n.sa === 'center' || n.type === 'vector' ? (n.sw || 0) * (n.arrowA || n.arrowB ? 4 : 0.5) : 0
  );
  ids.forEach((i) => {
    pad = Math.max(pad, reach(node(i)));
    if (['group', 'bool'].includes(node(i).type))
      d.walk(i, (n) => { pad = Math.max(pad, reach(n)); });
  });
  pad = Math.ceil(pad);
  const ctx = { doc: d, asset: (i) => src.get(i), flat: cleanHtml },
    body = ids.map((i) =>
      `<g transform="matrix(${mul([1, 0, 0, 1, pad - box.x, pad - box.y], d.world(node(i).parent)).map(r2).join(' ')})">${renderNode(ctx, i, d.modeOf(i))}</g>`).join(''),
    w = Math.max(1, Math.ceil(box.w + pad * 2)),
    hh = Math.max(1, Math.ceil(box.h + pad * 2));
  const css = embed ? await fontFaces(fonts) : '';
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${hh}" viewBox="0 0 ${w} ${hh}">${css && `<style>${css}</style>`}${bg ? `<rect width="100%" height="100%" fill="${bg}"/>` : ''}${body}</svg>`,
    w,
    h: hh
  };
}

async function fontFaces(fonts) {
  const out = [];
  for (const [ff, ws] of fonts) try {
    if (GOOGLE[ff]) {
      const css = await (await fetch(fontCss(ff))).text(),
        parts = css.split('}').filter((p) => p.includes('url('));
      for (const p of parts) {
        if (!/unicode-range:[^;]*U\+0000-00FF|unicode-range:[^;]*U\+(0900|0A8)/i.test(p)
          && p.includes('unicode-range'))
          continue;
        if (![...ws].some((w) => p.includes(`font-weight: ${w}`)))
          continue;
        const u = /url\(([^)]+)\)/.exec(p)[1];
        out.push(`${p.slice(p.indexOf('@font-face')).replace(u, await grab(u))}}`);
      }
    }
    else if (ff === 'Inter')
      for (const w of ws) {
        const k = FILES[w] ? w : 400;
        out.push(`@font-face{font-family:"Inter";font-weight:${w};src:url(${(await grab(`/fonts/Inter-${FILES[k]}.ttf`)).replace(/^data:[^;]*/, 'data:font/ttf')})}`);
      }
  } catch { toast(`${ff} could not be embedded. A similar font is used in the export.`); }
  return out.join('');
}

// Pasted HTML inside an exported picture: scripts, handlers and outside links are removed, and the result is valid XML
function cleanHtml(s) {
  const doc = new DOMParser().parseFromString(s, 'text/html');
  doc.querySelectorAll('script,iframe,object,embed,link,meta,base,form[action],noscript,template').forEach((e) => (e.tagName === 'FORM'
    ? e.removeAttribute('action')
    : e.remove()));
  doc.querySelectorAll('*').forEach((e) => {
    for (const a of [...e.attributes])
      if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value) || /[^\w:.-]/.test(a.name))
        e.removeAttribute(a.name);
    if (e.tagName === 'IMG' && !/^data:/.test(e.getAttribute('src') || ''))
      e.removeAttribute('src');
  });
  const x = new XMLSerializer();
  return [...doc.head.querySelectorAll('style'), ...doc.body.childNodes].map((n) => x.serializeToString(n)).join('');
}

export async function canvasOf(ids, scale = 1, bg) {
  const { svg, w, h: hh } = await svgOf(ids, { bg }),
    k = Math.min(scale, 16000 / Math.max(w, hh), Math.sqrt(2e8 / (w * hh)));
  if (k < scale)
    toast('That is very large, so it was exported at a smaller size.');
  const im = new Image();
  im.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await im.decode();
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(hh * k));
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  return c;
}

const blobOf = (c, type, q) =>
  new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('That picture could not be made.'))), type, q));

export const safe = (s) => String(s || 'design').replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80)
  || 'design';

async function render(ids, fmt, scale) {
  if (fmt === 'svg')
    return new Blob([(await svgOf(ids)).svg], { type: 'image/svg+xml' });
  if (fmt === 'jpg')
    return blobOf(await canvasOf(ids, scale, '#ffffff'), 'image/jpeg', 0.92);
  return blobOf(await canvasOf(ids, scale), 'image/png');
}

export async function exportIds(ids, fmt, scale = 1) {
  if (!ids.length) return toast('Select something to export first');
  toast('Exporting…');
  if (fmt === 'pdf') return save(await pdf(ids), `${safe(ids.length > 1 ? E.file.name : node(ids[0]).name)}.pdf`);
  const suffix = fmt !== 'svg' && scale !== 1
    ? `-${scale}x`
    : '';
  if (ids.length === 1)
    return save(await render(ids, fmt, scale), `${safe(node(ids[0]).name)}${suffix}.${fmt}`);
  const files = [];
  for (const [i, id] of ids.entries()) {
    toast(`Exporting ${i + 1} of ${ids.length}…`);
    files.push([
      `${String(i + 1).padStart(2, '0')} ${safe(node(id).name)}${suffix}.${fmt}`,
      new Uint8Array(await (await render([id], fmt, scale)).arrayBuffer())
    ]);
  }
  save(zip(files), `${safe(E.file.name)}.zip`);
  toast(`Exported ${ids.length} files`);
}

export const frames = (pg = E.page) => E.doc.kids(pg).filter((k) => ['frame', 'component', 'set', 'instance', 'html'].includes(node(k).type)
  && node(k).vis !== false).sort((a, b) => {
    const p = node(a),
      q = node(b);
    return Math.abs(p.y - q.y) > 60
      ? p.y - q.y
      : p.x - q.x;
  });

export function exportDialog() {
  const mem = pref('export') || { what: 'sel', fmt: 'png', scale: 2 },
    S = roots(),
    what = h(
      'select',
      null,
      S.length && h('option', { value: 'sel' }, `Selection (${S.length})`),
      h('option', { value: 'page' }, `Every frame on this page (${frames().length})`),
      h('option', { value: 'file' }, 'Every frame in this file'),
      h('option', { value: 'images' }, 'Original images used in this file')
    ),
    fmt = h('select', null, ['png', 'jpg', 'svg', 'pdf'].map((f) => h('option', { value: f }, f.toUpperCase()))),
    scale = h('select', null, [0.5, 1, 2, 3, 4].map((s) => h('option', { value: s }, `${s}x`)));
  what.value = S.length
    ? 'sel'
    : 'page';
  fmt.value = mem.fmt;
  scale.value = mem.scale;
  const fl = h('label.fl', null, 'Format', fmt),
    sl = h('label.fl', null, 'Size', scale),
    upd = () => {
      fl.hidden = what.value === 'images';
      sl.hidden = fl.hidden || ['svg', 'pdf'].includes(fmt.value);
    };
  what.onchange = upd;
  fmt.onchange = upd;
  upd();
  const m = modal(
    'Export',
    h(
      'div',
      null,
      h('label.fl', null, 'What', what),
      fl,
      sl,
      h('p.hint', null, 'Several frames are saved together as a zip. A PDF puts each frame on its own page.'),
      h(
        'div.acts',
        null,
        h('button.btn', { onclick: () => m.close() }, 'Cancel'),
        h(
          'button.btn.primary',
          {
            onclick: () => {
              pref('export', { fmt: fmt.value, scale: +scale.value });
              const w = what.value;
              m.close();
              attempt(() => (w === 'images'
                ? images()
                : exportIds(
                  w === 'sel' ? S : w === 'page' ? frames() : E.doc.pages().flatMap((p) => frames(p.id)),
                  fmt.value,
                  +scale.value
                )));
            }
          },
          'Export'
        )
      )
    )
  );
}

// Image id -> name of a layer that uses it
export function imagesIn(nodes) {
  const ids = new Map(),
    add = (o, name) => [...(o.fills || []), ...(o.strokes || [])].forEach((f) => f.t === 'image' && f.img && ids.set(f.img, name));
  Object.values(nodes).forEach((n) => {
    add(n, n.name);
    Object.values(n.ov || {}).forEach((o) => add(o, n.name));
  });
  return ids;
}

async function images() {
  const ids = imagesIn(E.doc.nodes);
  if (!ids.size)
    return toast('This file has no images');
  const files = [];
  for (const [i, name] of ids) {
    const b = await (await fetch(assetUrl(i))).blob();
    files.push([
      `${String(files.length + 1).padStart(2, '0')} ${safe(name)}.${{
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/webp': 'webp',
        'image/gif': 'gif'
      }[b.type]
      || 'bin'}`,
      new Uint8Array(await b.arrayBuffer())
    ]);
  }
  save(zip(files), `${safe(E.file.name)} images.zip`);
}

export const copySvg = () => attempt(async () => copy((await svgOf(roots(), { embed: false })).svg, 'SVG copied'));

export const copyPng = () => attempt(async () => {
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': canvasOf(roots(), 2).then((c) => blobOf(c, 'image/png')) })]);
  toast('PNG copied');
});

export const saveJson = () => attempt(async () => {
  const images = {};
  for (const i of imagesIn(E.doc.nodes).keys()) images[i] = await grab(assetUrl(i));
  save(
    new Blob([JSON.stringify({ drawloomFile: 1, name: E.file.name, nodes: E.doc.nodes, images })], { type: 'application/json' }),
    `${safe(E.file.name)}.json`
  );
});

export async function thumb() {
  const p = E.doc.pages()[0].id,
    f = frames(p).slice(0, 4),
    ids = f.length ? f : E.doc.kids(p).filter((k) => node(k).vis !== false).slice(0, 30);
  if (!ids.length)
    return;
  const b = union(ids.map((i) => E.doc.box(i)));
  if (!b.w || !b.h)
    return;
  const c = await canvasOf(ids, Math.min(1, 560 / Math.max(b.w, b.h)));
  const blob = await blobOf(c, 'image/webp', 0.8);
  await fetch(`/api/files/${E.file.id}/thumb`, {
    method: 'PUT',
    body: blob
  });
}

/* ---------- Zip and PDF writers ---------- */
const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++)
    n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
}),
  crc = (b) => {
    let c = ~0;
    for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
    return ~c >>> 0;
  };

export function zip(files) {
  const parts = [], dir = [];
  let at = 0;
  const names = new Set(),
    u = (...f) => {
      const b = new Uint8Array(f.reduce((a, [, s]) => a + s, 0)), v = new DataView(b.buffer);
      let o = 0;
      for (const [x, s] of f) {
        if (s === 2)
          v.setUint16(o, x, true);
        else v.setUint32(o, x, true);
        o += s;
      }
      return b;
    };
  for (let [name, data] of files) {
    while (names.has(name)) name = name.replace(/(\.\w+)$/, ' copy$1');
    names.add(name);
    const n = enc.encode(name),
      c = crc(data),
      core = [
        [20, 2],
        [0x800, 2],
        [0, 2],
        [0, 2],
        [0x21, 2],
        [c, 4],
        [data.length, 4],
        [data.length, 4],
        [n.length, 2],
        [0, 2]
      ],
      head = u([0x04034b50, 4], ...core);
    parts.push(head, n, data);
    dir.push(
      u([0x02014b50, 4], [20, 2], ...core, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]),
      n
    );
    at += head.length + n.length + data.length;
  }
  const size = dir.reduce((a, b) => a + b.length, 0);
  return new Blob([
    ...parts,
    ...dir,
    u([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [at, 4], [0, 2])
  ], { type: 'application/zip' });
}

async function pdf(ids) {
  const parts = [], off = [];
  let at = 0;
  const put = (x) => {
    const b = typeof x === 'string' ? enc.encode(x) : x;
    parts.push(b);
    at += b.length;
  },
    obj = (n, f) => {
      off[n] = at;
      put(`${n} 0 obj\n`);
      f();
      put('\nendobj\n');
    };
  put('%PDF-1.4\n');
  const kids = ids.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, () => put('<</Type/Catalog/Pages 2 0 R>>'));
  obj(2, () => put(`<</Type/Pages/Count ${ids.length}/Kids[${kids}]>>`));
  for (const [i, id] of ids.entries()) {
    const c = await canvasOf([id], 2, '#ffffff'),
      w = r2(c.width / 2 * 0.75),
      hh = r2(c.height / 2 * 0.75),
      b = new Uint8Array(await (await blobOf(c, 'image/jpeg', 0.92)).arrayBuffer()),
      n = 3 + i * 3,
      s = `q ${w} 0 0 ${hh} 0 0 cm /I Do Q`;
    obj(n, () => put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${hh}]/Resources<</XObject<</I ${n + 2} 0 R>>>>/Contents ${n + 1} 0 R>>`));
    obj(n + 1, () => put(`<</Length ${s.length}>>stream\n${s}\nendstream`));
    obj(n + 2, () => {
      put(`<</Type/XObject/Subtype/Image/Width ${c.width}/Height ${c.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${b.length}>>stream\n`);
      put(b);
      put('\nendstream');
    });
  }
  const x = at;
  put(`xref\n0 ${off.length}\n0000000000 65535 f \n${off.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${off.length}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

/* ---------- Images and SVG in ---------- */
export async function uploadImage(file) {
  let blob = file;
  const im = await createImageBitmap(file).catch(() => {
    throw new Error('That image could not be read.');
  });
  let w = im.width,
    hh = im.height;
  const ok = [
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif'
  ].includes(file.type);
  if (!ok || file.size > 6e6 || Math.max(w, hh) > 4096) {
    const k = Math.min(1, 4096 / Math.max(w, hh)),
      c = document.createElement('canvas');
    w = c.width = Math.round(w * k);
    hh = c.height = Math.round(hh * k);
    c.getContext('2d').drawImage(im, 0, 0, w, hh);
    blob = await blobOf(c, 'image/webp', 0.92);
  }
  const r = await api(
    'POST',
    `files/${E.file.id}/assets?name=${encodeURIComponent(file.name || 'image')}`,
    blob,
    { raw: true }
  );
  return {
    id: r.id,
    w,
    h: hh
  };
}

const toHex = (c) => {
  const x = /rgba?\(([\d.]+), ?([\d.]+), ?([\d.]+)(?:, ?([\d.]+))?\)/.exec(c);
  return x
    ? {
      c: `#${[1, 2, 3].map((i) => Math.round(+x[i]).toString(16).padStart(2, '0')).join('')}`,
      o: x[4] === undefined ? 1 : +x[4]
    }
    : null;
};

export function importSvg(text, at, name = 'Imported SVG') {
  const src = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (src.querySelector('parsererror')
    || src.documentElement.localName !== 'svg') {
    toast('That SVG could not be read');
    return null;
  }
  src.querySelectorAll('script,foreignObject,image,iframe,animate,set').forEach((e) => e.remove());
  src.querySelectorAll('*').forEach((e) => [...e.attributes].forEach((a) => {
    if (/^on/i.test(a.name) || (/href$/i.test(a.name) && !a.value.startsWith('#')))
      e.removeAttribute(a.name);
  }));
  const box = h('div', {
    style: {
      position: 'fixed',
      left: '-99999px',
      top: 0,
      visibility: 'hidden',
      color: '#1b1b2f'
    }
  }),
    svg = document.importNode(src.documentElement, true);
  const vb = svg.viewBox?.baseVal,
    W = vb?.width || parseFloat(svg.getAttribute('width')) || 300,
    H = vb?.height || parseFloat(svg.getAttribute('height')) || 150;
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);
  box.append(svg);
  document.body.append(box);
  const out = [],
    // Many icon sets start their viewBox somewhere else than 0,0
    root = svg.createSVGMatrix().translate(-(vb?.x || 0), -(vb?.y || 0)).multiply(svg.getScreenCTM().inverse());
  let grad = 0;
  const pathOf = (e) => {
    const v = (a) => e[a].baseVal.value;
    switch (e.localName) {
      case 'path': return e.getAttribute('d');
      case 'rect': {
        const x = v('x'),
          y = v('y'),
          w = v('width'),
          hh = v('height'),
          r = Math.min(v('rx') || v('ry'), w / 2, hh / 2);
        return r
          ? `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + hh - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + hh}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + hh - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
          : `M${x} ${y}h${w}v${hh}h${-w}z`;
      }
      case 'circle':
      case 'ellipse': {
        const cx = v('cx'),
          cy = v('cy'),
          rx = e.localName === 'circle' ? v('r') : v('rx'),
          ry = e.localName === 'circle' ? rx : v('ry');
        return `M${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}Z`;
      }
      case 'line': return `M${v('x1')} ${v('y1')}L${v('x2')} ${v('y2')}`;
      default: return `M${(e.getAttribute('points') || '').trim()}${e.localName === 'polygon' ? 'Z' : ''}`;
    }
  };
  const paintOf = (v, op) => {
    if (v === 'none') return null;
    const g = /url\(["']?#([^"')]+)/.exec(v);
    if (g) {
      const e = svg.querySelector(`[id="${CSS.escape(g[1])}"]`);
      const link = e && (e.getAttribute('href') || e.getAttribute('xlink:href')),
        st = e && [...(e.querySelector('stop') ? e : svg.querySelector(link || 'none') || e).querySelectorAll('stop')];
      if (!st?.length)
        return null;
      grad++;
      return {
        t: e.localName === 'radialGradient' ? 'radial' : 'linear',
        a: Math.round(
          Math.atan2(
            (e.y2?.baseVal.value || 0) - (e.y1?.baseVal.value || 0),
            (e.x2?.baseVal.value ?? 1) - (e.x1?.baseVal.value || 0)
          ) * 180 / Math.PI + 90
        ),
        o: op,
        stops: st.map((s) => {
          const cs = getComputedStyle(s), c = toHex(cs.stopColor);
          return {
            p: s.offset.baseVal,
            c: c?.c || '#000000',
            o: (c?.o ?? 1) * +cs.stopOpacity
          };
        })
      };
    }
    const c = toHex(v);
    return c && {
      t: 'solid',
      c: c.c,
      o: r2(c.o * op)
    };
  };
  for (const e of svg.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,text')) {
    if (e.closest('defs,clipPath,mask,symbol,pattern,marker'))
      continue;
    const cs = getComputedStyle(e),
      m = root.multiply(e.getScreenCTM()),
      M = [m.a, m.b, m.c, m.d, m.e, m.f],
      k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
    if (cs.display === 'none')
      continue;
    let op = 1;
    for (let p = e; p && p !== svg.parentNode; p = p.parentNode)
      op *= +getComputedStyle(p).opacity;
    const fill = paintOf(cs.fill, +cs.fillOpacity),
      st = paintOf(cs.stroke, +cs.strokeOpacity);
    if (e.localName === 'text') {
      const b = e.getBBox(), fs = parseFloat(cs.fontSize) * k;
      out.push({
        type: 'text',
        name: e.textContent.trim().slice(0, 40) || 'Text',
        text: e.textContent.trim(),
        x: r2(m.a * b.x + m.e),
        y: r2(m.d * b.y + m.f),
        w: 1,
        h: 1,
        fs: r2(fs),
        fw: +cs.fontWeight || 400,
        ff: GOOGLE[cs.fontFamily.split(',')[0].replace(/["']/g, '')]
          ? cs.fontFamily.split(',')[0].replace(/["']/g, '')
          : 'Inter',
        tsize: 'auto',
        fills: fill ? [fill] : []
      });
      continue;
    }
    const subs = parsePath(pathOf(e) || '', M);
    if (!subs.length || (!fill && !st)) continue;
    const b = vecBox(subs);
    out.push({
      type: 'vector',
      name: e.id || e.localName[0].toUpperCase() + e.localName.slice(1),
      x: r2(b.x),
      y: r2(b.y),
      w: r2(b.w),
      h: r2(b.h),
      path: scaleSubs(subs, 1, 1, -b.x, -b.y),
      fills: fill ? [fill] : [],
      ...(cs.fillRule === 'evenodd' ? { rule: 'evenodd' } : {}),
      ...(st
        ? {
          strokes: [st],
          sw: r2(parseFloat(cs.strokeWidth) * k),
          sa: 'center',
          cap: cs.strokeLinecap,
          join: cs.strokeLinejoin
        }
        : {}),
      ...(op !== 1 ? { op: r2(op) } : {})
    });
  }
  box.remove();
  if (!out.length) {
    toast('No shapes found in that SVG');
    return null;
  }
  if (grad)
    toast('Gradients were imported with approximate angles');
  const id = edit('Import SVG', () => {
    const g = E.doc.add(
      {
        type: 'frame',
        name,
        x: Math.round(at.x - W / 2),
        y: Math.round(at.y - H / 2),
        w: r2(W),
        h: r2(H),
        clip: false,
        fills: []
      },
      E.page
    );
    out.forEach((n) => E.doc.add({
      ...n,
      cx: 'scale',
      cy: 'scale'
    }, g));
    return g;
  });
  if (id)
    select(id);
  return id;
}

/* ---------- CSS for developers ---------- */
const rgba = (c, o = 1) => (o === 1
  ? c
  : `rgba(${[1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).join(', ')}, ${r2(o)})`);

export function css(id, plain) {
  const d = E.doc,
    n = node(id),
    mode = d.modeOf(id),
    v = (f) => {
      const c = rgba(colorOf(d, f, mode), f.o);
      return f.var && d.nodes[f.var]
        ? `var(--${cssName(d.nodes[f.var].name)}, ${c})`
        : c;
    },
    L = [],
    p = (k, x) => L.push(`  ${k}: ${x};`),
    par = node(n.parent),
    stack = (f) => (f.t === 'linear'
      ? `linear-gradient(${f.a ?? 90}deg, ${f.stops.map((s) =>
        `${rgba(colorOf(d, s, mode), s.o)} ${Math.round(s.p * 100)}%`).join(', ')})`
      : f.t === 'radial'
        ? `radial-gradient(${f.stops.map((s) => `${rgba(colorOf(d, s, mode), s.o)} ${Math.round(s.p * 100)}%`).join(', ')})`
        : f.t === 'image' ? 'url("image")' : v(f));
  if (par?.al && !n.abs) {
    if (n.sx === 'fill')
      p(par.al.dir === 'v' ? 'align-self' : 'flex', par.al.dir === 'v' ? 'stretch' : '1 0 0');
    if (n.sy === 'fill')
      p(par.al.dir === 'v' ? 'flex' : 'align-self', par.al.dir === 'v' ? '1 0 0' : 'stretch');
  } else if (par && par.type !== 'page') {
    p('position', 'absolute');
    p('left', `${n.x}px`);
    p('top', `${n.y}px`);
  }
  if (!['hug', 'fill'].includes(n.sx) && !(n.type === 'text' && n.tsize === 'auto')) p('width', `${r2(n.w)}px`);
  if (!['hug', 'fill'].includes(n.sy) && n.type !== 'text')
    p('height', `${r2(n.h)}px`);
  if (n.al) {
    p('display', 'flex');
    if (n.al.dir === 'v') p('flex-direction', 'column');
    if (n.al.wrap)
      p('flex-wrap', 'wrap');
    if (n.al.gap && n.al.gap !== 'auto')
      p('gap', `${n.al.gap}px`);
    const J = {
      min: 'flex-start',
      center: 'center',
      max: 'flex-end'
    };
    p(
      'justify-content',
      n.al.gap === 'auto' ? 'space-between' : J[n.al.just || 'min']
    );
    p('align-items', J[n.al.align || 'min']);
    const q = [
      n.al.pt,
      n.al.pr,
      n.al.pb,
      n.al.pl
    ].map((x) => x || 0);
    if (q.some(Boolean))
      p('padding', q.map((x) => `${x}px`).join(' '));
  }
  const f = (n.fills || []).filter((x) => !x.off);
  if (n.type === 'text') {
    p('color', f[0]
      ? stack(f[0])
      : 'transparent');
    p('font-family', `"${n.ff || 'Inter'}"`);
    p('font-size', `${n.fs}px`);
    p('font-weight', n.fw || 400);
    p('line-height', `${lineH(n)}px`);
    if (n.ls)
      p('letter-spacing', `${n.ls}px`);
    if (n.ta && n.ta !== 'left')
      p('text-align', n.ta);
    if (n.italic)
      p('font-style', 'italic');
    if (n.deco)
      p('text-decoration', n.deco);
  } else if (f.length)
    p('background', [...f].reverse().map(stack).join(', '));
  if (n.type === 'ellipse')
    p('border-radius', '50%');
  else if (n.r) p('border-radius', Array.isArray(n.r) ? n.r.map((x) => `${x}px`).join(' ') : `${n.r}px`);
  if (n.sw && n.strokes?.some((s) => !s.off))
    p(
      n.sa === 'outside' ? 'outline' : 'border',
      `${n.sw}px ${n.dash ? 'dashed' : 'solid'} ${stack(n.strokes.find((s) => !s.off))}`
    );
  const sh = (n.fx || []).filter((x) => !x.off && x.t !== 'blur');
  if (sh.length)
    p(
      'box-shadow',
      sh.map((x) =>
        `${x.t === 'inner' ? 'inset ' : ''}${x.x || 0}px ${x.y || 0}px ${x.blur || 0}px ${x.spread || 0}px ${rgba(colorOf(d, x, mode), x.o ?? 0.25)}`).join(', ')
    );
  const bl = (n.fx || []).find((x) => !x.off && x.t === 'blur');
  if (bl)
    p('filter', `blur(${bl.blur / 2}px)`);
  if (n.op !== undefined && n.op !== 1)
    p('opacity', n.op);
  if (n.rot)
    p('transform', `rotate(${n.rot}deg)`);
  if (n.blend)
    p('mix-blend-mode', n.blend);
  return plain ? L.map((x) => x.trim()).join('\n') : `.${cssName(n.name)} {\n${L.join('\n')}\n}`;
}

export const cssName = (s) => String(s || 'layer').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  || 'layer';

export function tokensCss() {
  const d = E.doc, vs = d.ofType('var').sort((a, b) => a.i - b.i);
  return d.settings().modes.map((m, i) =>
    `${i ? `[data-theme="${cssName(m.name)}"]` : ':root'} {\n${vs.map((v) =>
      `  --${cssName(v.name)}: ${v.values[m.id] || v.values[d.settings().modes[0].id]};`).join('\n')}\n}`).join('\n\n');
}
