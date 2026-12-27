# Family map

A private live map for the family. Each Android phone runs the Family Map app, which reports
its location in the background to this server and shows everyone on the map.

## 1. Create the family
```powershell
npm run setup -- Name1 Name2 Name3 Name4
```
This writes `family.json`, which holds everyone's private keys. Never share or commit it.

## 2. Put it online
The server needs an always-on host with HTTPS. On Render (or a similar host):

1. Put this folder in a **private** GitHub repository (`family.json` is excluded automatically).
2. Create a Web Service from it. Build command: `npm install`. Start command: `npm start`.
3. Add the environment variable `FAMILY_CONFIG` with the full contents of `family.json`.
4. Use a **paid** instance with a persistent disk mounted at `/var/data`, and set `DATA_DIR` to `/var/data`.

The free Render tier can be used for a quick test, but it sleeps after 15 quiet minutes and
erases its data, so last known positions disappear until each phone reports again.

## 3. Connect the phones
```powershell
npm run links -- https://your-app-address
```
Send each person only their own link. They open it in Chrome and tap **Set up this phone**.
Check that all four names show a recent update before leaving.

## What to expect
- **No signal:** the app saves points and sends them later. The map shows the last known position and its age.
- **Phone off, app force-closed or location permission removed:** no new positions.
- **Updates:** about every 30 seconds while moving, and about every 3 minutes while still.
- **Pause sharing** in the app stops tracking until that person resumes it.
- **Share from this page** needs no app, but works only while the page is open on screen.
- History is deleted after 7 days. Trails show the last 24 hours.
- To remove a phone or replace a leaked link, change that person's `key` in `family.json` and
  `FAMILY_CONFIG`, restart, then set that phone up again.

This is not an emergency service. Keep Google Maps or Find My sharing on as a backup.

## Development
`node android/build.mjs` rebuilds `public/family-map.apk`. Raise `VERSION` in that file for every update.
Back up `android/signing/` privately: phones only accept updates signed with that key.

`npm run demo` starts four simulated phones. `npm test` runs the tests.
