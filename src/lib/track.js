// The detail of a run, Strava style: GPS trace, pace, heart rate and altitude along the way.
// Sources: the files of the Strava archive (.gpx, .tcx, .fit, gzipped or not) and Apple Health
// (route + heart rate samples). Points: { t (ms), lat, lon, ele, hr, dist (m, when the file has it) }.
//
// Stored on the run in two parts: `stats` (small, loaded with every run: splits per km, best
// efforts, D+, max heart rate) and `track` (the curves, loaded only when the run is opened).

const R = 6371008.8;
const rad = (x) => (x * Math.PI) / 180;
export function haversine(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };

// --- GPX and TCX (XML) ---
const firstText = (el, name) => { const n = el.getElementsByTagNameNS('*', name)[0]; return n ? n.textContent.trim() : null; };
export function parseGpx(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const out = [];
  for (const p of doc.getElementsByTagNameNS('*', 'trkpt')) {
    const t = Date.parse(firstText(p, 'time') || '');
    if (!Number.isFinite(t)) continue;
    out.push({ t, lat: num(p.getAttribute('lat')), lon: num(p.getAttribute('lon')), ele: num(firstText(p, 'ele')), hr: num(firstText(p, 'hr')) });
  }
  return out;
}
export function parseTcx(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const out = [];
  for (const p of doc.getElementsByTagNameNS('*', 'Trackpoint')) {
    const t = Date.parse(firstText(p, 'Time') || '');
    if (!Number.isFinite(t)) continue;
    const hrEl = p.getElementsByTagNameNS('*', 'HeartRateBpm')[0];
    out.push({ t, lat: num(firstText(p, 'LatitudeDegrees')), lon: num(firstText(p, 'LongitudeDegrees')), ele: num(firstText(p, 'AltitudeMeters')), hr: hrEl ? num(firstText(hrEl, 'Value')) : null, dist: num(firstText(p, 'DistanceMeters')) });
  }
  return out;
}

