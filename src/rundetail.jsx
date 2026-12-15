// The detail of a run, after Strava's activity page: trace, figures, the coach's word, splits per
// km, pace / heart rate / altitude curves, zones and best efforts. Curves come from `track`,
// loaded when the run is opened; the rest from `stats`, loaded with every run.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon, StatGrid } from './components.jsx';
import { fmtKg } from './lib/stats.js';
import { mmss, hms, pacesOf } from './lib/running.js';
import { loadTrack, loadTracks, saveRunDetail } from './data.jsx';
import { isNative, healthTrackFor } from './native.js';
import { useUi } from './ui.jsx';
import { ensureHealthConsent } from './beta.js';
import { storedRestHr } from './lib/cardio.js';
import { EFFORTS, hrCuts, hrZones, hrMaxOf, effortRank, gradeFactor, sameRoute } from './lib/track.js';

const pct = (x) => `${Math.round(x * 100)} %`;

export function useTrack(l) {
  const [state, setState] = useState({ id: null, track: null, loading: false });
  useEffect(() => {
    if (!l?.stats || state.id === l.id) return;
    let live = true;
    setState({ id: l.id, track: null, loading: true });
    loadTrack(l.id).then((track) => live && setState({ id: l.id, track, loading: false })).catch(() => live && setState({ id: l.id, track: null, loading: false }));
    return () => { live = false; };
  }, [l?.id, l?.stats]); // eslint-disable-line react-hooks/exhaustive-deps
  return state.id === l?.id ? state : { track: null, loading: !!l?.stats };
}

// The other runs on the same route (distance within 7 %, then traces compared): loaded once the
// trace of this run is there, at most the 40 latest candidates.
function useSameRoute(l, track, logs) {
  const [res, setRes] = useState({ id: null, list: null });
  useEffect(() => {
    if (!track?.lat || res.id === l.id) return;
    const km = Number(l.distance_km);
    const cands = logs.filter((x) => x.id !== l.id && x.stats?.gps && km > 0 && Math.abs(Number(x.distance_km) - km) / km < 0.07).slice(-40);
    if (!cands.length) { setRes({ id: l.id, list: [] }); return undefined; }
    let live = true;
    loadTracks(cands.map((c) => c.id))
      .then((m) => live && setRes({ id: l.id, list: cands.filter((c) => m.has(c.id) && sameRoute(track, m.get(c.id))) }))
      .catch(() => live && setRes({ id: l.id, list: [] }));
    return () => { live = false; };
  }, [l.id, track]); // eslint-disable-line react-hooks/exhaustive-deps
  return res.id === l.id ? res.list : null;
}

// The GPS trace, drawn to scale, start in green and finish in white.
export function RouteTrace({ track, height = 190 }) {
  if (!track?.lat) return null;
  const pts = track.lat.map((la, i) => [la, track.lon[i]]).filter(([a, b]) => a != null && b != null);
  if (pts.length < 2) return null;
  const k = Math.cos((pts[0][0] * Math.PI) / 180);
  const xs = pts.map(([, lo]) => lo * k), ys = pts.map(([la]) => -la);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const W = 1000, H = (height / 360) * 1000, pad = 60;
  const s = Math.min((W - 2 * pad) / (x1 - x0 || 1), (H - 2 * pad) / (y1 - y0 || 1));
  const ox = (W - (x1 - x0) * s) / 2, oy = (H - (y1 - y0) * s) / 2;
  const P = xs.map((x, i) => [ox + (x - x0) * s, oy + (ys[i] - y0) * s]);
  const d = P.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const [a, b] = [P[0], P[P.length - 1]];
  return (
    <div className="rd-map" style={{ height }} role="img" aria-label="Tracé de la course">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
        <path d={d} className="rd-route-halo" />
        <path d={d} className="rd-route" />
        <circle cx={b[0]} cy={b[1]} r="16" className="rd-end" />
        <circle cx={a[0]} cy={a[1]} r="16" className="rd-start" />
      </svg>
    </div>
  );
}

