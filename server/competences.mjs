// Skills de Jacquard (comme les skills de Claude Code) : des méthodes chargées À LA DEMANDE par l'agent, selon leur
// description (seules les descriptions sont dans le contexte ; le texte complet est lu quand l'agent en a besoin).
// Trois portées : intégrées (plugin/ du code, changent avec les versions), Jacquard (data/competences, modifiables par
// l’utilisateur), projet (data/competences-projets/<id>, valables pour le projet et ses sous-projets). Les agents ne peuvent
// pas les écrire eux-mêmes : ils PROPOSENT une skill. Depuis le 29/11 (auto-amélioration, server/auto-amelioration.mjs),
// c'est le SERVEUR qui l'écrit, après contrôles automatiques, marquée « auto: true » et versionnée (SKILL.md.avant-*).
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, renameSync, cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const NOM = /^[a-z0-9][a-z0-9-]{1,39}$/;

export function createCompetences({ root, dataDir, db, dossiersProjet = () => [] }) {
  const integrees = join(root, 'plugin');
  const perso = join(dataDir, 'competences');
  const projetDir = id => join(dataDir, 'competences-projets', id);
  const propositions = join(dataDir, 'competences-propositions');

  // Un dossier de skills est un plugin Claude Code : .claude-plugin/plugin.json + skills/<nom>/SKILL.md.
  function assurerPlugin(dir, nom, description) {
    const f = join(dir, '.claude-plugin', 'plugin.json');
    if (!existsSync(f)) { mkdirSync(join(dir, '.claude-plugin'), { recursive: true }); mkdirSync(join(dir, 'skills'), { recursive: true }); writeFileSync(f, JSON.stringify({ name: nom, version: '1.0.0', description }, null, 1)); }
  }
  const portees = project_id => [
    { portee: 'integree', titre: 'Intégrées à Jacquard', dir: integrees, modifiable: false },
    // Skills du dépôt de Jacquard lui-même (.agents/skills : extraire-faits-conversation, corpus-proprio…), citées par les
    // consignes des routines : avant le 30/11, lire_skill répondait « skill inconnue » (fiche Évolution 65e48ec8a463).
    { portee: 'depot-jacquard', titre: 'Du dépôt de Jacquard (.agents/skills)', dir: join(root, '.agents'), modifiable: false },
    { portee: 'jacquard', titre: 'Les tiennes (tout Jacquard)', dir: perso, modifiable: true },
    ...(project_id ? db.ancestors(project_id).filter(p => p.parent_id).map(p => ({ portee: `projet:${p.id}`, titre: `Projet « ${p.name} »`, dir: projetDir(p.id), modifiable: true })) : []),
  ];
  function dirDe(portee) {
    if (portee === 'jacquard') { assurerPlugin(perso, 'jacquard-perso', 'Skills écrites par l’utilisateur, pour tout Jacquard.'); return perso; }
    const m = /^projet:([\w-]+)$/.exec(portee || '');
    if (m && db.getProject(m[1])) { const d = projetDir(m[1]); assurerPlugin(d, `projet-${m[1]}`.slice(0, 60), `Skills du projet ${m[1]}.`); return d; }
    throw new Error('portée : jacquard ou projet:<id>');
  }
  const analyser = texte => {
    const fm = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(String(texte).replace(/\r\n/g, '\n'));
    if (!fm) return { description: '', corps: texte, auto: false };
    const desc = /^description:\s*(.*)$/m.exec(fm[1]);
    // Bibliothèque (lot 7) : « roles: codeur, relecteur » et « mots: … » facultatifs, pour la recherche (server/catalogue.mjs).
    const champ = k => { const m = new RegExp(`^${k}:\\s*\\[?([^\\]\\n]*)\\]?\\s*$`, 'm').exec(fm[1]); return m ? m[1].split(',').map(x => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : []; };
    // Skills vivants (30/11) : « categorie: » (groupe de concurrents), « origine: importe » + « source: » + « licence: » (veille).
    const un = k => { const m = new RegExp(`^${k}:\\s*(.*?)\\s*$`, 'm').exec(fm[1]); return m ? m[1] : ''; };
    return { description: desc ? desc[1].trim() : '', corps: fm[2], auto: /^auto:\s*true\s*$/m.test(fm[1]), roles: champ('roles'), mots: champ('mots'),
      ...(un('categorie') ? { categorie: un('categorie') } : {}),
      // Routage par spécialité (02/12, server/routage-skills.mjs) : moteur préféré, secours, moteurs essayés de temps en temps.
      ...(un('moteur') ? { moteur: un('moteur') } : {}), ...(un('effort') ? { effort: un('effort') } : {}), ...(un('effort_max') ? { effort_max: un('effort_max') } : {}), ...(champ('secours').length ? { secours: champ('secours') } : {}), ...(champ('explorer').length ? { explorer: champ('explorer') } : {}), ...(un('origine') === 'importe' ? { importe: true, source: un('source'), licence: un('licence') } : {}) };
  };
  function lister(project_id) {
    if (project_id) { try { depot(project_id); } catch {} }
    const extra = project_id && existsSync(join(dataDir, 'competences-depots', project_id)) ? [{ portee: 'depot', titre: 'Du dépôt du projet (.agents/skills)', dir: join(dataDir, 'competences-depots', project_id), modifiable: false }] : [];
    return [...portees(project_id), ...extra].flatMap(p => {
      const d = join(p.dir, 'skills');
      if (!existsSync(d)) return [];
      return readdirSync(d, { withFileTypes: true }).filter(x => x.isDirectory() && existsSync(join(d, x.name, 'SKILL.md'))).map(x => {
        const a = analyser(readFileSync(join(d, x.name, 'SKILL.md'), 'utf8'));
        return { nom: x.name, description: a.description, portee: p.portee, titre_portee: p.titre, modifiable: p.modifiable, taille: a.corps.length, ...(a.auto ? { auto: true } : {}), ...(a.roles?.length ? { roles: a.roles } : {}), ...(a.mots?.length ? { mots: a.mots } : {}), ...(a.categorie ? { categorie: a.categorie } : {}), ...(a.moteur ? { moteur: a.moteur, secours: a.secours || [], explorer: a.explorer || [], ...(a.effort ? { effort: a.effort } : {}), ...(a.effort_max ? { effort_max: a.effort_max } : {}) } : {}), ...(a.importe ? { importe: true, source: a.source, licence: a.licence } : {}) };
      });
    });
  }
  function lire(portee, nom) {
    const p = portees(portee.startsWith('projet:') ? portee.slice(7) : null).find(x => x.portee === portee);
    if (!p || !NOM.test(nom)) throw new Error('skill introuvable');
    const f = join(p.dir, 'skills', nom, 'SKILL.md');
    if (!existsSync(f)) throw new Error('skill introuvable');
    return { nom, portee, modifiable: p.modifiable, ...analyser(readFileSync(f, 'utf8')) };
  }
  function ecrire(portee, nom, { description, corps, auto = false, entete = null }) {
    if (!NOM.test(nom)) throw new Error('nom : minuscules, chiffres et tirets (2 à 40 caractères)');
    const desc = String(description || '').replace(/\s+/g, ' ').trim();
    if (desc.length < 20) throw new Error('description trop courte : c\'est elle qui dit à l\'agent QUAND utiliser la skill (20 caractères au moins)');
    if (desc.length > 600) throw new Error('description trop longue (600 caractères au plus)');
    if (!String(corps || '').trim()) throw new Error('texte de la skill vide');
    const d = join(dirDe(portee), 'skills', nom);
    mkdirSync(d, { recursive: true });
    if (existsSync(join(d, 'SKILL.md'))) renameSync(join(d, 'SKILL.md'), join(d, `SKILL.md.avant-${Date.now()}`));
    // En-tête limité en plus (skills importés : origine, source, licence ; categorie) : une ligne chacun, sans retour.
    const ext = Object.entries(entete || {}).filter(([k, v]) => ['origine', 'source', 'licence', 'categorie'].includes(k) && v).map(([k, v]) => `${k}: ${String(v).replace(/[\r\n]+/g, ' ').slice(0, 300)}\n`).join('');
    writeFileSync(join(d, 'SKILL.md'), `---\nname: ${nom}\ndescription: ${desc}\n${auto ? 'auto: true\n' : ''}${ext}---\n\n${String(corps).trim()}\n`);
    return lire(portee, nom);
  }
  // Auto-amélioration : dossier d'une skill (pour savoir si elle existe et si elle est « auto ») et retour arrière.
  function dossierSkill(portee, nom) { if (!NOM.test(nom)) throw new Error('nom invalide'); return join(dirDe(portee), 'skills', nom); }
  /** Retour arrière : la version précédente (SKILL.md.avant-*) revient ; sans version précédente, la skill est retirée. */
  function restaurer(portee, nom) {
    const d = dossierSkill(portee, nom);
    if (!existsSync(join(d, 'SKILL.md'))) throw new Error('skill introuvable');
    const avant = readdirSync(d).filter(f => /^SKILL\.md\.avant-\d+$/.test(f)).sort((a, b) => Number(a.split('-').pop()) - Number(b.split('-').pop()));
    if (!avant.length) { retirer(portee, nom); return { retiree: true }; }
    renameSync(join(d, 'SKILL.md'), join(d, `SKILL.md.annulee-${Date.now()}`));
    renameSync(join(d, avant.at(-1)), join(d, 'SKILL.md'));
    return { restauree: avant.at(-1) };
  }
  // Rien n'est effacé : la skill est mise de côté (renommée), récupérable.
  function retirer(portee, nom) {
    if (!NOM.test(nom)) throw new Error('skill introuvable');
    const d = join(dirDe(portee), 'skills', nom);
    if (!existsSync(d)) throw new Error('skill introuvable');
    mkdirSync(join(dirDe(portee), 'retirees'), { recursive: true });
    renameSync(d, join(dirDe(portee), 'retirees', `${nom}-${Date.now()}`));
  }
  // Skills d'un dépôt (.agents/skills, format commun Codex / Antigravity / Claude Code) dans les dossiers donnés au projet.
  function depot(project_id) {
    const sources = (dossiersProjet(project_id) || []).map(d => join(d.reel || d, '.agents', 'skills')).filter(d => existsSync(d));
    if (!sources.length) return null;
    const cible = join(dataDir, 'competences-depots', project_id);
    try { rmSync(join(cible, 'skills'), { recursive: true, force: true }); } catch {}
    assurerPlugin(cible, `depot-${project_id}`.slice(0, 60), 'Skills des dépôts du projet (.agents/skills), en lecture seule.');
    for (const s of sources) for (const x of readdirSync(s, { withFileTypes: true })) if (x.isDirectory() && NOM.test(x.name) && existsSync(join(s, x.name, 'SKILL.md'))) cpSync(join(s, x.name), join(cible, 'skills', x.name), { recursive: true });
    return cible;
  }
  // Dossiers de plugins à donner à un agent de ce projet (intégrées, Jacquard, le projet avec ses parents, les dépôts).
  function dossiersAgent(project_id) {
    let d2 = null; try { d2 = depot(project_id); } catch {}
    return [...portees(project_id).map(p => p.dir), ...(d2 ? [d2] : [])].filter(d => existsSync(join(d, '.claude-plugin', 'plugin.json')));
  }
  // Propositions des agents : en attente de la décision de l’utilisateur.
  function proposer({ nom, description, corps, portee, project_id, thread_id }) {
    if (!NOM.test(nom)) throw new Error('nom : minuscules, chiffres et tirets');
    mkdirSync(propositions, { recursive: true });
    const id = `${Date.now()}-${nom}`;
    writeFileSync(join(propositions, `${id}.json`), JSON.stringify({ id, nom, description, corps, portee: portee || (project_id && db.getProject(project_id)?.parent_id ? `projet:${project_id}` : 'jacquard'), project_id, thread_id, at: new Date().toISOString() }, null, 1));
    return id;
  }
  function proposition(id) { try { return JSON.parse(readFileSync(join(propositions, `${String(id).replace(/[^\w-]/g, '')}.json`), 'utf8')); } catch { return null; } }
  function clore(id, statut) { try { renameSync(join(propositions, `${id}.json`), join(propositions, `${id}.${statut}.json`)); } catch {} }
  return { lister, lire, ecrire, retirer, dossiersAgent, proposer, proposition, clore, dossierSkill, restaurer };
}
