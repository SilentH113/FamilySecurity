import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const members = ['Ann', 'Ben', 'Cat', 'Dan'].map((name, i) => ({
  id: `p${i + 1}`, name, tid: name.slice(0, 2).toUpperCase(), color: '#2563eb', key: `test-key-${i + 1}` }));
const env = { ...process.env, PORT: '0', DATA_DIR: mkdtempSync(join(tmpdir(), 'family-')), FAMILY_CONFIG: JSON.stringify({ members }) };
const t0 = Math.floor(Date.now() / 1000);
let proc, base;

async function start() {
  proc = spawn(process.execPath, ['server.js'], { env });
  const port = await new Promise((ok, fail) => {
    proc.stdout.on('data', (d) => { const m = /port (\d+)/.exec(d); if (m) ok(m[1]); });
    proc.on('exit', () => fail(new Error('server stopped')));
  });
  base = `http://127.0.0.1:${port}`;
}
async function stop() { const done = new Promise((r) => proc.once('exit', r)); proc.kill(); await done; }
before(start);
after(stop);

const pub = (i, body, key = members[i].key) => fetch(`${base}/pub`, {
  method: 'POST', body: body === '' ? '' : JSON.stringify(body),
  headers: { Authorization: `Basic ${btoa(`${members[i].id}:${key}`)}` } });
const get = async (path, i = 0) => (await fetch(base + path, { headers: { Cookie: `fk=${members[i].key}` } })).json();
const loc = (lat, tst, extra) => ({ _type: 'location', lat, lon: 35, tst, ...extra });

test('four phones see each other', async () => {
  for (let i = 0; i < 4; i++) assert.equal((await pub(i, loc(32 + i, t0 - 100, { batt: 80 }))).status, 200);
  const friends = await (await pub(0, loc(32, t0 - 90))).json();
  assert.deepEqual(friends.filter((x) => x._type === 'location').map((x) => x.tid), ['BE', 'CA', 'DA']);
  assert.equal((await get('/api/family')).members.filter((m) => m.last).length, 4);
});

test('late offline points join the trail without moving the pin back', async () => {
  await pub(1, loc(40, t0 - 10));
  await pub(1, loc(39, t0 - 50));
  await pub(1, loc(39, t0 - 50));
  assert.equal((await get('/api/family')).members[1].last.lat, 40);
  assert.deepEqual((await get('/api/trail?member=p2')).map((p) => p.lat), [33, 39, 40]);
});

test('a fast phone clock cannot freeze the pin', async () => {
  await pub(2, loc(50, t0 + 90000));
  assert.ok((await get('/api/family')).members[2].last.tst <= Math.floor(Date.now() / 1000));
});

test('strangers and mismatched keys are refused', async () => {
  assert.equal((await pub(0, loc(1, t0), 'wrong')).status, 401);
  assert.equal((await pub(0, loc(1, t0), members[1].key)).status, 401);
  for (const p of ['family', 'trail?member=p1', 'setup', 'setup.otrc']) assert.equal((await fetch(`${base}/api/${p}`)).status, 401);
  assert.ok(!JSON.stringify(await get('/api/family')).includes('test-key'));
});

test('empty and bad messages do not break anything', async () => {
  assert.equal((await pub(0, '')).status, 200);
  assert.equal((await pub(0, loc(999, t0))).status, 200);
  assert.equal((await get('/api/family')).members[0].last.lat, 32);
});

test('setup link holds only this phone\'s settings', async () => {
  const { trip } = await get('/api/setup', 3);
  const cfg = JSON.parse(atob(decodeURIComponent(trip.split('inline=')[1])));
  assert.equal(cfg.username, 'p4');
  assert.equal(cfg.password, 'test-key-4');
  assert.equal(cfg.mode, 3);
  assert.equal(cfg.url, `${base}/pub`);
});

test('positions survive a restart', async () => {
  await stop(); await start();
  assert.equal((await get('/api/family')).members[1].last.lat, 40);
});
