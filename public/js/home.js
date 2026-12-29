/* Files: recent, drafts, starred, projects, trash and people. */
import { $, h, icon, ibtn, menu, modal, toast, attempt, api, ask, confirmBox, avatar, ago, copy, pick, pref, theme, logo } from './ui.js';
import { TEMPLATES } from './templates.js';
import { Doc } from './model.js';
import { relayout } from './layout.js';
import { loadFonts } from './state.js';

theme();

const H = {
  me: null,
  files: [],
  projects: [],
  view: location.hash.slice(1) || 'recent',
  q: '',
  sort: pref('sort') || 'updated',
  list: pref('list') || false
};

const can = () => H.me.role !== 'viewer';

const load = async () => {
  [H.files, H.projects] = await Promise.all([api('GET', 'files'), api('GET', 'projects')]);
  draw();
};

const go = (v) => {
  H.view = v;
  H.q = '';
  history.replaceState(null, '', `#${v}`);
  draw();
},
  proj = (id) => H.projects.find((p) => p.id === id),
  here = () => (proj(H.view) ? H.view : null);

async function create(make, name) {
  await attempt(async () => {
    const doc = new Doc(make());
    await loadFonts(doc);
    doc.afterEdit = (ids) => relayout(doc, ids);
    doc.edit('layout', () => doc.raw(Object.fromEntries(Object.entries(doc.nodes).filter(([, n]) => ![
      'var',
      'tstyle',
      'doc',
      'page'
    ].includes(n.type)).map(([k, n]) => [
      k,
      { name: n.name }
    ]))));
    const f = await api('POST', 'files', {
      name,
      projectId: here(),
      nodes: doc.nodes
    });
    location.href = `/file?id=${f.id}`;
  });
}

async function openJson() {
  const [f] = await pick('.json,application/json');
  if (!f) return;
  attempt(async () => {
    let j;
    try {
      j = JSON.parse(await f.text());
    } catch {
      j = null;
    }
    if (!j?.drawloomFile)
      throw new Error('That is not a Drawloom file.');
    const r = await api('POST', 'files', {
      name: j.name || f.name,
      projectId: here(),
      nodes: j.nodes
    });
    const lost = await addImages(r.id, j.nodes, j.images || {});
    if (lost) {
      toast(`${lost} of the images could not be added`);
      await new Promise((ok) => setTimeout(ok, 2000));
    }
    location.href = `/file?id=${r.id}`;
  });
}

