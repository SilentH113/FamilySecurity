import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const names = process.argv.slice(2);
if (names.length < 2) {
  console.error('Usage: npm run setup -- Name1 Name2 Name3 Name4');
  process.exit(1);
}
const colors = ['#2563eb', '#c2410c', '#15803d', '#9333ea', '#be123c', '#0f766e'];
const used = new Set();
const members = names.map((name, i) => {
  const letters = [...name.trim()];
  let tid = letters.slice(0, 2).join('').toUpperCase();
  if (letters.length < 2 || used.has(tid)) tid = `${letters[0]?.toUpperCase() ?? 'P'}${i + 1}`;
  used.add(tid);
  return { id: `p${i + 1}`, name: name.trim(), tid, color: colors[i % colors.length], key: randomBytes(18).toString('base64url') };
});
try {
  // wx: never overwrite, because new keys would disconnect every phone.
  writeFileSync(new URL('./family.json', import.meta.url), JSON.stringify({ members }, null, 2), { flag: 'wx' });
} catch (e) {
  if (e.code !== 'EEXIST') throw e;
  console.error('family.json already exists. Edit names in it, or delete it to create new keys (disconnects all phones).');
  process.exit(1);
}
console.log(`Saved family.json for: ${names.join(', ')}. Keep this file private.`);
