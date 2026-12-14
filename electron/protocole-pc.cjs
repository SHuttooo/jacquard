const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

function dossierActions(jetonFichier, origin, jeton) {
  return path.join(path.dirname(jetonFichier), 'actions-pc', createHash('sha256').update(origin + '\0' + jeton).digest('hex'));
}

function creerProtocolePC({ dossier, poster }) {
  const contexte = new AsyncLocalStorage();
  const actifs = new Set();
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

  function sauver(nom, valeur) {
    const temporaire = nom + '.tmp';
    fs.writeFileSync(temporaire, JSON.stringify(valeur), { mode: 0o600, flush: true });
    fs.renameSync(temporaire, nom);
  }

  async function livrer(nom, action) {
    if (path.dirname(nom) !== dossier()) return {};
    let r;
    try { r = await poster(action.id, { ...action.corps, ...action.identite }); }
    catch { return {}; } // Garder le résultat jusqu'à l'accusé, même si sa réponse s'est perdue.
    if ((r?.ok && r.action_id === action.identite.action_id && r.tentative === action.identite.tentative) || r?.definitif) {
      fs.rmSync(nom, { force: true });
    }
    return r;
  }

  async function retransmettre() {
    const dir = dossier();
    if (!fs.existsSync(dir)) return;
    for (const fichier of fs.readdirSync(dir)) {
      if (!fichier.endsWith('.json')) continue;
      const nom = path.join(dir, fichier);
      if (actifs.has(nom)) continue;
      let action;
      try { action = JSON.parse(fs.readFileSync(nom, 'utf8')); }
      catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      if (action.pid !== process.pid) {
        try { process.kill(action.pid, 0); continue; } catch (e) { if (e.code !== 'ESRCH') continue; }
      }
      await livrer(nom, action);
    }
  }

  async function envoyer(id, corps) {
    const enCours = contexte.getStore();
    if (!enCours) return poster(id, corps); // serveur historique
    const { nom, action } = enCours;
    if (corps.partiel) return path.dirname(nom) === dossier() ? poster(id, { ...corps, ...action.identite }) : {};
    action.corps = corps;
    sauver(nom, action);
    return livrer(nom, action);
  }

  async function recevoir(t, lancer, { attendreFin = false } = {}) {
    if (t.protocole !== 1 || !uuid.test(String(t.action_id)) || !['analyse','executer'].includes(t.mode)) throw new Error('Protocole PC non reconnu');
    const dir = dossier();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const identite = { protocole: 1, action_id: t.action_id, tentative: randomUUID() };
    const nom = path.join(dir, identite.tentative + '.json');
    const raison = 'Le PC a été interrompu. Le résultat est inconnu et cette action ne sera pas rejouée.';
    const corps = t.mode === 'analyse' ? { analyse: { decision: 'deny', raison } } : { sortie: raison, code: null };
    const action = { pid: process.pid, id: t.id, identite, corps };
    let demarre = false;
    actifs.add(nom);
    try {
      // Même une coupure immédiatement après la prise laisse un retour à livrer au NAS.
      sauver(nom, action);
      const ack = await poster(t.id, { ...identite, prise: true });
      if (!ack?.ok || ack.action_id !== t.action_id || ack.tentative !== identite.tentative) {
        if (ack?.definitif) fs.rmSync(nom, { force: true });
        return;
      }
      demarre = true;
      const fini = contexte.run({ nom, action }, async () => {
        try { await lancer(); }
        catch (e) { await envoyer(t.id, t.mode === 'analyse' ? { analyse: { decision: 'deny', raison: e.message } } : { sortie: e.message, code: null }); }
      }).finally(() => actifs.delete(nom));
      if (attendreFin || t.mode === 'analyse') await fini;
      else fini.catch(e => console.error('Résultat du travail PC', e.message));
      return;
    } finally {
      // L'exécution continue en parallèle après son accusé de prise.
      if (!demarre) actifs.delete(nom);
    }
  }
  return { envoyer, recevoir, retransmettre };
}
module.exports = { creerProtocolePC, dossierActions };
