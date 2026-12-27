import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadMembers } from './config.js';

const KEEP_SECONDS = 7 * 86400;
const MAX_BODY = 64 * 1024;
const members = loadMembers();
const dataDir = process.env.DATA_DIR || join(import.meta.dirname, 'data');
mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(join(dataDir, 'locations.db'));
db.exec(`CREATE TABLE IF NOT EXISTS points (
  member TEXT NOT NULL, tst INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
  acc REAL, batt REAL, vel REAL, source TEXT NOT NULL, received INTEGER NOT NULL,
  PRIMARY KEY (member, tst)) WITHOUT ROWID`);
const insert = db.prepare('INSERT OR IGNORE INTO points VALUES (?,?,?,?,?,?,?,?,?)');
const latest = db.prepare('SELECT * FROM points WHERE member = ? ORDER BY tst DESC LIMIT 1');
const trail = db.prepare('SELECT lat, lon, tst FROM points WHERE member = ? AND tst > ? ORDER BY tst');
const prune = db.prepare('DELETE FROM points WHERE tst < ?');

const now = () => Math.floor(Date.now() / 1000);
const digest = (s) => createHash('sha256').update(s).digest();
const byKey = (key) => key ? members.find((m) => timingSafeEqual(digest(m.key), digest(key))) : undefined;

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/vendor/leaflet.js', ['vendor/leaflet.js', 'text/javascript; charset=utf-8']],
  ['/vendor/leaflet.css', ['vendor/leaflet.css', 'text/css; charset=utf-8']],
].map(([url, [file, type]]) => [url, { type, body: readFileSync(join(import.meta.dirname, 'public', file)) }]));

function send(res, status, body, headers = {}) {
  const json = !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': json ? 'no-store' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
    ...headers,
  });
  res.end(json ? JSON.stringify(body) : body);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Too large'), { status: 413 });
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return null; // OwnTracks sends empty bodies when a friend is removed
  try { return JSON.parse(text); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

const num = (v, min, max) => (typeof v === 'number' && v >= min && v <= max ? v : null);

function savePoint(member, p, source) {
  const lat = num(p?.lat, -90, 90);
  const lon = num(p?.lon, -180, 180);
  const tst = num(p?.tst, 1, Number.MAX_SAFE_INTEGER);
  if (lat === null || lon === null || tst === null) return false;
  const t = now();
  // A phone with a fast clock must not pin its position in the future.
  insert.run(member.id, Math.min(Math.floor(tst), t), lat, lon, num(p.acc, 0, 1e7),
    num(p.batt, 0, 100), num(p.vel, 0, 2000), source, t);
  return true;
}

function basicAuth(req) {
  const m = /^Basic (.+)$/i.exec(req.headers.authorization || '');
  if (!m) return undefined;
  const text = Buffer.from(m[1], 'base64').toString('utf8');
  const at = text.indexOf(':');
  const member = byKey(text.slice(at + 1));
  return member?.id === text.slice(0, at) ? member : undefined;
}

const cookieAuth = (req) => byKey(/(?:^|;\s*)fk=([\w-]+)/.exec(req.headers.cookie || '')?.[1]);

function origin(req) {
  const proto = req.headers['x-forwarded-proto']?.split(',')[0] || 'http';
  return `${proto}://${req.headers.host}`;
}

function ownTracksConfig(member, base, trip) {
  return {
    _type: 'configuration', mode: 3, url: `${base}/pub`, auth: true,
    username: member.id, password: member.key, deviceId: 'phone', tid: member.tid,
    monitoring: trip ? 2 : 1, locatorInterval: 120, locatorDisplacement: 50,
    moveModeLocatorInterval: 30, autostartOnBoot: true, cmd: false,
  };
}

// What OwnTracks shows on its own map: everyone else's last position.
function friendsFor(me) {
  const out = [];
  for (const m of members) {
    out.push({ _type: 'card', tid: m.tid, name: m.name });
    const p = m.id === me.id ? null : latest.get(m.id);
    if (p) {
      const loc = { _type: 'location', tid: m.tid, lat: p.lat, lon: p.lon, tst: p.tst };
      for (const k of ['acc', 'batt', 'vel']) if (p[k] !== null) loc[k] = Math.round(p[k]);
      out.push(loc);
    }
  }
  return out;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = `${req.method} ${url.pathname}`;

  if (req.method === 'GET' && files.has(url.pathname)) {
    const f = files.get(url.pathname);
    return send(res, 200, f.body, { 'Content-Type': f.type });
  }
  if (route === 'GET /health') return send(res, 200, { ok: true });

  if (route === 'POST /pub') {
    const me = basicAuth(req);
    if (!me) return send(res, 401, { error: 'Unauthorized' });
    const body = await readJson(req);
    // Unusable points still get a 200, so a phone's offline queue cannot get stuck on one.
    if (body?._type === 'location') savePoint(me, body, 'app');
    return send(res, 200, friendsFor(me));
  }

  if (route === 'POST /api/login') {
    const key = (await readJson(req))?.key;
    const me = typeof key === 'string' ? byKey(key) : undefined;
    if (!me) return send(res, 401, { error: 'This link is not valid' });
    const secure = origin(req).startsWith('https:') ? '; Secure' : '';
    return send(res, 200, { ok: true }, {
      'Set-Cookie': `fk=${me.key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${secure}`,
    });
  }

  if (url.pathname.startsWith('/api/')) {
    const me = cookieAuth(req);
    if (!me) return send(res, 401, { error: 'Open your personal link first' });

    if (route === 'GET /api/family') {
      return send(res, 200, {
        now: now(), me: me.id,
        members: members.map(({ id, name, tid, color }) => ({ id, name, tid, color, last: latest.get(id) ?? null })),
      });
    }
    if (route === 'GET /api/trail') {
      const id = url.searchParams.get('member');
      return send(res, 200, trail.all(id, now() - 86400));
    }
    if (route === 'POST /api/location') {
      return savePoint(me, await readJson(req), 'browser')
        ? send(res, 200, { ok: true }) : send(res, 400, { error: 'Invalid location' });
    }
    if (route === 'GET /api/setup') {
      const link = (trip) => {
        let json = JSON.stringify(ownTracksConfig(me, origin(req), trip));
        while (Buffer.byteLength(json) % 3) json += ' '; // avoids "=" padding in the link
        return `owntracks:///config?inline=${encodeURIComponent(Buffer.from(json).toString('base64'))}`;
      };
      return send(res, 200, { trip: link(true), saver: link(false) });
    }
    if (route === 'GET /api/setup.otrc') {
      return send(res, 200, ownTracksConfig(me, origin(req), true), {
        'Content-Disposition': 'attachment; filename="family.otrc"',
      });
    }
  }
  return send(res, 404, { error: 'Not found' });
}

const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!e.status) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'Server error' });
  });
});

prune.run(now() - KEEP_SECONDS);
setInterval(() => prune.run(now() - KEEP_SECONDS), 3600_000).unref();
server.listen(process.env.PORT || 8080, () => console.log(`Family map on port ${server.address().port}`));
