// Traduit les actions brutes des agents en phrases simples pour le journal d'activité.
// Instantané et gratuit (pas de modèle) ; un résumé par un petit modèle s'ajoute en fin de tour.
import { basename } from 'node:path';

const court = (s, n = 70) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const fic = p => (p ? basename(String(p)) : 'un fichier');

export function decrire(name, input = {}) {
  const i = input || {};
  switch (name) {
    case 'Read': return `Lit ${fic(i.file_path)}`;
    case 'Write': return `Écrit ${fic(i.file_path)}`;
    case 'Edit': case 'MultiEdit': return `Modifie ${fic(i.file_path)}`;
    case 'NotebookEdit': return `Modifie le carnet ${fic(i.notebook_path)}`;
    case 'Glob': return `Cherche les fichiers « ${court(i.pattern, 40)} »`;
    case 'Grep': return `Cherche « ${court(i.pattern, 40)} » dans les fichiers`;
    case 'WebSearch': return `Cherche sur le web : ${court(i.query)}`;
    case 'WebFetch': { let h = i.url; try { h = new URL(i.url).hostname; } catch {} return `Lit la page ${h}`; }
    case 'Bash': case 'PowerShell': case 'shell': return `Lance une commande : ${court(i.description || i.command, 60)}`;
    case 'TodoWrite': case 'TaskCreate': case 'TaskUpdate': case 'TaskList': case 'TaskGet': return 'Met à jour sa liste de tâches';
    case 'Task': case 'Agent': return `Délègue à un sous-agent : ${court(i.description || i.prompt, 60)}`;
    // Chargement différé (lot 2) : un outil non listé appelé par utiliser_outil est décrit comme l'outil lui-même.
    case 'mcp__jacquard__utiliser_outil': case 'utiliser_outil': { const nom = String(i.nom || '').replace(/^mcp__jacquard__/, ''); let a = i.arguments; if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = {}; } } return nom ? decrire(`mcp__jacquard__${nom}`, a || {}) : "Utilise un outil de Jacquard"; }
    case 'mcp__jacquard__chercher_outil': case 'chercher_outil': return `Consulte le mode d'emploi ${[].concat(i.noms || []).length ? 'de ' + court([].concat(i.noms).join(', '), 50) : 'des outils' + (i.recherche ? ' : ' + court(i.recherche, 40) : '')}`;
    case 'mcp__jacquard__executer_script': return `Enchaîne des outils dans le bac à sable${i.description ? ' : ' + court(i.description, 50) : ''}`;
    case 'mcp__jacquard__chercher_archive': return `Cherche dans l'archive : ${court(i.question, 50)}`;
    case 'mcp__jacquard__lire_fil': return 'Relit un ancien fil';
    case 'mcp__jacquard__lister_projets': return 'Regarde la liste des projets';
    case 'mcp__jacquard__chercher_conversations': return `Cherche dans ses conversations archivées : ${court(i.requete, 50)}`;
    case 'mcp__jacquard__programmer_rappel': return i.lister ? 'Regarde ses réveils programmés' : i.annuler ? `Annule le réveil n° ${i.annuler}` : `Programme un réveil : ${court(i.texte, 50)}`;
    case 'mcp__jacquard__proposer_choix': return `Te pose une question : ${court(i.question, 60)}`;
    case 'mcp__jacquard__gerer_projet': return `Projet ${i.projet} : ${i.action}${i.sous ? ' sous ' + i.sous : ''}${i.nom ? ' → « ' + i.nom + ' »' : ''}`;
    case 'mcp__jacquard__lancer_fil': return `Lance un fil${i.projet ? ` dans ${i.projet}` : ''}${i.modele ? ` (${i.modele})` : ''} : ${court(i.titre || i.consigne, 50)}`;
    case 'mcp__jacquard__lancer_workflow': return `Lance le workflow « ${court(i.nom, 40)} »`;
    case 'mcp__jacquard__lister_workflows': return 'Liste les workflows du projet';
    case 'mcp__jacquard__limites_delegation': return 'Consulte les limites de délégation';
    case 'mcp__jacquard__executer_code': return `Exécute dans le bac à sable : ${court(i.commande, 60)}`;
    case 'mcp__jacquard__etat_fournisseurs': return 'Vérifie quels modèles répondent';
    case 'mcp__jacquard__changer_modele': return `Passe ce fil sur ${court(i.modele, 30)}`;
    case 'mcp__jacquard__consulter_modele': return `Demande à ${court(i.modele, 20)} : ${court(i.question, 50)}`;
    case 'mcp__jacquard__generer_image': return `Génère une image${i.fournisseur && i.fournisseur !== 'auto' ? ` (${i.fournisseur})` : ''} : ${court(i.description, 50)}`;
    case 'mcp__jacquard__lister_images': return 'Parcourt la bibliothèque d’images';
    // Atelier médias (30/11)
    case 'mcp__jacquard__pdf_operation': return `PDF : ${court(i.action, 20)}${i.fichiers?.length ? ' ' + fic(i.fichiers[0]) : ''}`;
    case 'mcp__jacquard__diagramme': return `Dessine un schéma${i.nom ? ' « ' + court(i.nom, 40) + ' »' : ''} (${court(i.langage || 'mermaid', 15)})`;
    case 'mcp__jacquard__video_monter': return `Vidéo : ${court(i.action, 20)}${i.fichiers?.length ? ' ' + fic(i.fichiers[0]) : ''}`;
    case 'mcp__jacquard__sous_titrer': return `Sous-titre ${fic(i.fichier)}`;
    case 'mcp__jacquard__image_traiter': return `Image : ${court(String(i.action || '').replace(/_/g, ' '), 20)}${i.fichiers?.length ? ' ' + fic(i.fichiers[0]) : ''}`;
    case 'mcp__jacquard__animation_rendre': return `Rend une animation${i.texte ? ' « ' + court(i.texte, 40) + ' »' : ''} (${i.moteur || 'remotion'})`;
    case 'mcp__jacquard__modele_3d': return `Modélise en 3D${i.nom ? ' « ' + court(i.nom, 40) + ' »' : ''} (${i.moteur || 'build123d'})`;
    case 'mcp__jacquard__demander_modele_local': return `Demande au modèle local : ${court(i.question, 50)}`;
    case 'mcp__jacquard__ecrire_a_un_projet': return `Écrit au projet ${i.projet}`;
    case 'mcp__jacquard__lire_boite': return 'Lit sa boîte aux lettres';
    case 'mcp__jacquard__creer_tache': return `Crée la tâche « ${court(i.titre, 50)} »`;
    case 'mcp__jacquard__lister_taches': return 'Relit la liste des tâches';
    case 'mcp__jacquard__plan_du_fil': case 'plan_du_fil': return 'Met à jour son plan';
    case 'mcp__jacquard__brouillon': case 'brouillon': return i.action === 'ecrire' ? 'Rédige le brouillon du projet' : 'Relit le brouillon du projet';
    case 'mcp__jacquard__voir_attente': return 'Relit « En attente de toi »';
    case 'mcp__jacquard__chercher_lecons': return `Relit les leçons apprises : ${court(i.question, 40)}`;
    case 'mcp__jacquard__proposer_envoi': return `Te propose un message pour ${court(i.destinataires, 40)}`;
    case 'mcp__jacquard__creer_projet': return `Crée le projet « ${court(i.nom, 50)} »`;
    case 'mcp__jacquard__changer_architecture': return `Passe le projet en architecture « ${i.architecture} »`;
    case 'mcp__jacquard__afficher_fichier': return `Te montre ${fic(i.chemin)}`;
    case 'mcp__jacquard__ouvrir_projet': return `T'emmène dans le projet ${i.projet}`;
    case 'mcp__jacquard__ouvrir_fil': return `T'emmène dans un nouveau fil « ${court(i.titre, 50)} »`;
    case 'file_change': return 'Modifie des fichiers';
    case 'web_search': return 'Cherche sur le web';
    // PC de l’utilisateur (01/12) : en mots simples, jamais le nom technique de l'outil.
    case 'mcp__jacquard__executer_sur_pc': return `Lance une commande sur ton PC${i.titre ? ' : ' + court(i.titre, 60) : ''}`;
    case 'mcp__jacquard__pc_lire': return `Lit ${fic(String(i.chemin || '').replace(/\\/g, '/'))}${i.membre ? ` (${court(i.membre, 40)})` : ''} sur ton PC${i.chercher ? ' : cherche « ' + court(i.chercher, 40) + ' »' : ''}`;
    case 'mcp__jacquard__pc_recuperer_fichier': return `Récupère ${fic(String(i.chemin || '').replace(/\\/g, '/'))} depuis ton PC`;
    case 'mcp__jacquard__pc_recuperer_dossier': return `Récupère le dossier ${fic(String(i.chemin || '').replace(/\\/g, '/'))} depuis ton PC`;
    case 'mcp__jacquard__pc_deposer_fichier': return `Dépose ${fic(i.source)} sur ton PC`;
    case 'mcp__jacquard__pc_ouvrir': return `Ouvre ${i.appli ? court(i.appli, 30) : fic(String(i.chemin || '').replace(/\\/g, '/'))} sur ton PC`;
    case 'mcp__jacquard__pc_deplacer': return `Range sur ton PC : ${fic(String(i.source || '').replace(/\\/g, '/'))}`;
    case 'mcp__jacquard__demander_a_utilisateur': return `Te demande : ${court(i.titre, 60)}`;
    case 'mcp__jacquard__fait_pour_utilisateur': return 'Met à jour ta liste « En attente de toi »';
    default: {
      // Outils de fichiers des autres moteurs (jacquard-fichiers : Gemini, Codex, Qwen ; noms anglais d'Antigravity) :
      // les mêmes phrases que pour Claude (07/12 : « Utilise l'outil « lire fichier » » ×36 dans le fil).
      const base = String(name || '').replace(/^mcp__[\w-]+?__/, '');
      const ch = i.chemin || i.path || i.file_path || i.AbsolutePath || i.TargetFile;
      switch (base) {
        case 'lire_fichier': case 'read_file': case 'view_file': return `Lit ${fic(ch)}`;
        case 'ecrire_fichier': case 'write_file': case 'write_to_file': return `Écrit ${fic(ch)}`;
        case 'modifier_fichier': case 'edit_file': case 'replace_file_content': return `Modifie ${fic(ch)}`;
        case 'lister_fichiers': case 'list_dir': case 'find_by_name': return `Cherche les fichiers${i.motif || i.pattern || i.Pattern ? ` « ${court(i.motif || i.pattern || i.Pattern, 40)} »` : ''}`;
        case 'chercher': case 'grep_search': return `Cherche « ${court(i.motif || i.pattern || i.Query || i.regex, 40)} » dans les fichiers`;
        case 'commande': case 'run_command': return `Lance une commande : ${court(i.description || i.commande || i.command || i.CommandLine, 60)}`;
      }
      return `Utilise ${nomLisible(name)}`;
    }
  }
}
// Nom d'outil lisible (01/12) : « mcp__jacquard__lire_fil » → « l'outil « lire fil » », sans le préfixe technique.
function nomLisible(name) {
  const n = String(name || '').replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '').replace(/^mcp__/, '').replace(/_/g, ' ').trim();
  return n ? `l'outil « ${n} »` : 'un outil';
}

// Phrase d'une CARTE d'accord (06/12, fiche bea3a1497aab : la carte Q151 disait « Lance une commande » et se lisait comme
// une consigne à l’utilisateur, alors que c'est Jacquard qui la lance après son accord). Le journal garde « Lance une commande ».
export function phraseCarte(name, phrase) {
  const p = String(phrase || '');
  if (!/^(Bash|PowerShell|shell)$/.test(String(name || ''))) return p;
  return p.replace(/^Lance une commande/, 'Commande que Jacquard lancera après ton accord');
}
