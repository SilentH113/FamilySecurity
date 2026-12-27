const $ = (id) => document.getElementById(id);
const LATE = 30 * 60;
const map = L.map('map').setView([20, 10], 2);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);

const layers = new Map();
let family = null;
let fitted = false;
let trailLine = null;
let selected = null;

async function api(path, body) {
  const res = await fetch(path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

function ago(s) {
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function badge(m, old) {
  const b = el('span', `badge${old ? ' old' : ''}`, m.tid);
  b.style.background = m.color;
  return b;
}

function describe(m, age) {
  if (!m.last) return 'Not connected yet';
  const bits = [`Updated ${ago(age)}`];
  if (m.last.batt !== null) bits.push(`battery ${Math.round(m.last.batt)}%`);
  if (m.last.vel > 3) bits.push(`${Math.round(m.last.vel)} km/h`);
  if (m.last.acc > 200) bits.push(`accurate to ${Math.round(m.last.acc)} m`);
  return bits.join(' · ');
}

function fitAll() {
  selected = null;
  trailLine?.remove();
  const pts = family.members.filter((m) => m.last).map((m) => [m.last.lat, m.last.lon]);
  if (pts.length) map.fitBounds(pts, { padding: [50, 50], maxZoom: 15 });
}

async function drawTrail(m) {
  const pts = await api(`/api/trail?member=${m.id}`);
  if (selected !== m.id) return;
  trailLine?.remove();
  trailLine = L.polyline(pts.map((p) => [p.lat, p.lon]), { color: m.color, weight: 4, opacity: 0.7 }).addTo(map);
}

function render() {
  const rows = family.members.map((m) => {
    const age = m.last ? family.now - m.last.tst : Infinity;
    const late = age > LATE;
    if (m.last) {
      const at = [m.last.lat, m.last.lon];
      const icon = L.divIcon({ html: badge(m, late), className: '', iconSize: [36, 36] });
      let l = layers.get(m.id);
      if (!l) {
        l = { pin: L.marker(at, { icon, title: m.name }).addTo(map), ring: L.circle(at, { color: m.color, weight: 1, fillOpacity: 0.1 }).addTo(map) };
        layers.set(m.id, l);
      }
      l.pin.setLatLng(at).setIcon(icon);
      l.ring.setLatLng(at).setRadius(m.last.acc || 0);
    }
    const li = el('li');
    const btn = el('button', late ? 'late' : '');
    const who = el('span', 'who', m.name + (m.id === family.me ? ' (you)' : ''));
    who.append(el('small', '', describe(m, age)));
    btn.append(badge(m, late), who);
    btn.disabled = !m.last;
    btn.onclick = () => {
      selected = m.id;
      map.setView([m.last.lat, m.last.lon], 16);
      drawTrail(m).catch(() => {});
    };
    li.append(btn);
    return li;
  });
  $('people').replaceChildren(...rows);
}

async function refresh() {
  try {
    family = await api('/api/family');
    $('notice').textContent = '';
    $('actions').hidden = false;
    render();
    if (!fitted && family.members.some((m) => m.last)) { fitted = true; fitAll(); }
    const m = family.members.find((x) => x.id === selected);
    if (m) await drawTrail(m);
  } catch (e) {
    $('notice').textContent = e.status === 401
      ? 'Open the personal link you were sent to see the map.'
      : 'Cannot reach the family server. Positions may be out of date.';
  }
}

let watch = null;
let lock = null;
let lastSent = 0;
async function keepAwake() {
  if (watch !== null && document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen').catch(() => null);
}
function stopSharing() {
  navigator.geolocation.clearWatch(watch);
  watch = null;
  lock?.release();
  $('share').textContent = 'Share from this page';
  $('share').setAttribute('aria-pressed', 'false');
}
$('share').onclick = () => {
  if (watch !== null) return stopSharing();
  lastSent = 0;
  watch = navigator.geolocation.watchPosition(async ({ coords, timestamp }) => {
    if (Date.now() - lastSent < 15000) return;
    lastSent = Date.now();
    try {
      await api('/api/location', {
        lat: coords.latitude, lon: coords.longitude, acc: coords.accuracy,
        vel: coords.speed === null ? null : coords.speed * 3.6, tst: Math.floor(timestamp / 1000),
      });
      refresh();
    } catch { lastSent = 0; }
  }, (err) => {
    if (err.code !== err.PERMISSION_DENIED) return;
    stopSharing();
    alert('Location is blocked for this page. Allow it in the browser settings and try again.');
  }, { enableHighAccuracy: true, maximumAge: 10000 });
  $('share').textContent = 'Sharing while this page is open';
  $('share').setAttribute('aria-pressed', 'true');
  keepAwake();
};

$('all').onclick = fitAll;
$('setup').onclick = async () => {
  try {
    const links = await api('/api/setup');
    $('connect').href = links.app;
    $('dialog').showModal();
  } catch { refresh(); }
};
$('close').onclick = () => $('dialog').close();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { refresh(); keepAwake(); }
});

async function signIn() {
  const key = new URLSearchParams(location.hash.slice(1)).get('k');
  if (!key) return;
  try {
    await api('/api/login', { key });
    history.replaceState(null, '', '/');
  } catch { /* refresh() explains what to do */ }
}
signIn().then(refresh);
window.addEventListener('hashchange', () => signIn().then(refresh));
setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 15000);

// Inside the Android app, the app itself shares the location.
if (navigator.userAgent.includes('FamilyMapApp')) $('share').hidden = $('setup').hidden = true;