// --- FIT (binary): only the "record" messages (global 20) are read. ---
const FIT_EPOCH = 631065600; // 1989-12-31T00:00:00Z
const SIZES = { 0x00: 1, 0x01: 1, 0x02: 1, 0x0A: 1, 0x0D: 1, 0x83: 2, 0x84: 2, 0x8B: 2, 0x85: 4, 0x86: 4, 0x8C: 4, 0x88: 4, 0x89: 8, 0x8E: 8, 0x8F: 8, 0x90: 8 };
function readVal(dv, o, type, little) {
  switch (type) {
    case 0x00: case 0x02: case 0x0A: case 0x0D: { const v = dv.getUint8(o); return v === 0xFF || (type === 0x0A && v === 0) ? null : v; }
    case 0x01: { const v = dv.getInt8(o); return v === 0x7F ? null : v; }
    case 0x83: { const v = dv.getInt16(o, little); return v === 0x7FFF ? null : v; }
    case 0x84: case 0x8B: { const v = dv.getUint16(o, little); return v === 0xFFFF || (type === 0x8B && v === 0) ? null : v; }
    case 0x85: { const v = dv.getInt32(o, little); return v === 0x7FFFFFFF ? null : v; }
    case 0x86: case 0x8C: { const v = dv.getUint32(o, little); return v === 0xFFFFFFFF || (type === 0x8C && v === 0) ? null : v; }
    case 0x88: { const v = dv.getFloat32(o, little); return Number.isFinite(v) ? v : null; }
    case 0x89: { const v = dv.getFloat64(o, little); return Number.isFinite(v) ? v : null; }
    default: return null;
  }
}
export function parseFit(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const hs = dv.getUint8(0);
  if (String.fromCharCode(u8[8], u8[9], u8[10], u8[11]) !== '.FIT') throw new Error('Fichier FIT illisible.');
  const end = Math.min(u8.byteLength, hs + dv.getUint32(4, true));
  const defs = {};
  const out = [];
  let o = hs, lastTs = 0;
  const semi = (v) => (v == null ? null : (v * 180) / 2147483648);
  while (o < end) {
    const h = dv.getUint8(o++);
    let local, compressedTs = null;
    if (h & 0x80) {
      local = (h >> 5) & 3;
      const off = h & 0x1F;
      compressedTs = (lastTs & ~0x1F) + off + (off < (lastTs & 0x1F) ? 0x20 : 0);
    } else {
      local = h & 0x0F;
      if (h & 0x40) {
        const little = dv.getUint8(o + 1) === 0;
        const global = dv.getUint16(o + 2, little);
        const n = dv.getUint8(o + 4);
        o += 5;
        const fields = [];
        for (let i = 0; i < n; i++, o += 3) fields.push({ num: dv.getUint8(o), size: dv.getUint8(o + 1), type: dv.getUint8(o + 2) });
        let dev = 0;
        if (h & 0x20) { const nd = dv.getUint8(o++); for (let i = 0; i < nd; i++, o += 3) dev += dv.getUint8(o + 1); }
        defs[local] = { little, global, fields, dev };
        continue;
      }
    }
    const def = defs[local];
    if (!def) throw new Error('Fichier FIT illisible.');
    const rec = def.global === 20 ? {} : null;
    for (const f of def.fields) {
      if (rec && SIZES[f.type] === f.size) rec[f.num] = readVal(dv, o, f.type, def.little);
      if (f.num === 253 && f.size === 4) { const ts = dv.getUint32(o, def.little); if (ts !== 0xFFFFFFFF) lastTs = ts; }
      o += f.size;
    }
    o += def.dev;
    if (compressedTs != null) lastTs = compressedTs;
    if (!rec) continue;
    const ts = rec[253] ?? compressedTs;
    if (ts == null) continue;
    const alt = rec[78] != null ? rec[78] / 5 - 500 : rec[2] != null ? rec[2] / 5 - 500 : null;
    out.push({ t: (ts + FIT_EPOCH) * 1000, lat: semi(rec[0]), lon: semi(rec[1]), ele: alt, hr: rec[3] ?? null, dist: rec[5] != null ? rec[5] / 100 : null });
  }
  return out;
}

// A file of the Strava archive, by its name: .gpx, .tcx, .fit, possibly .gz.
export async function pointsFromFile(name, bytes) {
  let b = bytes;
  let n = name.toLowerCase();
  if (n.endsWith('.gz')) {
    const { gunzipSync } = await import('fflate');
    b = gunzipSync(b);
    n = n.slice(0, -3);
  }
  if (n.endsWith('.fit')) return parseFit(b);
  const text = new TextDecoder().decode(b).trim();
  if (n.endsWith('.gpx')) return parseGpx(text);
  if (n.endsWith('.tcx')) return parseTcx(text);
  return [];
}

// Apple Health: route samples and heart rate samples, merged on time.
export function pointsFromHealth(route = [], heart = []) {
  const hr = heart.map((h) => ({ t: Date.parse(h.timestamp), bpm: h.bpm })).filter((h) => Number.isFinite(h.t)).sort((a, b) => a.t - b.t);
  const near = (t) => {
    if (!hr.length) return null;
    let lo = 0, hi = hr.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (hr[m].t < t) lo = m + 1; else hi = m; }
    const c = [hr[lo], hr[lo - 1]].filter(Boolean).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    return Math.abs(c.t - t) < 30000 ? c.bpm : null;
  };
  if (route.length) return route.map((p) => { const t = Date.parse(p.timestamp); return { t, lat: p.lat, lon: p.lng, ele: p.alt ?? null, hr: near(t) }; }).filter((p) => Number.isFinite(p.t));
  return hr.map((h) => ({ t: h.t, lat: null, lon: null, ele: null, hr: h.bpm }));
}

