/* Matrices, boxes and shape outlines. Matrix = [a,b,c,d,e,f] as in SVG. No DOM, so it also runs in tests. */
export const I = [1, 0, 0, 1, 0, 0];

export const mul = (m, n) =>
  [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5]
  ];

export const inv = (m) => {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-9;
  return [
    m[3] / d,
    -m[1] / d,
    -m[2] / d,
    m[0] / d,
    (m[2] * m[5] - m[3] * m[4]) / d,
    (m[1] * m[4] - m[0] * m[5]) / d
  ];
};

export const pt = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });

// Rotation and flips of a layer whose place relative to its parent is the matrix m (layers have no scale or skew)
export const turn = (m, flipY) => {
  const fy = flipY ? -1 : 1, fx = m[0] * m[3] - m[1] * m[2] < 0 ? -fy : fy;
  return { rot: r2(Math.atan2(m[1] * fx, m[0] * fx) * 180 / Math.PI) || undefined, flipX: fx < 0 || undefined };
};

export const local = (n) => {
  const r = (n.rot || 0) * Math.PI / 180,
    c = Math.cos(r),
    s = Math.sin(r),
    fx = n.flipX ? -1 : 1,
    fy = n.flipY ? -1 : 1,
    cx = n.w / 2,
    cy = n.h / 2;
  const a = c * fx, b = s * fx, cc = -s * fy, d = c * fy;
  return [a, b, cc, d, n.x + cx - a * cx - cc * cy, n.y + cy - b * cx - d * cy];
};

export const boxOf = (pts) => {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const p of pts) {
    a = Math.min(a, p.x);
    b = Math.min(b, p.y);
    c = Math.max(c, p.x);
    d = Math.max(d, p.y);
  }
  return {
    x: a,
    y: b,
    w: c - a,
    h: d - b
  };
};

export const corners = (m, w, h) => [pt(m, 0, 0), pt(m, w, 0), pt(m, w, h), pt(m, 0, h)];
export const union = (bs) => boxOf(bs.flatMap((b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]));
export const hits = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
export const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
export const r2 = (v) => Math.round(v * 100) / 100;
const f = (v) => +v.toFixed(3);

export function rectPath(w, h, r) {
  let [a, b, c, d] = Array.isArray(r) ? r : [r || 0, r || 0, r || 0, r || 0];
  if (!(a || b || c || d)) return `M0 0H${f(w)}V${f(h)}H0Z`;
  const k = Math.min(1, w / Math.max(a + b, d + c, 1e-9), h / Math.max(a + d, b + c, 1e-9));
  [a, b, c, d] = [
    a * k,
    b * k,
    c * k,
    d * k
  ].map(f);
  const arc = (r, x, y) => (r ? `A${r} ${r} 0 0 1 ${f(x)} ${f(y)}` : '');
  return `M${a} 0H${f(w - b)}${arc(b, w, b)}V${f(h - c)}${arc(c, w - c, h)}H${d}${arc(d, 0, h - d)}V${a}${arc(a, a, 0)}Z`;
}

function polyPath(n, star) {
  const c = Math.max(3, Math.round(n.count || (star ? 5 : 3))), t = star ? c * 2 : c, out = [];
  for (let i = 0; i < t; i++) {
    const k = star && i % 2 ? n.ratio ?? 0.45 : 1,
      a = -Math.PI / 2 + (i * 2 * Math.PI) / t;
    out.push({
      x: n.w / 2 * (1 + k * Math.cos(a)),
      y: n.h / 2 * (1 + k * Math.sin(a))
    });
  }
  const r = typeof n.r === 'number' ? n.r : 0;
  if (!r) return `M${out.map((p) => `${f(p.x)} ${f(p.y)}`).join('L')}Z`;
  return out.map((p, i) => {
    const a = out[(i + t - 1) % t],
      b = out[(i + 1) % t],
      la = Math.hypot(a.x - p.x, a.y - p.y),
      lb = Math.hypot(b.x - p.x, b.y - p.y),
      d = Math.min(r, la / 2, lb / 2);
    const s = { x: p.x + (a.x - p.x) * d / la, y: p.y + (a.y - p.y) * d / la },
      e = { x: p.x + (b.x - p.x) * d / lb, y: p.y + (b.y - p.y) * d / lb };
    return `${i ? 'L' : 'M'}${f(s.x)} ${f(s.y)}Q${f(p.x)} ${f(p.y)} ${f(e.x)} ${f(e.y)}`;
  }).join('') + 'Z';
}

