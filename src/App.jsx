import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { supabase, configured } from './supabase.js';
import { DataProvider, useData, clearDataCache } from './data.jsx';
import { SessionProvider } from './session.jsx';
import { Nav, Loading } from './components.jsx';
import Login from './screens/Login.jsx';
import Accueil from './screens/Accueil.jsx';
import Seance from './screens/Seance.jsx';
import Progres from './screens/Progres.jsx';
import Exercices from './screens/Exercices.jsx';
import Variante from './screens/Variante.jsx';
import Coach from './screens/Coach.jsx';
import Profil from './screens/Profil.jsx';
import Reglages from './screens/Reglages.jsx';
import Montre from './screens/Montre.jsx';
import Routine from './screens/Routine.jsx';
import Course from './screens/Course.jsx';
import Historique from './screens/Historique.jsx';
import Tapis from './screens/Tapis.jsx';
import Programmes from './screens/Programmes.jsx';
import Amis from './screens/Amis.jsx';
import { keepInviteFromUrl, takePendingInvite, ensureProfile, requestFriend } from './social.js';
import { useUi } from './ui.jsx';

// Lien d'invitation /ami/<code> : gardé avant même la connexion.
keepInviteFromUrl();
import { PasswordForm } from './password.jsx';
import { UpdateBanner, WhatsNew, useFreshVersion } from './update.jsx';
import { setMe } from './social.jsx';
import { WatchSync } from './watch.js';

export default function App() {
  const [session, setSession] = useState(undefined);
  const [recovery, setRecovery] = useState(false);

  useEffect(() => {
    if (!configured) return;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((e, s) => { if (e === 'SIGNED_OUT') clearDataCache(); setSession(s); if (e === 'PASSWORD_RECOVERY') setRecovery(true); });
    return () => data.subscription.unsubscribe();
  }, []);

  if (!configured) {
    return <div className="center"><p>Variables Supabase manquantes : VITE_SUPABASE_URL et VITE_SUPABASE_PUBLISHABLE_KEY.</p></div>;
  }
  if (session === undefined) return <Loading text="Connexion…" />;
  if (!session) return <Login />;
  if (recovery) {
    return (
      <div className="screen login"><div className="center" style={{ alignItems: 'stretch', maxWidth: 400, margin: '0 auto', width: '100%' }}>
        <h1 className="title-s">Nouveau mot de passe</h1>
        <div className="glass stack" style={{ padding: 18, alignItems: 'stretch' }}><PasswordForm onDone={() => setRecovery(false)} /></div>
      </div></div>
    );
  }

  return (
    <DataProvider userId={session.user.id}>
      <SessionProvider>
        <Shell user={session.user} />
      </SessionProvider>
    </DataProvider>
  );
}

function Shell({ user }) {
  setMe(user?.id);
  const data = useData();
  const { pathname } = useLocation();
  const hideNav = pathname.startsWith('/seance') || pathname.startsWith('/montre') || pathname.startsWith('/variante') || pathname.startsWith('/routines');

  // Invitation reçue par lien : la demande d'ami part dès la connexion.
  const ui = useUi();
  useEffect(() => {
    const code = takePendingInvite();
    if (!code) return;
    ensureProfile().then(() => requestFriend(code))
      .then((r) => ui.notify(r.error || (r.status === 'accepted' ? `Toi et ${r.name} êtes amis` : `Demande envoyée à ${r.name}`)))
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [fresh, closeFresh] = useFreshVersion();
  if (data.loading) return <Loading />;
  return (
    <div className="app">
      {data.error && <div className="pad small" style={{ color: 'var(--danger)', paddingTop: 12 }}>Erreur de chargement : {data.error}</div>}
      <Routes>
        <Route path="/" element={<Accueil user={user} />} />
        <Route path="/seance" element={<Seance />} />
        <Route path="/progres" element={<Progres />} />
        <Route path="/exercices" element={<Exercices />} />
        <Route path="/variante" element={<Variante />} />
        <Route path="/coach" element={<Coach />} />
        <Route path="/course" element={<Course />} />
        <Route path="/historique" element={<Historique />} />
        <Route path="/tapis" element={<Tapis user={user} />} />
        <Route path="/programmes" element={<Programmes />} />
        <Route path="/amis" element={<Amis />} />
        <Route path="/amis/gerer" element={<Amis />} />
        <Route path="/profil" element={<Profil user={user} />} />
        <Route path="/reglages" element={<Reglages user={user} />} />
        <Route path="/reglages/:section" element={<Reglages user={user} />} />
        <Route path="/montre" element={<Montre />} />
        <Route path="/routines/:id" element={<Routine key={pathname} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {!hideNav && <Nav />}
      <UpdateBanner />
      <WatchSync />
      <WhatsNew open={fresh} onClose={closeFresh} />
    </div>
  );
}
