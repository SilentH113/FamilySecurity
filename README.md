# Family map

A private live map for the family. Each phone runs the free OwnTracks app, which reports
its location in the background to this server. Everyone opens the map from a personal link.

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
Send each person only their own link. They open it and tap **Set up this phone**.
Check that all four names show a recent update before leaving.

## What to expect
- **No signal:** OwnTracks saves points and sends them later. The map shows the last known position and its age.
- **Phone off, app force-closed or location permission removed:** no new positions.
- **Trip mode** updates often and uses more battery. **Battery saver** updates less, and a parked iPhone may stay quiet.
- **Share from this page** needs no app, but works only while the page is open on screen.
- History is deleted after 7 days. Trails show the last 24 hours.
- To remove a phone or replace a leaked link, change that person's `key` in `family.json` and
  `FAMILY_CONFIG`, restart, then set that phone up again.

This is not an emergency service. Keep Google Maps or Find My sharing on as a backup.

## Development
`npm run demo` starts four simulated phones. `npm test` runs the tests.
