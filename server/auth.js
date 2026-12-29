import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export const id = (p = '') => p + randomBytes(12).toString('base64url').replace(/[-_]/g, 'x');
export const token = () => randomBytes(32).toString('base64url');
export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const validEmail = (e) => /^[^\s@'"<>]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/i.test(e || '');
const SESSION_DAYS = 30, INVITE_DAYS = 7, MAX_FAILS = 8, LOCK_MS = 15 * 60e3;
const COLORS = ['#1d4fd8', '#E5484D', '#0E9F6E', '#D97706', '#0EA5E9', '#DB2777', '#4F46E5', '#0F766E'];

export function hashPassword(pw) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: scryptSync(pw, salt, 64).toString('hex') };
}

function checkPassword(pw, user) {
  // Hash even when the user is unknown, so response time doesn't reveal which emails exist
  const got = scryptSync(pw.slice(0, 200), user?.pw_salt || 'none', 64);
  if (!user?.pw_hash) return false;
  return timingSafeEqual(got, Buffer.from(user.pw_hash, 'hex'));
}

export function makeAuth(db, { secure }) {
  const cookieName = 'drawloom';
  const cookie = (v, age) =>
    `${cookieName}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const pub = (u) => u && { id: u.id, email: u.email, name: u.name, role: u.role, color: u.color };
  return {
    pub,
    hasUsers: () => !!db.get('SELECT 1 AS x FROM users LIMIT 1'),
    createUser({ email, name, role, password }) {
      const u = {
        id: id('u'),
        email: email.toLowerCase(),
        name,
        role,
        color: COLORS[db.get('SELECT COUNT(*) AS n FROM users').n % COLORS.length]
      };
      const p = password ? hashPassword(password) : { hash: null, salt: null };
      db.run(
        'INSERT INTO users (id,email,name,role,color,pw_hash,pw_salt,created) VALUES (?,?,?,?,?,?,?,?)',
        u.id,
        u.email,
        u.name,
        u.role,
        u.color,
        p.hash,
        p.salt,
        new Date().toISOString()
      );
      return u;
    },
    setPassword(userId, pw) {
      const p = hashPassword(pw);
      db.run('UPDATE users SET pw_hash=?, pw_salt=? WHERE id=?', p.hash, p.salt, userId);
      db.run('DELETE FROM sessions WHERE user_id=?', userId);
    },
    login(email, pw) {
      const since = Date.now() - LOCK_MS;
      db.run('DELETE FROM login_fails WHERE time<?', since);
      if (db.get('SELECT COUNT(*) AS n FROM login_fails WHERE email=?', email).n >= MAX_FAILS)
        return { error: 'Too many wrong tries. Please wait 15 minutes and try again.' };
      const u = db.get('SELECT * FROM users WHERE email=?', email);
      if (!checkPassword(pw, u)) {
        db.run('INSERT INTO login_fails (email,time) VALUES (?,?)', email, Date.now());
        return { error: 'That email and password don’t match.' };
      }
      db.run('DELETE FROM login_fails WHERE email=?', email);
      return { user: u };
    },
    startSession(userId) {
      const t = token();
      db.run('DELETE FROM sessions WHERE expires<?', Date.now());
      db.run(
        'INSERT INTO sessions (token_hash,user_id,expires) VALUES (?,?,?)',
        sha(t),
        userId,
        Date.now() + SESSION_DAYS * 864e5
      );
      return cookie(t, SESSION_DAYS * 86400);
    },
    readToken: (req) =>
      (req.headers.cookie || '').split(/;\s*/).map((c) => c.split('=')).find(([k]) => k === cookieName)?.[1],
    user(req) {
      const t = this.readToken(req);
      if (!t) return null;
      return pub(db.get(
        'SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>?',
        sha(t),
        Date.now()
      ))
        || null;
    },
    endSession(req) {
      const t = this.readToken(req);
      if (t) db.run('DELETE FROM sessions WHERE token_hash=?', sha(t));
      return cookie('', 0);
    },
    invite(userId) {
      const t = token();
      db.run('DELETE FROM invites WHERE user_id=? OR expires<?', userId, Date.now());
      db.run(
        'INSERT INTO invites (token_hash,user_id,expires) VALUES (?,?,?)',
        sha(t),
        userId,
        Date.now() + INVITE_DAYS * 864e5
      );
      return t;
    },
    inviteUser: (t) => pub(db.get(
      'SELECT u.* FROM invites i JOIN users u ON u.id=i.user_id WHERE i.token_hash=? AND i.expires>?',
      sha(t || ''),
      Date.now()
    )),
    useInvite: (t) => db.run('DELETE FROM invites WHERE token_hash=?', sha(t)),
  };
}