// --- From points to what the app stores. ---
export const EFFORTS = [[400, '400 m'], [1000, '1 km'], [1609.34, '1 mile'], [5000, '5 km'], [10000, '10 km'], [21097.5, 'Semi'], [42195, 'Marathon']];

export function buildTrack(raw, { distanceKm = null } = {}) {
  const pts = raw.filter((p) => Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
  if (pts.length < 10) return null;
  const gps = pts.filter((p) => p.lat != null && p.lon != null).length > pts.length * 0.5;
  const fileDist = pts.filter((p) => p.dist != null).length > pts.length * 0.5;
  // Cumulative distance: the file's own when it has one, otherwise from GPS.
  let d = 0;
  const P = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (fileDist) { if (p.dist != null) d = Math.max(d, p.dist); }
    else if (gps && i > 0) {
      const q = P[P.length - 1];
      if (p.lat != null && q.lat != null) {
        const step = haversine(q, p);
        const dt = (p.t - q.t) / 1000;
        if (dt > 0 && step / dt < 12) d += step; // > 12 m/s: GPS jump
      }
    }
    P.push({ ...p, lat: p.lat ?? P[P.length - 1]?.lat ?? null, lon: p.lon ?? P[P.length - 1]?.lon ?? null, d });
  }
  // Scale to the run's official distance when they disagree a little (GPS drift).
  if (distanceKm && d > 0 && Math.abs(distanceKm * 1000 - d) / d < 0.08) { const k = (distanceKm * 1000) / d; for (const p of P) p.d *= k; d *= k; }
  const t0 = P[0].t;
  const elapsed = (P[P.length - 1].t - t0) / 1000;
  // Moving time: steps slower than 0.6 m/s or longer than 30 s without moving are pauses.
  let moving = 0;
  for (let i = 1; i < P.length; i++) {
    const dt = (P[i].t - P[i - 1].t) / 1000;
    const dd = P[i].d - P[i - 1].d;
    if (dt > 0 && (d === 0 || dd / dt >= 0.6)) moving += Math.min(dt, 30);
  }
  // Smoothed altitude, then gain with a 2 m dead band (close to Strava's figure).
  const eleRaw = P.map((p) => p.ele);
  const hasEle = eleRaw.filter((e) => e != null).length > P.length * 0.5;
  const ele = hasEle ? P.map((_, i) => { const w = eleRaw.slice(Math.max(0, i - 3), i + 4).filter((e) => e != null); return w.length ? w.reduce((a, b) => a + b, 0) / w.length : null; }) : P.map(() => null);
  let gain = 0, ref = ele.find((e) => e != null);
  for (const e of ele) { if (e == null) continue; if (e > ref + 2) { gain += e - ref; ref = e; } else if (e < ref - 2) ref = e; }
  const hrs = P.map((p) => p.hr).filter((h) => h != null && h > 40 && h < 230);
  // Time at a given distance (linear between points).
  const timeAt = (m) => {
    let lo = 0, hi = P.length - 1;
    if (m > P[hi].d) return null;
    while (lo < hi) { const k = (lo + hi) >> 1; if (P[k].d < m) lo = k + 1; else hi = k; }
    const b = P[lo], a = P[Math.max(0, lo - 1)];
    const f = b.d === a.d ? 0 : (m - a.d) / (b.d - a.d);
    return (a.t + f * (b.t - a.t) - t0) / 1000;
  };
  const eleAt = (m) => { let k = P.findIndex((p) => p.d >= m); if (k < 0) k = P.length - 1; return ele[k]; };
  // Splits per km (the last one, partial, when at least 100 m).
  const km = [];
  if (d > 0) {
    const n = Math.floor(d / 1000);
    for (let i = 0; i < n + 1; i++) {
      const a = i * 1000, b = Math.min(d, (i + 1) * 1000);
      if (b - a < 100) break;
      const ta = timeAt(a) ?? 0, tb = timeAt(b) ?? elapsed;
      const seg = P.filter((p) => p.d >= a && p.d <= b && p.hr);
      km.push({ m: Math.round(b - a), s: Math.round(tb - ta), ele: hasEle ? Math.round((eleAt(b) ?? 0) - (eleAt(a) ?? 0)) : null, hr: seg.length ? Math.round(seg.reduce((x, p) => x + p.hr, 0) / seg.length) : null });
    }
  }
  // Best efforts: the fastest stretch of each distance (two pointers on distance).
  const best = {};
  for (const [m] of EFFORTS) {
    if (d < m) continue;
    let j = 0, bestS = Infinity;
    for (let i = 0; i < P.length; i++) {
      while (j < P.length && P[j].d - P[i].d < m) j++;
      if (j >= P.length) break;
      const s = (P[j].t - P[i].t) / 1000;
      if (s < bestS) bestS = s;
    }
    if (Number.isFinite(bestS)) best[String(m)] = Math.round(bestS);
  }
  // Curves, resampled to at most 300 points (by distance when there is one, by time otherwise).
  const N = 300;
  const keys = [];
  const total = d > 0 ? d : elapsed;
  for (let i = 0, k = 0; i < N; i++) {
    const x = (total * i) / (N - 1);
    while (k < P.length - 1 && (d > 0 ? P[k].d : (P[k].t - t0) / 1000) < x) k++;
    if (keys[keys.length - 1] !== k) keys.push(k);
  }
  // Pace (s/km) smoothed over about 200 m, for the curve.
  const paceAt = (k) => {
    if (d === 0) return null;
    const a = P.findIndex((p) => p.d >= P[k].d - 100), b = P.findLastIndex((p) => p.d <= P[k].d + 100);
    const dd = P[b].d - P[a].d, dt = (P[b].t - P[a].t) / 1000;
    return dd > 30 ? Math.round((dt / dd) * 1000) : null;
  };
  const r5 = (x) => (x == null ? null : Math.round(x * 1e5) / 1e5);
  const track = {
    v: 1,
    t: keys.map((k) => Math.round((P[k].t - t0) / 1000)),
    d: keys.map((k) => Math.round(P[k].d)),
    pace: keys.map(paceAt),
    hr: keys.map((k) => P[k].hr ?? null),
    ele: keys.map((k) => (ele[k] == null ? null : Math.round(ele[k] * 10) / 10)),
    lat: gps ? keys.map((k) => r5(P[k].lat)) : null,
    lon: gps ? keys.map((k) => r5(P[k].lon)) : null,
  };
  const hrSeries = P.filter((p) => p.hr);
  const stats = {
    v: 1,
    moving_s: Math.round(moving),
    elapsed_s: Math.round(elapsed),
    km,
    best,
    gain: hasEle ? Math.round(gain) : null,
    ele_max: hasEle ? Math.round(Math.max(...ele.filter((e) => e != null))) : null,
    hr_max: hrs.length ? Math.max(...hrs) : null,
    hr_avg: hrSeries.length ? Math.round(hrSeries.reduce((a, p) => a + p.hr, 0) / hrSeries.length) : null,
    gps,
  };
  return { track, stats, distance_km: d > 0 ? Math.round(d / 10) / 100 : null };
}

