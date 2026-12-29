/* Drawloom server: pages, sign-in, files, live editing, comments, versions, images and share links.
 * Runs on Node alone. Everything is stored in one SQLite database in DATA_DIR. */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { openDb } from './db.js';
import { makeAuth, id, token, sha, validEmail } from './auth.js';
import { applyPatch, repair, ensurePage } from '../public/js/patch.js';

const PUBLIC = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json'
};

const PAGES = { '/': 'index.html', '/file': 'editor.html', '/play': 'play.html', '/login': 'login.html' };
const JSON_LIMIT = 25e6, ASSET_LIMIT = 12e6, KEEP_OPS = 400, KEEP_AUTO = 40, AUTO_VERSION_MS = 20 * 60e3;
// Pasted HTML screens run in sandboxed frames that inherit this policy, so inline styles must be allowed.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self' data: blob: https://fonts.googleapis.com https://fonts.gstatic.com; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'";

class Fail extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
}

const need = (ok, status, msg) => { if (!ok) throw new Fail(status, msg); };
const clean = (s, max) => String(s ?? '').trim().slice(0, max);
const goodPassword = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 200;
const now = () => new Date().toISOString();

const sniff = (b) => b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg'
  : b.toString('latin1', 0, 4) === 'GIF8'
    ? 'image/gif'
    : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null;

