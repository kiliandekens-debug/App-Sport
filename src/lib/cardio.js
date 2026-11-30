// Heart and fitness figures read from Apple Health (VO2 max, resting heart rate, heart rate
// variability, walking heart rate, recovery after one minute): one value per day. Nothing is
// saved: the figures are read on the iPhone each time Progrès is opened.
const DAY = 86400000;
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const within = (pts, from, to = Infinity) => pts.filter((p) => p.t >= from && p.t < to).map((p) => p.v);
// 5.67 h → « 5 h 40 ».
const hm = (h) => { const m = Math.round(h * 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };

// What each figure means, which way is better, and how it is shown.
export const CARDIO = [
  { key: 'vo2max', label: 'VO2 max', unit: 'ml/kg/min', digits: 1, better: 1, recent: 30, help: 'Estimée par l\'Apple Watch pendant tes marches et courses en extérieur.' },
  { key: 'resting', label: 'FC au repos', unit: 'bpm', digits: 0, better: -1, recent: 7, help: 'Plus basse quand le cœur est entraîné. Une hausse de 5 bpm ou plus signale souvent fatigue, maladie ou manque de sommeil.' },
  { key: 'hrv', label: 'Variabilité cardiaque', unit: 'ms', digits: 0, better: 1, recent: 7, help: 'À comparer seulement à ta propre normale : plus haute quand tu récupères bien.' },
  { key: 'walking', label: 'FC moyenne en marche', unit: 'bpm', digits: 0, better: -1, recent: 14, help: 'Baisse quand la forme progresse.' },
  { key: 'sleep', label: 'Sommeil', unit: 'par nuit', digits: 1, better: 1, recent: 7, help: 'Temps endormi chaque nuit, enregistré par la montre ou l\'iPhone. Plusieurs nuits courtes d\'affilée freinent la récupération.' },
  { key: 'recovery', label: 'Récupération à 1 min', unit: 'bpm', digits: 0, better: 1, recent: 30, help: 'De combien ta FC descend une minute après un effort enregistré par la montre. Plus c\'est haut, mieux c\'est.' },
];

// For each figure: the recent value (mean of the last `recent` days), the change since the
// first 3 weeks of the history (1 to 4 months, `months`), and the weekly means for a small chart.
export function cardioSummary(raw, now = Date.now()) {
  const out = [];
  for (const k of CARDIO) {
    const pts = (raw?.[k.key] || []).filter((p) => Number.isFinite(p.v) && Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
    if (!pts.length) continue;
    const recent = mean(within(pts, now - k.recent * DAY)) ?? null;
    const last = pts[pts.length - 1];
    const value = recent ?? last.v;
    const first = pts[0].t;
    const start = now - first > 60 * DAY ? mean(within(pts, first, first + 21 * DAY)) : null;
    const weeks = [];
    for (let t = now - 13 * 7 * DAY; t < now; t += 7 * DAY) { const m = mean(within(pts, t, t + 7 * DAY)); if (m != null) weeks.push(m); }
    // Months between the middle of the first 3 weeks and the middle of the recent window.
    const months = start != null ? Math.max(1, Math.round((now - (k.recent * DAY) / 2 - (first + 10.5 * DAY)) / (30.4 * DAY))) : null;
    out.push({ ...k, value, stale: now - last.t > 21 * DAY, lastAt: last.t, change: start != null ? value - start : null, months, weeks });
  }
  return out;
}

// Readiness of the day from resting heart rate, variability and sleep against the person's own
// normal (the 60 days before the last 3): a warning only when the signal is clear.
export function readiness(raw, now = Date.now()) {
  const rest = (raw?.resting || []).filter((p) => Number.isFinite(p.v));
  const hrv = (raw?.hrv || []).filter((p) => Number.isFinite(p.v));
  const base = (pts) => within(pts, now - 63 * DAY, now - 3 * DAY);
  const r3 = mean(within(rest, now - 3 * DAY)), rb = base(rest);
  const h3 = mean(within(hrv, now - 3 * DAY)), hb = base(hrv);
  const reasons = [];
  if (r3 != null && rb.length >= 14 && r3 - mean(rb) >= 5) reasons.push(`FC au repos à ${Math.round(r3)} bpm, ${Math.round(r3 - mean(rb))} de plus que ta normale`);
  if (h3 != null && hb.length >= 14 && h3 < mean(hb) * 0.85) reasons.push(`variabilité cardiaque ${Math.round((1 - h3 / mean(hb)) * 100)} % sous ta normale`);
  // Short nights: the last 3 under 6 h on average, and 1 h under the usual when known.
  const sleep = (raw?.sleep || []).filter((p) => Number.isFinite(p.v) && p.v > 0);
  const s3 = within(sleep, now - 3 * DAY), sb = base(sleep);
  const sMean = mean(s3);
  if (s3.length >= 2 && sMean < 6 && (sb.length < 14 || sMean <= mean(sb) - 1)) reasons.push(`nuits courtes (${hm(sMean)} en moyenne sur les ${s3.length} dernières)`);
  if (!reasons.length) return null;
  return { text: `Ces derniers jours : ${reasons.join(', ')}. Ton corps récupère moins bien que d'habitude : garde la séance du jour facile, ou décale la séance dure d'un jour.` };
}

// Resting heart rate kept on this device after each Apple Health reading (never sent to the
// servers): heart rate zones on the reserve, on the run detail and on the watch.
const REST = 'app-sport-hr-rest';
export function keepRestHr(raw, now = Date.now()) {
  const r = cardioSummary(raw, now).find((x) => x.key === 'resting');
  if (!r || r.stale) return;
  try { localStorage.setItem(REST, JSON.stringify({ v: Math.round(r.value), t: now })); } catch { /* private mode */ }
}
export function storedRestHr(now = Date.now()) {
  try {
    const x = JSON.parse(localStorage.getItem(REST) || 'null');
    return x && x.v > 30 && x.v < 110 && now - x.t < 60 * DAY ? x.v : null;
  } catch { return null; }
}

// The watch's VO2 max climbs clearly while the coach's running level (VDOT) has not moved for
// 6 weeks and no recent run shows a better level: the paces may be too slow. Suggest a test.
export function vo2Nudge(raw, profile, better, now = Date.now()) {
  if (!raw || !profile || better) return null;
  const vo2 = cardioSummary(raw, now).find((x) => x.key === 'vo2max');
  if (!vo2 || vo2.stale || vo2.change == null || vo2.change < 1.5) return null;
  const since = new Date(profile.updated_at || profile.started_on || 0).getTime();
  if (!since || now - since < 42 * DAY) return null;
  const gain = (Math.round(vo2.change * 10) / 10).toFixed(1).replace('.', ',');
  const d = new Date(since);
  const day = `${d.getDate() === 1 ? '1er' : d.getDate()} ${d.toLocaleDateString('fr-FR', { month: 'long' })}`;
  return { gain, months: vo2.months, since: day, text: `Ta VO2 max a gagné ${gain} en ${vo2.months} mois, mais ton niveau de course n'a pas changé depuis le ${day}. Tes allures sont peut-être trop lentes : cours un 5 km à fond (ou une course de préparation) et le coach les mettra à jour.` };
}
