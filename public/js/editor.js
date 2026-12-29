/* Starts the editor: loads the file, builds the top bar, and connects the modules. */
import { E, on, emit, select, sel, loadFonts, edit } from './state.js';
import { $, h, icon, ibtn, menu, modal, toast, attempt, api, ask, avatar, copy, pref, theme, logo, closePops, popOpen, confirmBox } from './ui.js';
import { Doc } from './model.js';
import { ensurePage } from './patch.js';
import { relayout } from './layout.js';
import * as C from './canvas.js';
import * as cmd from './commands.js';
import * as sync from './sync.js';
import { left, right, initRight, revealLayer } from './panels.js';
import { drawPins, closeThread, show } from './comments.js';
import { thumb } from './exporter.js';

// Undo, or someone else, can remove what you have selected or the page you are on
function prune() {
  const d = E.doc, gone = (i) => i && !d.get(i);
  if (gone(E.hover)) E.hover = null;
  if (gone(E.editing)) {
    E.editing = null;
    $('#textedit')?.remove();
  }
  if (gone(E.page)) {
    const p = d.pages()[0];
    if (p)
      emit('goto-page', p.id);
  }
  if ([...E.sel].some(gone))
    select([...E.sel]);
}

theme();
const q = new URLSearchParams(location.search);

const TOOLS = [
  ['move', 'Move', 'V', [['move', 'Move', 'V'], ['scale', 'Scale', 'K'], ['hand', 'Hand', 'H']]],
  ['frame', 'Frame', 'F'],
  [
    'rect',
    'Rectangle',
    'R',
    [
      ['rect', 'Rectangle', 'R'],
      ['ellipse', 'Ellipse', 'O'],
      ['line', 'Line', 'L'],
      ['arrow', 'Arrow', 'Shift+L'],
      ['polygon', 'Polygon', ''],
      ['star', 'Star', '']
    ]
  ],
  ['pen', 'Pen', 'P', [['pen', 'Pen', 'P'], ['pencil', 'Pencil', 'Shift+P']]],
  ['text', 'Text', 'T'],
  ['comment', 'Comment', 'C']
],
  lastIn = {};

function tools() {
  $('#tools').replaceChildren(
    ...TOOLS.map(([id, , , more]) => {
      const set = more || [], act = set.find((t) => t[0] === E.tool);
      if (act)
        lastIn[id] = E.tool;
      const cur = set.find((t) => t[0] === lastIn[id]) || TOOLS.find((t) => t[0] === id),
        on1 = cur[0] === E.tool,
        dis = !E.canEdit && !['move', 'comment'].includes(id);
      return h(
        'span.tool',
        null,
        ibtn(
          cur[0],
          `${cur[1]}${cur[2] ? ` (${cmd.keyLabel(cur[2])})` : ''}`,
          () => C.setTool(cur[0]),
          { on: on1, size: 18, disabled: dis }
        ),
        more
        && h(
          'button.tmore',
          {
            'aria-label': `More ${cur[1].toLowerCase()} tools`,
            disabled: dis,
            onclick: (e) => menu(
              e.currentTarget.parentNode,
              more.map(([t, l, k]) => ({
                label: l,
                icon: t,
                key: k && cmd.keyLabel(k),
                disabled: !E.canEdit && t === 'scale',
                run: () => C.setTool(t)
              }))
            )
          },
          icon('down', 10)
        )
      );
    }),
    ...(E.canEdit ? [
      h('span.tool', null, ibtn('image', 'Place image or SVG', cmd.placeImage, { size: 18 })),
      h('span.tool', null, ibtn('code', 'Add an HTML screen', () => cmd.htmlDialog(), { size: 18 }))
    ] : [])
  );
  $('#canvas').dataset.tool = E.tool;
}

const SYNC = {
  saving: 'Saving…',
  saved: 'Saved',
  offline: 'Offline. Your changes will be saved when you reconnect.',
  signin: 'Signed out. Sign in again to save your changes.',
  error: 'Not saved'
};

