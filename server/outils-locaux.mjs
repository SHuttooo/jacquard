// Outils des modèles locaux (LM Studio, Ollama) : Jacquard les exécute lui-même, avec les mêmes règles que le garde.
// Le modèle ne touche jamais le disque directement : il demande, Jacquard vérifie et fait.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync, realpathSync, copyFileSync, appendFileSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname, join } from 'node:path';
import { demasquer } from './masque-secrets.mjs';

const INTERDIT = /(^|[\\/])(\.claude|\.git|\.mcp\.json|CLAUDE\.md|AGENTS\.md)([\\/]|$)|\.env|token|credentials|\.(exe|bat|cmd|ps1|vbs|msi|lnk|scr|reg)$/i;

export function outilsLocaux({ dir, niveau, ecritureSous = null, db, owner, sensible, onAfficher, snapDir = null, mode = 'auto', journal = () => {}, demander = null, decrireImage = null }) {
  // Copie d'un fichier avant de l'écrire, au même format que celles du garde (data/instantanes/index.jsonl) : le bouton ↶
  // de l'interface sait donc l'annuler, comme pour Claude.
  function instantane(full, id) {
    if (!snapDir || !id) return;
    mkdirSync(snapDir, { recursive: true });
    const existait = existsSync(full) && statSync(full).isFile();
    if (existait && statSync(full).size > 20 * 1024 * 1024) return;
    const copie = existait ? resolve(snapDir, `${String(id).replace(/[^\w-]/g, '')}.bak`) : null;
    if (copie) copyFileSync(full, copie);
    appendFileSync(resolve(snapDir, 'index.jsonl'), JSON.stringify({ at: new Date().toISOString(), id, chemin: full, existait, copie }) + '\n');
  }
  // Chemin absolu (« /mnt/nas/… ») : pris tel quel, puis contrôlé (banc réel, 30/11 : il était collé au dossier du projet,
  // « /projet/mnt/nas/… », et Qwen recevait un ENOENT incompréhensible au lieu d'un refus clair).
  const dans = rel => {
    const brut = String(rel || '.');
    // « /notes/a.txt » (premier dossier inexistant à la racine) reste relatif au projet, comme avant.
    const premier = resolve(brut).split(/[\\/]/).filter(Boolean)[0];
    const vraiAbsolu = isAbsolute(brut) && !/^[\\/]{2}/.test(brut) && !!premier && existsSync(resolve(brut).startsWith('/') ? `/${premier}` : `${premier}\\`);
    const full = vraiAbsolu ? resolve(brut) : resolve(dir, brut.replace(/^[\\/]+/, ''));
    const base = realpathSync(dir);
    let probe = full; while (!existsSync(probe)) probe = dirname(probe);
    const r = relative(base, join(realpathSync(probe), relative(probe, full)));
    if (r.startsWith('..') || isAbsolute(r)) throw new Error(`« ${brut} » est hors du dossier du projet (${dir}) : les outils du modèle local n'y ont pas accès. Pour un autre dossier, lance un fil (lancer_fil) qui y a droit, ou demande l'accès à l’utilisateur (demander_dossier).`);
    if (INTERDIT.test(r)) throw new Error('fichier protégé');
    return { full, rel: r.replace(/\\/g, '/') };
  };
  const defs = [
    { name: 'lister_fichiers', description: 'Liste les fichiers d\'un dossier du projet.', parameters: { type: 'object', properties: { dossier: { type: 'string', description: 'chemin relatif, « . » pour la racine du projet' } } } },
    { name: 'lire_fichier', description: 'Lit un fichier texte du projet (image : décrite par un modèle qui voit).', parameters: { type: 'object', properties: { chemin: { type: 'string' }, question: { type: 'string', description: 'image : quoi y regarder' } }, required: ['chemin'] } },
    ...(niveau !== 'lecture' ? [{ name: 'ecrire_fichier', description: 'Crée ou remplace un fichier texte dans le projet (Markdown, code, notes).', parameters: { type: 'object', properties: { chemin: { type: 'string', description: 'chemin relatif, ex. notes/idees.md' }, contenu: { type: 'string' } }, required: ['chemin', 'contenu'] } }] : []),
    { name: 'afficher_fichier', description: 'Affiche un fichier du projet dans la conversation, sous ta réponse.', parameters: { type: 'object', properties: { chemin: { type: 'string' } }, required: ['chemin'] } },
    { name: 'chercher_archive', description: 'Cherche dans les conversations passées (mots-clés).', parameters: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] } },
  ];
  const phrase = (name, a) => ({ lister_fichiers: `Liste les fichiers${a.dossier && a.dossier !== '.' ? ' de ' + a.dossier : ''}`, lire_fichier: `Lit ${a.chemin}`, ecrire_fichier: `Écrit ${a.chemin}`, afficher_fichier: `Te montre ${a.chemin}`, chercher_archive: `Cherche dans l'archive : ${a.question}` }[name] || name);

  async function exec(name, a = {}, ctx = {}) {
    switch (name) {
      case 'lister_fichiers': {
        const { full } = dans(a.dossier || '.');
        return readdirSync(full, { withFileTypes: true }).filter(d => !d.name.startsWith('.')).map(d => `${d.isDirectory() ? '[dossier] ' : ''}${d.name}`).join('\n') || '(vide)';
      }
      case 'lire_fichier': {
        const { full } = dans(a.chemin);
        // Image (02/12, capacités des moteurs) : lue en UTF-8 elle donnait du charabia. Décrite par un abonnement qui voit
        // (Claude, Gemini), ou refus clair s'il n'y en a pas (projet sensible, fil incognito).
        if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(full)) {
          if (!decrireImage) return "c'est une image : ce modèle ne la voit pas, et aucun modèle d'abonnement ne peut la regarder ici (projet sensible ou fil incognito). Demande à l’utilisateur de la décrire.";
          const d = await decrireImage({ abs: full }, a.question ? `Décris cette image pour un modèle qui ne la voit pas. Question : ${String(a.question).slice(0, 500)}` : undefined);
          return `Image ${a.chemin}, regardée par ${d.par} :
${d.texte}`;
        }
        if (statSync(full).size > 300000) return 'fichier trop gros pour être lu en entier';
        return readFileSync(full, 'utf8');
      }
      case 'ecrire_fichier': {
        if (niveau === 'lecture') throw new Error('niveau Lecture : écriture interdite');
        const { full, rel } = dans(a.chemin);
        // Rôle à écriture limitée (droits.ecriture: donnees, ex. chercheur) : seulement sous donnees/ du projet.
        if (ecritureSous && !String(rel).startsWith(`${ecritureSous}/`)) throw new Error(`ton rôle n'écrit que dans ${ecritureSous}/ du projet (ex. ${ecritureSous}/rapport.md)`);
        const existait = existsSync(full) && statSync(full).isFile();
        // Lu masqué ([SECRET:…]) puis réécrit : vraies valeurs remises depuis le fichier d'origine (server/masque-secrets.mjs).
        const contenu = demasquer(String(a.contenu ?? ''), existait ? [readFileSync(full, 'utf8')] : []);
        const ancien = existait ? statSync(full).size : 0;
        if (existait && readFileSync(full, 'utf8') === contenu) return `fichier inchangé : ${rel}`;
        // Mode Demander (ou Plan) : écraser un fichier existant se demande à l’utilisateur, comme pour les autres moteurs.
        if (existait && ['demander', 'plan'].includes(mode)) {
          if (!demander) { journal({ outil: 'ecrire_fichier', cible: rel, decision: 'refusé', regle: `mode ${mode} : écraser un fichier existant demande l'accord de l’utilisateur` }); throw new Error(`mode ${mode} : écraser « ${rel} » demande l'accord de l’utilisateur`); }
          const rep = await demander({ outil: 'ecrire_fichier', input: { chemin: rel, contenu }, phrase: `Remplacer le fichier « ${rel} » (${ancien} octets → ${Buffer.byteLength(contenu)} octets)`, raison: `mode ${mode === 'plan' ? 'Plan' : 'Demander'} : écraser un fichier existant${contenu === '' ? ' (le vider)' : ''}`, cible: rel });
          if (rep?.en_attente) return rep.message; // accord différé : déposé dans « En attente de toi », Jacquard l'écrira à la validation
          if (rep?.behavior !== 'allow') throw new Error(`L’utilisateur a refusé d'écraser « ${rel} »`);
        }
        try { instantane(full, ctx.id); } catch (e) { journal({ outil: 'ecrire_fichier', cible: rel, decision: 'refusé', regle: `copie de sécurité impossible (${e.message})` }); throw new Error(`copie de sécurité impossible avant d'écrire « ${rel} » : écriture refusée`); }
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, contenu, 'utf8');
        if (existait) journal({ outil: 'ecrire_fichier', cible: rel, decision: 'autorisé', regle: `fichier existant remplacé (${ancien} → ${Buffer.byteLength(contenu)} octets), copie gardée pour le retour arrière ↶` });
        return `fichier écrit : ${rel}`;
      }
      case 'afficher_fichier': {
        const { full, rel } = dans(a.chemin);
        if (!existsSync(full)) throw new Error(`fichier introuvable : ${rel}`);
        onAfficher(rel);
        return 'affiché dans l\'interface';
      }
      case 'chercher_archive': {
        const q = String(a.question || '').split(/\s+/).filter(Boolean).map(w => `"${w.replace(/"/g, '')}"`).join(' ');
        if (!q) return 'question vide';
        return JSON.stringify(db.search(q, { limit: 10, inclureSensible: !!sensible, owner: owner || '__aucun__' }).map(r => ({ fil: r.thread_id, titre: r.title, extrait: r.extrait })));
      }
      default: throw new Error(`outil inconnu : ${name}`);
    }
  }
  return { defs, exec, phrase };
}
