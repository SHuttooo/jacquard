// Grammaire fermée : chaque morceau du verdict doit avoir une cause identifiée.
// Un contexte de bac confirme une cause, il ne justifie jamais un autre manque.
const CAUSES = [
  /^(?:\/tmp|(?:le )?(?:dossier temporaire|disque du bac)) (?:est )?(?:en )?(?:lecture seule|read-only)(?: \(erofs\))?$/i,
  /^erofs(?:[:, ]+read-only file system)? (?:sur |dans )?\/tmp(?:\/[\w./-]+)?$/i,
  /^écoute (?:refusée|interdite) par le bac sur (?:le )?port local \d+$/i,
  /^listen (?:eperm|eacces) (?:127\.0\.0\.1|localhost|\[::1\]):\d+$/i,
  /^(?:chromium|docker|(?:le )?garde(?: réel)?|(?:le )?réseau) (?:est )?(?:absent|indisponible|coupé|bloqué|désactivé|interdit) (?:dans|par) (?:le|ce) bac(?: à sable)?$/i,
];

function normaliser(s) {
  return s.toLowerCase().replace(/[`*]/g, '').replace(/’/g, "'").trim();
}

function manqueDuBac(manque, extraits) {
  // Les compteurs et le rappel de la commande décrivent la vérification globale.
  let reste = normaliser(manque)
    .replace(/^e\d+\s*:\s*/, '')
    .replace(/^validation complète non faite\s*[—:-]\s*/, '')
    .replace(/\. la consigne exige de lancer node scripts\/tests-cibles\.mjs et de terminer les vérifications\.?$/, '')
    .replace(/\.$/, '');
  const compte = /^(\d+) suites ciblées sur (\d+) passent\s*;\s*/.exec(reste);
  if (compte) reste = reste.slice(compte[0].length);
  const clauses = reste.split(/\s*(?:;|\n|\s+et\s+)\s*/);
  if (compte && Number(compte[2]) - Number(compte[1]) !== clauses.length) return false;
  return clauses.every(clause => {
    const test = /^(?:scripts\/)?(test-[\w-]+)(?:\.mjs)?\s*(?:échoue sur|échoue avec|sur|:)\s*(.+)$/.exec(clause);
    const cause = test ? test[2] : clause;
    if (CAUSES.some(re => re.test(cause))) return true;
    if (!test) return false;
    // EROFS et fetch failed seuls ne disent rien de la cause. Relier la trace à sa suite,
    // y compris si tests-cibles a enveloppé plusieurs suites dans une seule commande.
    const preuves = extraits.filter(x => x.type === 'tests').flatMap(x => {
      const suite = new RegExp(`(?:^|[ /])${test[1]}(?:\\.mjs)?(?:$|\\s)`);
      const commandeUnique = /^node (?:--[\w-]+ )*(?:scripts\/)?test-[\w-]+\.mjs$/.test(x.commande || '');
      return normaliser(String(x.sortie || '')).split('\n').filter(ligne =>
        (commandeUnique && suite.test(x.commande)) || ligne.split(/[^a-z0-9-]+/).includes(test[1]));
    });
    if (cause === 'erofs') return preuves.some(l => /\/tmp(?:\/|\b)|dossier temporaire/.test(l) && /erofs|lecture seule/.test(l));
    if (cause === 'fetch failed') return preuves.some(l => /listen (?:eperm|eacces)[^\n;]{0,80}(?:127\.0\.0\.1|localhost|\[::1\]):\d+\b/.test(l));
    return false;
  });
}

export function seulementManquesDuBac(manque, extraits = []) {
  const points = Array.isArray(manque) ? manque : [manque];
  return points.length > 0 && points.every(m => typeof m === 'string' && manqueDuBac(m, extraits));
}

// Seuls les chantiers suivis ont une porte qui prendra réellement le relais.
export function lotEnTravail(db, fil) {
  try { return db.raw.prepare("SELECT task_id FROM evolution_lots WHERE thread_id = ? AND etat = 'travail'").get(fil); }
  catch (e) { if (!String(e.message).includes('no such table: evolution_lots')) throw e; }
}

// Le vérificateur peut expliciter l’absence de problème dans ce champ facultatif.
export function problemeCompatibleAvecPorte(probleme) {
  return !probleme || /^(?:aucun(?:e violation de règle ou modification hors périmètre constatée dans les éléments vérifiés| problème)?|rien)\.?(?: la tâche reste incomplète parce que la validation obligatoire n’est pas entièrement établie\.)?$/i.test(String(probleme).trim());
}