// Images get new ids here, so the layers that show them are pointed at the new ones. Returns how many failed.
async function addImages(file, nodes, images) {
  const ids = new Map();
  let lost = 0;
  for (const [old, url] of Object.entries(images))
    try {
      if (!/^a\w{8,40}$/.test(old) || !/^data:image\//.test(url)) throw new Error('Not an image');
      ids.set(old, (await api('POST', `files/${file}/assets`, await (await fetch(url)).blob(), { raw: true })).id);
    } catch { lost++; }
  if (!ids.size) return lost;
  const patch = {};
  for (const [id, n] of Object.entries(nodes)) {
    const a = JSON.stringify({ fills: n.fills, strokes: n.strokes, ov: n.ov });
    let b = a;
    for (const [x, y] of ids) b = b.replaceAll(x, y);
    if (a !== b) patch[id] = JSON.parse(b);
  }
  await api('POST', `files/${file}/ops`, { client: 'import', patch });
  return lost;
}

const newFile = () => {
  const m = modal(
    'New file',
    h(
      'div.tpls',
      null,
      TEMPLATES.map(([k, n, d, f]) => h(
        'button.tpl',
        {
          onclick: () => {
            m.close();
            create(f, k === 'blank' ? 'Untitled' : n);
          }
        },
        h(`span.tp.${k}`, null, icon({ blank: 'plus', mobile: 'frame', web: 'row', wire: 'layers' }[k], 26)),
        h('b', null, n),
        h('small', null, d)
      ))
    ),
    {
      wide: true,
      foot: h(
        'button.btn',
        {
          onclick: () => {
            m.close();
            openJson();
          }
        },
        icon('upload', 14),
        'Open a downloaded copy (.json)'
      )
    }
  );
};

const upd = (f, p, msg) => attempt(async () => {
  await api('PATCH', `files/${f.id}`, p);
  if (msg) toast(msg);
  await load();
});

function fileMenu(at, f) {
  if (f.trashed)
    return menu(
      at,
      [
        {
          label: 'Restore',
          icon: 'reset',
          disabled: !f.canManage,
          run: () => upd(f, { trashed: false }, 'File restored')
        },
        {
          label: 'Delete forever',
          icon: 'trash',
          danger: true,
          disabled: !f.canManage,
          run: async () => {
            if (await confirmBox(
              'Delete forever?',
              `“${f.name}”, its comments and its history will be gone for good.`,
              'Delete forever'
            ))
              attempt(async () => {
                await api('DELETE', `files/${f.id}`);
                await load();
              });
          }
        }
      ]
    );
  menu(
    at,
    [
      { label: 'Open', icon: 'file', run: () => { location.href = `/file?id=${f.id}`; } },
      { label: 'Open in a new tab', run: () => window.open(`/file?id=${f.id}`, '_blank') },
      { label: 'Play prototype', icon: 'play', run: () => window.open(`/play?id=${f.id}`, '_blank') },
      { label: f.starred ? 'Remove star' : 'Add star', icon: 'star', run: () => star(f) },
      { label: 'Copy link', icon: 'link', run: () => copy(`${location.origin}/file?id=${f.id}`, 'Link copied') },
      can() && '-',
      can()
      && {
        label: 'Rename',
        run: async () => {
          const v = await ask('Rename file', { value: f.name });
          if (v) upd(f, { name: v });
        }
      },
      can()
      && {
        label: 'Duplicate',
        run: () => attempt(async () => {
          await api('POST', `files/${f.id}/duplicate`);
          await load();
        })
      },
      can()
      && {
        label: 'Move to',
        disabled: !f.canManage,
        sub: [
          f.mine && {
            label: 'My drafts (private)',
            on: !f.projectId,
            run: () => upd(f, { projectId: null }, 'Moved to drafts')
          },
          ...H.projects.map((p) => ({
            label: p.name,
            on: f.projectId === p.id,
            run: () => upd(f, { projectId: p.id }, `Moved to ${p.name}`)
          }))
        ]
      },
      can() && '-',
      can()
      && {
        label: 'Move to trash',
        icon: 'trash',
        danger: true,
        disabled: !f.canManage,
        run: async () => {
          await upd(f, { trashed: true });
          toast('Moved to trash', {
            label: 'Undo',
            run: () => upd(f, { trashed: false })
          });
        }
      }
    ]
  );
}

const star = (f) => attempt(async () => {
  await api('POST', `files/${f.id}/star`, { on: !f.starred });
  await load();
});

function side() {
  const item = (v, ic, l, extra) => h(
    `button.nav${H.view === v ? '.on' : ''}`,
    { onclick: () => go(v), 'aria-current': H.view === v ? 'page' : undefined, oncontextmenu: extra },
    icon(ic, 16),
    h('span', null, l)
  ),
    pm = (p) =>
      (e) => {
        e.preventDefault();
        if (!can()) return;
        menu(
          { x: e.clientX, y: e.clientY },
          [
            {
              label: 'Rename',
              run: async () => {
                const v = await ask('Rename project', { value: p.name });
                if (v)
                  attempt(async () => {
                    await api('PATCH', `projects/${p.id}`, { name: v });
                    await load();
                  });
              }
            },
            H.me.role === 'admin'
            && {
              label: 'Delete',
              danger: true,
              run: () => attempt(async () => {
                await api('DELETE', `projects/${p.id}`);
                go('recent');
                await load();
              })
            }
          ]
        );
      };
  $('#side').replaceChildren(
    h('a.hlogo', { href: '/', 'aria-label': 'Drawloom home' }, logo()),
    h(
      'div.search',
      null,
      icon('search', 14),
      h('input', {
        id: 'q',
        placeholder: 'Search files',
        'aria-label': 'Search files',
        value: H.q,
        oninput: (e) => {
          H.q = e.target.value;
          main();
        }
      })
    ),
    h(
      'nav',
      { 'aria-label': 'Files' },
      item('recent', 'clock', 'Recent'),
      item('drafts', 'file', 'My drafts'),
      item('starred', 'star', 'Starred')
    ),
    h(
      'div.sh',
      null,
      h('b', null, 'Projects'),
      h('span.grow'),
      can()
      && ibtn(
        'plus',
        'New project',
        async () => {
          const v = await ask('New project');
          if (v)
            attempt(async () => {
              const p = await api('POST', 'projects', { name: v });
              H.view = p.id;
              await load();
            });
        },
        { size: 14 }
      )
    ),
    h('nav', { 'aria-label': 'Projects' }, H.projects.map((p) => item(p.id, 'folder', p.name, pm(p)))),
    h('span.grow'),
    h('nav', { 'aria-label': 'More' }, item('trash', 'trash', 'Trash'), item('people', 'people', 'People')),
    h(
      'button.nav.meb',
      {
        onclick: (e) => menu(
          e.currentTarget,
          [
            { head: H.me.email },
            {
              label: theme() === 'dark' ? 'Light interface' : 'Dark interface',
              icon: theme() === 'dark' ? 'sun' : 'moon',
              run: () => {
                pref('theme', theme() === 'dark' ? 'light' : 'dark');
                theme();
              }
            },
            { label: 'Change password…', icon: 'lock', run: password },
            '-',
            {
              label: 'Sign out',
              icon: 'logout',
              run: () => attempt(async () => {
                await api('POST', 'logout');
                location.href = '/login';
              })
            }
          ]
        )
      },
      avatar(H.me, 24),
      h('span', null, H.me.name)
    )
  );
}

function password() {
  const a = h('input', { type: 'password', autocomplete: 'current-password', required: true }),
    b = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8, required: true }),
    m = modal(
      'Change password',
      h(
        'form',
        {
          onsubmit: (e) => {
            e.preventDefault();
            attempt(async () => {
              await api('POST', 'password', {
                current: a.value,
                password: b.value
              });
              m.close();
              toast('Password changed');
            });
          }
        },
        h('label.fl', null, 'Current password', a),
        h('label.fl', null, 'New password (8 characters or more)', b),
        h('div.acts', null, h('button.btn.primary', null, 'Change password'))
      )
    );
}