export function createApp({ dataDir = './data', publicUrl = '', setupCode = '', log = console.log } = {}) {
  const db = openDb(dataDir);
  const secure = publicUrl.startsWith('https://');
  const auth = makeAuth(db, { secure });
  const code = setupCode || String(randomInt(1e7, 1e8));
  let setupTries = 0;
  if (!auth.hasUsers()) log(`\n  First run. Create the admin account in the browser with this setup code: ${code}\n`);

  /* ---------- Live rooms: the open document, who is in it, and their event streams ---------- */
  const rooms = new Map(); // fileId -> { nodes, rev, saved, clients: Map(clientId -> {req, res, user, state}), lastAuto }
  function room(fid) {
    let r = rooms.get(fid);
    if (r) return r;
    const f = db.get('SELECT doc, rev FROM files WHERE id=?', fid);
    need(f, 404, 'File not found.');
    r = { nodes: JSON.parse(f.doc), rev: f.rev, saved: f.rev, clients: new Map(), timer: null };
    // Edits are stored as they arrive; the full document is written a little later. Replay anything newer.
    for (const o of db.all('SELECT rev, patch FROM ops WHERE file_id=? AND rev>? ORDER BY rev', fid, f.rev)) {
      applyPatch(r.nodes, JSON.parse(o.patch));
      r.rev = o.rev;
    }
    ensurePage(r.nodes);
    rooms.set(fid, r);
    return r;
  }
  function flush(fid) {
    const r = rooms.get(fid);
    if (!r) return;
    clearTimeout(r.timer);
    r.timer = null;
    if (r.saved !== r.rev) {
      db.tx(() => {
        db.run('UPDATE files SET doc=?, rev=? WHERE id=?', JSON.stringify(r.nodes), r.rev, fid);
        db.run('DELETE FROM ops WHERE file_id=? AND rev<=?', fid, r.rev - KEEP_OPS);
      });
      r.saved = r.rev;
    }
    if (!r.clients.size) rooms.delete(fid);
  }
  const send = (c, type, data) => c.res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  const cast = (fid, type, data, except) => {
    const r = rooms.get(fid);
    if (r)
      for (const [cid, c] of r.clients) if (cid !== except) send(c, type, data);
  };
  const people = (r) => [...r.clients].map(([cid, c]) => ({
    client: cid,
    id: c.user.id,
    name: c.user.name,
    color: c.user.color,
    ...c.state
  }));
  // Closes live streams of people who signed out, were removed, or can no longer open the file
  function recheck() {
    for (const [fid, r] of rooms) {
      const f = db.get('SELECT project_id, owner_id FROM files WHERE id=?', fid);
      let gone = false;
      for (const [cid, c] of r.clients) {
        const u = auth.user(c.req);
        if (u && f && canSee(u, f)) continue;
        c.res.end();
        r.clients.delete(cid);
        gone = true;
      }
      if (gone) cast(fid, 'people', people(r));
    }
  }
  const beat = setInterval(() => {
    recheck();
    for (const r of rooms.values()) for (const c of r.clients.values()) c.res.write(': hi\n\n');
  }, 25000);
  beat.unref();

  /* ---------- Access ---------- */
  const canSee = (me, f) => !!f.project_id || f.owner_id === me.id;
  function fileFor(me, fid, want = 'view') {
    const f = db.get(
      'SELECT id,name,project_id,owner_id,share,trashed,rev,created,updated FROM files WHERE id=?',
      fid
    );
    // A private draft looks the same as a missing file to everyone else
    need(f && canSee(me, f), 404, 'File not found.');
    if (want === 'edit') {
      need(me.role !== 'viewer', 403, 'You have view access. Ask an admin for edit access.');
      need(
        !f.trashed,
        409,
        'This file is in the trash. Restore it first.'
      );
    }
    return f;
  }
  const canManage = (me, f) => me.role === 'admin' || f.owner_id === me.id;
  const admin = (me) => need(me.role === 'admin', 403, 'Only an admin can do this.');
  const editor = (me) => need(me.role !== 'viewer', 403, 'You have view access. Ask an admin for edit access.');

  const fileRow = (f, me) => ({
    id: f.id,
    name: f.name,
    projectId: f.project_id,
    ownerId: f.owner_id,
    owner: f.owner,
    updated: f.updated,
    updatedBy: f.updated_by,
    trashed: f.trashed,
    shared: !!f.share,
    starred: !!f.starred,
    thumb: f.has_thumb ? `/api/files/${f.id}/thumb?v=${encodeURIComponent(f.updated)}` : null,
    canManage: canManage(me, f),
    mine: f.owner_id === me.id
  });

  function comments(fid) {
    const by = {};
    for (const r of db.all(
      'SELECT r.* FROM replies r JOIN threads t ON t.id=r.thread_id WHERE t.file_id=? ORDER BY r.time',
      fid
    ))
      (by[r.thread_id] ||= []).push({ id: r.id, author: r.author, authorId: r.author_id, text: r.text, time: r.time });
    return db.all('SELECT * FROM threads WHERE file_id=? ORDER BY time', fid).map((t) => ({
      id: t.id,
      pageId: t.page_id,
      nodeId: t.node_id,
      layer: t.layer,
      x: t.x,
      y: t.y,
      px: t.px,
      py: t.py,
      n: t.n,
      author: t.author,
      authorId: t.author_id,
      text: t.text,
      time: t.time,
      status: t.status,
      resolvedBy: t.resolved_by,
      implemented: !!t.implemented,
      replies: by[t.id] || []
    }));
  }
  function addVersion(fid, name, by, auto) {
    const r = room(fid);
    const v = { id: id('v'), name: name || null, by, time: now(), auto: !!auto };
    db.run(
      'INSERT INTO versions (id,file_id,name,by_name,time,auto,doc) VALUES (?,?,?,?,?,?,?)',
      v.id,
      fid,
      v.name,
      by,
      v.time,
      auto ? 1 : 0,
      JSON.stringify(r.nodes)
    );
    db.run(
      'DELETE FROM versions WHERE file_id=? AND auto=1 AND id NOT IN (SELECT id FROM versions WHERE file_id=? AND auto=1 ORDER BY time DESC LIMIT ?)',
      fid,
      fid,
      KEEP_AUTO
    );
    return v;
  }
  // Copies of a file and pasted layers point at the same images, so keep those that are still used elsewhere
  function dropImages(fid) {
    for (const { id: x } of db.all('SELECT id FROM assets WHERE file_id=?', fid)) {
      const used = db.get(
        `SELECT id FROM files WHERE id<>?1 AND instr(doc,?2)
         UNION SELECT file_id FROM versions WHERE file_id<>?1 AND instr(doc,?2)
         UNION SELECT file_id FROM ops WHERE file_id<>?1 AND instr(patch,?2) LIMIT 1`,
        fid,
        x
      );
      if (used) db.run('UPDATE assets SET file_id=? WHERE id=?', used.id, x);
      else db.run('DELETE FROM assets WHERE id=?', x);
    }
  }
  function newFile(me, { name, projectId, nodes, thumb }) {
    need(nodes && typeof nodes === 'object' && !Array.isArray(nodes), 400, 'The file has no content.');
    if (projectId) need(db.get('SELECT 1 AS x FROM projects WHERE id=?', projectId), 400, 'Project not found.');
    const safe = applyPatch({}, nodes);
    need(Object.values(safe).some((n) => n.type === 'page'), 400, 'The file has no pages.');
    const fid = id('f');
    db.run(
      'INSERT INTO files (id,name,project_id,owner_id,doc,thumb,created,updated,updated_by) VALUES (?,?,?,?,?,?,?,?,?)',
      fid,
      clean(name, 120) || 'Untitled',
      projectId || null,
      me.id,
      JSON.stringify(safe),
      thumb || null,
      now(),
      now(),
      me.name
    );
    return fid;
  }

  /* ---------- API ---------- */
  async function api(req, res, url) {
    const m = req.method, seg = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
    const ok = (data = { ok: true }, headers = {}) => {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...headers
      });
      res.end(JSON.stringify(data));
    };
    if (m !== 'GET') {
      // Browsers always send Origin on cross-site writes; refuse anything not from this site
      const o = req.headers.origin;
      if (o)
        need(
          o === (publicUrl ? new URL(publicUrl).origin : `http://${req.headers.host}`),
          403,
          'Request came from another site.'
        );
    }
    const raw = async (limit) => {
      const parts = [];
      let n = 0;
      for await (const c of req) {
        n += c.length;
        need(n <= limit, 413, 'That is too large.');
        parts.push(c);
      }
      return Buffer.concat(parts);
    };
    const body = async () => {
      need((req.headers['content-type'] || '').startsWith('application/json'), 415, 'Expected JSON.');
      const b = await raw(JSON_LIMIT);
      try {
        const j = JSON.parse(b.toString('utf8') || '{}');
        return j && typeof j === 'object' ? j : {};
      } catch {
        throw new Fail(400, 'That is not valid JSON.');
      }
    };
    const [a, b, c, d] = seg;
    const origin = publicUrl ? new URL(publicUrl).origin : `http://${req.headers.host}`;

    /* Signed out */
    if (a === 'state' && m === 'GET') return ok({ setup: !auth.hasUsers(), user: auth.user(req) });
    if (a === 'setup' && m === 'POST') {
      need(!auth.hasUsers(), 409, 'This workspace is already set up.');
      const j = await body();
      need(setupTries < 20, 429, 'Too many wrong codes. Restart the server to try again.');
      if (clean(j.code, 100) !== code) setupTries++;
      need(clean(j.code, 100) === code, 403, 'That setup code is not right. It is printed in the server log.');
      need(validEmail(j.email), 400, 'That does not look like an email address.');
      need(clean(j.name, 80), 400, 'Please add your name.');
      need(goodPassword(j.password), 400, 'Use a password of 8 to 200 characters.');
      need(!auth.hasUsers(), 409, 'This workspace is already set up.');
      const u = auth.createUser({
        email: j.email.trim(),
        name: clean(j.name, 80),
        role: 'admin',
        password: String(j.password)
      });
      db.run('INSERT INTO projects (id,name,created) VALUES (?,?,?)', id('p'), 'Team project', now());
      return ok({ user: u }, { 'Set-Cookie': auth.startSession(u.id) });
    }
    if (a === 'login' && m === 'POST') {
      const j = await body();
      const r = auth.login(clean(j.email, 254).toLowerCase(), String(j.password || ''));
      need(!r.error, 401, r.error);
      return ok({ user: auth.pub(r.user) }, { 'Set-Cookie': auth.startSession(r.user.id) });
    }
    if (a === 'invite') {
      const j = m === 'POST' ? await body() : { token: url.searchParams.get('t') };
      const u = auth.inviteUser(String(j.token || ''));
      need(
        u,
        410,
        'This invite link has expired or was already used. Ask your admin for a new one.'
      );
      if (m === 'GET') return ok({ email: u.email, name: u.name });
      need(goodPassword(j.password), 400, 'Use a password of 8 to 200 characters.');
      if (clean(j.name, 80)) db.run('UPDATE users SET name=? WHERE id=?', clean(j.name, 80), u.id);
      auth.setPassword(u.id, String(j.password));
      auth.useInvite(j.token);
      recheck();
      return ok({}, { 'Set-Cookie': auth.startSession(u.id) });
    }
    if (a === 'share' && b && m === 'GET') {
      const f = db.get('SELECT id,name,trashed FROM files WHERE share=?', b);
      need(
        f && !f.trashed,
        404,
        'This link is no longer active.'
      );
      const r = room(f.id);
      const out = { file: { name: f.name }, nodes: r.nodes, rev: r.rev };
      if (!r.clients.size) flush(f.id);
      return ok(out);
    }
    const me = auth.user(req);
    if (a === 'assets' && b && m === 'GET') {
      const s = url.searchParams.get('s');
      if (!me) {
        const f = s && db.get('SELECT id FROM files WHERE share=? AND trashed IS NULL', s);
        need(f, 401, 'Please sign in.');
        need(/^a[\w]{8,40}$/.test(b) && JSON.stringify(room(f.id).nodes).includes(b), 404, 'Image not found.');
      }
      const x = db.get('SELECT mime,data FROM assets WHERE id=?', b);
      need(x, 404, 'Image not found.');
      res.writeHead(200, {
        'Content-Type': x.mime,
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(Buffer.from(x.data));
    }
    need(me, 401, 'Please sign in.');
    if (a === 'logout' && m === 'POST') {
      const gone = auth.endSession(req);
      recheck();
      return ok({}, { 'Set-Cookie': gone });
    }
    if (a === 'password' && m === 'POST') {
      const j = await body();
      const r = auth.login(me.email, String(j.current || ''));
      need(
        !r.error,
        400,
        r.error ? 'Your current password is not right.' : ''
      );
      need(goodPassword(j.password), 400, 'Use a password of 8 to 200 characters.');
      auth.setPassword(me.id, String(j.password));
      recheck();
      return ok({}, { 'Set-Cookie': auth.startSession(me.id) });
    }

    /* People */
    if (a === 'users') {
      if (m === 'GET')
        return ok(db.all('SELECT id,email,name,role,color,pw_hash FROM users ORDER BY created').map((u) => ({
          ...auth.pub(u),
          pending: !u.pw_hash
        })));
      admin(me);
      if (m === 'POST' && !b) {
        const j = await body();
        const email = clean(j.email, 254).toLowerCase();
        need(
          validEmail(email),
          400,
          'That does not look like an email address.'
        );
        need(!db.get('SELECT 1 AS x FROM users WHERE email=?', email), 409, 'That person is already here.');
        const role = ['admin', 'editor', 'viewer'].includes(j.role) ? j.role : 'editor';
        const u = auth.createUser({ email, name: clean(j.name, 80) || email.split('@')[0], role });
        return ok({ user: auth.pub(u), link: `${origin}/login?invite=${auth.invite(u.id)}` });
      }
      const u = db.get('SELECT * FROM users WHERE id=?', b || '');
      need(u, 404, 'Person not found.');
      if (m === 'POST' && c === 'link') return ok({ link: `${origin}/login?invite=${auth.invite(u.id)}` });
      need(u.id !== me.id, 400, 'You cannot change or remove yourself.');
      if (m === 'PATCH') {
        const j = await body();
        need(
          ['admin', 'editor', 'viewer'].includes(j.role),
          400,
          'Unknown role.'
        );
        db.run(
          'UPDATE users SET role=? WHERE id=?',
          j.role,
          u.id
        );
        return ok();
      }
      if (m === 'DELETE') {
        db.tx(() => {
          // Their drafts would become unreachable, so hand them to the admin who removes them
          db.run('UPDATE files SET owner_id=? WHERE owner_id=?', me.id, u.id);
          for (const t of ['sessions', 'invites', 'stars']) db.run(`DELETE FROM ${t} WHERE user_id=?`, u.id);
          db.run('DELETE FROM users WHERE id=?', u.id);
        });
        recheck();
        return ok();
      }
    }

    /* Projects */
    if (a === 'projects') {
      if (m === 'GET') return ok(db.all('SELECT id,name FROM projects ORDER BY name'));
      editor(me);
      if (m === 'POST') {
        const p = { id: id('p'), name: clean((await body()).name, 80) };
        need(p.name, 400, 'Give the project a name.');
        db.run(
          'INSERT INTO projects (id,name,created) VALUES (?,?,?)',
          p.id,
          p.name,
          now()
        );
        return ok(p);
      }
      need(db.get('SELECT 1 AS x FROM projects WHERE id=?', b || ''), 404, 'Project not found.');
      if (m === 'PATCH') {
        const n = clean((await body()).name, 80);
        need(n, 400, 'Give the project a name.');
        db.run('UPDATE projects SET name=? WHERE id=?', n, b);
        return ok();
      }
      if (m === 'DELETE') {
        admin(me);
        need(
          !db.get('SELECT 1 AS x FROM files WHERE project_id=?', b),
          409,
          'Move or delete the files in this project first (check the trash too).'
        );
        db.run('DELETE FROM projects WHERE id=?', b);
        return ok();
      }
    }

    /* Files */
    if (a === 'files' && !b) {
      if (m === 'GET') return ok(db.all(`SELECT f.id,f.name,f.project_id,f.owner_id,f.updated,f.updated_by,f.trashed,f.share, f.thumb IS NOT NULL AS has_thumb, u.name AS owner, s.file_id AS starred
        FROM files f LEFT JOIN users u ON u.id=f.owner_id LEFT JOIN stars s ON s.file_id=f.id AND s.user_id=? WHERE f.project_id IS NOT NULL OR f.owner_id=? ORDER BY f.updated DESC`, me.id, me.id).map((f) => fileRow(f, me)));
      if (m === 'POST') {
        editor(me);
        return ok({ id: newFile(me, await body()) });
      }
    }
    if (a === 'files' && b) {
      if (m === 'GET' && !c) {
        const f = fileFor(me, b);
        const r = room(b);
        const out = {
          file: {
            id: f.id,
            name: f.name,
            projectId: f.project_id,
            share: f.share,
            trashed: !!f.trashed,
            canManage: canManage(me, f)
          },
          me,
          canEdit: me.role !== 'viewer' && !f.trashed,
          nodes: r.nodes,
          rev: r.rev,
          comments: comments(b)
        };
        if (!r.clients.size)
          flush(b);
        return ok(out);
      }
      if (m === 'PATCH' && !c) {
        const f = fileFor(me, b);
        editor(me);
        const j = await body();
        if (j.name !== undefined) {
          const n = clean(j.name, 120);
          need(n, 400, 'Give the file a name.');
          db.run('UPDATE files SET name=? WHERE id=?', n, b);
          cast(b, 'file', { name: n });
        }
        if (j.projectId !== undefined) {
          need(canManage(me, f), 403, 'Only the owner or an admin can move this file.');
          // Drafts are private to the owner, so anyone else would lose sight of the file
          need(j.projectId || f.owner_id === me.id, 403, 'Only the owner can move this file to their private drafts.');
          if (j.projectId)
            need(db.get('SELECT 1 AS x FROM projects WHERE id=?', j.projectId), 400, 'Project not found.');
          db.run(
            'UPDATE files SET project_id=? WHERE id=?',
            j.projectId || null,
            b
          );
          recheck();
        }
        if (j.trashed !== undefined) {
          need(canManage(me, f), 403, 'Only the owner or an admin can delete this file.');
          db.run(
            'UPDATE files SET trashed=? WHERE id=?',
            j.trashed ? now() : null,
            b
          );
          cast(b, 'reload', {});
        }
        return ok();
      }
      if (m === 'DELETE' && !c) {
        const f = fileFor(me, b);
        need(canManage(me, f), 403, 'Only the owner or an admin can delete this file.');
        need(
          f.trashed,
          409,
          'Move the file to the trash first.'
        );
        db.tx(() => {
          dropImages(b);
          db.run('DELETE FROM replies WHERE thread_id IN (SELECT id FROM threads WHERE file_id=?)', b);
          for (const t of ['threads', 'versions', 'ops', 'stars']) db.run(`DELETE FROM ${t} WHERE file_id=?`, b);
          db.run('DELETE FROM files WHERE id=?', b);
        });
        const r = rooms.get(b);
        if (r) {
          clearTimeout(r.timer);
          for (const x of r.clients.values()) x.res.end();
          rooms.delete(b);
        }
        return ok();
      }
      if (c === 'duplicate' && m === 'POST') {
        const f = fileFor(me, b);
        editor(me);
        const r = room(b);
        const t = db.get('SELECT thumb FROM files WHERE id=?', b).thumb;
        const nid = newFile(me, {
          name: `${f.name} (copy)`.slice(0, 120),
          projectId: f.project_id,
          nodes: r.nodes,
          thumb: t
        });
        if (!r.clients.size)
          flush(b);
        return ok({ id: nid });
      }
      if (c === 'star' && m === 'POST') {
        fileFor(me, b);
        const on = (await body()).on;
        if (on)
          db.run('INSERT OR IGNORE INTO stars (user_id,file_id) VALUES (?,?)', me.id, b);
        else db.run('DELETE FROM stars WHERE user_id=? AND file_id=?', me.id, b);
        return ok();
      }
      if (c === 'thumb') {
        if (m === 'GET') {
          fileFor(me, b);
          const t = db.get('SELECT thumb FROM files WHERE id=?', b).thumb;
          need(t, 404, 'No preview.');
          const buf = Buffer.from(t, 'base64'), tag = `"${sha(t).slice(0, 24)}"`;
          if (req.headers['if-none-match'] === tag) {
            res.writeHead(304, { ETag: tag, 'Cache-Control': 'private, no-cache' });
            return res.end();
          }
          res.writeHead(200, {
            'Content-Type': sniff(buf) || 'application/octet-stream',
            'Cache-Control': 'private, no-cache',
            ETag: tag,
            'X-Content-Type-Options': 'nosniff'
          });
          return res.end(buf);
        }
        if (m === 'PUT') {
          fileFor(me, b, 'edit');
          const buf = await raw(1e6);
          need(sniff(buf), 400, 'Not an image.');
          db.run(
            'UPDATE files SET thumb=? WHERE id=?',
            buf.toString('base64'),
            b
          );
          return ok();
        }
      }
      if (c === 'share') {
        const f = fileFor(me, b, 'edit');
        if (m === 'POST') {
          const t = f.share || token();
          db.run('UPDATE files SET share=? WHERE id=?', t, b);
          return ok({ share: t });
        }
        if (m === 'DELETE') {
          db.run('UPDATE files SET share=NULL WHERE id=?', b);
          return ok();
        }
      }

      /* Live editing */
      if (c === 'live' && m === 'GET') {
        fileFor(me, b);
        const r = room(b);
        const cid = clean(url.searchParams.get('client'), 40);
        need(
          /^[\w-]{6,40}$/.test(cid),
          400,
          'Missing client id.'
        );
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        const x = { req, res, user: me, state: {} };
        r.clients.get(cid)?.res.end();
        r.clients.set(cid, x);
        // Reconnecting: send the edits missed since `rev`, or ask for a fresh copy if they are no longer kept
        const since = +url.searchParams.get('rev') || 0;
        if (since < r.rev) {
          const missed = db.all(
            'SELECT rev,client,op,patch FROM ops WHERE file_id=? AND rev>? ORDER BY rev',
            b,
            since
          );
          if (missed.length === r.rev - since)
            for (const o of missed) send(x, 'ops', { ...o, patch: JSON.parse(o.patch) });
          else send(x, 'reload', {});
        }
        cast(b, 'people', people(r));
        req.on('close', () => {
          if (r.clients.get(cid) !== x) return;
          r.clients.delete(cid);
          cast(b, 'people', people(r));
          if (!r.clients.size) {
            try {
              flush(b);
            } catch (e) {
              log(`Could not save ${b}: ${e.message}`);
            }
          }
        });
        return;
      }
      if (c === 'ops' && m === 'POST') {
        fileFor(me, b, 'edit');
        const j = await body();
        need(
          j.patch && typeof j.patch === 'object' && !Array.isArray(j.patch),
          400,
          'Nothing to save.'
        );
        const r = room(b);
        const client = clean(j.client, 40), op = clean(j.op, 40) || null;
        // A repeat after a lost reply: it is stored already
        const had = op && db.get('SELECT rev FROM ops WHERE file_id=? AND client=? AND op=?', b, client, op);
        if (had) return ok({ rev: had.rev });
        const was = Object.fromEntries(Object.keys(j.patch).map((k) => [k, r.nodes[k]]));
        const next = applyPatch({ ...r.nodes }, j.patch), fix = repair(next, j.patch, was);
        const list = [{ rev: r.rev + 1, client, op, patch: j.patch }];
        if (fix) {
          applyPatch(next, fix);
          list.push({ rev: r.rev + 2, client: '', op: null, patch: fix });
        }
        const last = db.get('SELECT MAX(time) AS t FROM versions WHERE file_id=?', b).t;
        if (!last || Date.now() - Date.parse(last) > AUTO_VERSION_MS) addVersion(b, null, me.name, true); // the state before this burst of edits
        db.tx(() => {
          for (const o of list)
            db.run(
              'INSERT INTO ops (file_id,rev,client,op,patch) VALUES (?,?,?,?,?)',
              b,
              o.rev,
              o.client,
              o.op,
              JSON.stringify(o.patch)
            );
          db.run(
            'UPDATE files SET updated=?, updated_by=? WHERE id=?',
            now(),
            me.name,
            b
          );
        });
        r.nodes = next;
        r.rev = list.at(-1).rev;
        for (const o of list) cast(b, 'ops', o);
        r.timer ||= setTimeout(
          () => {
            try { flush(b); } catch (e) {
              r.timer = null;
              log(`Could not save ${b}: ${e.message}`);
            }
          },
          1500
        );
        return ok({ rev: r.rev });
      }
      if (c === 'presence' && m === 'POST') {
        const j = await body();
        const r = rooms.get(b), x = r?.clients.get(clean(j.client, 40));
        if (!x || x.user.id !== me.id)
          return ok();
        x.state = {
          x: +j.x || 0,
          y: +j.y || 0,
          page: clean(j.page, 40),
          sel: (Array.isArray(j.sel) ? j.sel : []).slice(0, 50).map((s) => clean(s, 200))
        };
        cast(b, 'cursor', { client: clean(j.client, 40), ...x.state }, clean(j.client, 40));
        return ok();
      }

      /* Versions */
      if (c === 'versions') {
        if (m === 'GET' && !d) {
          fileFor(me, b);
          return ok(db.all(
            'SELECT id,name,by_name AS by,time,auto FROM versions WHERE file_id=? ORDER BY time DESC',
            b
          ));
        }
        if (m === 'GET') {
          fileFor(me, b);
          const v = db.get('SELECT doc FROM versions WHERE id=? AND file_id=?', d, b);
          need(v, 404, 'Version not found.');
          return ok({ nodes: JSON.parse(v.doc) });
        }
        fileFor(me, b, 'edit');
        if (m === 'POST' && !d) return ok(addVersion(b, clean((await body()).name, 120), me.name, false));
        if (m === 'POST' && seg[4] === 'restore') {
          const v = db.get('SELECT * FROM versions WHERE id=? AND file_id=?', d, b);
          need(v, 404, 'Version not found.');
          addVersion(b, 'Before restoring', me.name, false);
          const r = room(b);
          r.nodes = JSON.parse(v.doc);
          r.rev += 1;
          db.tx(() => {
            db.run('DELETE FROM ops WHERE file_id=?', b);
            db.run(
              'UPDATE files SET doc=?, rev=?, updated=?, updated_by=? WHERE id=?',
              v.doc,
              r.rev,
              now(),
              me.name,
              b
            );
          });
          r.saved = r.rev;
          cast(b, 'reload', {});
          return ok();
        }
      }

      /* Images */
      if (c === 'assets' && m === 'POST') {
        fileFor(me, b, 'edit');
        const buf = await raw(ASSET_LIMIT);
        const mime = sniff(buf);
        need(mime, 400, 'Use a PNG, JPG, GIF or WebP image.');
        const aid = id('a');
        db.run(
          'INSERT INTO assets (id,file_id,mime,name,data,time) VALUES (?,?,?,?,?,?)',
          aid,
          b,
          mime,
          clean(url.searchParams.get('name'), 120),
          buf,
          now()
        );
        return ok({ id: aid });
      }

      /* Comments: anyone who can open the file may comment. Editors resolve; people delete their own, admins any. */
      if (c === 'comments') {
        const f = fileFor(me, b);
        if (m === 'GET') return ok(comments(b));
        const done = () => {
          cast(b, 'comments', {});
          return ok(comments(b));
        };
        if (m === 'POST' && !d) {
          const j = await body();
          const text = clean(j.text, 4000);
          need(text, 400, 'Write something first.');
          const n = db.get('SELECT COALESCE(MAX(n),0)+1 AS n FROM threads WHERE file_id=?', b).n;
          db.run(
            'INSERT INTO threads (id,file_id,page_id,node_id,layer,x,y,px,py,n,author_id,author,text,time) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            id('c'),
            b,
            clean(j.pageId, 40),
            clean(j.nodeId, 200) || null,
            clean(j.layer, 120) || null,
            +j.x || 0,
            +j.y || 0,
            Number.isFinite(j.px) ? j.px : null,
            Number.isFinite(j.py) ? j.py : null,
            n,
            me.id,
            me.name,
            text,
            now()
          );
          return done();
        }
        if (m === 'POST' && d === 'implemented') {
          editor(me);
          const got = (await body()).ids, ids = Array.isArray(got) ? got.slice(0, 500) : [];
          for (const x of ids)
            db.run(
              "UPDATE threads SET status='resolved', implemented=1, resolved_by=? WHERE id=? AND file_id=?",
              me.name,
              String(x),
              b
            );
          return done();
        }
        if (m === 'POST' && d === 'import') {
          editor(me);
          const list = (await body()).threads;
          need(Array.isArray(list), 400, 'No comments in that file.');
          db.tx(() => {
            let n = db.get('SELECT COALESCE(MAX(n),0) AS n FROM threads WHERE file_id=?', b).n;
            for (const t of list.slice(0, 2000)) {
              const text = clean(t?.text, 4000);
              if (!text) continue;
              const tid = id('c');
              // Imported names are labelled, so nobody can appear to have written something here that they didn't
              db.run(
                'INSERT INTO threads (id,file_id,page_id,node_id,layer,x,y,px,py,n,author,text,time,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                tid,
                b,
                clean(t.pageId, 40),
                clean(t.nodeId, 200) || null,
                clean(t.layer, 120) || null,
                +t.x || 0,
                +t.y || 0,
                Number.isFinite(t.px) ? t.px : null,
                Number.isFinite(t.py) ? t.py : null,
                ++n,
                `${clean(t.author, 80) || 'Unknown'} (imported)`,
                text,
                clean(t.time, 40) || now(),
                t.status === 'resolved' ? 'resolved' : 'open'
              );
              for (const r of (Array.isArray(t.replies) ? t.replies : []).slice(0, 200))
                if (clean(r?.text, 4000))
                  db.run(
                    'INSERT INTO replies (id,thread_id,author,text,time) VALUES (?,?,?,?,?)',
                    id('r'),
                    tid,
                    `${clean(r.author, 80) || 'Unknown'} (imported)`,
                    clean(r.text, 4000),
                    clean(r.time, 40) || now()
                  );
            }
          });
          return done();
        }
        const t = db.get('SELECT * FROM threads WHERE id=? AND file_id=?', d || '', b);
        need(t, 404, 'Comment not found.');
        if (m === 'POST' && seg[4] === 'replies') {
          const text = clean((await body()).text, 4000);
          need(text, 400, 'Write something first.');
          db.run(
            'INSERT INTO replies (id,thread_id,author_id,author,text,time) VALUES (?,?,?,?,?,?)',
            id('r'),
            d,
            me.id,
            me.name,
            text,
            now()
          );
          return done();
        }
        if (m === 'PATCH') {
          need(
            me.role !== 'viewer' || t.author_id === me.id,
            403,
            'Only editors can resolve other people’s comments.'
          );
          const s = (await body()).status === 'resolved'
            ? 'resolved'
            : 'open';
          db.run(
            'UPDATE threads SET status=?, resolved_by=?, implemented=0 WHERE id=?',
            s,
            s === 'resolved' ? me.name : null,
            d
          );
          return done();
        }
        if (m === 'DELETE' && seg[4] === 'replies') {
          const r = db.get(
            'SELECT * FROM replies WHERE id=? AND thread_id=?',
            seg[5] || '',
            d
          );
          need(r, 404, 'Reply not found.');
          need(
            r.author_id === me.id || canManage(me, f),
            403,
            'You can only delete your own replies.'
          );
          db.run('DELETE FROM replies WHERE id=?', r.id);
          return done();
        }
        if (m === 'DELETE') {
          need(
            t.author_id === me.id || canManage(me, f),
            403,
            'You can only delete your own comments.'
          );
          db.run('DELETE FROM replies WHERE thread_id=?', d);
          db.run('DELETE FROM threads WHERE id=?', d);
          return done();
        }
      }
    }
    throw new Fail(404, 'Not found.');
  }

  /* ---------- Pages and static files ---------- */
  async function page(req, res, url) {
    need(req.method === 'GET' || req.method === 'HEAD', 405, 'Not allowed.');
    let file = PAGES[url.pathname];
    if (file && file !== 'login.html' && !(file === 'play.html' && url.searchParams.get('s')) && !auth.user(req)) {
      res.writeHead(303, { Location: `/login${url.pathname === '/' ? '' : `?next=${encodeURIComponent(url.pathname + url.search)}`}` });
      return res.end();
    }
    file ||= decodeURIComponent(url.pathname).slice(1);
    const path = normalize(join(PUBLIC, file));
    need(path.startsWith(normalize(PUBLIC) + sep), 404, 'Not found.');
    const s = await stat(path).catch(() => null);
    need(s?.isFile(), 404, 'Not found.');
    const ext = extname(path), etag = `"${s.size.toString(36)}-${Math.round(s.mtimeMs).toString(36)}"`;
    const head = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      ETag: etag,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin'
    };
    if (ext === '.html') head['Content-Security-Policy'] = CSP;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, head);
      return res.end();
    }
    res.writeHead(200, head);
    res.end(req.method === 'HEAD' ? undefined : await readFile(path));
  }

  const server = createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://x');
      if (url.pathname === '/healthz') {
        res.writeHead(200);
        return res.end('ok');
      }
      if (url.pathname.startsWith('/api/')) await api(req, res, url); else await page(req, res, url);
    } catch (e) {
      const status = e.status || (e instanceof URIError || e instanceof TypeError && !url ? 400 : 500);
      if (status === 500) log(`${req.method} ${url?.pathname} failed: ${e.stack}`);
      if (res.headersSent) return res.end();
      const msg = status === 500 ? 'Something went wrong. Please try again.' : e.message;
      if (url?.pathname.startsWith('/api/')) {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: msg }));
      }
      else {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(msg);
      }
    }
  });
  return {
    server, code,
    close() {
      clearInterval(beat);
      for (const fid of [...rooms.keys()]) {
        const r = rooms.get(fid);
        for (const c of r.clients.values())
          c.res.end();
        r.clients.clear();
        flush(fid);
      }
      server.close();
      server.closeAllConnections?.();
      db.close();
    },
  };
}