// An area curve along the run, with an optional altitude backdrop. invert: smaller is higher (pace).
function Curve({ track, values, color, invert = false, fmt, backdrop = true, mean = null, label }) {
  const xs = track.d.some((v) => v > 0) ? track.d : track.t;
  const byKm = xs === track.d;
  const ok = values.map((v, i) => (v == null ? null : [xs[i], v])).filter(Boolean);
  if (ok.length < 5) return null;
  const vals = ok.map(([, v]) => v).sort((a, b) => a - b);
  // Robust range: ignore the 3 % most extreme points (GPS spikes, stops).
  let lo = vals[Math.floor(vals.length * 0.03)], hi = vals[Math.ceil(vals.length * 0.97) - 1];
  const padV = (hi - lo) * 0.15 || 5;
  lo -= padV; hi += padV;
  const X = xs[xs.length - 1] || 1;
  const W = 1000, H = 300;
  const px = (x) => (x / X) * W;
  const py = (v) => { const c = Math.max(lo, Math.min(hi, v)); const f = (c - lo) / (hi - lo); return invert ? f * H : H - f * H; };
  const line = ok.map(([x, v], i) => `${i ? 'L' : 'M'}${px(x).toFixed(1)},${py(v).toFixed(1)}`).join('');
  const area = `${line}L${px(ok[ok.length - 1][0]).toFixed(1)},${H}L${px(ok[0][0]).toFixed(1)},${H}Z`;
  let back = null;
  if (backdrop && track.ele?.some((e) => e != null)) {
    const e = track.ele.map((v, i) => (v == null ? null : [xs[i], v])).filter(Boolean);
    const el = Math.min(...e.map(([, v]) => v)), eh = Math.max(...e.map(([, v]) => v));
    const ey = (v) => H - ((v - el) / (eh - el || 1)) * H * 0.85;
    back = `${e.map(([x, v], i) => `${i ? 'L' : 'M'}${px(x).toFixed(1)},${ey(v).toFixed(1)}`).join('')}L${px(e[e.length - 1][0]).toFixed(1)},${H}L${px(e[0][0]).toFixed(1)},${H}Z`;
  }
  const ticksY = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * (i + 0.5)) / 4);
  const stepX = byKm ? (X > 12000 ? 5000 : X > 6000 ? 2000 : 1000) : (X > 3600 ? 1200 : 600);
  const ticksX = [];
  for (let x = stepX; x < X * 0.98; x += stepX) ticksX.push(x);
  return (
    <div className="rd-chart" role="img" aria-label={label}>
      <div className="rd-y">{ticksY.map((v) => <span key={v} style={{ top: `${(py(v) / H) * 100}%` }}>{fmt(v)}</span>)}</div>
      <div className="rd-plot">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {ticksY.map((v) => <line key={v} x1="0" x2={W} y1={py(v)} y2={py(v)} className="rd-grid" />)}
          {back && <path d={back} className="rd-back" />}
          <path d={area} style={{ fill: color, opacity: 0.28 }} />
          <path d={line} style={{ stroke: color }} className="rd-line" />
          {mean != null && <line x1="0" x2={W} y1={py(mean)} y2={py(mean)} className="rd-mean" />}
        </svg>
        <div className="rd-x">{ticksX.map((x) => <span key={x} style={{ left: `${(x / X) * 100}%` }}>{byKm ? `${Math.round(x / 1000)} km` : `${Math.round(x / 60)} min`}</span>)}</div>
      </div>
    </div>
  );
}

function Rows({ items }) {
  return <div className="rd-rows">{items.filter(Boolean).map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div>;
}

// Time in each zone, as horizontal bars, the hardest zone on top.
function Zones({ shares, names, ranges }) {
  return (
    <div className="rd-zones">
      {shares.map((s, i) => ({ s, i })).reverse().map(({ s, i }) => (
        <div key={i} className="rd-zone">
          <span className="rd-zn">{names[i]}</span>
          <span className="rd-zbar"><i className={`zc${i}`} style={{ width: `${Math.max(2, s * 100)}%` }} /><b>{pct(s)}</b></span>
          <span className="rd-zr">{ranges[i]}</span>
        </div>
      ))}
    </div>
  );
}

// The coach's reading of the run, in two or three plain sentences.
function coachTake(l, st, zones, gap) {
  const out = [];
  if (l.splits?.text) out.push(l.splits.text);
  const full = (st?.km || []).filter((k) => k.m >= 990);
  if (full.length >= 3) {
    const h = Math.floor(full.length / 2);
    const avg = (a) => a.reduce((x, k) => x + k.s, 0) / a.length;
    const diff = Math.round(avg(full.slice(full.length - h)) - avg(full.slice(0, h)));
    const spread = Math.max(...full.map((k) => k.s)) - Math.min(...full.map((k) => k.s));
    if (diff <= -5) out.push(`Deuxième moitié plus rapide de ${-diff} s/km : course bien gérée.`);
    else if (diff >= 8) out.push(`Deuxième moitié plus lente de ${diff} s/km : pars un peu moins vite la prochaine fois.`);
    else out.push(`Allure régulière : ${spread} s d'écart entre ton kilomètre le plus rapide et le plus lent.`);
  }
  if (zones) {
    const top = zones.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0])[0];
    const hard = zones[3] + zones[4];
    out.push(hard > 0.5 ? `${pct(hard)} du temps en zones 4 et 5 : une vraie séance d'intensité, garde le prochain footing facile.` : `${pct(top[0])} du temps en zone ${top[1] + 1}${top[1] <= 1 ? ' : bonne base d\'endurance.' : '.'}`);
  }
  if (st?.gain >= 60) out.push(`Parcours vallonné (${st.gain} m de D+) : l'allure moyenne sous-estime l'effort${gap ? ` (≈ ${mmss(gap)} /km sur le plat)` : ''}.`);
  return out.slice(0, 3);
}

