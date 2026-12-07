// Identité d'instance et verrou (axe A13) : deux Jacquard ne doivent JAMAIS écrire les mêmes données en même temps
// (ex. le Jacquard du NAS et une copie démarrée sur le PC qui pointerait sur le même dossier).
//
// etat/instance.json : { id, machine, fonctions: { routines, messagerie }, importe_de?, jeton_controle }
//   Une instance importée démarre routines et messagerie DÉSACTIVÉES jusqu'à ce que l’utilisateur les active.
// etat/instance.lock : { instance, hote, pid, bail_jusqua } renouvelé toutes les 30 s (bail de 2 min).
//   Au démarrage, un verrou valide d'une AUTRE instance (ou d'un autre processus vivant) fait refuser le démarrage.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, unlinkSync, openSync, closeSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { randomUUID, randomBytes } from 'node:crypto';

const BAIL_MS = 120e3, RENOUVELLEMENT_MS = 30e3;

export class VerrouPris extends Error {}

// delaiArret : temps total laissé à l'arrêt propre (SIGTERM de Docker, Ctrl+C) avant sortie forcée. Docker laisse 10 s
// entre SIGTERM et SIGKILL : 8 s par défaut (JACQUARD_ARRET_MS pour changer).
export function createInstance({ dir, machine = null, bail = BAIL_MS, renouvellement = RENOUVELLEMENT_MS, horloge = () => Date.now(), delaiArret = Number(process.env.JACQUARD_ARRET_MS) || 8000, signaux = ['SIGINT', 'SIGTERM'] }) {
  mkdirSync(dir, { recursive: true });
  const fInst = join(dir, 'instance.json'), fLock = join(dir, 'instance.lock');
  let info;
  try { info = JSON.parse(readFileSync(fInst, 'utf8')); } catch { info = null; }
  if (!info?.id) {
    // Instance existante sans identité (avant cette version) : on lui en donne une, toutes fonctions actives.
    info = { id: randomUUID(), machine, hote: hostname(), cree_le: new Date().toISOString(), fonctions: { routines: true, messagerie: true }, jeton_controle: randomBytes(24).toString('hex') };
    ecrire(fInst, info);
  }
  if (!info.jeton_controle) { info.jeton_controle = randomBytes(24).toString('hex'); ecrire(fInst, info); }
  const moi = { instance: info.id, hote: hostname(), pid: process.pid };

  function vivant(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
  function lireVerrou() { try { return JSON.parse(readFileSync(fLock, 'utf8')); } catch { return null; } }
  function poser() { ecrire(fLock, { ...moi, machine: info.machine || machine, bail_jusqua: new Date(horloge() + bail).toISOString(), pose_le: new Date().toISOString() }); }

  // Prise du verrou : création atomique ; s'il existe, on ne le reprend que s'il est expiré ou manifestement mort.
  function prendre() {
    try { const fd = openSync(fLock, 'wx'); writeSync(fd, '{}'); closeSync(fd); poser(); return; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    const v = lireVerrou();
    const expire = !v?.bail_jusqua || Date.parse(v.bail_jusqua) <= horloge();
    const memeProcessus = v && v.hote === moi.hote && v.pid === moi.pid;
    const mortIci = v && v.hote === moi.hote && v.pid !== moi.pid && !vivant(v.pid);
    if (!v || expire || memeProcessus || mortIci) { poser(); return; }
    const qui = v.instance === moi.instance ? 'la même instance, dans un autre processus' : `l'instance ${v.instance} (${v.machine || '?'})`;
    throw new VerrouPris(`données déjà utilisées par ${qui} sur ${v.hote} (pid ${v.pid}), bail jusqu'à ${v.bail_jusqua}. ` +
      `Deux Jacquard n'écrivent jamais les mêmes données : arrête l'autre, ou attends la fin du bail s'il est éteint.`);
  }
  prendre();
  let minuteur = setInterval(() => {
    const v = lireVerrou();
    if (v && (v.instance !== moi.instance || v.hote !== moi.hote || v.pid !== moi.pid)) { console.error('VERROU D\'INSTANCE PERDU : une autre instance a pris les données. Arrêt.'); process.exit(75); }
    poser();
  }, renouvellement);
  minuteur.unref?.();
  function liberer() {
    if (minuteur) { clearInterval(minuteur); minuteur = null; }
    const v = lireVerrou();
    if (v && v.instance === moi.instance && v.hote === moi.hote && v.pid === moi.pid) try { unlinkSync(fLock); } catch {}
  }
  process.once('exit', liberer);
  // Arrêt propre (revue d'architecture du 30/11, recommandation 3) : avant, process.exit(0) immédiat sur SIGTERM (tours
  // coupés net, base fermée sans point de contrôle). Maintenant : les fonctions inscrites par surArret (attente courte des
  // tours, écriture de l'état, fermeture de la base) ont delaiArret ms au total, puis sortie. Un 2e signal : sortie immédiate.
  const surArretFns = [];
  let arretLance = false;
  async function arreter(signal) {
    if (arretLance) { console.error(`${signal} reçu de nouveau : arrêt immédiat`); liberer(); process.exit(0); }
    arretLance = true;
    const t0 = horloge();
    const force = setTimeout(() => { console.error(`Arrêt propre au-delà de ${delaiArret} ms : sortie forcée`); liberer(); process.exit(0); }, delaiArret);
    for (const fn of surArretFns) {
      try { await fn({ signal, delaiMs: Math.max(0, delaiArret - (horloge() - t0)) }); } catch (e) { console.error('arrêt propre', e?.message || e); }
    }
    clearTimeout(force);
    liberer();
    process.exit(0);
  }
  for (const s of signaux) process.on(s, () => { arreter(s); });

  return {
    id: info.id,
    get info() { const { jeton_controle, ...pub } = info; return { ...pub, verrou: lireVerrou() }; },
    actif: f => info.fonctions?.[f] !== false,
    activer(f, oui) {
      if (!['routines', 'messagerie'].includes(f)) throw new Error('fonction inconnue (routines | messagerie)');
      info.fonctions = { ...(info.fonctions || {}), [f]: !!oui };
      ecrire(fInst, info);
      return info.fonctions;
    },
    jetonControle: () => info.jeton_controle,
    liberer,
    /** fn({ signal, delaiMs }) : appelée (dans l'ordre d'inscription) à l'arrêt propre ; delaiMs = temps restant. */
    surArret: fn => { surArretFns.push(fn); },
    arreter,
  };
}

function ecrire(f, o) { const t = `${f}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(o, null, 1)); renameSync(t, f); }