/* Vector points: {x,y, ix,iy (handle in), ox,oy (handle out)}. Handles are relative to the point. */
export function vecPath(subs) {
  return (subs || []).map((s) => {
    const p = s.pts;
    if (!p.length) return '';
    const seg = (a, b) => (a.ox || a.oy || b.ix || b.iy
      ? `C${f(a.x + (a.ox || 0))} ${f(a.y + (a.oy || 0))} ${f(b.x + (b.ix || 0))} ${f(b.y + (b.iy || 0))} ${f(b.x)} ${f(b.y)}`
      : `L${f(b.x)} ${f(b.y)}`);
    let d = `M${f(p[0].x)} ${f(p[0].y)}`;
    for (let i = 1; i < p.length; i++) d += seg(p[i - 1], p[i]);
    if (s.closed && p.length > 1) d += seg(p[p.length - 1], p[0]) + 'Z';
    return d;
  }).join('');
}

export function vecBox(subs) {
  const out = [];
  for (const s of subs) {
    const p = s.pts, n = p.length;
    p.forEach((q) => out.push(q));
    for (let i = 0; i < (s.closed ? n : n - 1); i++) {
      const a = p[i], b = p[(i + 1) % n];
      if (!(a.ox || a.oy || b.ix || b.iy)) continue;
      for (let t = 0.05; t < 1; t += 0.05) out.push(bez(a, b, t));
    }
  }
  return out.length ? boxOf(out) : { x: 0, y: 0, w: 0, h: 0 };
}

export function bez(a, b, t) {
  const u = 1 - t,
    c1 = { x: a.x + (a.ox || 0), y: a.y + (a.oy || 0) },
    c2 = { x: b.x + (b.ix || 0), y: b.y + (b.iy || 0) };
  return {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y
  };
}

export const scaleSubs = (subs, kx, ky, dx = 0, dy = 0) => subs.map((s) => ({
  ...s,
  pts: s.pts.map((p) => {
    const q = { x: r2(p.x * kx + dx), y: r2(p.y * ky + dy) };
    if (p.ix || p.iy) {
      q.ix = r2(p.ix * kx);
      q.iy = r2(p.iy * ky);
    }
    if (p.ox || p.oy) {
      q.ox = r2(p.ox * kx);
      q.oy = r2(p.oy * ky);
    }
    return q;
  })
}));

export function shapePath(n) {
  switch (n.type) {
    case 'ellipse': {
      const a = f(n.w / 2), b = f(n.h / 2);
      return `M0 ${b}A${a} ${b} 0 0 1 ${f(n.w)} ${b}A${a} ${b} 0 0 1 0 ${b}Z`;
    }
    case 'polygon': return polyPath(n, false);
    case 'star': return polyPath(n, true);
    case 'vector': return vecPath(n.path);
    default: return rectPath(n.w, n.h, n.r);
  }
}

