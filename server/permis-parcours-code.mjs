import { mkdirSync, readFileSync, realpathSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const MODELE_BANC_CODE = 'gpt-6.2-sol';

const dossierPermis = dataDir => join(dataDir, 'permis-parcours-11');

export function armerPermisCode(dataDir, { fil, cwd, modele, effort, consigne }) {
  const dossier = dossierPermis(dataDir);
  const permis = join(dossier, 'permis.json');
  const utilise = join(dossier, 'utilise');
  mkdirSync(dossier, { mode: 0o700 });
  const fermer = () => {
    rmSync(permis, { force: true });
    rmSync(utilise, { force: true });
    rmdirSync(dossier);
  };
  try {
    writeFileSync(permis, JSON.stringify({ fil, cwd, modele, effort, consigne }), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    fermer();
    throw e;
  }
  return fermer;
}

// Accepte le message brut ou le message exact délimité par l'enveloppe du runner.
function consigneExacte(prompt, consigne) {
  if (typeof prompt !== 'string' || typeof consigne !== 'string' || !consigne) return false;
  const messages = [...prompt.matchAll(/(?:^|\n)<nouveau_message>\n([\s\S]*?)\n<\/nouveau_message>(?=\n|$)/g)];
  if (messages.length > 1) return false;
  const texte = (messages[0]?.[1] ?? prompt).replace(/^\[relais:test\]\n/, '');
  return texte === consigne || (!messages.length && texte.startsWith(consigne + '\n\n<etat_actuel>\n'));
}

function consommerPermis(dataDir, req) {
  const dossier = dossierPermis(dataDir);
  try {
    const p = JSON.parse(readFileSync(join(dossier, 'permis.json'), 'utf8'));
    if (!p.fil || req.agent?.env?.JACQUARD_FIL !== p.fil || p.modele !== MODELE_BANC_CODE
        || req.model !== p.modele || req.agent?.effort !== p.effort || req.sessionId
        || realpathSync(req.cwd) !== realpathSync(p.cwd) || !consigneExacte(req.prompt, p.consigne)) {
      throw new Error('requête différente du permis');
    }
    writeFileSync(join(dossier, 'utilise'), '', { flag: 'wx', mode: 0o600 });
  } catch (e) {
    throw new Error('Parcours 11 : appel modèle sans permis valide et disponible.', { cause: e });
  }
}

export function fournisseurBancCode(dataDir, fournisseur) {
  return {
    id: 'codex',
    type: 'codex-cli',
    nom: fournisseur.nom,
    modeles: [MODELE_BANC_CODE],
    modele_defaut: MODELE_BANC_CODE,
    local: false,
    supportsHistory: false,
    async status() { return { ok: true, models: [MODELE_BANC_CODE] }; },
    async *chat(req) {
      consommerPermis(dataDir, req);
      yield* fournisseur.chat(req);
    },
  };
}
