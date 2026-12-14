// Contexte projet vivant (A7, 26/11) : un résumé par projet, tenu à jour tout seul, dans le CONTEXTE.md existant.
//
// - Le bloc automatique est délimité dans CONTEXTE.md par deux marqueurs ; le reste du fichier appartient à l’utilisateur et
//   n'est jamais touché par la mise à jour automatique.
// - Rubriques : État actuel ; Décisions ; Points ouverts / prochaines étapes ; Environnement (Windows / Ubuntu, machine,
//   chemins, commandes utiles) ; puis la date de mise à jour et les sources (fils, messages).
// - Mise à jour INCRÉMENTALE par un petit modèle (rôle « resume » : Haiku par l'abonnement, sinon local) : le bloc
//   précédent + seulement ce qui est arrivé depuis (messages après le curseur, résumés de contexte, tâches finies).
// - Déclenchée après une activité significative (fin de tour avec actions, fin de tâche, compaction, commit), regroupée
//   (attente de quelques secondes, au plus une fois toutes les N minutes par projet).
// - Si l’utilisateur a modifié le bloc à la main depuis la dernière écriture automatique, il n'est PAS écrasé : la nouvelle
//   version est gardée comme « proposition » qu'il accepte (ou non) dans l'onglet Contexte.
// Séparé des leçons et de la mémoire du projet (memoire.md, AGENTS.md : gérés ailleurs, non modifiés ici).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { hostname, platform, release } from 'node:os';
import { chaineDeFond, texteBascule, secoursPermis, estQuota } from './fond-secours.mjs';

export const DEBUT = '<!-- contexte-auto:debut (mis à jour par Jacquard ; tes modifications ici sont respectées) -->';
export const FIN = '<!-- contexte-auto:fin -->';
const RE_BLOC = /<!-- contexte-auto:debut[^>]*-->\n?([\s\S]*?)\n?<!-- contexte-auto:fin -->/;
const h = t => createHash('sha256').update(String(t ?? '').trim()).digest('hex').slice(0, 16);

export function extraireBloc(texte) { const m = RE_BLOC.exec(String(texte || '')); return m ? m[1].trim() : null; }
export function remplacerBloc(texte, bloc) {
  const b = `${DEBUT}\n${bloc.trim()}\n${FIN}`;
  return RE_BLOC.test(texte) ? texte.replace(RE_BLOC, () => b) : `${String(texte || '').replace(/\s*$/, '')}\n\n${b}\n`;
}

const CONSIGNE = `Tu tiens à jour le CONTEXTE d'un projet : une fiche courte qu'un agent lit pour reprendre le travail sans relire l'historique.
On te donne la fiche actuelle et ce qui s'est passé DEPUIS. Réécris la fiche complète, à jour, en Markdown, 40 lignes au plus, avec exactement ces rubriques :
### État actuel
### Décisions
### Points ouverts / prochaines étapes
### Environnement (système, machine, chemins, commandes utiles)
Garde ce qui reste vrai, retire ce qui est fini ou contredit, ajoute le nouveau. Recopie à l'identique les valeurs précises (chemins, commandes, noms, identifiants). N'invente rien ; rubrique sans information : « (rien de connu) ». Pas de préambule, pas de date.`;

