// Sous-agents internes de Claude (outil Agent / Task) dans les étapes d'un message (06/12, fiche b1b01601b4e7 : fil
// « audit crypto » du 03/12, « Délègue à un sous-agent : Lire 2 articles » invisible, ses WebFetch mêlés aux outils du fil).
// Le fournisseur marque chaque outil d'un sous-agent par `parent` (id de l'appel Agent/Task) : ils sont rangés SOUS leur
// sous-agent, qui devient une étape « Sous-agent : <description> » avec son état et son nombre d'actions.
// Module sans dépendance (testé sans navigateur : scripts/test-refus-sousagents-0612.mjs).
export const EST_SOUS_AGENT = /^(Agent|Task)$/;

/** Description courte d'un appel Agent/Task (description, sinon début de la consigne). */
export function nomSousAgent(t = {}) {
  const i = t.input || {};
  const d = String(i.description || i.prompt || '').replace(/\s+/g, ' ').trim();
  return d.length > 80 ? `${d.slice(0, 79)}…` : d || 'sous-agent';
}

/**
 * Range les outils : → [{ ...outil, enfants: [...] }] au premier niveau. Un outil dont le parent est un Agent/Task de la
 * liste va dans ses `enfants` (dans l'ordre) ; un parent absent (message coupé, ancien format) le laisse au premier niveau.
 * Chaque sous-agent reçoit `sousAgent` : { nom, type, etat: 'en_cours' | 'fini' | 'erreur', actions }.
 */
export function grouperSousAgents(tools = []) {
  const parents = new Map(tools.filter(t => EST_SOUS_AGENT.test(t?.name || '')).map(t => [t.id, { ...t, enfants: [] }]));
  const out = [];
  for (const t of tools) {
    if (parents.has(t.id)) { out.push(parents.get(t.id)); continue; }
    const p = t.parent && parents.get(t.parent);
    if (p) p.enfants.push(t); else out.push(t);
  }
  for (const p of parents.values()) {
    const i = p.input || {};
    p.sousAgent = { nom: nomSousAgent(p), type: i.subagent_type || null, etat: p.result === undefined ? 'en_cours' : p.error ? 'erreur' : 'fini', actions: p.enfants.length };
  }
  return out;
}

/** Phrase de l'étape d'un sous-agent : « Sous-agent (general-purpose) : Lire 2 articles · 3 actions ». */
export function phraseSousAgent(sa) {
  return `Sous-agent${sa.type ? ` (${sa.type})` : ''} : ${sa.nom}${sa.actions ? ` · ${sa.actions} action${sa.actions > 1 ? 's' : ''}` : ''}${sa.etat === 'en_cours' ? ' · au travail' : ''}`;
}