function bar() {
  $('#name').textContent = E.file.name;
  document.title = `${E.file.name} · Drawloom`;
  const s = $('#sync');
  s.dataset.s = E.sync || 'saved';
  if (E.canEdit) {
    s.textContent = { offline: 'Offline', signin: 'Signed out' }[E.sync] || SYNC[E.sync || 'saved'];
    s.title = SYNC[E.sync || 'saved'];
  }
  $('#people').replaceChildren(
    ...E.people.slice(0, 5).map((p) => h(
      'button.avb',
      {
        title: `Go to ${p.name}`,
        'aria-label': `Go to ${p.name}`,
        onclick: () => {
          if (p.page && E.doc.get(p.page)) {
            if (p.page !== E.page) goPage(p.page);
            if (p.x !== undefined) {
              const r = $('#canvas').getBoundingClientRect();
              E.x = r.width / 2 - p.x * E.z;
              E.y = r.height / 2 - p.y * E.z;
              C.view();
            }
          }
        }
      },
      avatar(p)
    )),
    avatar(E.me)
  );
}

function goPage(id) {
  C.finishText();
  E.page = id;
  E.hover = null;
  select([]);
  C.redraw();
  C.fit(null, 1);
  left();
  right();
  drawPins(true);
}

const mainMenu = (e) => menu(
  e.currentTarget,
  [
    {
      label: 'Back to files', icon: 'home', run: async () => {
        await sync.flushNow();
        location.href = '/';
      }
    },
    { label: 'Quick actions…', icon: 'search', key: cmd.keyLabel('Ctrl+K'), run: cmd.palette },
    '-',
    ...cmd.ACTIONS.map(([g]) => ({ label: g, sub: cmd.actionItems(g) })),
    '-',
    { label: 'Keyboard shortcuts', icon: 'help', run: cmd.shortcuts }
  ]
);

async function rename() {
  if (!E.canEdit) return;
  const v = await ask('Rename file', { value: E.file.name });
  if (v)
    attempt(async () => {
      await api('PATCH', `files/${E.file.id}`, { name: v });
      E.file.name = v;
      bar();
    });
}

function share() {
  const box = h('div'), m = modal('Share', box);
  const draw = () => {
    const link = E.file.share && `${location.origin}/play?s=${E.file.share}`;
    box.replaceChildren(
      h(
        'section',
        null,
        h('h3', null, 'Your team'),
        h(
          'p.hint',
          null,
          E.file.projectId
            ? 'Everyone in the workspace can open this file. Admins manage people from the home page.'
            : 'This is a private draft. Move it to a project from the home page to share it with your team.'
        ),
        h(
          'button.btn',
          { onclick: () => copy(`${location.origin}/file?id=${E.file.id}`, 'Link copied') },
          icon('link', 14),
          'Copy file link'
        )
      ),
      h(
        'section',
        null,
        h('h3', null, 'Anyone with the link'),
        h('p.hint', null, 'A view-only prototype that opens without signing in. People can’t edit or see comments.'),
        link
          ? [
            h(
              'div.frow',
              null,
              h('input.grow', {
                value: link,
                readonly: true,
                'aria-label': 'Prototype link',
                onfocus: (e) => e.target.select()
              }),
              h('button.btn.primary', { onclick: () => copy(link, 'Link copied') }, 'Copy')
            ),
            E.canEdit
            && h(
              'button.btn',
              {
                onclick: () => attempt(async () => {
                  await api('DELETE', `files/${E.file.id}/share`);
                  E.file.share = null;
                  draw();
                  toast('The link no longer works');
                })
              },
              'Turn off link'
            )
          ]
          : E.canEdit
          && h(
            'button.btn.primary',
            {
              onclick: () => attempt(async () => {
                E.file.share = (await api('POST', `files/${E.file.id}/share`)).share;
                draw();
              })
            },
            'Create public link'
          )
      ),
      E.canEdit
      && h(
        'section',
        null,
        h('h3', null, 'Export'),
        h(
          'button.btn',
          {
            onclick: () => {
              m.close();
              emit('export');
            }
          },
          icon('download', 14),
          'PNG, JPG, SVG or PDF…'
        )
      )
    );
  };
  draw();
}

