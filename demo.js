// Runs the map with four made-up phones, using temporary data only.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const colors = ['#2563eb', '#c2410c', '#15803d', '#9333ea'];
const members = ['Phone one', 'Phone two', 'Phone three', 'Phone four'].map((name, i) => ({
  id: `p${i + 1}`, name, tid: `P${i + 1}`, color: colors[i], key: `demo-${i + 1}` }));
process.env.FAMILY_CONFIG = JSON.stringify({ members });
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'family-demo-'));
process.env.PORT ||= '8090';
await import('./server.js');

const base = `http://localhost:${process.env.PORT}`;
const report = (i, lat, lon, age) => fetch(`${base}/pub`, {
  method: 'POST', headers: { Authorization: `Basic ${btoa(`p${i + 1}:demo-${i + 1}`)}` },
  body: JSON.stringify({ _type: 'location', lat, lon, tst: Math.floor(Date.now() / 1000) - age, acc: 20, batt: 80 - i * 15, vel: i * 20 }),
});
for (let step = 20; step >= 0; step--) {
  for (let i = 0; i < 4; i++) await report(i, 32.8 - step * 0.002 * (i + 1), 35 + i * 0.02 + step * 0.001, step * 60 + (i === 3 ? 7200 : 0));
}
console.log(`Open ${base}/#k=demo-1`);
