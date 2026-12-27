import { loadMembers } from './config.js';

let base;
try { base = new URL(process.argv[2]).origin; } catch {
  console.error('Usage: npm run links -- https://your-app-address');
  process.exit(1);
}
console.log('Send each person ONLY their own link:\n');
for (const m of loadMembers()) console.log(`${m.name}: ${base}/#k=${m.id}.${m.key}\n`);
