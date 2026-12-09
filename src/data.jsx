import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase, fetchAll } from './supabase.js';
import { analyse } from './lib/stats.js';
import { isNative, healthRuns, healthLinked, runIntervals } from './native.js';
import { buildPlan, runVerdict, ymd } from './lib/running.js';
import { loadAccess, redeemPendingCode, hasHealthConsent } from './beta.js';
import { WALKS } from './lib/treadmill.js';
import { VERSION } from './changelog.js';

const DataCtx = createContext(null);

// Every run column but `track` (the curves, loaded only when a run is opened).
const RUN_COLS = 'id,user_id,done_at,session_key,kind,distance_km,duration_s,avg_hr,calories,feel,notes,source,created_at,splits,activity,speed_kmh,incline_pct,elevation_m,segments,stats,shoe_id';

// Last data loaded, kept on the device: the app opens on it at once and refreshes in the
// background, instead of waiting for the whole history at each launch. One copy per account
// and per version (the shape may change from one release to the next), wiped at sign-out.
const CACHE = 'ks-data:';
const cacheKey = (userId) => `${CACHE}${VERSION}:${userId}`;
function readCache(userId) {
  if (!userId) return null;
  try { const v = JSON.parse(localStorage.getItem(cacheKey(userId)) || 'null'); return v && Array.isArray(v.workouts) ? v : null; } catch { return null; }
}
function writeCache(userId, raw) {
  if (!userId) return;
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) { const k = localStorage.key(i); if (k?.startsWith(CACHE) && k !== cacheKey(userId)) localStorage.removeItem(k); }
    localStorage.setItem(cacheKey(userId), JSON.stringify(raw));
  } catch { /* full or private mode: next launch loads from the network */ }
}
export function clearDataCache() {
  try { for (let i = localStorage.length - 1; i >= 0; i -= 1) { const k = localStorage.key(i); if (k?.startsWith(CACHE)) localStorage.removeItem(k); } } catch { /* private mode */ }
}