// Heart rate zones (5 zones, cuts at 60 / 70 / 80 / 90 %). With a resting heart rate the cuts
// are taken on the heart rate reserve (Karvonen: rest + share × (max − rest)), which places a
// footing lower than the max alone; else on the max heart rate.
export const HR_ZONES = [[0, 0.6], [0.6, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 2]];
export function hrCuts(hrMax, hrRest = null) {
  if (!hrMax) return null;
  const r = hrRest > 0 && hrRest < hrMax - 20 ? hrRest : 0;
  return [0.6, 0.7, 0.8, 0.9].map((f) => Math.round(r + f * (hrMax - r)));
}
export const zoneOf = (h, cuts) => { const i = cuts.findIndex((c) => h < c); return i < 0 ? 4 : i; };
export function hrZones(track, hrMax, hrRest = null) {
  const cuts = hrCuts(hrMax, hrRest);
  if (!track?.hr || !cuts) return null;
  const secs = [0, 0, 0, 0, 0];
  for (let i = 1; i < track.t.length; i++) {
    const h = track.hr[i];
    if (!h) continue;
    secs[zoneOf(h, cuts)] += track.t[i] - track.t[i - 1];
  }
  const tot = secs.reduce((a, b) => a + b, 0);
  return tot ? secs.map((s) => s / tot) : null;
}

