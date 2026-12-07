// Côté serveur des redémarrages automatiques hors noyau (la décision et le redémarrage sont faits par l'hôte du NAS,
// deploy/nas/maj.sh auto). Le serveur :
//   - note au démarrage le commit qu'il a chargé (data/deploiements/demarre.json) : « ce qui est en service » ;
//   - écrit toutes les 30 s ce qui travaille (data/deploiements/activite.json) : l'hôte n'interrompt pas un travail ;
//   - diffuse les annonces de l'hôte (data/deploiements/annonce.json) : bandeau + notification + journal ;
//   - donne à Réglages › Versions le résumé publié par l'hôte (data/deploiements/auto.json).
// data/deploiements est protégé (config/protege.yaml) : les agents ne peuvent pas y écrire.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const lire = (f, d = null) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
const ecrire = (f, v) => { writeFileSync(f + '.tmp', JSON.stringify(v)); renameSync(f + '.tmp', f); };

export function createRedemarrageAuto({ root, dataDir, emit = () => {}, journal = () => {}, notifier = () => {}, occupe = () => ({ n: 0 }), intervalle_s = 30, sonde_s = 10 }) {
  const dir = join(dataDir, 'deploiements');
  const F = { demarre: join(dir, 'demarre.json'), activite: join(dir, 'activite.json'), annonce: join(dir, 'annonce.json'), publie: join(dir, 'auto.json') };
  let vue = null; // dernière annonce diffusée (id|etat)
  const timers = [];

  function noterDemarrage() {
    mkdirSync(dir, { recursive: true });
    let commit = null;
    try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
    const d = { commit, le: new Date().toISOString(), pid: process.pid };
    ecrire(F.demarre, d);
    return d;
  }
  function noterActivite() {
    let o = { n: null, detail: 'inconnu' };
    try { o = occupe() || o; } catch (e) { o = { n: null, detail: `erreur : ${e.message}` }; }
    const a = { le: new Date().toISOString(), occupe: Number.isFinite(o.n) ? o.n : null, detail: o.detail || null };
    try { mkdirSync(dir, { recursive: true }); ecrire(F.activite, a); } catch {}
    return a;
  }
  const cle = a => a ? `${a.id}|${a.etat}` : null;
  function sonder() {
    const a = lire(F.annonce, null);
    const k = cle(a);
    if (!a || k === vue) return null;
    vue = k;
    emit({ type: 'version', partie: 'auto', annonce: a });
    const quand = a.a ? new Date(a.a).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }) : '';
    if (a.etat === 'annonce') {
      const t = `Jacquard redémarre vers ${quand} pour : ${a.resume}${a.force ? ` (${a.raison || 'forcé'})` : ''}`;
      journal(t);
      notifier({ type: 'version', titre: 'Jacquard redémarre dans 2 min', corps: `${a.resume}${a.force ? ' — une conversation tourne encore' : ''}`, tag: 'redemarrage-auto' });
    } else if (a.etat === 'annulee') journal(`Redémarrage automatique annulé : ${a.raison || ''}`);
    else if (a.etat === 'echec') { journal(`Redémarrage automatique en échec : ${a.raison || ''}`); notifier({ type: 'version', titre: 'Redémarrage automatique en échec', corps: a.raison || 'version d’avant remise', tag: 'redemarrage-auto' }); }
    return a;
  }
  function etat() {
    const p = lire(F.publie, null);
    return { ...(p || { actif: false, message: 'pas encore de passage de l’hôte (maj.sh installer à faire)' }), annonce: lire(F.annonce, p?.annonce || null), en_service_charge: lire(F.demarre, null) };
  }
  function demarrer() {
    noterDemarrage();
    noterActivite();
    // Au démarrage, l'annonce déjà là n'est pas rediffusée (elle a été vue avant le redémarrage), sauf un échec récent.
    const a = lire(F.annonce, null);
    vue = a && !(a.etat === 'echec' && Date.now() - new Date(a.fini_le || a.le).getTime() < 600e3) ? cle(a) : null;
    timers.push(setInterval(noterActivite, intervalle_s * 1000), setInterval(sonder, sonde_s * 1000));
    for (const t of timers) t.unref?.();
    return api;
  }
  function arreter() { while (timers.length) clearInterval(timers.pop()); }
  const api = { demarrer, arreter, noterDemarrage, noterActivite, sonder, etat, fichiers: F };
  return api;
}
