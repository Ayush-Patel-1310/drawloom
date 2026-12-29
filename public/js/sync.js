/* Sends local edits, receives other people's, and keeps presence. The server's order of edits decides. */
import { E, emit, loadFont } from './state.js';
import { api, toast } from './ui.js';
import { applyPatch, mergePatch, rebuild } from './patch.js';

const HIDDEN_MS = 5000; // browsers allow few connections per site, so a hidden tab gives its live stream back

let out = {}, // edits not sent yet
  flying = null, // { op, patch } being sent, or waiting to be sent again
  unseen = [], // sent edits that have not come back on the live stream yet
  server = {}, // the document as the live stream describes it, without our unconfirmed edits
  sending = false, refused = false, timer = null, es = null, retry = null, rev = 0, opN = 0, pt = 0, ptimer = null;

const empty = (o) => !Object.keys(o).length;

const status = (s) => {
  if (E.sync !== s) {
    E.sync = s;
    emit('sync');
  }
};

export const pending = () => !empty(out) || !!flying;

export function start(r) {
  rev = r;
  server = { ...E.doc.nodes };
  E.doc.onPatch = (p) => {
    mergePatch(out, structuredClone(p));
    if (refused) return;
    if (!['offline', 'signin'].includes(E.sync)) status('saving');
    later(90);
  };
  connect();
  addEventListener('beforeunload', (e) => { if (pending()) e.preventDefault(); });
  // A tab opened in the background is hidden from the start
  let hide = document.hidden ? setTimeout(disconnect, HIDDEN_MS) : null;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(hide);
    if (document.hidden) hide = setTimeout(disconnect, HIDDEN_MS);
    else {
      if (!es) connect();
      if (flying && !sending) later(0);
    }
  });
}

const later = (ms) => {
  if (ms === 0) {
    clearTimeout(timer);
    timer = null;
  }
  timer ||= setTimeout(push, ms);
};

async function push() {
  clearTimeout(timer);
  timer = null;
  if (sending || refused || (!flying && empty(out))) return;
  if (!flying) {
    flying = { op: `${++opN}`, patch: out };
    unseen.push(flying);
    out = {};
  }
  sending = true;
  try {
    // The same `op` is sent again after a lost reply, and the server applies it once
    await api('POST', `files/${E.file.id}/ops`, { client: E.client, ...flying });
    flying = null;
    sending = false;
    if (empty(out)) status('saved');
    else later(30);
  } catch (e) {
    sending = false;
    if (e.status === 401) {
      signedOut();
      later(4000);
    } else if (e.offline || e.status >= 500 || e.status === undefined) {
      status('offline');
      later(2500);
    } else {
      refused = true;
      status('error');
      toast(`${e.message} Your last changes are not saved.`);
    }
  }
}

function signedOut() {
  if (E.sync === 'signin') return;
  status('signin');
  toast('You are signed out. Your changes are kept in this tab until you sign in again.', {
    label: 'Sign in',
    run: () => window.open('/login', '_blank')
  });
}

export const flushNow = async () => {
  for (let i = 0; i < 60 && pending() && !refused; i++) {
    if (sending) await new Promise((r) => setTimeout(r, 50));
    else if (['offline', 'signin'].includes(E.sync) && i) return;
    else await push();
  }
};

function disconnect() {
  clearTimeout(retry);
  es?.close();
  es = null;
}

function connect() {
  clearTimeout(retry);
  const me = (es = new EventSource(`/api/files/${E.file.id}/live?client=${E.client}&rev=${rev}`));
  const on = (t, f) => me.addEventListener(t, (e) => { if (es === me) f(JSON.parse(e.data)); });
  on('ops', (o) => {
    rev = o.rev;
    applyPatch(server, o.patch);
    if (o.client === E.client) unseen = unseen.filter((u) => u.op !== o.op);
    E.doc.put(rebuild(server, Object.keys(o.patch), [...unseen.map((u) => u.patch), out]));
    if (o.client !== E.client) fonts(o.patch);
  });
  on('people', (l) => {
    const old = new Map(E.people.map((p) => [p.client, p]));
    E.people = l.filter((p) => p.client !== E.client).map((p) => ({ ...old.get(p.client), ...p }));
    emit('people');
  });
  on('cursor', (c) => {
    const p = E.people.find((x) => x.client === c.client);
    if (p) {
      Object.assign(p, c);
      emit('cursor');
    }
  });
  on('comments', () => emit('comments-changed'));
  on('file', (f) => {
    E.file.name = f.name;
    emit('file');
  });
  on('reload', async () => {
    await flushNow();
    location.reload();
  });
  me.onopen = () => {
    if (['offline', 'signin'].includes(E.sync) && !pending()) status('saved');
    emit('comments-changed'); // may have changed while this tab was not connected
  };
  me.onerror = async () => {
    me.close();
    if (es !== me) return;
    es = null;
    if (!['signin', 'error'].includes(E.sync)) status('offline');
    const s = await api('GET', 'state').catch(() => null);
    if (s && !s.user) signedOut();
    if (es || document.hidden) return;
    clearTimeout(retry);
    retry = setTimeout(connect, 1500);
  };
}

// A colleague may use a font this tab has not loaded yet; sizes measured without it would be wrong
async function fonts(p) {
  const ff = new Set();
  for (const n of Object.values(p))
    for (const k in n || {}) {
      if (k === 'ff' || /^ov\/.*\/ff$/.test(k)) ff.add(n[k]);
      if (k === 'ov') Object.values(n.ov || {}).forEach((o) => ff.add(o.ff));
    }
  const l = [...ff].filter((f) => typeof f === 'string');
  if (!l.length) return;
  await Promise.all(l.map(loadFont));
  E.doc.touch();
  E.doc.onChange(Object.keys(p));
}

export function presence(p) {
  Object.assign((E.mine ||= {}), p);
  if (!E.people.length) return;
  const go = () => {
    ptimer = null;
    pt = Date.now();
    fetch(`/api/files/${E.file.id}/presence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: E.client, page: E.page, sel: [...E.sel], ...E.mine })
    }).catch(() => { });
  };
  ptimer ||= setTimeout(go, Math.max(0, 80 - (Date.now() - pt)));
}