async function versions() {
  const list = h('div.flist', null, h('p.hint', null, 'Loading…')),
    m = modal(
      'Version history',
      h(
        'div',
        null,
        E.canEdit
        && h(
          'div.frow',
          null,
          h(
            'button.btn.primary',
            {
              onclick: async () => {
                m.close();
                await saveVersion();
                versions();
              }
            },
            'Save this version…'
          )
        ),
        h('p.hint', null, 'A version is also kept automatically every 20 minutes while people edit.'),
        list
      )
    );
  await sync.flushNow();
  const vs = await attempt(() => api('GET', `files/${E.file.id}/versions`));
  if (!vs)
    return;
  list.replaceChildren(...(vs.length
    ? vs.map((v) => h(
      'div.row.tsr',
      null,
      h(
        'span.grow',
        null,
        h('b', null, v.name || 'Autosave'),
        h(
          'small',
          null,
          ` ${new Date(v.time).toLocaleString(undefined, {
            day: 'numeric',
            month: 'short',
            hour: 'numeric',
            minute: '2-digit'
          })} · ${v.by}`
        )
      ),
      E.canEdit
      && h(
        'button.btn',
        {
          onclick: async () => {
            if (await confirmBox(
              'Restore this version?',
              'Everyone will see the file as it was then. The current state is saved to history first.',
              'Restore'
            ))
              attempt(async () => {
                await sync.flushNow();
                await api(
                  'POST',
                  `files/${E.file.id}/versions/${v.id}/restore`
                );
              });
          }
        },
        'Restore'
      )
    ))
    : [h('p.hint', null, 'No versions yet.')]));
}

const saveVersion = async () => {
  const v = await ask('Save version', { label: 'What changed?', value: '' });
  if (v)
    await attempt(async () => {
      await sync.flushNow();
      await api('POST', `files/${E.file.id}/versions`, { name: v });
      toast('Version saved');
    });
};

const panels = () => {
  document.body.classList.toggle('focus');
  C.overlay();
};

function keys(e) {
  if (document.querySelector('.modal-bg')) return;
  const a = document.activeElement,
    typing = a && (/INPUT|TEXTAREA|SELECT/.test(a.tagName) || a.isContentEditable);
  if (e.key === 'Alt') {
    C.setAlt(true);
    if (!typing)
      e.preventDefault();
  }
  if (e.key === 'Escape') {
    if (popOpen()) return closePops();
    if (typing) return a.blur();
    if (C.endPen() || closeThread())
      return;
    if (E.vedit) {
      E.vedit = null;
      E.vpt = null;
      emit('select');
      return;
    }
    if (E.tool !== 'move')
      return C.setTool('move');
  }
  if (typing || popOpen()) return;
  if (e.code === 'Space') {
    if (a?.matches?.('button:focus-visible')) return;
    e.preventDefault();
    return C.setSpace(true);
  }
  if (C.isBusy())
    return;
  if ((e.ctrlKey || e.metaKey)
    && !e.shiftKey
    && !e.altKey
    && ['k', '/'].includes(e.key.toLowerCase())) {
    e.preventDefault();
    return cmd.palette();
  }
  const ar = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (ar && E.sel.size && E.canEdit && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    const k = e.shiftKey
      ? 10
      : 1;
    return cmd.nudge(ar[0] * k, ar[1] * k);
  }
  if (e.key === 'Enter' && C.endPen()) return;
  if (e.key === 'Enter' && E.vedit) {
    E.vedit = null;
    emit('select');
    return;
  }
  if (/^\d$/.test(e.key)
    && E.sel.size
    && E.canEdit
    && !e.ctrlKey
    && !e.metaKey
    && !e.altKey
    && !e.shiftKey) {
    const v = e.key === '0'
      ? 1
      : +e.key / 10;
    edit('Opacity', () => sel().forEach((i) => E.doc.set(i, {
      op: v === 1
        ? undefined
        : v
    })));
    return;
  }
  if (cmd.runKey(e)) e.preventDefault();
}