export function RunDetail({ l, data }) {
  const st = l.stats;
  const { track, loading } = useTrack(l);
  const km = Number(l.distance_km);
  const moving = st?.moving_s || l.duration_s;
  const hrMax = Math.max(hrMaxOf(data.allLogs) || 0, st?.hr_max || 0) || null;
  const hrRest = storedRestHr();
  const cuts = hrCuts(hrMax, hrRest);
  const zones = track ? hrZones(track, hrMax, hrRest) : null;
  // Grade-adjusted pace, shown only when the slopes change it by 3 s/km or more.
  const gf = track ? gradeFactor(track) : null;
  const gap = gf && km && Math.abs(moving / km - moving / (km * gf)) >= 3 ? moving / (km * gf) : null;
  const take = coachTake(l, st, zones, gap);
  // Same route: this run and the others, by date; the fastest one by pace.
  const others = useSameRoute(l, track, data.runLogs || []);
  const movingOf = (x) => x.stats?.moving_s || x.duration_s;
  const paceOf = (x) => movingOf(x) / Number(x.distance_km);
  const route = others && others.length ? [...others, l].sort((a, b) => new Date(a.done_at) - new Date(b.done_at)) : [];
  const byPace = [...route].sort((a, b) => paceOf(a) - paceOf(b));
  const routeBest = byPace[0]?.id;
  const routeRank = route.length ? byPace.findIndex((x) => x.id === l.id) + 1 : null;
  const splits = st?.km || [];
  const speeds = splits.map((k) => k.m / k.s);
  const [vMin, vMax] = [Math.min(...speeds), Math.max(...speeds)];
  // Fastest full kilometre; none (-1) when the run is shorter than 1 km.
  const fastest = splits.reduce((a, k, i) => (k.m >= 990 && (a < 0 || k.s < splits[a].s) ? i : a), -1);
  const paces = data.runProfile?.ref_time_s ? pacesOf(data.runProfile) : null;
  // Pace zones from the training paces of the plan: very easy, easy, steady, threshold, fast.
  const paceZones = (() => {
    if (!paces || !track?.pace) return null;
    const cut = [paces.easySlow, paces.easyFast, paces.threshold, paces.interval];
    const secs = [0, 0, 0, 0, 0];
    for (let i = 1; i < track.t.length; i++) {
      const p = track.pace[i];
      if (!p) continue;
      const z = p > cut[0] ? 0 : p > cut[1] ? 1 : p > cut[2] ? 2 : p > cut[3] ? 3 : 4;
      secs[z] += track.t[i] - track.t[i - 1];
    }
    const tot = secs.reduce((a, b) => a + b, 0);
    return tot ? { shares: secs.map((s) => s / tot), ranges: [`> ${mmss(cut[0])}`, `${mmss(cut[1])}–${mmss(cut[0])}`, `${mmss(cut[2])}–${mmss(cut[1])}`, `${mmss(cut[3])}–${mmss(cut[2])}`, `< ${mmss(cut[3])}`] } : null;
  })();
  const efforts = EFFORTS.filter(([m]) => st?.best?.[String(m)]);
  const gainM = l.elevation_m != null ? Math.round(l.elevation_m) : st?.gain ?? null;

  return (
    <>
      {track && <RouteTrace track={track} />}
      <StatGrid cols={3} items={[
        { icon: 'flag', kind: 'run', value: fmtKg(km), unit: 'km', label: 'Distance' },
        { icon: 'run', kind: 'run', value: km ? mmss(moving / km) : '–', unit: '/km', label: 'Allure moy.' },
        { icon: 'clock', value: hms(moving), label: 'Durée' },
        { icon: 'hill', value: gainM ?? '–', unit: gainM != null ? 'm' : '', label: 'Dénivelé +' },
        { icon: 'flame', value: l.calories ?? '–', unit: l.calories ? 'kcal' : '', label: 'Calories' },
        { icon: 'heart', value: l.avg_hr ?? st?.hr_avg ?? '–', unit: (l.avg_hr ?? st?.hr_avg) ? 'bpm' : '', label: 'FC moy.' },
      ]} />

      {take.length > 0 && (
        <div className="notice rd-coach">
          <Icon name="spark" size={18} />
          <span className="stack" style={{ gap: 4 }}>
            <span className="notice-t">Le coach</span>
            {take.map((t) => <span key={t} className="small" style={{ lineHeight: 1.45 }}>{t}</span>)}
          </span>
        </div>
      )}

      {!st && <MissingDetail l={l} data={data} />}

      {splits.length > 0 && (
        <section className="stack" style={{ gap: 10 }}>
          <h2 className="sec-title">Temps au km</h2>
          <div className="rd-splits">
            <div className="rd-sh"><span>Km</span><span>Allure</span><span /><span>Dén.</span><span>FC</span></div>
            {splits.map((k, i) => (
              <div key={i} className={i === fastest ? 'best' : ''}>
                <span>{k.m >= 990 ? i + 1 : fmtKg(Math.round((i + k.m / 1000) * 10) / 10)}</span>
                <span>{mmss(k.s / (k.m / 1000))}</span>
                <span className="rd-bar"><i style={{ width: `${vMax > vMin ? 40 + ((speeds[i] - vMin) / (vMax - vMin)) * 60 : 80}%` }} /></span>
                <span>{k.ele ?? '–'}</span>
                <span>{k.hr ?? '–'}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {loading && <span className="xs muted" style={{ textAlign: 'center' }}>Chargement des courbes…</span>}

      {track?.pace?.some(Boolean) && (
        <section className="stack" style={{ gap: 10 }}>
          <h2 className="sec-title">Allure</h2>
          <Curve track={track} values={track.pace} color="var(--gym)" invert fmt={mmss} mean={km ? moving / km : null} label="Allure le long de la course" />
          <Rows items={[
            ['Allure moyenne', `${mmss(moving / km)} /km`],
            gap ? ['Allure ajustée à la pente', `${mmss(gap)} /km`] : null,
            ['Durée de déplacement', hms(moving)],
            st?.elapsed_s && st.elapsed_s - moving > 20 ? ['Temps écoulé', hms(st.elapsed_s)] : null,
            fastest >= 0 && splits[fastest]?.m >= 990 ? ['Kilomètre le plus rapide', `${mmss(splits[fastest].s)} /km`] : null,
          ]} />
        </section>
      )}

      {paceZones && (
        <section className="stack" style={{ gap: 10 }}>
          <h2 className="sec-title">Zones d'allure</h2>
          <span className="xs muted">D'après les allures de ton plan de course.</span>
          <Zones shares={paceZones.shares} names={['Très facile', 'Facile', 'Tempo', 'Seuil', 'VMA']} ranges={paceZones.ranges} />
        </section>
      )}

      {track?.hr?.some(Boolean) && (
        <section className="stack" style={{ gap: 10 }}>
          <h2 className="sec-title">Fréquence cardiaque</h2>
          <Curve track={track} values={track.hr} color="var(--danger)" fmt={(v) => String(Math.round(v))} label="Fréquence cardiaque le long de la course" />
          <Rows items={[['FC moyenne', `${l.avg_hr ?? st?.hr_avg} bpm`], st?.hr_max ? ['FC maximum', `${st.hr_max} bpm`] : null]} />
        </section>
      )}

      {zones && (
        <section className="stack" style={{ gap: 10 }}>
          <h2 className="sec-title">Zones de fréquence cardiaque</h2>
          <span className="xs muted">{hrRest ? `D'après ta FC max observée (${hrMax} bpm) et ta FC au repos (${hrRest} bpm, Apple Santé).` : `D'après ta FC max observée : ${hrMax} bpm.`}</span>
          <Zones shares={zones} names={['Z1', 'Z2', 'Z3', 'Z4', 'Z5']}
            ranges={[0, 1, 2, 3, 4].map((i) => (i === 0 ? `< ${cuts[0]}` : i === 4 ? `> ${cuts[3] - 1}` : `${cuts[i - 1]}–${cuts[i] - 1}`))} />
        </section>
      )}

      {track?.ele?.some((e) => e != null) && (
        <section className="stack" style={{ gap: 10 }}>
          <h2 className="sec-title">Altitude</h2>
          <Curve track={track} values={track.ele} color="var(--muted)" backdrop={false} fmt={(v) => `${Math.round(v)}`} label="Altitude le long de la course" />
          <Rows items={[st?.gain != null ? ['Dénivelé positif', `${st.gain} m`] : null, st?.ele_max != null ? ['Altitude max', `${st.ele_max} m`] : null]} />
        </section>
      )}

      {route.length > 1 && (
        <section className="stack" style={{ gap: 10 }} aria-label="Ce parcours">
          <h2 className="sec-title">Ce parcours</h2>
          <span className="xs muted">Couru {route.length} fois{routeRank === 1 ? ' : cette sortie est ta plus rapide.' : routeRank ? `, cette sortie est ta ${routeRank}e plus rapide.` : '.'}</span>
          <div className="glist">
            {route.slice(-8).reverse().map((x) => (
              <div key={x.id} className="grow-row">
                <span className={`gi${x.id === routeBest ? ' c-rec' : ''}`}><Icon name={x.id === routeBest ? 'trophy' : 'run'} size={16} /></span>
                <span className="grow stack" style={{ gap: 1 }}>
                  <span className="gl">{x.id === l.id ? 'Cette sortie' : new Date(x.done_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
                  <span className="xs muted">{hms(movingOf(x))} · {mmss(paceOf(x))} /km</span>
                </span>
                {x.id === routeBest && <span className="tag rec">Meilleure</span>}
              </div>
            ))}
          </div>
        </section>
      )}

      {efforts.length > 0 && (
        <section className="stack" style={{ gap: 10 }}>
          <h2 className="sec-title">Meilleurs efforts</h2>
          <div className="glist">
            {efforts.map(([m, name]) => {
              const s = st.best[String(m)];
              const rank = effortRank(data.allLogs, l, m);
              return (
                <div key={m} className="grow-row">
                  <span className={`gi${rank === 1 ? ' c-rec' : ''}`}><Icon name={rank === 1 ? 'trophy' : 'run'} size={16} /></span>
                  <span className="grow stack" style={{ gap: 1 }}>
                    <span className="gl">{name}</span>
                    <span className="xs muted">{hms(s)} · {mmss(s / (m / 1000))} /km</span>
                  </span>
                  {rank && <span className={`tag ${rank === 1 ? 'rec' : 'muted'}`}>{rank === 1 ? 'Record' : `${rank}e temps`}</span>}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}


// A run without its detail. On the iPhone, the trace saved in Apple Health by the watch is read
// back and the run is completed; elsewhere, the way to get it.
function MissingDetail({ l, data }) {
  const ui = useUi();
  const [busy, setBusy] = useState(false);
  const native = isNative();
  const fetchIt = async () => {
    if (!(await ensureHealthConsent(ui))) return;
    setBusy(true);
    try {
      const built = await healthTrackFor(l);
      if (!built) { ui.notify('Pas de tracé trouvé dans Apple Santé pour cette course'); return; }
      await saveRunDetail(l.id, built, l);
      await data.refresh();
      ui.notify('Tracé ajouté');
    } catch (e) { ui.notify(e.message || String(e)); } finally { setBusy(false); }
  };
  if (native) {
    return (
      <button className="notice" style={{ color: 'inherit', textAlign: 'left', border: 'none', font: 'inherit', alignItems: 'center', width: '100%' }} onClick={fetchIt} disabled={busy}>
        <Icon name="watch" size={18} />
        <span className="grow stack" style={{ gap: 2 }}>
          <span className="notice-t">{busy ? 'Lecture du tracé…' : 'Ajouter le tracé de la montre'}</span>
          <span className="xs muted">Tracé, temps au km, fréquence cardiaque et altitude, lus dans Apple Santé où ta montre les a enregistrés.</span>
        </span>
        <Icon name="chevron" size={18} />
      </button>
    );
  }
  return (
    <Link to="/reglages" className="notice" style={{ color: 'inherit', textDecoration: 'none', alignItems: 'center' }}>
      <Icon name="upload" size={18} />
      <span className="grow stack" style={{ gap: 2 }}>
        <span className="notice-t">Tracé, temps au km et fréquence cardiaque</span>
        <span className="xs muted">{l.source === 'watch' ? 'Ouvre cette course dans l\'app iPhone : elle ajoute le tracé enregistré par ta montre.' : 'Importe ton archive Strava ou Apple Santé : cette course sera complétée.'}</span>
      </span>
      <Icon name="chevron" size={18} />
    </Link>
  );
}
