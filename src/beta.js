import { supabase } from './supabase.js';
import { VERSION } from './changelog.js';
import { isNative } from './native.js';
import { takePendingInvite } from './appleAuth.js';

// Bêta : 50 places, premium pendant 1 an, obtenues avec un code d'invitation (créé dans le
// back-office). La base vérifie tout (fonction redeem_invite) ; l'app ne fait qu'afficher.

export async function loadAccess() {
  const [g, p] = await Promise.all([
    supabase.from('grants').select('kind,seat,starts_at,ends_at,revoked_at').eq('kind', 'beta').maybeSingle(),
    supabase.rpc('is_premium'),
  ]);
  return { beta: g.data || null, premium: p.data === true };
}

export const betaActive = (b) => Boolean(b && !b.revoked_at && (!b.ends_at || new Date(b.ends_at) > new Date()));

export async function redeemCode(code) {
  const { data, error } = await supabase.rpc('redeem_invite', { p_code: code });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data;
}

// Code saisi à l'inscription : utilisé une seule fois, à la première ouverture du compte.
export async function redeemPendingCode() {
  const { data } = await supabase.auth.getUser();
  const meta = data?.user?.user_metadata?.invite_code;
  // « Continuer avec Apple » : the code typed before is kept on the device (appleAuth.js).
  const code = meta || takePendingInvite();
  if (!code) return null;
  let res;
  try { res = await redeemCode(code); } catch (e) { res = { error: e.message || String(e) }; }
  if (meta) await supabase.auth.updateUser({ data: { invite_code: null } });
  return res;
}

// « Donner mon avis » : lu dans le back-office.
export async function sendFeedback(message, page) {
  const { error } = await supabase.from('feedback').insert({
    message: message.slice(0, 4000),
    page: (page || '').slice(0, 200),
    app_version: VERSION,
    platform: isNative() ? 'iPhone' : /iPhone|iPad/.test(navigator.userAgent) ? 'Web iOS' : 'Web',
  });
  if (error) throw error;
}

// Données de santé (RGPD, article 9) : accord explicite avant d'importer des courses avec
// fréquence cardiaque et calories (Apple Santé, Strava). Gardé dans le compte, avec la date.
// Version 2 (1.32.0) : le tracé GPS et les courbes de chaque course s'ajoutent, l'accord est
// redemandé à ceux qui avaient accepté la version 1.
const CONSENT_V = 2;
export const hasHealthConsent = (user) => Boolean(user?.user_metadata?.health_consent_at) && (user?.user_metadata?.health_consent_v || 1) >= CONSENT_V;
// Any consent given, even an older version: the "withdraw" row stays available.
export const hadHealthConsent = (user) => Boolean(user?.user_metadata?.health_consent_at);

export async function ensureHealthConsent(ui) {
  const { data } = await supabase.auth.getUser();
  if (hasHealthConsent(data?.user)) return true;
  const ok = await ui.confirm({
    title: 'Tes données de santé',
    message: 'Tes courses contiennent des données de santé et de localisation : fréquence cardiaque, calories, distance, durée, '
      + 'et le tracé GPS de chaque course avec ses courbes d\'allure et d\'altitude. '
      + 'Kadence les enregistre sur ses serveurs dans l\'Union européenne (Irlande), uniquement pour ton suivi et ton coach. '
      + 'Elles ne sont ni partagées ni vendues, et jamais utilisées pour de la publicité. Le tracé n\'est jamais montré à tes amis. '
      + 'Tu peux retirer ton accord à tout moment dans Profil, et tout effacer en supprimant ton compte.',
    ok: 'J\'accepte',
    cancel: 'Pas maintenant',
  });
  if (!ok) return false;
  const { error } = await supabase.auth.updateUser({ data: { health_consent_at: new Date().toISOString(), health_consent_v: CONSENT_V } });
  if (error) { ui.notify(error.message); return false; }
  return true;
}

// Conditions d'utilisation (règle 1.2 de l'App Store) : acceptées avant d'utiliser le fil des
// amis (publier, commenter). Gardé dans le compte, avec la date.
export const TERMS_URL = 'https://sport.kadeon.be/conditions.html';
export const hasTerms = (user) => Boolean(user?.user_metadata?.terms_at);
export async function acceptTerms() {
  const { error } = await supabase.auth.updateUser({ data: { terms_at: new Date().toISOString() } });
  if (error) throw error;
}
export async function ensureTerms(ui) {
  const { data } = await supabase.auth.getUser();
  if (hasTerms(data?.user)) return true;
  const ok = await ui.confirm({
    title: 'Le fil des amis',
    message: 'Pas d\'insultes, de harcèlement ni de contenu choquant : tolérance zéro. Chaque publication et commentaire peut être signalé, '
      + 'et chaque signalement est examiné sous 24 h. Les conditions complètes sont dans Profil › Réglages › Conditions d\'utilisation.',
    ok: 'J\'accepte',
    cancel: 'Pas maintenant',
  });
  if (!ok) return false;
  try { await acceptTerms(); } catch (e) { ui.notify(e.message || String(e)); return false; }
  return true;
}

export async function withdrawHealthConsent() {
  const { error } = await supabase.auth.updateUser({ data: { health_consent_at: null, health_consent_v: null } });
  if (error) throw error;
  try { localStorage.removeItem('app-sport-health-linked'); } catch { /* private mode */ }
}