async function start() {
  const id = q.get('id');
  if (!id) {
    location.href = '/';
    return;
  }
  let f;
  try {
    f = await api('GET', `files/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e.status === 401) {
      location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
      return;
    }
    $('#load').replaceChildren(
      h('p', null, e.message),
      h('a.btn', { href: '/' }, 'Back to files')
    );
    return;
  }
  Object.assign(E, {
    file: f.file,
    me: f.me,
    canEdit: f.canEdit,
    comments: f.comments,
    rulers: pref('rulers') || false
  });
  E.doc = new Doc(ensurePage(f.nodes));
  E.doc.afterEdit = (ids) => relayout(E.doc, withParents(ids));
  const ps = E.doc.pages();
  E.page = ps[0].id;
  const want = q.get('node');
  if (want && E.doc.get(want))
    E.page = E.doc.pageOf(want);
  await loadFonts(E.doc);
  $('#logo').append(logo());
  $('#menu').onclick = mainMenu;
  $('#menu').append(icon('down', 14));
  $('#name').onclick = rename;
  $('#playb').prepend(icon('play', 14));
  $('#playb').onclick = () => cmd.play();
  $('#shareb').onclick = share;
  $('#zoom').onclick = (e) => menu(e.currentTarget, cmd.actionItems('View'));
  $('#pl').append(icon('panelL', 18));
  $('#pr').append(icon('panelR', 18));
  $('#pl').onclick = () => {
    document.body.classList.toggle('noleft');
  };
  $('#pr').onclick = () => {
    document.body.classList.toggle('noright');
  };
  let ui = 0, moved = false;
  const refresh = () => {
    ui ||= requestAnimationFrame(() => {
      ui = 0;
      if (C.isBusy()) {
        moved = true;
        return;
      }
      if (E.left === 'layers')
        left();
      else if (moved) left();
      right();
      moved = false;
    });
  };
  let tt = null;
  const later = () => {
    if (!E.canEdit)
      return;
    clearTimeout(tt);
    tt = setTimeout(
      () => { if (!C.isBusy() && !E.editing) thumb().catch(() => { }); },
      2500
    );
  };
  E.doc.onChange = (ids) => {
    prune();
    C.redraw(ids);
    refresh();
    later();
  };
  C.init();
  initRight();
  tools();
  bar();
  C.redraw();
  left();
  right();
  on('select', () => {
    refresh();
    requestAnimationFrame(() => requestAnimationFrame(revealLayer));
  });
  on('tool', () => {
    tools();
    right();
  });
  on('set-tool', C.setTool);
  on('tab', (t) => {
    E.tab = t;
    document.body.classList.remove('noright');
    right();
    C.overlay();
  });
  on('comments', right);
  on('sync', bar);
  on('people', bar);
  on('file', bar);
  on('page', () => {
    left();
    right();
  });
  on('goto-page', goPage);
  on('versions', () => attempt(versions));
  on('save-version', saveVersion);
  on('share', share);
  on('panels', panels);
  on('edit-html', cmd.htmlDialog);
  on('export', () => cmd.ACTIONS.flatMap((a) => a[1]).find((a) => a[0] === 'Export…')[2]());
  document.addEventListener('keydown', keys);
  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space')
      C.setSpace(false);
    if (e.key === 'Alt')
      C.setAlt(false);
  });
  addEventListener('blur', () => {
    C.setSpace(false);
    C.setAlt(false);
  });
  // Text left selected in a panel would otherwise stop Ctrl+C from copying layers
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('input,textarea,[contenteditable],pre.code,.msgs')) getSelection().removeAllRanges();
  }, true);
  document.addEventListener('copy', (e) => cmd.onCopy(e));
  document.addEventListener('cut', (e) => {
    if (E.canEdit)
      cmd.onCopy(e, true);
  });
  document.addEventListener('paste', (e) => attempt(() => cmd.onPaste(e)));
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => e.preventDefault());
  if (E.canEdit) sync.start(f.rev); else {
    sync.start(f.rev);
    E.doc.onPatch = () => { };
  }
  if (!E.canEdit) {
    $('#sync').replaceWith(h(
      'span.ro',
      { id: 'sync' },
      f.file.trashed ? 'In trash' : 'View only'
    ));
  }
  if (want && E.doc.get(want)) {
    select(want);
    C.fit([want], 1.5);
  } else C.fit(null, 1);
  $('#load').remove();
  if (E.canEdit && !E.file.thumb)
    setTimeout(() => thumb().catch(() => { }), 1200);
  const c = q.get('comment');
  if (c)
    show(c);
}

// A layer that moved or was deleted also affects the frame it left
function withParents(ids) {
  const out = new Set(ids), b = E.doc.tx?.before || {};
  for (const i of ids) {
    const p = b[i]?.parent;
    if (p && E.doc.nodes[p])
      out.add(p);
  }
  return [...out];
}

start().catch((e) => {
  console.error(e);
  toast('The editor could not start. Reload the page to try again.');
});
