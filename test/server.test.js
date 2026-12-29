import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';

const nodes = () => ({
  p: { id: 'p', type: 'page', name: 'Page 1', i: 1 },
  r: { id: 'r', type: 'rect', parent: 'p', i: 1, x: 0, y: 0, w: 10, h: 10 }
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

async function boot(dir) {
  const app = createApp({ dataDir: dir, setupCode: 'let-me-in', log() { } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const client = () => {
    let cookie = '';
    const call = async (method, path, data, o = {}) => {
      const raw = Buffer.isBuffer(data);
      const r = await fetch(`${base}/api/${path}`, {
        method,
        headers: { cookie, ...(data && !raw ? { 'Content-Type': 'application/json' } : {}), ...o.headers },
        body: data ? (raw ? data : JSON.stringify(data)) : undefined,
        redirect: 'manual'
      });
      const c = r.headers.get('set-cookie');
      if (c)
        cookie = c.split(';')[0];
      return {
        status: r.status,
        body: (r.headers.get('content-type') || '').includes('json') ? await r.json() : null
      };
    };
    call.cookie = () => cookie;
    return call;
  };
  return { app, base, client };
}

async function team(s) {
  const admin = s.client();
  await admin('POST', 'setup', {
    code: 'let-me-in',
    email: 'admin@example.com',
    name: 'Ada Admin',
    password: 'correct horse battery'
  });
  const add = async (role) => {
    const { body } = await admin('POST', 'users', {
      email: `${role}@example.com`,
      role,
      name: role
    });
    const c = s.client();
    await c('POST', 'invite', {
      token: new URL(body.link).searchParams.get('invite'),
      password: 'another good password'
    });
    return {
      c,
      id: body.user.id
    };
  };
  return { admin, editor: await add('editor'), viewer: await add('viewer') };
}

test('setup needs the code and works once', async () => {
  const s = await boot(':memory:');
  try {
    const c = s.client(), who = { email: 'a@example.com', name: 'A', password: '8 chars!' };
    assert.equal((await c('POST', 'setup', { ...who, code: 'nope' })).status, 403);
    assert.equal((await c('POST', 'setup', { ...who, password: '7 chars', code: 'let-me-in' })).status, 400);
    assert.equal(
      (await c('POST', 'setup', { ...who, code: 'let-me-in' })).status,
      200
    );
    assert.equal(
      (await s.client()('POST', 'setup', { ...who, code: 'let-me-in' })).status,
      409
    );
  } finally { s.app.close(); }
});

test('signed-out visitors get nothing', async () => {
  const s = await boot(':memory:');
  try {
    const { admin } = await team(s),
      f = (await admin('POST', 'files', { name: 'X', nodes: nodes() })).body.id,
      out = s.client();
    for (const p of ['files', `files/${f}`, `files/${f}/versions`, 'users', 'projects', `files/${f}/comments`])
      assert.equal((await out('GET', p)).status, 401, p);
    assert.equal((await fetch(`${s.base}/file?id=${f}`, { redirect: 'manual' })).status, 303);
    for (const p of ['/..%2fserver%2fapp.js', '/%2e%2e/package.json', '/js/'])
      assert.equal((await fetch(s.base + p)).status, 404, p);
  } finally { s.app.close(); }
});

test('roles, private drafts and cross-site requests', async () => {
  const s = await boot(':memory:');
  try {
    const { admin, editor, viewer } = await team(s), pid = (await admin('GET', 'projects')).body[0].id;
    const draft = (await admin('POST', 'files', { name: 'Private', nodes: nodes() })).body.id,
      team1 = (await admin('POST', 'files', { name: 'Shared', projectId: pid, nodes: nodes() })).body.id;
    assert.equal((await editor.c('GET', `files/${draft}`)).status, 404);
    assert.equal((await editor.c('GET', 'files')).body.length, 1);
    assert.equal((await viewer.c('GET', `files/${team1}`)).body.canEdit, false);
    assert.equal(
      (await viewer.c('POST', `files/${team1}/ops`, { client: 'cccccc', patch: { r: { x: 1 } } })).status,
      403
    );
    assert.equal((await viewer.c('POST', 'files', { nodes: nodes() })).status, 403);
    assert.equal(
      (await editor.c('POST', 'users', { email: 'z@example.com' })).status,
      403
    );
    assert.equal(
      (await editor.c('PATCH', `files/${team1}`, { trashed: true })).status,
      403
    );
    assert.equal(
      (await admin('POST', 'projects', { name: 'Evil' }, { headers: { Origin: 'https://evil.example' } })).status,
      403
    );
    assert.equal(
      (await viewer.c('POST', `files/${team1}/comments`, { pageId: 'p', x: 1, y: 2, text: 'Hi' })).status,
      200
    );
    await admin('DELETE', `users/${editor.id}`);
    assert.equal((await editor.c('GET', 'files')).status, 401);
  } finally { s.app.close(); }
});

test('eight wrong passwords lock the account for a while', async () => {
  const s = await boot(':memory:');
  try {
    await team(s);
    const c = s.client();
    for (let i = 0; i < 8; i++)
      assert.equal((await c('POST', 'login', { email: 'admin@example.com', password: 'wrong' })).status, 401);
    const r = await c('POST', 'login', {
      email: 'admin@example.com',
      password: 'correct horse battery'
    });
    assert.equal(r.status, 401);
    assert.match(r.body.error, /15 minutes/);
  } finally {
    s.app.close();
  }
});

test('edits reach other people live and survive a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'drawloom-'));
  let s = await boot(dir);
  try {
    const { admin, editor } = await team(s),
      pid = (await admin('GET', 'projects')).body[0].id,
      f = (await admin('POST', 'files', { name: 'Live', projectId: pid, nodes: nodes() })).body.id;
    const stop = new AbortController(),
      live = await fetch(`${s.base}/api/files/${f}/live?client=editor1&rev=0`, {
        headers: { cookie: editor.c.cookie() },
        signal: stop.signal
      });
    const rd = live.body.getReader();
    let got = '';
    await admin('POST', `files/${f}/ops`, { client: 'admin1', patch: { r: { x: 77 }, __proto__x: { type: 'rect' } } });
    while (!got.includes('"x":77')) {
      const { value, done } = await rd.read();
      assert.ok(!done);
      got += new TextDecoder().decode(value);
    }
    stop.abort();
    s.app.close();
    s = await boot(dir);
    const c = s.client();
    await c('POST', 'login', {
      email: 'admin@example.com',
      password: 'correct horse battery'
    });
    assert.equal(
      (await c('GET', `files/${f}`)).body.nodes.r.x,
      77
    );
  } finally {
    s.app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('versions restore, and share links are read only and can be turned off', async () => {
  const s = await boot(':memory:');
  try {
    const { admin } = await team(s),
      f = (await admin('POST', 'files', { name: 'V', nodes: nodes() })).body.id,
      v = (await admin('POST', `files/${f}/versions`, { name: 'First' })).body.id;
    const img = (await admin('POST', `files/${f}/assets?name=a.png`, PNG)).body.id;
    await admin('POST', `files/${f}/ops`, {
      client: 'aaaaaa',
      patch: { r: { x: 5, fills: [{ t: 'image', img }] } }
    });
    const t = (await admin('POST', `files/${f}/share`)).body.share, out = s.client();
    assert.equal(
      (await out('GET', `share/${t}`)).body.nodes.r.x,
      5
    );
    assert.equal(
      (await out('GET', `assets/${img}?s=${t}`)).status,
      200
    );
    assert.equal((await out('GET', `assets/${img}`)).status, 401);
    await admin('POST', `files/${f}/versions/${v}/restore`);
    assert.equal(
      (await admin('GET', `files/${f}`)).body.nodes.r.x,
      0
    );
    assert.equal(
      (await out('GET', `assets/${img}?s=${t}`)).status,
      404
    );
    await admin('DELETE', `files/${f}/share`);
    assert.equal((await out('GET', `share/${t}`)).status, 404);
    assert.equal(
      (await admin('POST', `files/${f}/assets`, Buffer.from('<svg onload=alert(1)>'))).status,
      400
    );
  } finally { s.app.close(); }
});

test('comments: reply, resolve, mark implemented and delete', async () => {
  const s = await boot(':memory:');
  try {
    const { admin, viewer } = await team(s),
      pid = (await admin('GET', 'projects')).body[0].id,
      f = (await admin('POST', 'files', { name: 'C', projectId: pid, nodes: nodes() })).body.id;
    const c = (await admin('POST', `files/${f}/comments`, { pageId: 'p', x: 1, y: 2, text: 'Fix' })).body[0];
    await viewer.c('POST', `files/${f}/comments/${c.id}/replies`, { text: 'Yes' });
    assert.equal((await viewer.c('PATCH', `files/${f}/comments/${c.id}`, { status: 'resolved' })).status, 403);
    assert.equal(
      (await viewer.c('DELETE', `files/${f}/comments/${c.id}`)).status,
      403
    );
    const r = (await admin('POST', `files/${f}/comments/implemented`, { ids: [c.id] })).body[0];
    assert.equal(r.status, 'resolved');
    assert.equal(r.implemented, true);
    assert.equal(r.replies.length, 1);
    assert.equal(
      (await admin('DELETE', `files/${f}/comments/${c.id}`)).body.length,
      0
    );
  } finally { s.app.close(); }
});

test('files: loops, last page, repeats, private moves and images of deleted files', async () => {
  const s = await boot(':memory:');
  try {
    const { admin, editor } = await team(s),
      pid = (await admin('GET', 'projects')).body[0].id,
      doc = {
        ...nodes(),
        q: { type: 'page', name: 'Two', i: 2 },
        a: { type: 'frame', parent: 'p', i: 2 },
        b: { type: 'frame', parent: 'p', i: 3 }
      },
      f = (await editor.c('POST', 'files', { name: 'F', projectId: pid, nodes: doc })).body.id,
      op = (patch, extra) => admin('POST', `files/${f}/ops`, { client: 'tester1', patch, ...extra }),
      get = async () => (await admin('GET', `files/${f}`)).body;
    await op({ a: { parent: 'b' } });
    await op({ b: { parent: 'a' } });
    assert.equal((await get()).nodes.b.parent, 'p');
    await op({ q: null });
    await op({ p: null });
    assert.equal((await get()).nodes.p.type, 'page');
    // The same save sent twice counts once
    const one = (await op({ r: { x: 5 } }, { op: '1' })).body.rev;
    await op({ r: { x: 6 } });
    assert.equal((await op({ r: { x: 5 } }, { op: '1' })).body.rev, one);
    assert.equal((await get()).nodes.r.x, 6);
    // Only the owner can make a file private, and that ends other people's live streams
    assert.equal((await admin('PATCH', `files/${f}`, { projectId: null })).status, 403);
    const live = await fetch(`${s.base}/api/files/${f}/live?client=watcher1&rev=0`, { headers: { cookie: admin.cookie() } });
    assert.equal(live.status, 200);
    assert.equal((await editor.c('PATCH', `files/${f}`, { projectId: null })).status, 200);
    for await (const chunk of live.body) void chunk; // finishes only when the server closes the stream
    // Images go with the file, unless a copy still uses them
    const img = (await editor.c('POST', `files/${f}/assets`, PNG)).body.id,
      lone = (await editor.c('POST', `files/${f}/assets`, PNG)).body.id;
    await editor.c('POST', `files/${f}/ops`, { client: 'tester2', patch: { r: { fills: [{ t: 'image', img }] } } });
    const copy = (await editor.c('POST', `files/${f}/duplicate`)).body.id,
      drop = async (x) => {
        await editor.c('PATCH', `files/${x}`, { trashed: true });
        assert.equal((await editor.c('DELETE', `files/${x}`)).status, 200);
      };
    await drop(f);
    assert.equal((await editor.c('GET', `assets/${lone}`)).status, 404);
    assert.equal((await editor.c('GET', `assets/${img}`)).status, 200);
    await drop(copy);
    assert.equal((await editor.c('GET', `assets/${img}`)).status, 404);
  } finally { s.app.close(); }
});
