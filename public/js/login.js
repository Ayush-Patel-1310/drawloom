/* Sign in, first-time setup, and accepting an invite. */
import { $, h, api, theme, logo } from './ui.js';
theme();

const q = new URLSearchParams(location.search),
  next = () => {
    const n = q.get('next') || '/';
    location.href = /^\/(?![/\\])/.test(n) ? n : '/';
  };

function form(title, text, fields, label, go) {
  const err = h('p.err', { role: 'alert', hidden: true }),
    b = h('button.btn.primary.wide', null, label),
    inp = {};
  const f = h(
    'form',
    {
      onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true;
        b.disabled = true;
        try {
          await go(Object.fromEntries(Object.entries(inp).map(([k, i]) => [
            k,
            i.value
          ])));
        } catch (x) {
          err.textContent = x.message;
          err.hidden = false;
          b.disabled = false;
        }
      }
    },
    h('h1', null, title),
    text && h('p.hint', null, text),
    fields.map(([k, l, p]) => h('label.fl', null, l, (inp[k] = h('input', { required: true, ...p })))),
    err,
    b
  );
  $('#box').replaceChildren(logo(), f);
  $('input:not([readonly])', f)?.focus();
}

(async () => {
  const inv = q.get('invite');
  if (inv) {
    try {
      const u = await api('GET', `invite?t=${encodeURIComponent(inv)}`);
      return form(
        'Welcome to Drawloom',
        'Choose a password to finish setting up your account.',
        [
          ['email', 'Email', { value: u.email, readonly: true, autocomplete: 'username' }],
          ['name', 'Your name', { value: u.name, autocomplete: 'name' }],
          [
            'password',
            'Password (8 characters or more)',
            { type: 'password', minlength: 8, autocomplete: 'new-password' }
          ]
        ],
        'Create account',
        async (v) => {
          await api('POST', 'invite', { token: inv, name: v.name, password: v.password });
          location.href = '/';
        }
      );
    } catch (e) {
      $('#box').replaceChildren(
        logo(),
        h('h1', null, 'This link doesn’t work'),
        h('p.hint', null, e.message),
        h('a.btn', { href: '/login' }, 'Sign in')
      );
      return;
    }
  }
  const s = await api('GET', 'state').catch(() => ({}));
  if (s.user) return next();
  if (s.setup)
    return form(
      'Set up Drawloom',
      'Create the first admin account. The setup code is printed in the server log.',
      [
        ['code', 'Setup code', { autocomplete: 'off' }],
        ['name', 'Your name', { autocomplete: 'name' }],
        ['email', 'Email', { type: 'email', autocomplete: 'username' }],
        [
          'password',
          'Password (8 characters or more)',
          { type: 'password', minlength: 8, autocomplete: 'new-password' }
        ]
      ],
      'Create workspace',
      async (v) => {
        await api('POST', 'setup', v);
        location.href = '/';
      }
    );
  form(
    'Sign in',
    '',
    [
      ['email', 'Email', { type: 'email', autocomplete: 'username' }],
      ['password', 'Password', { type: 'password', autocomplete: 'current-password' }]
    ],
    'Sign in',
    async (v) => {
      await api('POST', 'login', v);
      next();
    }
  );
})();
