// Fournisseur local compatible OpenAI : LM Studio, Ollama. Rien ne quitte le PC.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { modeleReel } from './proc.mjs';
import { masquerSortie } from '../masque-secrets.mjs';
import { elaguerMessagesOutils } from '../elagage.mjs';
import { reglagesFenetre, reflexionPlusBasse, appelsDepuisTexte, lireArguments, bornerSortie, estimerTokens, completionEnFlux } from '../local-reglages.mjs';
import { historiqueAvecImages, descripteurLocal } from '../images-jointes.mjs'; // #84

export function createOpenAILocal(cfg) {
  const base = cfg.url.replace(/\/$/, '');

  async function listModels(timeoutMs = 2500) {
    const r = await fetch(`${base}/models`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    return (j.data || []).map(m => m.id).filter(id => !/embed/i.test(id));
  }

  // Sonde légère (lot 1, 29/11 ; idée de Crush) : ne charge AUCUN modèle. Interroge l'API native de LM Studio (/api/v0/models :
  // état chargé ou non, fenêtre de contexte réellement chargée), à défaut /v1/models. Bornée par « timeout » (3 s) au total.
  async function sonde({ timeout = 3000 } = {}) {
    const signal = AbortSignal.timeout(timeout);
    const origine = base.replace(/\/v1\/?$/, '');
    const delai = `pas de réponse en ${Math.round(timeout / 1000)} s`;
    try {
      const r = await fetch(`${origine}/api/v0/models`, { signal });
      if (r.ok) {
        const j = await r.json();
        const llm = (j.data || []).filter(m => !/embed/i.test(m.id) && m.type !== 'embeddings');
        const charges = llm.filter(m => m.state === 'loaded');
        const ctx = charges.map(m => m.loaded_context_length).filter(n => n > 0);
        return { ok: llm.length > 0, joignable: true, detail: `${llm.length} modèle(s), ${charges.length} chargé(s)`, models: llm.map(m => m.id), charge: charges.map(m => m.id), vlm: llm.filter(m => m.type === 'vlm').map(m => m.id), contexte: ctx.length ? Math.min(...ctx) : null, contextes: Object.fromEntries(charges.filter(m => m.loaded_context_length > 0).map(m => [m.id, m.loaded_context_length])) };
      }
      if (r.status !== 404) return { ok: false, detail: `serveur en erreur (HTTP ${r.status})`, models: [] };
    } catch (e) { return { ok: false, detail: signal.aborted ? delai : `serveur injoignable sur ${base}`, models: [] }; }
    try { // Ollama, ou LM Studio ancien : pas d'API native
      const r = await fetch(`${base}/models`, { signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const ids = (j.data || []).map(m => m.id).filter(id => !/embed/i.test(id));
      return { ok: ids.length > 0, joignable: true, detail: `${ids.length} modèle(s)`, models: ids, charge: null, contexte: null };
    } catch (e) { return { ok: false, detail: signal.aborted ? delai : `serveur injoignable sur ${base}`, models: [] }; }
  }

  async function tryStart() {
    if (!cfg.demarrage) return false;
    const [cmd, ...args] = cfg.demarrage.split(/\s+/);
    await new Promise(resolve => {
      const p = spawn(cmd, args, { windowsHide: true, stdio: 'ignore', shell: true });
      p.on('close', resolve); p.on('error', resolve);
      setTimeout(resolve, 15000);
    });
    return true;
  }

  // Lot 3 (29/11) : avant un tour, le modèle à appeler et sa fenêtre RÉELLE. Le modèle demandé (ou modele_defaut) n'est
  // plus sur le disque (ex. qwen3.6 remplacé par qwen3.8) : on prend le modèle chargé plutôt qu'une erreur 404.
  async function preparerTour(model) {
    const voulu = modeleReel(model, cfg.modele_defaut) || undefined;
    let s = null; try { s = await sonde({ timeout: 3000 }); } catch {}
    let id = voulu;
    if (s?.ok && s.models?.length && voulu && !s.models.includes(voulu)) id = s.charge?.[0] || s.models[0];
    if (!id && s?.charge?.length) id = s.charge[0];
    const fenetre = Number(cfg.fenetre) > 0 ? Number(cfg.fenetre) : (s?.contextes?.[id] ?? (s?.charge?.length === 1 ? s.contexte : null));
    // #84 : le modèle voit-il les images ? « vision » de fournisseurs.yaml, sinon le type « vlm » de LM Studio.
    const vlm = s?.vlm || [];
    const vision = cfg.vision === true || (cfg.vision !== false && vlm.includes(id));
    return { id, fenetre, remplace: id !== voulu ? voulu : null, vision, vlm };
  }
  // #84 : images collées dans la conversation : jointes si le modèle voit, sinon décrites (modèle de vision local d'abord,
  // puis agent.decrireImage donné par le runner : abonnement, jamais pour un projet sensible ni un fil incognito).
  async function avecImages(msgs, { vision, vlm, agent }) {
    if (!agent.imagesBases?.length) return msgs;
    const decrire = vision ? null : vlm?.length ? descripteurLocal({ base, modele: vlm[0] }) : agent.decrireImage || null;
    return historiqueAvecImages(msgs, { bases: agent.imagesBases, vision, decrire });
  }
  // Réflexion (lot 3) : « reflexion » de fournisseurs.yaml (off | low | medium | high | xhigh), par défaut « low » quand le
  // modèle a des outils (boucle d'agent), sinon le défaut du serveur. « serveur » : rien n'est envoyé.
  const reflexionDe = agent => {
    const r = agent.reflexion ?? cfg.reflexion ?? (agent.localTools ? 'low' : null);
    return r && r !== 'serveur' ? String(r) : null;
  };

  return {
    ...cfg,
    supportsHistory: true,
    sonde,
    preparerTour,

    async status({ autostart = false } = {}) {
      const etat = (models, demarre = false) => ({
        ok: models.length > 0,
        joignable: true,
        detail: models.length ? (demarre ? 'serveur démarré, ' : '') + models.length + ' modèle(s)' : 'serveur joignable, aucun modèle de conversation annoncé',
        models,
      });
      try {
        const models = await listModels();
        return etat(models);
      } catch (e) {
        if (autostart && await tryStart()) {
          try {
            const models = await listModels(5000);
            return etat(models, true);
          } catch {}
        }
        return { ok: false, joignable: false, detail: `serveur injoignable sur ${base}${cfg.demarrage ? ' (démarrage auto possible)' : ''}`, models: cfg.modele_defaut ? [cfg.modele_defaut] : [] };
      }
    },

    /** history : [{role, content}] complet, déjà préfixé du prompt système. */
    async *chat({ history, model, signal, agent = {} }) {
      const st = await this.status({ autostart: true });
      if (!st.joignable) throw new Error(st.detail);
      // Avec outils (fichiers du projet, archive) : boucle d'agent, Jacquard exécute chaque outil demandé.
      if (agent.localTools) {
        const t = agent.localTools;
        // Fermer les ponts sur annulation débloque leurs requêtes MCP, y compris pendant leur démarrage.
        const fermerSurArret = () => t.fermer?.();
        signal?.addEventListener('abort', fermerSurArret, { once: true });
        try {
        signal?.throwIfAborted();
        await t.preparer?.(signal);
        signal?.throwIfAborted();
        let msgs = [...history];
        if (agent.extraSystem && msgs[0]?.role === 'system') msgs[0] = { role: 'system', content: msgs[0].content + '\n\n' + agent.extraSystem };
        const { id: modele, fenetre, remplace, vision, vlm } = await preparerTour(model);
        msgs = await avecImages(msgs, { vision, vlm, agent });
        if (remplace) yield { type: 'thinking', text: `(modèle « ${remplace} » absent de LM Studio : ${modele} utilisé)\n` };
        // Bornes tirées de la fenêtre réelle (lot 3) : élagage, taille des sorties d'outils, limite avant bilan forcé.
        const R = reglagesFenetre(fenetre);
        const maxAppels = agent.maxAppelsOutils || cfg.max_appels_outils || 10;
        let effort = reflexionDe(agent);
        // Trace du modèle (02/12) : modele_exact = champ « model » des réponses réelles du serveur ; l'id demandé seulement en repli (non vérifié).
        const usage = { input_tokens: 0, output_tokens: 0, ...(fenetre ? { fenetre } : {}), modele_demande: modele, modele_exact: modele, modeles_vus: [], preuve_modele: { source: 'demandé (champ model de la requête)', verifie: false }, format: { natifs: 0, texte: 0, invalides: 0 }, appels_modele: 0 };
        let relanceFaite = false, conclure = false, nbAuDernier = 0;
        const noms = () => new Set(t.defs.map(d => d.name));
        const dossier = agent.dossierSorties || join(tmpdir(), 'jacquard', 'sorties-locales');
        for (let tour = 0; tour <= maxAppels; tour++) {
          // Élagage des vieilles sorties d'outils de CE tour, d'après la fenêtre réelle (25 % protégés, gain ≥ 5 %) : texte
          // complet sur disque (agent.dossierSorties, sinon dossier temporaire du serveur), renvoi dans l'historique.
          // Taille du prochain appel ≈ entrée réelle du dernier appel + ce qui a été ajouté depuis (réponse, sorties d'outils).
          let prochain = usage.dernier_appel_entree != null ? usage.dernier_appel_entree + estimerTokens(msgs.slice(nbAuDernier)) : estimerTokens(msgs);
          prochain -= elaguerMessagesOutils(msgs, { dossier, protegerTokens: R.protegerTokens, gainMinTokens: R.gainMinTokens }).gain_tokens || 0;
          // Contexte presque plein (85 % de la fenêtre) : élagage serré ; s'il ne suffit pas, plus d'outil, bilan demandé.
          if (R.limiteTokens && prochain > R.limiteTokens) {
            prochain -= elaguerMessagesOutils(msgs, { dossier, protegerTokens: Math.round(R.fenetre * 0.1), gainMinTokens: 1 }).gain_tokens || 0;
            if (prochain > R.limiteTokens) conclure = true;
          }
          if (tour === maxAppels) conclure = true;
          if (conclure && msgs.at(-1)?.role !== 'user') msgs.push({ role: 'user', content: tour === maxAppels
            ? 'Limite d\'appels d\'outils atteinte pour ce tour : n\'appelle plus d\'outil. Fais maintenant le bilan : ce qui est fait (vérifié), ce qui reste.'
            : 'Le contexte du modèle local est presque plein : n\'appelle plus d\'outil. Fais maintenant le bilan : ce qui est fait (vérifié), ce qui reste, où reprendre.' });
          const corps = { model: modele, messages: msgs, ...(effort ? { reasoning_effort: effort } : {}),
            ...(conclure ? {} : { tools: t.defs.map(d => ({ type: 'function', function: d })), tool_choice: 'auto' }) };
          nbAuDernier = msgs.length;
          // En flux (lot 3) : un appel de plus de 5 min ne coupe plus (« fetch failed » de l'essai du 29/11).
          const j = await completionEnFlux(`${base}/chat/completions`, corps, { signal });
          usage.appels_modele++;
          if (j.model) { usage.modele_exact = j.model; if (!usage.modeles_vus.includes(j.model)) usage.modeles_vus.push(j.model); usage.preuve_modele = { source: 'réponse du serveur local (champ model)', verifie: true }; }
          usage.input_tokens += j.usage?.prompt_tokens || 0; usage.output_tokens += j.usage?.completion_tokens || 0;
          // Taille du contexte = entrée du DERNIER appel (pas la somme du tour) : c'est elle qui déclenche la compaction.
          if (j.usage?.prompt_tokens != null) usage.dernier_appel_entree = j.usage.prompt_tokens;
          const ch = j.choices?.[0] || {};
          const m = ch.message || {};
          const think = m.reasoning_content ?? m.reasoning;
          if (think) yield { type: 'thinking', text: think + '\n' };
          let appels = m.tool_calls || [];
          let texte = m.content || '';
          usage.format.natifs += appels.length;
          // Appel écrit en texte (« tool shim ») : exécuté comme un appel natif.
          if (!appels.length && !conclure) { const s = appelsDepuisTexte(texte, noms()); if (s.appels.length) { appels = s.appels; texte = s.reste; usage.format.texte += s.appels.length; } }
          if (!appels.length) {
            // Réflexion coupée (fenêtre pleine pendant la réflexion, rien d'écrit) : JAMAIS de « continue » ; on relance UNE fois
            // la même demande avec une réflexion plus basse.
            if (ch.finish_reason === 'length' && !texte.trim() && !relanceFaite) {
              relanceFaite = true; effort = reflexionPlusBasse(effort) || 'off';
              yield { type: 'thinking', text: `(réflexion coupée par la limite : même demande relancée avec une réflexion « ${effort} »)\n` };
              tour--; continue;
            }
            if (ch.finish_reason === 'length' && !texte.trim()) texte = '(Réponse coupée : la réflexion du modèle local a rempli sa fenêtre de contexte. Découpe la demande, fichier par fichier.)';
            yield { type: 'text', text: texte };
            break;
          }
          msgs.push({ role: 'assistant', content: texte, tool_calls: appels });
          for (const tc of appels) {
            const name = tc.function?.name;
            const { args, erreur } = lireArguments(tc.function?.arguments);
            yield { type: 'tool', id: tc.id, name, input: args || {}, phrase: t.phrase(name, args || {}) };
            signal?.throwIfAborted();
            let out, error = false;
            if (erreur) { usage.format.invalides++; out = `Erreur de format : ${erreur}. Renvoie l'appel de ${name} avec des arguments JSON valides.`; error = true; }
            else { try { out = String(await t.exec(name, args, { id: tc.id })); } catch (e) { out = `Refusé : ${e.message}`; error = true; } }
            signal?.throwIfAborted();
            out = masquerSortie(out); // secrets masqués avant d'arriver au modèle (server/masque-secrets.mjs)
            yield { type: 'tool_result', id: tc.id, error, text: out.slice(0, 2000) };
            msgs.push({ role: 'tool', tool_call_id: tc.id, content: bornerSortie(out, R.maxSortieCar) });
          }
        }
        yield { type: 'done', usage };
        return;
        } finally {
          signal?.removeEventListener('abort', fermerSurArret);
          t.fermer?.();
        }
      }
      const { id: modeleSimple, fenetre: fenetreSimple, vision: visionSimple, vlm: vlmSimple } = await preparerTour(model);
      history = await avecImages(history, { vision: visionSimple, vlm: vlmSimple, agent });
      const effortSimple = reflexionDe(agent);
      const r = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: modeleSimple, messages: history, stream: true, stream_options: { include_usage: true }, ...(effortSimple ? { reasoning_effort: effortSimple } : {}) }),
        signal,
      });
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status} : ${await r.text().catch(() => '')}`);

      const dec = new TextDecoder();
      let buf = '';
      let usage = null, modeleVu = null;
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          let j; try { j = JSON.parse(data); } catch { continue; }
          if (j.model) modeleVu = String(j.model);
          if (j.usage) usage = { input_tokens: j.usage.prompt_tokens, output_tokens: j.usage.completion_tokens, dernier_appel_entree: j.usage.prompt_tokens, ...(fenetreSimple ? { fenetre: fenetreSimple } : {}) };
          const d = j.choices?.[0]?.delta || {};
          const think = d.reasoning_content ?? d.reasoning;
          if (think) yield { type: 'thinking', text: think };
          if (d.content) yield { type: 'text', text: d.content };
        }
      }
      // Trace du modèle (02/12) : champ « model » des morceaux réels ; sinon l'id demandé, marqué non vérifié.
      const trace = modeleVu ? { modele_exact: modeleVu, modeles_vus: [modeleVu], preuve_modele: { source: 'réponse du serveur local (champ model)', verifie: true } }
        : { modele_exact: modeleSimple, preuve_modele: { source: 'demandé (champ model de la requête)', verifie: false } };
      yield { type: 'done', usage: { ...(usage || {}), modele_demande: modeleSimple, ...trace } };
    },
  };
}
