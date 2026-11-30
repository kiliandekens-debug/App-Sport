// « Cœur et forme »: VO2 max and heart figures from Apple Health (iPhone app only), read on
// the phone at each opening, never sent to the servers. See lib/cardio.js.
import { useEffect, useState } from 'react';
import { Icon } from './components.jsx';
import { cardioHealth, isNative } from './native.js';
import { Link } from 'react-router-dom';
import { CARDIO, cardioSummary, readiness, keepRestHr, vo2Nudge } from './lib/cardio.js';

const LINKED = 'app-sport-cardio';
const linked = () => { try { return localStorage.getItem(LINKED) === '1'; } catch { return false; } };
const setLinked = () => { try { localStorage.setItem(LINKED, '1'); } catch { /* private mode */ } };
export const cardioPossible = () => isNative() || (typeof window !== 'undefined' && !!window.__KS_CARDIO__);

// The figures, read once linked (auto) or when asked (read()).
export function useCardio() {
  const [state, setState] = useState({ raw: null, loading: false, tried: false });
  const read = async () => {
    setState((s) => ({ ...s, loading: true }));
    const raw = await cardioHealth(120);
    if (raw) { setLinked(); keepRestHr(raw); }
    setState({ raw, loading: false, tried: true });
  };
  useEffect(() => { if (cardioPossible() && linked()) read(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, read };
}

const fmt = (v, digits) => (digits ? (Math.round(v * 10) / 10).toFixed(1).replace('.', ',') : String(Math.round(v)));

function Spark({ values, color }) {
  if (values.length < 2) return null;
  const W = 72, H = 24;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${((i * W) / (values.length - 1)).toFixed(1)},${(H - 2 - ((v - min) / span) * (H - 4)).toFixed(1)}`).join('');
  return <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true"><path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export function CardioCard({ vdot, profile = null, better = null }) {
  const { raw, loading, tried, read } = useCardio();
  if (!cardioPossible()) return null;
  const list = raw ? cardioSummary(raw) : [];
  const ready = raw ? readiness(raw) : null;
  const vo2 = list.find((x) => x.key === 'vo2max');
  const nudge = raw ? vo2Nudge(raw, profile, better) : null;
  return (
    <div className="section" aria-label="Cœur et forme">
      <h2 className="sec-title">Cœur et forme</h2>
      {!raw && (
        <div className="card stack" style={{ gap: 8 }}>
          <span className="small" style={{ lineHeight: 1.45 }}>Ta VO2 max, ta fréquence cardiaque au repos et ta variabilité cardiaque, mesurées par l'Apple Watch. Lues sur ton iPhone, jamais envoyées sur nos serveurs.</span>
          {tried && <span className="xs muted">Rien trouvé dans Apple Santé. Vérifie l'accès de Kadence dans Santé › Partage › Apps.</span>}
          <button className="btn primary" disabled={loading} onClick={read}><Icon name="heart" size={16} />{loading ? 'Lecture…' : 'Lire Apple Santé'}</button>
        </div>
      )}
      {raw && !list.length && <div className="card"><span className="small muted">Aucune valeur dans Apple Santé pour l'instant. La VO2 max apparaît après quelques marches ou courses en extérieur avec la montre.</span></div>}
      {ready && (
        <div className="notice"><Icon name="heart" size={18} /><span className="small" style={{ lineHeight: 1.45 }}>{ready.text}</span></div>
      )}
      {!!list.length && (
        <div className="list">
          {list.map((x) => {
            const ch = x.change != null && Math.abs(x.change) >= (x.digits ? 0.5 : 2) ? x.change : null;
            const good = ch != null && Math.sign(ch) === x.better;
            return (
              <div key={x.key} style={{ alignItems: 'center' }}>
                <span className="grow stack" style={{ gap: 2, minWidth: 0 }}>
                  <span style={{ fontSize: 15 }}>{x.label}</span>
                  <span className="xs muted">{ch != null ? <span style={{ color: good ? 'var(--ok)' : 'var(--danger)', fontWeight: 650 }}>{ch > 0 ? '+' : '−'}{fmt(Math.abs(ch), x.digits)} en {x.months} mois</span> : x.change == null ? 'Pas encore 2 mois de mesures' : 'Stable'}{x.stale ? ' · ancienne mesure' : ''}</span>
                </span>
                <Spark values={x.weeks} color={good || ch == null ? 'var(--accent)' : 'var(--danger)'} />
                <span className="stack" style={{ gap: 0, alignItems: 'flex-end', minWidth: 64 }}>
                  <span className="display" style={{ fontWeight: 650 }}>{x.key === 'sleep' ? `${Math.floor(Math.round(x.value * 60) / 60)} h ${String(Math.round(x.value * 60) % 60).padStart(2, '0')}` : fmt(x.value, x.digits)}</span>
                  <span className="xs muted">{x.unit}</span>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {vo2 && vdot ? (
        <span className="xs muted" style={{ lineHeight: 1.45 }}>
          Ton niveau de course calculé par le coach (VDOT) : {fmt(vdot, 1)}. La VO2 max de la montre ({fmt(vo2.value, 1)}) mesure la même capacité par un autre chemin : les deux bougent ensemble, l'écart entre elles est normal.
        </span>
      ) : null}
      {nudge && (
        <div className="notice" aria-label="VO2 max en hausse">
          <Icon name="trophy" size={18} />
          <span className="grow stack" style={{ gap: 4 }}>
            <span className="notice-t">Ta forme a progressé</span>
            <span className="small muted" style={{ lineHeight: 1.45 }}>{nudge.text}</span>
            <Link className="small" to="/course" style={{ fontWeight: 650 }}>Voir mon plan</Link>
          </span>
        </div>
      )}
      {!!list.length && <details className="disclose"><summary>Ce que veulent dire ces valeurs</summary><div className="stack" style={{ gap: 6, paddingTop: 8 }}>{CARDIO.filter((k) => list.some((x) => x.key === k.key)).map((k) => <span key={k.key} className="xs muted" style={{ lineHeight: 1.45 }}><b>{k.label}</b> : {k.help}</span>)}</div></details>}
    </div>
  );
}
