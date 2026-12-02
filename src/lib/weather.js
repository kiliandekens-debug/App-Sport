// Weather of a run (Open-Meteo forecast, free, no account): the hour the person usually runs,
// and what it changes: heat slows the paces, strong wind and cold change how to run.
// Pure helpers here; the fetch is in src/weather.jsx.

// Usual start hour of the runs (median of the last 10), 18 h when unknown.
export function usualHour(logs) {
  const hours = (logs || [])
    .filter((l) => l.done_at && l.duration_s > 0)
    .slice(-10)
    .map((l) => { const d = new Date(new Date(l.done_at).getTime() - l.duration_s * 1000); return d.getHours() + d.getMinutes() / 60; })
    .sort((a, b) => a - b);
  if (!hours.length) return 18;
  // 23:30 or later rounds to 23 h, not 24 h (no such hour in the forecast).
  return Math.min(23, Math.round(hours[Math.floor(hours.length / 2)]));
}

// The main target pace of a session (s/km): its main block, or the work part of its reps.
export function mainPace(session) {
  const parts = (session?.blocks || []).flatMap((b) => (b.type === 'rep' ? [b.work] : [b]));
  const work = parts.find((b) => b.pace && !['warm', 'cool', 'rest', 'hill', 'stride'].includes(b.type));
  return work?.pace || null;
}

// What to do with this weather. w = { temp, feels, wind, gust, rain } (°C, km/h, %).
// Heat: about 0.4 % slower per °C felt above 18 °C (capped at 8 %), the usual rule of thumb
// (1.5 to 3 % per 5 °C) for a runner not used to the heat.
export function weatherAdvice(w, pace = null) {
  if (!w || !Number.isFinite(w.temp)) return null;
  const feels = Number.isFinite(w.feels) ? w.feels : w.temp;
  const tips = [];
  let slow = 0;
  if (feels >= 20) {
    const pct = Math.min(8, (feels - 18) * 0.4);
    slow = pace ? Math.max(3, Math.round((pace * pct) / 100)) : 0;
    tips.push(`Chaleur : ${slow ? `vise des allures environ ${slow} s/km plus lentes, ` : ''}bois avant de partir et cours à l'effort plutôt qu'au chrono.`);
  } else if (feels <= 0) {
    tips.push('Froid : échauffe-toi plus longtemps, couvre mains et oreilles, attention au verglas.');
  }
  if ((w.wind || 0) >= 30 || (w.gust || 0) >= 50) tips.push('Vent fort : face au vent, garde l\'effort et laisse filer l\'allure ; elle remontera dos au vent.');
  if ((w.rain || 0) >= 60) tips.push('Pluie probable : prends une couche qui coupe l\'eau, les allures ne changent pas.');
  const bits = [`${Math.round(w.temp)} °C`];
  if (Math.abs(feels - w.temp) >= 3) bits.push(`ressenti ${Math.round(feels)} °C`);
  if (Number.isFinite(w.wind)) bits.push(`vent ${Math.round(w.wind)} km/h`);
  if (Number.isFinite(w.rain)) bits.push(`pluie ${Math.round(w.rain)} %`);
  return { summary: bits.join(', '), tips, slow };
}

// Open-Meteo answer → the hour asked.
export function hourOf(json, ymd, hour) {
  const h = json?.hourly;
  if (!h?.time) return null;
  const i = h.time.indexOf(`${ymd}T${String(hour).padStart(2, '0')}:00`);
  if (i < 0) return null;
  return { temp: h.temperature_2m?.[i], feels: h.apparent_temperature?.[i], wind: h.wind_speed_10m?.[i], gust: h.wind_gusts_10m?.[i], rain: h.precipitation_probability?.[i] };
}