export function createContexteProjet({ db, contexte, resolveChain, emit = () => {}, logActivity = () => {}, getRegles = () => ({}), maintenant = () => new Date(),
  secours = () => [], ecarte = () => null, noterEchec = () => null }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS contexte_projet (project_id TEXT PRIMARY KEY, curseur INTEGER NOT NULL DEFAULT 0, maj_le TEXT, sources TEXT,
    hash_ecrit TEXT, ecrit_le TEXT, manuel_le TEXT, proposition TEXT, proposition_le TEXT, modele TEXT)`);
  // #124 (30/11) : hash_manuel = empreinte du bloc modifié à la main (pour dater une NOUVELLE modification) ;
  // manuel_remplace = copie du bloc manuel remplacé quand sa priorité a expiré (rien n'est perdu).
  for (const c of ['hash_manuel TEXT', 'manuel_remplace TEXT', 'manuel_remplace_le TEXT']) { try { db.raw.exec(`ALTER TABLE contexte_projet ADD COLUMN ${c}`); } catch {} }
  const R = () => getRegles().contexte_projet || {};
  const etat = pid => db.raw.prepare(`SELECT * FROM contexte_projet WHERE project_id = ?`).get(pid) || { project_id: pid, curseur: 0 };
  const COLS = ['curseur', 'maj_le', 'sources', 'hash_ecrit', 'ecrit_le', 'manuel_le', 'proposition', 'proposition_le', 'modele', 'hash_manuel', 'manuel_remplace', 'manuel_remplace_le'];
  const sauver = (pid, f) => {
    const e = { ...etat(pid), ...f };
    db.raw.prepare(`INSERT INTO contexte_projet(project_id, ${COLS.join(', ')}) VALUES (?, ${COLS.map(() => '?').join(', ')})
      ON CONFLICT(project_id) DO UPDATE SET ${COLS.map(c => `${c} = excluded.${c}`).join(', ')}`)
      .run(pid, ...COLS.map(c => c === 'curseur' ? e.curseur || 0 : e[c] ?? null));
  };
  // Priorité d'une modification manuelle du bloc : N jours (défaut 3). Avant le 30/11 elle était SANS FIN : tant que la
  // proposition n'était pas acceptée, CONTEXTE.md n'était plus jamais réécrit (jacquard-next : figé depuis le 26/11 alors que
  // le projet travaillait tous les jours, une proposition refaite toutes les 10 min sans être vue).
  const joursManuel = () => { const j = Number(R().priorite_manuelle_jours); return Number.isFinite(j) && j >= 0 ? j : 3; };
  const fichier = pid => join(contexte.projectDir(pid), 'CONTEXTE.md');
  const lire = pid => { try { return readFileSync(fichier(pid), 'utf8'); } catch { return ''; } };

  /** l’utilisateur a écrit CONTEXTE.md (onglet Contexte) : s'il a changé le bloc automatique, on le note (prioritaire). */
  function noterEcritureManuelle(pid, nouveau) {
    const e = etat(pid);
    if (!e.hash_ecrit) return false;
    const bloc = extraireBloc(nouveau);
    if (bloc !== null && h(bloc) === e.hash_ecrit) return false;
    sauver(pid, { manuel_le: maintenant().toISOString(), hash_manuel: bloc === null ? 'retire' : h(bloc) });
    return true;
  }

  // Ce qui s'est passé depuis le curseur : messages des fils du projet (pas incognito, pas masqués), résumés, tâches.
  function nouveautes(pid, curseur) {
    const msgs = db.raw.prepare(`SELECT m.id, m.thread_id, m.role, m.author, m.content, m.meta, m.created_at, t.title FROM messages m JOIN threads t ON t.id = m.thread_id
      WHERE t.project_id = ? AND t.incognito = 0 AND m.id > ? AND m.masque IS NULL ORDER BY m.id LIMIT 400`).all(pid, curseur);
    const taches = db.raw.prepare(`SELECT id, titre, etat, updated_at FROM tasks WHERE project_id = ? AND updated_at > COALESCE(?, '') ORDER BY id DESC LIMIT 20`).all(pid, etat(pid).maj_le || null);
    return { msgs, taches };
  }
  function environnement(pid) {
    const dossiers = contexte.dossiersProjet(pid).map(d => `${d.reel}${d.base ? ' (dossier de travail)' : d.ecriture ? ' (écriture)' : ' (lecture)'}`);
    return `Machine de Jacquard : ${hostname()} (${platform() === 'win32' ? 'Windows' : platform() === 'linux' ? 'Linux / Ubuntu ou conteneur' : platform()} ${release()}). Dossier du projet : ${contexte.projectDir(pid)}.${dossiers.length ? ` Dossiers donnés : ${dossiers.join(' ; ')}.` : ''}`;
  }
  const texteMsg = m => {
    let outils = '';
    try { const t = JSON.parse(m.meta || '{}').tools || []; if (t.length) outils = `\n(Actions : ${t.slice(0, 12).map(x => x.fichier ? `${x.phrase || x.name} (${x.fichier})` : x.phrase || x.name).join(' ; ')})`; } catch {}
    try { const c = JSON.parse(m.meta || '{}').compaction; if (c?.resume) return `[Résumé de contexte du fil « ${m.title} »]\n${c.resume.slice(0, 3000)}`; } catch {}
    if (m.role === 'evenement') return null;
    return `[#${m.id} ${m.role === 'user' ? (m.author === 'proprio' ? 'L’utilisateur' : m.author) : 'agent'} · fil « ${m.title} »]\n${m.content.slice(0, 1500)}${outils}`;
  };

  const enCours = new Map(); // projet → promesse
  /** Met à jour le bloc (incrémental). force = même sans nouveauté. Renvoie { ecrit | propose | rien, bloc }. */
  function mettreAJour(pid, { force = false, raison = 'activité' } = {}) {
    if (enCours.has(pid)) return enCours.get(pid);
    const p = (async () => {
      const projet = db.getProject(pid);
      if (!projet) throw new Error('projet inconnu');
      const e = etat(pid);
      const { msgs, taches } = nouveautes(pid, e.curseur || 0);
      const blocs = msgs.map(texteMsg).filter(Boolean);
      if (!blocs.length && !taches.length && !force) return { resultat: 'rien' };
      const actuel = extraireBloc(lire(pid));
      const base = actuel ?? (e.proposition || '');
      const prompt = `Projet : ${projet.name} (id ${pid})${projet.but ? ` — but : ${projet.but}` : ''}\n\nFiche actuelle :\n<<<\n${base ? base.replace(/\n_Mis à jour[\s\S]*$/, '') : '(vide : c\'est la première fiche ; pars du CONTEXTE.md ci-dessous)'}\n>>>\n${!base ? `\nCONTEXTE.md (écrit par l’utilisateur) :\n<<<\n${lire(pid).slice(0, 4000)}\n>>>\n` : ''}\nEnvironnement connu : ${environnement(pid)}\n\nNouveautés depuis la dernière mise à jour (${blocs.length} message(s)) :\n<<<\n${blocs.join('\n\n').slice(-60000) || '(aucun message)'}\n>>>${taches.length ? `\n\nTâches : ${taches.map(t => `#${t.id} ${t.titre} → ${t.etat}`).join(' ; ')}` : ''}\n\nRéécris la fiche à jour.`;
      // Secours hors Claude (06/12) : limite hebdomadaire de Claude → Gemini puis Codex, bascule tracée.
      let sec = []; try { sec = secours(projet) || []; } catch {} // filtrés pour CE projet (sensible : aucun)
      const chain = chaineDeFond(resolveChain('auto', { role: 'resume', project: projet }), { secours: sec, ecarte });
      let texte = '', modele = null, err = null, precedent = null, quotaVu = false;
      for (const [i, { provider, model }] of chain.entries()) {
        if (!secoursPermis(chain, i, { quotaVu })) continue;
        const st = chain.length > 1 || provider.type === 'codex-cli' ? await provider.status().catch(() => ({ ok: false })) : { ok: true };
        if (!st.ok) continue;
        const sansOutils = provider.type === 'codex-cli' && st.capacites?.natif?.ok === false;
        if (sansOutils && !st.capacites.contexteNas) {
          err = new Error('Contexte NAS désactivé et bac natif indisponible');
          continue;
        }
        if (precedent) logActivity({ project_id: pid, agent: 'jacquard', texte: texteBascule({ tache: 'Contexte projet', de: precedent, vers: { provider, model }, raison: precedent.raison }) });
        const t0 = Date.now(); let usage = null, out = '';
        try {
          const req = provider.supportsHistory ? { history: [{ role: 'system', content: CONSIGNE }, { role: 'user', content: prompt }] } : { prompt };
          const agent = sansOutils ? { verificationNas: true, sandbox: 'read-only', effort: 'low' } :
            provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort: 'low' } : {};
          for await (const ev of provider.chat({ ...req, systemPrompt: CONSIGNE, model, cwd: contexte.projectDir(pid), agent })) {
            if (ev.type === 'text') out += ev.text; else if (ev.type === 'done') { usage = ev.usage; if (!out.trim() && ev.final) out = ev.final; }
          }
          db.addRun({ project_id: pid, kind: 'contexte_projet', provider: provider.id, model, niveau: 'lecture', duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(), input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cache_ecrit: usage?.cache_ecrit, cost_equiv_usd: usage?.cost_equiv_usd, modele_exact: usage?.modele_exact, appels: usage?.appels, session_id: usage?.session_id, model_usage_session: usage?.model_usage_session });
          if (out.trim()) { texte = out.trim(); modele = `${provider.id}${model ? ' ' + model : ''}${usage?.modele_exact ? ` (${usage.modele_exact})` : ''}`; break; }
          err = new Error('réponse vide');
        } catch (x) { err = x; try { noterEchec(provider, x?.message || String(x)); } catch {} precedent = { provider, model, raison: x?.message || String(x) }; if (estQuota(x)) quotaVu = true; db.addRun({ project_id: pid, kind: 'contexte_projet', provider: provider.id, model, ok: false, erreur: x.message, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString() }); }
      }
      if (!texte) throw new Error(`mise à jour du contexte impossible : ${err?.message || 'aucun modèle'}`);
      const fils = [...new Set(msgs.map(m => m.thread_id))];
      const sources = { fils: fils.slice(0, 20).map(id => ({ id, titre: msgs.find(m => m.thread_id === id)?.title })), messages: msgs.length ? [msgs[0].id, msgs.at(-1).id] : [], taches: taches.map(t => t.id), raison };
      const maj = maintenant().toISOString();
      const pied = `\n\n_Mis à jour automatiquement le ${new Date(maj).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })} (${raison}) · sources : ${sources.fils.map(f => `« ${f.titre || f.id} »`).join(', ') || '—'}${sources.messages.length ? `, messages #${sources.messages[0]}–#${sources.messages[1]}` : ''}._`;
      const bloc = texte.slice(0, 6000) + pied;
      const curseur = msgs.length ? msgs.at(-1).id : e.curseur || 0;
      // Priorité à l’utilisateur : bloc modifié (ou retiré) à la main depuis la dernière écriture → proposition seulement.
      const manuel = e.hash_ecrit && (e.manuel_le && (!e.ecrit_le || e.manuel_le > e.ecrit_le) || actuel === null || h(actuel) !== e.hash_ecrit);
      // Date de la modification manuelle : celle déjà notée si le bloc n'a pas rechangé depuis (ou si l'empreinte n'était pas
      // encore suivie, avant le 30/11), sinon maintenant (nouvelle modification : la priorité repart pour N jours).
      const hashActuel = actuel === null ? 'retire' : h(actuel);
      const debutManuel = e.manuel_le && (e.hash_manuel == null || e.hash_manuel === hashActuel) ? e.manuel_le : maj;
      // Expirée : la fiche est réécrite. Elle part du bloc de l’utilisateur (« base » ci-dessus) : ses ajouts sont repris par le
      // modèle, et le bloc remplacé est gardé tel quel (manuel_remplace). Bloc RETIRÉ à la main : respecté sans limite.
      const expire = !!manuel && actuel !== null && Date.parse(maj) - Date.parse(debutManuel) > joursManuel() * 86400e3;
      if (manuel && !expire) {
        sauver(pid, { curseur, maj_le: maj, sources: JSON.stringify(sources), proposition: bloc, proposition_le: maj, modele, manuel_le: debutManuel, hash_manuel: hashActuel });
        logActivity({ project_id: pid, agent: 'jacquard', texte: 'Contexte projet : mise à jour proposée (tu as modifié le bloc à la main, il n\'est pas écrasé)' });
        emit({ type: 'contexte_projet', project_id: pid, etat: 'propose' });
        return { resultat: 'propose', bloc };
      }
      writeFileSync(fichier(pid), remplacerBloc(lire(pid), bloc), 'utf8');
      sauver(pid, { curseur, maj_le: maj, sources: JSON.stringify(sources), hash_ecrit: h(bloc), ecrit_le: maj, proposition: null, proposition_le: null, modele,
        ...(expire ? { manuel_le: null, hash_manuel: null, manuel_remplace: actuel, manuel_remplace_le: maj } : {}) });
      logActivity({ project_id: pid, agent: 'jacquard', texte: expire
        ? `Contexte projet mis à jour (${raison}) : ta modification à la main du ${new Date(debutManuel).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })} a servi de base (proposition non acceptée depuis plus de ${joursManuel()} jours) ; l'ancien bloc est gardé`
        : `Contexte projet mis à jour (${raison}, ${msgs.length} message(s) nouveaux)` });
      emit({ type: 'contexte_projet', project_id: pid, etat: 'ecrit' });
      return { resultat: 'ecrit', bloc };
    })();
    enCours.set(pid, p);
    p.finally(() => enCours.delete(pid)).catch(() => {});
    return p;
  }

  /** l’utilisateur accepte la proposition : elle devient le bloc (et la priorité manuelle est levée). */
  function accepter(pid) {
    const e = etat(pid);
    if (!e.proposition) throw new Error('aucune proposition en attente');
    writeFileSync(fichier(pid), remplacerBloc(lire(pid), e.proposition), 'utf8');
    sauver(pid, { hash_ecrit: h(e.proposition), ecrit_le: maintenant().toISOString(), manuel_le: null, hash_manuel: null, proposition: null, proposition_le: null });
    emit({ type: 'contexte_projet', project_id: pid, etat: 'ecrit' });
  }

  // Déclencheurs regroupés : attente courte (les événements d'une même activité n'en font qu'un), et au plus une mise
  // à jour toutes les N minutes par projet.
  const minuteurs = new Map(), derniere = new Map();
  function signaler(pid, raison = 'activité') {
    if (!pid || R().actif === false || db.getProject(pid)?.sensible && !R().sensible) return;
    if (minuteurs.has(pid)) return;
    const ecart = (R().intervalle_min ?? 10) * 60e3, attente = (R().attente_s ?? 20) * 1000;
    const prochaine = Math.max(attente, (derniere.get(pid) || 0) + ecart - Date.now());
    const tm = setTimeout(() => {
      minuteurs.delete(pid); derniere.set(pid, Date.now());
      mettreAJour(pid, { raison }).catch(e => logActivity({ project_id: pid, agent: 'jacquard', texte: `Contexte projet : ${e.message}`, niveau: 'alerte' }));
    }, prochaine);
    tm.unref?.();
    minuteurs.set(pid, tm);
  }

  /** Pour les agents (lire_contexte_projet) et les fiches de passation : le CONTEXTE.md, plafonné (~1 000 tokens). */
  function pourAgent(pid, max = 4000) {
    const t = lire(pid), e = etat(pid);
    return { projet: pid, maj_le: e.maj_le || null, contexte: t.length > max ? t.slice(0, max) + '\n(…tronqué)' : t, sources: e.sources ? JSON.parse(e.sources) : null };
  }
  function info(pid) { const e = etat(pid); return { maj_le: e.maj_le || null, ecrit_le: e.ecrit_le || null, sources: e.sources ? JSON.parse(e.sources) : null, manuel_le: e.manuel_le || null, proposition: e.proposition || null, proposition_le: e.proposition_le || null, modele: e.modele || null, en_cours: enCours.has(pid), prevue: minuteurs.has(pid),
    priorite_manuelle_jours: joursManuel(), manuel_remplace: e.manuel_remplace || null, manuel_remplace_le: e.manuel_remplace_le || null }; }

  /** Santé (#124) : projets actifs dont CONTEXTE.md n'a pas été RÉÉCRIT depuis plus de `jours` alors qu'ils ont eu de
   *  l'activité (messages non incognito) depuis. Cause donnée pour chacun. Lecture seule. */
  function enRetard({ jours = 3, a = maintenant().getTime() } = {}) {
    const limite = new Date(a - jours * 86400e3).toISOString();
    const l = db.raw.prepare(`SELECT p.id, p.sensible, MAX(m.created_at) dernier FROM projects p JOIN threads t ON t.project_id = p.id JOIN messages m ON m.thread_id = t.id
      WHERE p.archive = 0 AND t.incognito = 0 AND m.masque IS NULL GROUP BY p.id`).all();
    const out = [];
    for (const p of l) {
      if (p.sensible && !R().sensible) continue;
      const e = etat(p.id), ecrit = e.ecrit_le || null;
      if (ecrit && (ecrit >= limite || p.dernier <= ecrit)) continue;
      if (!ecrit && p.dernier < limite) continue; // jamais écrit, mais rien de récent non plus
      out.push({ project_id: p.id, ecrit_le: ecrit, maj_le: e.maj_le || null, dernier_message: p.dernier,
        cause: !ecrit ? (e.proposition ? 'proposition jamais acceptée' : 'jamais mis à jour') : e.manuel_le ? `priorité manuelle depuis le ${e.manuel_le.slice(0, 10)}` : e.proposition ? 'proposition en attente' : 'aucune mise à jour déclenchée' });
    }
    return out;
  }

  return { mettreAJour, signaler, accepter, noterEcritureManuelle, pourAgent, info, enRetard, extraireBloc };
}
