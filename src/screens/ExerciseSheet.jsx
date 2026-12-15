import { useModal } from '../modal.js';
import { useData } from '../data.jsx';
import { ExerciseImage, Icon } from '../components.jsx';
import { fmtKg, fmtDay } from '../lib/stats.js';
import { muscleOf, equipOf, exLabel } from '../lib/exercises.js';

// A set as read aloud: "37,4 kg × 10", or "12 reps" at bodyweight (0 kg).
const setText = (kg, reps) => (Number(kg) > 0 ? `${fmtKg(kg)} kg × ${reps}` : `${reps} rep${reps > 1 ? 's' : ''}`);

// Bottom sheet with the exercise illustration and the user's history on it.
export default function ExerciseSheet({ exercise, onClose, children }) {
  const data = useData();
  const ref = useModal(!!exercise, onClose);
  if (!exercise) return null;
  const st = data.exercises.get(exercise.name);
  const last = st?.history[st.history.length - 1];
  return (
    <div className="overlay" onClick={onClose}>
      <div ref={ref} tabIndex={-1} className="sheet" role="dialog" aria-modal="true" aria-label={exercise.name} onClick={(e) => e.stopPropagation()}>
        <span className="sheet-grip" />
        <div className="row">
          <span className="display grow" style={{ fontSize: 20, lineHeight: 1.2 }}>{exLabel(exercise.name)}</span>
          <button className="icon-btn" aria-label="Fermer" onClick={onClose}><Icon name="close" /></button>
        </div>
        <ExerciseImage name={exercise.name} base={exercise.base} size="full" animate radius={16} />
        <span className="small muted">{exercise.muscle || muscleOf(exercise.name)} · {exercise.equip || equipOf(exercise.name)}</span>
        {st ? (
          <div className="grid3">
            <div className="tile" style={{ background: 'var(--raised)' }}><span className="xs muted">Séances</span><span className="v">{st.history.length}</span></div>
            <div className="tile" style={{ background: 'var(--raised)' }}><span className="xs muted">Record</span><span className="v" style={{ fontSize: 16 }}>{st.best.kg > 0 ? `${fmtKg(st.best.kg)} × ${st.best.reps}` : setText(0, st.best.reps)}</span></div>
            <div className="tile" style={{ background: 'var(--raised)' }}><span className="xs muted">Dernière</span><span className="v" style={{ fontSize: 16 }}>{fmtDay(last.date)}</span></div>
          </div>
        ) : <span className="small muted">Jamais fait pour l'instant.</span>}
        {last && <span className="small soft">Dernière fois : {last.sets.map((x) => setText(x.weight_kg, x.reps)).join(' · ')}</span>}
        {children}
        <span className="xs muted">Illustration : Free Exercise DB (domaine public).</span>
      </div>
    </div>
  );
}
