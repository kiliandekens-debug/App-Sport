// Weather of the next run (today or tomorrow), at the usual hour, where the person runs: the
// start of the last run with a GPS trace, rounded to about 1 km and kept on this device. Only
// those rounded coordinates go to Open-Meteo (no account, no other data).
import { useEffect, useState } from 'react';
import { Icon } from './components.jsx';
import { loadTrack } from './data.jsx';
import { ymd } from './lib/running.js';
import { usualHour, mainPace, weatherAdvice, hourOf } from './lib/weather.js';

const SPOT = 'app-sport-run-spot';
const r2 = (x) => Math.round(x * 100) / 100;
const cache = new Map();

async function runSpot(logs) {
  try { const s = JSON.parse(localStorage.getItem(SPOT) || 'null'); if (s && Number.isFinite(s.lat) && Number.isFinite(s.lon)) return s; } catch { /* private mode */ }
  const last = [...(logs || [])].filter((l) => l.stats?.gps).sort((a, b) => new Date(b.done_at) - new Date(a.done_at))[0];
  if (!last) return null;
  try {
    const t = await loadTrack(last.id);
    const i = t?.lat ? t.lat.findIndex((v, k) => v != null && t.lon[k] != null) : -1;
    if (i < 0) return null;
    const s = { lat: r2(t.lat[i]), lon: r2(t.lon[i]) };
    try { localStorage.setItem(SPOT, JSON.stringify(s)); } catch { /* private mode */ }
    return s;
  } catch { return null; }
}

async function forecast(spot, day, hour) {
  const key = `${spot.lat},${spot.lon},${day},${hour}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 3600000) return hit.w;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${spot.lat}&longitude=${spot.lon}&hourly=temperature_2m,apparent_temperature,precipitation_probability,wind_speed_10m,wind_gusts_10m&timezone=auto&start_date=${day}&end_date=${day}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const w = hourOf(await res.json(), day, hour);
  cache.set(key, { at: Date.now(), w });
  return w;
}

export function RunWeather({ session, logs }) {
  const [w, setW] = useState(null);
  const today = new Date();
  const tomorrow = ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  const day = session?.ymd;
  const near = !!day && (day === ymd(today) || day === tomorrow);
  const hour = usualHour(logs);
  useEffect(() => {
    if (!near) { setW(null); return undefined; }
    let alive = true;
    (async () => {
      try {
        const spot = await runSpot(logs);
        if (!spot) return;
        const got = await forecast(spot, day, hour);
        if (alive) setW(got);
      } catch { /* offline: no weather */ }
    })();
    return () => { alive = false; };
  }, [near, day, hour]); // eslint-disable-line react-hooks/exhaustive-deps
  const adv = w ? weatherAdvice(w, mainPace(session)) : null;
  if (!adv) return null;
  return (
    <div className="notice" aria-label="Météo de la sortie">
      <Icon name="sun" size={18} />
      <span className="grow stack" style={{ gap: 4 }}>
        <span className="notice-t">Météo vers {hour} h : {adv.summary}</span>
        {adv.tips.map((t) => <span key={t} className="small muted" style={{ lineHeight: 1.45 }}>{t}</span>)}
      </span>
    </div>
  );
}