/* Reads any SVG path `d` into vector points, applying a matrix. */
export function parsePath(d, m = I) {
  const tk = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [], subs = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cur = null, pc = null, pq = null, flags = '';
  // Arc flags may be written without separators ("a1 1 0 01.5.5"), so read them digit by digit
  const num = () => +tk[i++];
  const flag = () => {
    flags = tk[i];
    if (flags.length > 1 && /^[01]/.test(flags)) {
      tk[i] = flags.slice(1);
      return +flags[0];
    }
    i++;
    return +flags;
  };
  const P = (px, py) => pt(m, px, py);
  const start = () => {
    if (!cur) {
      const p = P(x, y);
      subs.push(cur = { closed: false, pts: [{ x: p.x, y: p.y }] });
    }
  };
  const line = (nx, ny) => {
    start();
    const p = P(nx, ny);
    cur.pts.push({ x: p.x, y: p.y });
    x = nx;
    y = ny;
  };
  const curve = (a, b, c, e, nx, ny) => {
    start();
    const l = cur.pts[cur.pts.length - 1],
      p1 = P(a, b),
      p2 = P(c, e),
      p = P(nx, ny);
    l.ox = p1.x - l.x;
    l.oy = p1.y - l.y;
    cur.pts.push({
      x: p.x,
      y: p.y,
      ix: p2.x - p.x,
      iy: p2.y - p.y
    });
    x = nx;
    y = ny;
  };
  const arc = (rx, ry, rot, big, sweep, nx, ny) => {
    rx = Math.abs(rx);
    ry = Math.abs(ry);
    if (!rx || !ry) return line(nx, ny);
    if (nx === x && ny === y) return;
    const ph = rot * Math.PI / 180,
      c = Math.cos(ph),
      s = Math.sin(ph),
      dx = (x - nx) / 2,
      dy = (y - ny) / 2,
      x1 = c * dx + s * dy,
      y1 = -s * dx + c * dy;
    const l = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry);
    if (l > 1) {
      rx *= Math.sqrt(l);
      ry *= Math.sqrt(l);
    }
    const q = Math.sqrt(Math.max(
      0,
      (rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1) / (rx * rx * y1 * y1 + ry * ry * x1 * x1)
    )) * (big === sweep
      ? -1
      : 1);
    const cx1 = q * rx * y1 / ry,
      cy1 = -q * ry * x1 / rx,
      cx = c * cx1 - s * cy1 + (x + nx) / 2,
      cy = s * cx1 + c * cy1 + (y + ny) / 2;
    const t1 = Math.atan2((y1 - cy1) / ry, (x1 - cx1) / rx);
    let dt = Math.atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx) - t1;
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    const n = Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-6), k = 4 / 3 * Math.tan(dt / n / 4);
    const E = (t) =>
      [cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c],
      D = (t) => [-rx * Math.sin(t) * c - ry * Math.cos(t) * s, -rx * Math.sin(t) * s + ry * Math.cos(t) * c];
    for (let j = 0; j < n; j++) {
      const a = t1 + dt * j / n,
        b = t1 + dt * (j + 1) / n,
        p = E(a),
        e = j === n - 1 ? [nx, ny] : E(b),
        da = D(a),
        db = D(b);
      curve(
        p[0] + k * da[0],
        p[1] + k * da[1],
        e[0] - k * db[0],
        e[1] - k * db[1],
        e[0],
        e[1]
      );
    }
  };
  while (i < tk.length) {
    if (/[a-z]/i.test(tk[i])) cmd = tk[i++]; else if (!cmd) break;
    const at = i, rel = cmd === cmd.toLowerCase(), ox = rel ? x : 0, oy = rel ? y : 0, C = cmd.toUpperCase();
    let kc = null,
      kq = null;
    if (C === 'M') {
      x = ox + num();
      y = oy + num();
      sx = x;
      sy = y;
      cur = null;
      start();
      cmd = rel ? 'l' : 'L';
    }
    else if (C === 'L') {
      const a = ox + num();
      line(a, oy + num());
    }
    else if (C === 'H') line(ox + num(), y);
    else if (C === 'V') line(x, oy + num());
    else if (C === 'C') {
      const a = [0, 1, 2, 3, 4, 5].map((j) => num() + (j % 2 ? oy : ox));
      curve(...a);
      kc = [
        a[2],
        a[3]
      ];
    }
    else if (C === 'S') {
      const c1 = pc ? [2 * x - pc[0], 2 * y - pc[1]] : [x, y],
        a = [0, 1, 2, 3].map((j) => num() + (j % 2 ? oy : ox));
      curve(...c1, ...a);
      kc = [
        a[0],
        a[1]
      ];
    }
    else if (C === 'Q' || C === 'T') {
      const q = C === 'Q' ? [ox + num(), oy + num()] : pq ? [2 * x - pq[0], 2 * y - pq[1]] : [x, y],
        e = [ox + num(), oy + num()],
        x0 = x,
        y0 = y;
      curve(
        x0 + 2 / 3 * (q[0] - x0),
        y0 + 2 / 3 * (q[1] - y0),
        e[0] + 2 / 3 * (q[0] - e[0]),
        e[1] + 2 / 3 * (q[1] - e[1]),
        ...e
      );
      kq = q;
    }
    else if (C === 'A') {
      const rx = num(), ry = num(), ro = num(), b = flag(), s = flag(), ex = ox + num();
      arc(rx, ry, ro, b, s, ex, oy + num());
    }
    else if (C === 'Z') {
      if (cur) {
        cur.closed = true;
        const a = cur.pts[0], b = cur.pts[cur.pts.length - 1];
        if (cur.pts.length > 2 && Math.hypot(a.x - b.x, a.y - b.y) < 0.01) {
          if (b.ix || b.iy) {
            a.ix = b.ix;
            a.iy = b.iy;
          }
          cur.pts.pop();
        }
      }
      x = sx;
      y = sy;
      cur = null;
      cmd = '';
    } else break;
    pc = kc;
    pq = kq;
    if (C !== 'Z' && i === at) break;
  }
  return subs.filter((s) => s.pts.length > 1 && s.pts.every((p) => isFinite(p.x) && isFinite(p.y)));
}
