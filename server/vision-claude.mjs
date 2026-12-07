// Vision par Claude (abonnement) pour un agent qui ne voit pas les images (02/12, fil « Simulateur DCA » : sous agy, une
// image rendue par un outil MCP est « déchargée » dans ~/.gemini/…/steps/N/media_0.png, et la règle read_file(*) d'agy,
// indispensable pour que Gemini ne lise rien hors du garde, l'empêche de l'ouvrir — essai NAS du 02/12 : un « allow » ne
// passe pas devant ce « deny »). Claude Code regarde CE fichier seul : --allowedTools Read(<fichier>) et
// --permission-mode dontAsk (tout le reste refusé), sans outils de Jacquard, sans clé d'API (envSansCles).
// Modèle exact lu dans le résultat (modelUsage), comme pour tout autre tour (server/modele-trace.mjs).
import { dirname } from 'node:path';
import { tryJson } from './providers/proc.mjs';

export const MODELE_VISION = 'sonnet';
export const CONSIGNE_VISION = "Tu es les yeux d'un autre agent qui ne voit pas les images. Ouvre l'image avec Read, puis décris précisément ce qu'elle montre pour répondre à la question. Pour une capture de page ou une planche : textes illisibles (contraste, thème clair ou sombre), débordements, chevauchements, éléments coupés ou vides, graphiques vides, erreurs visibles ; dis aussi ce qui est correct. Sois factuel, en français, 15 lignes au plus. N'invente rien : si tu n'es pas sûr, dis-le.";

/** Arguments de claude -p pour regarder UNE image (exporté pour les tests). */
export function argsVision(fichier, { modele = MODELE_VISION } = {}) {
  return ['-p', '--output-format', 'json', '--model', modele, '--permission-mode', 'dontAsk', '--allowedTools', `Read(${fichier})`, '--add-dir', dirname(fichier), '--max-turns', '4', '--strict-mcp-config'];
}

/** → { description, modele_exact, verifie, source } */
export async function voirImage({ fichier, question = '', runLines, bin = 'claude', modele = MODELE_VISION, signal = AbortSignal.timeout(180000) }) {
  const prompt = `${CONSIGNE_VISION}\n\nImage : ${fichier}\nQuestion : ${question || 'Que montre cette image ? Y a-t-il un défaut visible ?'}`;
  let res = null;
  for await (const l of runLines(bin, argsVision(fichier, { modele }), { stdin: prompt, cwd: dirname(fichier), signal, sansClesApi: true, env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_WORKFLOWS: '1', CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1' } })) {
    const j = tryJson(l); if (j && (j.type === 'result' || 'result' in j)) res = j;
  }
  if (!res) throw new Error('pas de résultat de Claude');
  if (res.is_error) throw new Error(String(res.result || res.subtype || 'erreur Claude').slice(0, 300));
  const modeles = Object.keys(res.modelUsage || {});
  const exact = modeles.find(m => m.includes(modele)) || modeles.at(-1) || null;
  return { description: String(res.result || '').trim(), modele_exact: exact, verifie: modeles.length > 0, source: modeles.length ? 'flux claude result.modelUsage' : 'demandé, non vérifié' };
}

// Secours quand Claude ne peut pas regarder (06/12, fiche eac0d5a79143 : limite hebdomadaire de Claude, Gemini sans yeux,
// voir_image répondait « vision indisponible »). Codex voit les images (--image) : on lui joint CE fichier seul, bac à sable
// en lecture, sans outils de Jacquard. secours = liste déjà filtrée pour le projet (runner.secoursPour : rien pour un projet
// sensible, une autre personne ou un fil incognito ; Antigravity seul avec le dossier central relié, donc pas de Codex).
// Antigravity n'est pas pris : sa règle read_file(*) l'empêche d'ouvrir l'image (raison même de voir_image).
export const SYSTEME_VISION_SECOURS = "Tu es les yeux d'un autre agent qui ne voit pas les images. Tu ne modifies rien et tu n'exécutes rien.";
export const voientImages = secours => (secours || []).filter(c => c?.provider?.type === 'codex-cli' && typeof c.provider.chat === 'function');

/** → { description, modele_exact, verifie, source, par } ; erreur si aucun secours ne voit ou si tous échouent. */
export async function voirImageSecours({ fichier, question = '', secours = [], signal = AbortSignal.timeout(180000) }) {
  const voient = voientImages(secours);
  if (!voient.length) throw new Error('aucun moteur de secours qui voit les images pour ce projet');
  const dir = dirname(fichier), nom = fichier.replace(/\\/g, '/').split('/').pop();
  const prompt = `${CONSIGNE_VISION.replace("Ouvre l'image avec Read, puis décris", "Regarde l'image jointe, puis décris")}\n\nImage : ${nom}\nQuestion : ${question || 'Que montre cette image ? Y a-t-il un défaut visible ?'}\n\n[Pièces jointes, dans le dossier du projet : ${nom}. Lis-les avec Read si besoin.]`;
  let derniere = null;
  for (const { provider, model } of voient) {
    try {
      let texte = '', usage = null;
      for await (const ev of provider.chat({ prompt, history: [{ role: 'user', content: prompt }], systemPrompt: SYSTEME_VISION_SECOURS, model, cwd: dir, signal, agent: { imagesBases: [dir], effort: 'low', ephemeral: true } })) {
        if (ev.type === 'text') texte += ev.text; else if (ev.type === 'done') usage = ev.usage || null;
      }
      if (!texte.trim()) throw new Error(`${provider.nom || provider.id} : réponse vide`);
      return { description: texte.trim(), modele_exact: usage?.modele_exact || model || null, verifie: !!usage?.preuve_modele?.verifie,
        source: usage?.preuve_modele?.source || 'demandé, non vérifié', par: String(provider.nom || provider.id) };
    } catch (e) { derniere = e; }
  }
  throw derniere;
}