export function DataProvider({ userId, children }) {
  const [cached] = useState(() => readCache(userId));
  const [raw, setRaw] = useState(cached || { workouts: [], custom: [], plans: [], routines: [], runProfile: null, runLogs: [], superadmin: false, access: { beta: null, premium: false }, program: null, shoes: [] });
  // `loading`: nothing to show yet. `synced`: the data comes from the database (not the cache):
  // the automatic writes (Apple Health import, linking runs to the plan) wait for it.
  const [loading, setLoading] = useState(!cached);
  const [synced, setSynced] = useState(false);
  const [error, setError] = useState(null);
  const lastShoes = useRef(cached?.shoes || []);

  const refresh = useCallback(async () => {
    try {
      const [workouts, sets, custom, plans, routines, runLogs, runProfileRes, adminRes, access, userRes, shoes] = await Promise.all([
        fetchAll('workouts', 'id,title,started_at,ended_at', 'started_at'),
        fetchAll('sets', 'workout_id,exercise,position,set_index,set_type,weight_kg,reps,duration_seconds,distance_km,superset_id', 'id'),
        fetchAll('custom_exercises', '*', 'created_at'),
        fetchAll('coach_plans', '*', 'created_at'),
        fetchAll('routines', '*', 'position'),
        fetchAll('run_logs', RUN_COLS, 'done_at'),
        supabase.from('run_profile').select('*').maybeSingle(),
        supabase.rpc('is_superadmin'),
        loadAccess().catch(() => ({ beta: null, premium: false })),
        // Account server unreachable: the copy of the account kept on the device (it holds the programme).
        supabase.auth.getUser().catch(() => ({ data: null })).then(async (r) => (r?.data?.user ? r : { data: { user: (await supabase.auth.getSession()).data?.session?.user } })).catch(() => null),
        // A failed read is not « no shoes »: keep the pairs already known.
        fetchAll('shoes', '*', 'created_at').catch(() => lastShoes.current),
      ]);
      // A failed read is not « no plan »: keep what is shown (and the copy on the device) as it was.
      if (runProfileRes.error) throw runProfileRes.error;
      const byId = new Map(workouts.map((w) => [w.id, { ...w, sets: [] }]));
      for (const s of sets) byId.get(s.workout_id)?.sets.push({ ...s, weight_kg: s.weight_kg == null ? null : Number(s.weight_kg) });
      for (const w of byId.values()) w.sets.sort((a, b) => a.position - b.position || a.set_index - b.set_index);
      // The strength programme chosen (fixed coach programme), kept with the account.
      const program = userRes?.data?.user?.user_metadata?.program || null;
      const next = { workouts: [...byId.values()], custom, plans, routines, runLogs, runProfile: runProfileRes.data || null, superadmin: adminRes.data === true, access, program, shoes };
      lastShoes.current = shoes;
      setRaw(next);
      setSynced(true);
      setError(null);
      writeCache(userId, next);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => { refresh(); }, [refresh]);

  // Code d'invitation saisi à l'inscription : utilisé à la première ouverture du compte.
  const [betaNotice, setBetaNotice] = useState(null);
  useEffect(() => {
    redeemPendingCode()
      .then((res) => { if (res) { setBetaNotice(res); if (!res.error) refresh(); } })
      .catch(() => { /* offline: next launch */ });
  }, [refresh]);

  // iPhone app linked to Apple Health: new runs come in by themselves at each launch.
  const [healthDone, setHealthDone] = useState(false);
  useEffect(() => {
    if (!synced || healthDone || !isNative() || !healthLinked()) return;
    setHealthDone(true);
    // Only with the explicit consent for health data (asked at the first import).
    supabase.auth.getUser()
      .then(({ data: u }) => { if (!hasHealthConsent(u?.user)) throw new Error('no consent'); return healthRuns(30); })
      .then((runs) => importRuns(runs, raw.runLogs))
      .then((res) => { if (res.added) refresh(); })
      .catch(() => { /* access withdrawn or offline: the manual import still works */ });
  }, [synced, healthDone, raw.runLogs, refresh]);

  const value = useMemo(() => {
    const data = analyse(raw.workouts);
    const plans = new Map(raw.plans.map((p) => [p.exercise, p]));
    // Walks (tapis, marche inclinée) are kept apart: they must not change the running level or the plan.
    const runLogs = raw.runLogs.filter((l) => !WALKS.has(l.activity));
    const walkLogs = raw.runLogs.filter((l) => WALKS.has(l.activity));
    return { ...data, custom: raw.custom, routines: raw.routines, runProfile: raw.runProfile, program: raw.program, runLogs, walkLogs, allLogs: raw.runLogs, shoes: raw.shoes || [], superadmin: raw.superadmin, access: raw.access, betaNotice, closeBetaNotice: () => setBetaNotice(null), plans, loading, synced, error, refresh };
  }, [raw, loading, synced, error, refresh, betaNotice]);

  // Runs imported from Apple Health or Strava are linked to the planned session of the same
  // day; on the iPhone, the intervals recorded by the watch are compared with the plan.
  const linking = useRef(false);
  useEffect(() => {
    if (!synced || linking.current || !raw.runProfile || !value.runLogs.length) return;
    linking.current = true;
    linkRuns(raw.runProfile, value.runLogs, value.workouts)
      .then((changed) => { if (changed) refresh(); })
      .catch(() => { /* offline: next time */ })
      .finally(() => { linking.current = false; });
  }, [synced, raw.runProfile, value.runLogs, value.workouts, refresh]);

  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

export const useData = () => useContext(DataCtx);

// Inserts sessions that are not in the database yet (matched on start time).
export async function importWorkouts(parsed, existing, onProgress) {
  const known = new Set(existing.map((w) => new Date(w.started_at).getTime()));
  const todo = parsed.filter((w) => !known.has(new Date(w.started_at).getTime()));
  let done = 0;
  for (let i = 0; i < todo.length; i += 50) {
    const chunk = todo.slice(i, i + 50);
    const { data: rows, error } = await supabase
      .from('workouts')
      .insert(chunk.map(({ title, started_at, ended_at }) => ({ title, started_at, ended_at, source: 'import' })))
      .select('id,started_at');
    if (error) throw error;
    const idOf = new Map(rows.map((r) => [new Date(r.started_at).getTime(), r.id]));
    const sets = chunk.flatMap((w) => w.sets.map((s) => ({ ...s, workout_id: idOf.get(new Date(w.started_at).getTime()) })));
    for (let j = 0; j < sets.length; j += 500) {
      const { error: e2 } = await supabase.from('sets').insert(sets.slice(j, j + 500));
      if (e2) throw e2;
    }
    done += chunk.length;
    onProgress?.(done, todo.length);
  }
  return { added: todo.length, skipped: parsed.length - todo.length };
}

// Routine exercises: [{ name, rest, superset, sets: [{ type, kg, reps }] }]
export async function saveRoutine(routine) {
  const row = { name: routine.name, exercises: routine.exercises, updated_at: new Date().toISOString() };
  if (routine.id) {
    const { error } = await supabase.from('routines').update(row).eq('id', routine.id);
    if (error) throw error;
    return routine.id;
  }
  const { data, error } = await supabase.from('routines').insert({ ...row, position: routine.position ?? 0 }).select('id').single();
  if (error) throw error;
  return data.id;
}

// The chosen strength programme ({ id, routines: [ids by day], started_on }) or null.
export async function saveProgram(program) {
  const { error } = await supabase.auth.updateUser({ data: { program } });
  if (error) throw error;
}

export async function deleteRoutine(id) {
  const { error } = await supabase.from('routines').delete().eq('id', id);
  if (error) throw error;
}

export async function savePlan(exercise, plan) {
  const { error } = await supabase.from('coach_plans').upsert({ exercise, ...plan }, { onConflict: 'user_id,exercise' });
  if (error) throw error;
}

export async function saveRunProfile(profile) {
  const { error } = await supabase.from('run_profile').upsert({ ...profile, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw error;
}

export async function saveRunLog(log) {
  const { data, error } = await supabase.from('run_logs').insert(log).select('*');
  if (error) throw error;
  if (data?.length) return data[0];
  // Skipped by the database: a run starting within 3 min is already logged. Return that one.
  const t = new Date(log.done_at).getTime();
  const { data: near, error: e2 } = await supabase.from('run_logs').select('*')
    .gte('done_at', new Date(t - 3 * 60000).toISOString()).lte('done_at', new Date(t + 3 * 60000).toISOString()).limit(1);
  if (e2) throw e2;
  return near?.[0] || null;
}

export async function deleteRunLog(id) {
  const { error } = await supabase.from('run_logs').delete().eq('id', id);
  if (error) throw error;
}

// Running shoes. km = km already done before (start_km) + runs tied to the pair.
export const shoeKm = (shoe, logs) => Number(shoe.start_km || 0) + logs.filter((l) => l.shoe_id === shoe.id).reduce((a, l) => a + (Number(l.distance_km) || 0), 0);
export async function addShoe({ name, start_km, max_km, is_default }) {
  if (is_default) await supabase.from('shoes').update({ is_default: false }).eq('is_default', true);
  const { data, error } = await supabase.from('shoes').insert({ name, start_km, max_km, is_default }).select().single();
  if (error) throw error;
  return data;
}
export async function setDefaultShoe(id) {
  const { error: e1 } = await supabase.from('shoes').update({ is_default: false }).eq('is_default', true);
  if (e1) throw e1;
  const { error } = await supabase.from('shoes').update({ is_default: true }).eq('id', id);
  if (error) throw error;
}
export async function retireShoe(id) {
  const { error } = await supabase.from('shoes').update({ retired_at: new Date().toISOString(), is_default: false }).eq('id', id);
  if (error) throw error;
}
export async function setRunShoe(logId, shoeId) {
  const { error } = await supabase.from('run_logs').update({ shoe_id: shoeId || null }).eq('id', logId);
  if (error) throw error;
}

// Deleting a workout also deletes its sets (foreign key on delete cascade).
export async function deleteWorkout(id) {
  const { error } = await supabase.from('workouts').delete().eq('id', id);
  if (error) throw error;
}

export async function renameWorkout(id, title) {
  const { error } = await supabase.from('workouts').update({ title }).eq('id', id);
  if (error) throw error;
}

// All gym sets as a CSV in Hevy's column layout, so the file can be re-imported here or elsewhere.
export function exportCsv(workouts) {
  const q = (v) => (v == null ? '' : `"${String(v).replace(/"/g, '""')}"`);
  const iso = (d) => (d ? new Date(d).toISOString() : '');
  const rows = [['title', 'start_time', 'end_time', 'description', 'exercise_title', 'superset_id', 'exercise_notes', 'set_index', 'set_type', 'weight_kg', 'reps', 'distance_km', 'duration_seconds', 'rpe'].join(',')];
  for (const w of [...workouts].sort((a, b) => a.start - b.start)) {
    for (const s of w.sets) rows.push([q(w.title), q(iso(w.started_at)), q(iso(w.ended_at)), '""', q(s.exercise), s.superset_id ?? '', '""', s.set_index, q(s.set_type), s.weight_kg ?? '', s.reps ?? '', s.distance_km ?? '', s.duration_seconds ?? '', ''].join(','));
  }
  return rows.join('\n');
}

// Stops the running plan. Logged runs are kept (history, stats).
export async function deleteRunProfile() {
  const { error } = await supabase.from('run_profile').delete().not('user_id', 'is', null);
  if (error) throw error;
}

// Adds runs from Strava or Apple Health, skipping those already logged (same start within 3
// minutes). A run already logged without its detail gets it (trace, splits, heart rate).
// Run logs are written one writer at a time (watch run, Apple Health import, Strava import):
// at launch the watch run and the Apple Health import used to run together, each checking a
// list loaded before the other had saved, and the same run was logged twice.
let runWrites = Promise.resolve();
export function withRunLock(fn) {
  const p = runWrites.then(fn, fn);
  runWrites = p.catch(() => {});
  return p;
}

// Runs already in the database around these start times (±5 min), read fresh before writing.
export async function logsAround(times) {
  if (!times.length) return [];
  const ms = times.map((t) => new Date(t).getTime());
  const from = new Date(Math.min(...ms) - 5 * 60000).toISOString();
  const to = new Date(Math.max(...ms) + 5 * 60000).toISOString();
  const { data, error } = await supabase.from('run_logs').select('id,done_at,stats,elevation_m,avg_hr').gte('done_at', from).lte('done_at', to);
  if (error) throw error;
  return data || [];
}

const NEAR = 3 * 60000;
export const sameStart = (a, b) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) < NEAR;

export function importRuns(runs, existing, onProgress) {
  return withRunLock(async () => {
    const known = [...existing, ...(await logsAround(runs.map((r) => r.done_at)))];
    const same = (r) => known.find((l) => sameStart(l.done_at, r.done_at));
    // The same run twice in what is imported (Apple Health can hold it from two sources): once.
    const todo = [];
    for (const r of runs) if (!same(r) && !todo.some((x) => sameStart(x.done_at, r.done_at))) todo.push(r);
    const fill = runs.map((r) => [r, same(r)]).filter(([r, l]) => l && r.stats && !l.stats)
      .filter(([, l], i, all) => all.findIndex(([, m]) => m.id === l.id) === i);
    const step = 20;
    for (let i = 0; i < todo.length; i += step) {
      const { error } = await supabase.from('run_logs').insert(todo.slice(i, i + step));
      if (error) throw error;
      onProgress?.(Math.min(i + step, todo.length), todo.length + fill.length);
    }
    for (let i = 0; i < fill.length; i++) {
      const [r, l] = fill[i];
      const patch = { stats: r.stats, track: r.track };
      if (l.elevation_m == null && r.elevation_m != null) patch.elevation_m = r.elevation_m;
      if (l.avg_hr == null && r.avg_hr != null) patch.avg_hr = r.avg_hr;
      const { error } = await supabase.from('run_logs').update(patch).eq('id', l.id);
      if (error) throw error;
      onProgress?.(todo.length + i + 1, todo.length + fill.length);
    }
    return { added: todo.length, skipped: runs.length - todo.length, enriched: fill.length };
  });
}

// Adds the detail (trace, splits, curves) to a run already logged.
export async function saveRunDetail(id, built, log) {
  const patch = { stats: built.stats, track: built.track };
  if (log?.elevation_m == null && built.stats.gain != null) patch.elevation_m = built.stats.gain;
  const { error } = await supabase.from('run_logs').update(patch).eq('id', id);
  if (error) throw error;
}

// The curves of several runs (to compare routes), as a map id -> track.
export async function loadTracks(ids) {
  if (!ids.length) return new Map();
  const { data, error } = await supabase.from('run_logs').select('id,track').in('id', ids);
  if (error) throw error;
  return new Map((data || []).filter((r) => r.track).map((r) => [r.id, r.track]));
}

// The curves of one run (pace, heart rate, altitude, trace), or null.
export async function loadTrack(id) {
  const { data, error } = await supabase.from('run_logs').select('track').eq('id', id).maybeSingle();
  if (error) throw error;
  return data?.track || null;
}

// Last 3 weeks: links each run without a planned session to the one of the same day, and
// (iPhone app) adds the watch's intervals and the verdict against the plan. True if changed.
async function linkRuns(profile, logs, workouts) {
  const sessions = buildPlan(profile, logs, workouts).weeks.flat();
  const since = Date.now() - 21 * 86400000;
  const taken = new Set(logs.map((l) => l.session_key).filter(Boolean));
  let changed = false;
  for (const l of logs) {
    const at = new Date(l.done_at);
    if (at.getTime() < since) continue;
    let s = l.session_key ? sessions.find((x) => x.key === l.session_key) : null;
    const patch = {};
    if (!l.session_key) {
      s = sessions.find((x) => x.ymd === ymd(at) && !taken.has(x.key));
      if (s) { patch.session_key = s.key; patch.kind = s.kind; taken.add(s.key); }
    }
    if (s && !l.splits && l.source === 'apple-health' && isNative()) {
      const end = new Date(at.getTime() + (l.duration_s || 0) * 1000);
      const iv = await runIntervals(new Date(at.getTime() - 60000), new Date(end.getTime() + 60000));
      if (iv.length) patch.splits = runVerdict(s, iv);
    }
    if (Object.keys(patch).length) {
      const { error } = await supabase.from('run_logs').update(patch).eq('id', l.id);
      if (!error) changed = true;
    }
  }
  return changed;
}

// App Store requirement: wipes every row of the signed-in user, then the login itself.
export async function deleteAccount() {
  const { data, error } = await supabase.rpc('delete_my_account');
  if (error) throw error;
  return data;
}