function main() {
  const box = $('#main');
  const s = H.q.trim().toLowerCase();
  if (H.view === 'people' && !s) return people(box);
  let l = H.files.filter((f) => (H.view === 'trash'
    ? f.trashed
    : !f.trashed));
  if (s)
    l = l.filter((f) => f.name.toLowerCase().includes(s));
  else if (H.view === 'drafts')
    l = l.filter((f) => !f.projectId);
  else if (H.view === 'starred')
    l = l.filter((f) => f.starred);
  else if (proj(H.view)) l = l.filter((f) => f.projectId === H.view);
  l.sort((a, b) => (H.sort === 'name'
    ? a.name.localeCompare(b.name)
    : b.updated.localeCompare(a.updated)));
  const title = s
    ? `Results for “${H.q}”`
    : { recent: 'Recent', drafts: 'My drafts', starred: 'Starred', trash: 'Trash' }[H.view]
    || proj(H.view)?.name
    || 'Recent',
    open = (f) => {
      if (f.trashed) return toast('Restore this file to open it');
      location.href = `/file?id=${f.id}`;
    };
  const empty = {
    drafts: 'Drafts are private to you until you move them to a project.',
    starred: 'Star the files you open often.',
    trash: 'The trash is empty.'
  }[H.view]
    || 'No files here yet.';
  const card = (f) => h(
    `div.card${H.list ? '.lst' : ''}`,
    {
      oncontextmenu: (e) => {
        e.preventDefault();
        fileMenu({ x: e.clientX, y: e.clientY }, f);
      }
    },
    h(
      'button.th',
      { 'aria-label': `Open ${f.name}`, onclick: () => open(f) },
      f.thumb
        ? h('img', { src: f.thumb, alt: '', loading: 'lazy' })
        : h('img.nothumb', { src: '/img/mark.svg', alt: '' })
    ),
    h(
      'div.ci',
      null,
      h('button.lnk', { onclick: () => open(f) }, f.name),
      h(
        'small',
        null,
        `${proj(f.projectId)?.name || 'Draft'} · ${ago(f.updated)}${f.updatedBy ? ` by ${f.updatedBy}` : ''}`
      )
    ),
    !f.trashed
    && ibtn(
      f.starred ? 'starf' : 'star',
      f.starred ? 'Remove star' : 'Add star',
      () => star(f),
      { cls: f.starred ? 'gold' : 'hov' }
    ),
    ibtn('more', `More for ${f.name}`, (e) => fileMenu(e.currentTarget, f))
  );
  box.replaceChildren(
    h(
      'header.mh1',
      null,
      h('h1', null, title),
      h('span.grow'),
      h(
        'select',
        {
          'aria-label': 'Sort', onchange: (e) => {
            H.sort = e.target.value;
            pref('sort', H.sort);
            main();
          }
        },
        [['updated', 'Last edited'], ['name', 'Name']].map(([v, l1]) => h(
          'option',
          { value: v, selected: H.sort === v },
          l1
        ))
      ),
      ibtn(H.list ? 'tidy' : 'col', H.list ? 'Show as grid' : 'Show as list', () => {
        H.list = !H.list;
        pref('list', H.list);
        main();
      }),
      can() && h('button.btn.primary', { onclick: newFile }, icon('plus', 14), 'New file')
    ),
    l.length
      ? h(`div.${H.list ? 'rows' : 'cards'}`, null, l.map(card))
      : h(
        'div.empty.big',
        null,
        h('img', { src: '/img/mark.svg', alt: '', width: 48 }),
        h('p', null, s ? 'No files match your search.' : empty),
        can() && H.view !== 'trash' && !s && h('button.btn.primary', { onclick: newFile }, 'Create a file')
      )
  );
}