// The highest heart rate seen on all runs (a better reference than 220 − age).
export const hrMaxOf = (logs) => Math.max(0, ...logs.map((l) => l.stats?.hr_max || 0)) || null;

// Personal ranking of an effort among all runs: 1 = record, 2, 3, or null.
export function effortRank(logs, log, m) {
  const mine = log.stats?.best?.[String(m)];
  if (!mine) return null;
  const all = logs.map((l) => l.stats?.best?.[String(m)]).filter(Boolean).sort((a, b) => a - b);
  const r = all.indexOf(mine) + 1;
  return r >= 1 && r <= 3 ? r : null;
}


// Grade-adjusted pace: how much longer the run "costs" than the same distance on the flat.
// Energy cost of running on a slope (Minetti et al. 2002, J/kg/m) relative to the flat (3.6),
// measured on stretches of about 100 m of the saved curves; slopes clamped to −15 %…+25 % (GPS
// altitude noise, and steep descents are not run at their theoretical cost). Returns the ratio
// equivalent flat distance / distance, or null without altitude.
const minetti = (i) => 155.4 * i ** 5 - 30.4 * i ** 4 - 43.3 * i ** 3 + 46.3 * i ** 2 + 19.5 * i + 3.6;
export function gradeFactor(track) {
  if (!track?.d?.length || !track.ele?.some((e) => e != null)) return null;
  let a = track.d.findIndex((_, k) => track.ele[k] != null);
  let dist = 0, flat = 0;
  for (let k = a + 1; k < track.d.length; k++) {
    if (track.ele[k] == null) continue;
    const dd = track.d[k] - track.d[a];
    if (dd < 100 && k < track.d.length - 1) continue;
    if (dd > 0) {
      const i = Math.max(-0.15, Math.min(0.25, (track.ele[k] - track.ele[a]) / dd));
      dist += dd; flat += dd * (minetti(i) / 3.6);
    }
    a = k;
  }
  return dist > 500 ? flat / dist : null;
}

// Same route: two traces whose 24 points taken at the same share of the distance stay within
// 120 m of each other on average (and never more than 400 m apart), in the same direction.
// Small detours and GPS noise pass; a loop run the other way round or another route does not.
function samples(track, n = 24) {
  const D = track.d[track.d.length - 1];
  const out = [];
  for (let i = 0, k = 0; i < n; i++) {
    const x = (D * i) / (n - 1);
    while (k < track.d.length - 1 && track.d[k] < x) k++;
    if (track.lat[k] == null || track.lon[k] == null) return null;
    out.push({ lat: track.lat[k], lon: track.lon[k] });
  }
  return out;
}
export function sameRoute(a, b) {
  if (!a?.lat || !b?.lat || !a.d?.length || !b.d?.length) return false;
  const da = a.d[a.d.length - 1], db = b.d[b.d.length - 1];
  if (!(da > 500 && db > 500) || Math.abs(da - db) / da > 0.07) return false;
  const sa = samples(a), sb = samples(b);
  if (!sa || !sb) return false;
  const gaps = sa.map((p, i) => haversine(p, sb[i]));
  return Math.max(...gaps) < 400 && gaps.reduce((x, y) => x + y, 0) / gaps.length < 120;
}
