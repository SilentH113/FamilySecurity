import { readFileSync } from 'node:fs';

// Members come from FAMILY_CONFIG (on a host) or family.json (on this computer).
export function loadMembers() {
  let raw = process.env.FAMILY_CONFIG;
  if (!raw) {
    try {
      raw = readFileSync(new URL('./family.json', import.meta.url), 'utf8');
    } catch {
      throw new Error('No family set up yet. Run: npm run setup -- Name1 Name2 Name3 Name4');
    }
  }
  return JSON.parse(raw).members;
}