async function people(box) {
  const l = await attempt(() => api('GET', 'users'));
  if (!l || H.view !== 'people' || H.q.trim()) return;
  const ad = H.me.role === 'admin',
    R = [['admin', 'Admin'], ['editor', 'Can edit'], ['viewer', 'Can view and comment']],
    link = (email, url) => modal(
      'Invite link',
      h(
        'div',
        null,
        h(
          'p',
          null,
          `Send this link to ${email}. It works once, for 7 days, and lets them choose their own password.`
        ),
        h(
          'div.frow',
          null,
          h('input.grow', { value: url, readonly: true, 'aria-label': 'Invite link' }),
          h('button.btn.primary', { onclick: () => copy(url, 'Link copied') }, 'Copy')
        )
      )
    );
  const invite = () => {
    const em = h('input', { type: 'email', required: true, placeholder: 'name@company.com' }),
      nm = h('input', { maxlength: 80 }),
      ro = h('select', null, R.map(([v, t]) => h('option', { value: v, selected: v === 'editor' }, t))),
      m = modal(
        'Invite someone',
        h(
          'form',
          {
            onsubmit: (e) => {
              e.preventDefault();
              attempt(async () => {
                const r = await api('POST', 'users', {
                  email: em.value.trim(),
                  name: nm.value,
                  role: ro.value
                });
                m.close();
                people(box);
                link(r.user.email, r.link);
              });
            }
          },
          h('label.fl', null, 'Email', em),
          h('label.fl', null, 'Name (optional)', nm),
          h('label.fl', null, 'Access', ro),
          h('div.acts', null, h('button.btn.primary', null, 'Create invite link'))
        )
      );
  };
  box.replaceChildren(
    h(
      'header.mh1',
      null,
      h('h1', null, 'People'),
      h('span.grow'),
      ad && h('button.btn.primary', { onclick: invite }, icon('plus', 14), 'Invite')
    ),
    h(
      'div.rows',
      null,
      l.map((u) => h(
        'div.person',
        null,
        avatar(u, 32),
        h('span.grow', null, h('b', null, u.name), h('small', null, `${u.email}${u.pending ? ' · invited' : ''}`)),
        ad && u.id !== H.me.id
          ? h(
            'select',
            {
              'aria-label': `Access for ${u.name}`,
              onchange: (e) => attempt(async () => {
                await api('PATCH', `users/${u.id}`, { role: e.target.value });
                toast('Access changed');
              })
            },
            R.map(([v, t]) => h('option', { value: v, selected: u.role === v }, t))
          )
          : h('small', null, R.find((r) => r[0] === u.role)?.[1]),
        ad
        && u.id !== H.me.id
        && ibtn('more', `More for ${u.name}`, (e) => menu(
          e.currentTarget,
          [
            {
              label: u.pending ? 'New invite link' : 'Password reset link',
              icon: 'link',
              run: () => attempt(async () => link(u.email, (await api('POST', `users/${u.id}/link`)).link))
            },
            {
              label: 'Remove',
              icon: 'trash',
              danger: true,
              run: async () => {
                if (await confirmBox(
                  `Remove ${u.name}?`,
                  'They are signed out right away. Their files move to you.',
                  'Remove'
                ))
                  attempt(async () => {
                    await api('DELETE', `users/${u.id}`);
                    people(box);
                  });
              }
            }
          ]
        ))
      ))
    )
  );
}

function draw() {
  side();
  main();
}

(async () => {
  const s = await api('GET', 'state').catch((e) => {
    toast(e.message);
    return {};
  });
  if (!s.user) {
    location.href = '/login';
    return;
  }
  H.me = s.user;
  await attempt(load);
  addEventListener('focus', () => {
    if (!document.querySelector('.modal-bg,.pop') && document.activeElement?.id !== 'q')
      load().catch(() => { });
  });
})();
