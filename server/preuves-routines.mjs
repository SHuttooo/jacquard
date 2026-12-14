// Preuves tenues par le SERVEUR pour les routines « suivi » et « extraire-faits » (03/12/2026, fix/taches-quotidiennes).
// Constat (#42, #43 du 03/12) : le vérificateur (lecture seule, sans accès à Brut/conversations ni à Suivi/_prive, qui sont
// verrouillés) ne pouvait pas contrôler que chaque conversation avait été lue en entier ni que les faits privés avaient été
// rangés ; il exigeait des preuves que l'agent ne peut pas produire, et la tâche finissait bloquée ou arrêtée.
// Ici, le serveur note lui-même, pour la tâche du fil :
//   - chaque lecture faite par chercher_conversations (fil : messages decalage..fin sur total ; fichier : lignes de..a) ;
//   - chaque fait privé rangé par ranger_fait_prive (un compte, jamais le contenu).
// bilan() compare aux conversations que la consigne de la tâche demande de lire ; le runner relance l'agent sur ce qui
// manque AVANT la vérification, puis donne le relevé au vérificateur. Rien ici ne dépend de ce que l'agent affirme.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Ce que la consigne d'une routine demande de lire. Pur. */
export function attendus(consigne) {
  const out = [];
  for (const l of String(consigne || '').split('\n')) {
    const f = l.match(/fil « ([^»]+?) »/);
    if (f) {
      const suite = l.slice(f.index + f[0].length);
      const apres = suite.match(/nouveaux messages après (\S+) seulement/)?.[1] || null;
      out.push({ type: 'fil', cle: f[1].trim(), auteur: 'proprio', apres, titre: l.replace(/^-\s*/, '').split(' · ')[0].slice(0, 80) });
      continue;
    }
    const b = l.match(/^-\s+(.+?)\s+lignes\s+(\d+)\s+à\s+(\d+)\s*$/);
    if (b) out.push({ type: 'fichier', cle: b[1], de: Number(b[2]), a: Number(b[3]), titre: b[1].split('/').pop() });
  }
  return out;
}

/** Union d'intervalles fermés [a, b] (entiers). Pur. */
export function fusionner(iv) {
  const s = [...iv].filter(x => Number.isFinite(x[0]) && Number.isFinite(x[1]) && x[1] >= x[0]).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of s) { const d = out[out.length - 1]; if (d && a <= d[1] + 1) d[1] = Math.max(d[1], b); else out.push([a, b]); }
  return out;
}
const couvert = (iv, a, b) => fusionner(iv).some(([x, y]) => x <= a && y >= b);
const compte = iv => fusionner(iv).reduce((n, [a, b]) => n + b - a + 1, 0);
const cleLecture = (cle, auteur, apres) => JSON.stringify([String(cle).trim(), auteur || null, apres || null]);

export function createPreuvesRoutines({ dataDir }) {
  const dossier = join(dataDir, 'preuves-routines');
  const f = id => join(dossier, `${Number(id)}.json`);
  const lire = id => { try { return JSON.parse(readFileSync(f(id), 'utf8')); } catch { return { n3: 0 }; } };
  const ecrire = (id, e) => { mkdirSync(dossier, { recursive: true }); writeFileSync(f(id), JSON.stringify(e)); };

  /** Lecture d'un fil : messages [decalage, decalage+n-1] sur total (pour le filtre auteur/apres utilisé). */
  function lectureFil(id, cle, { decalage = 0, n = 0, total = 0, auteur = null, apres = null } = {}) {
    const e = lire(id);
    // Chaque filtre définit son propre espace de pagination. Les anciens intervalles mélangés ne constituent pas une preuve.
    const preuves = e.filsParFiltre ||= {};
    const k = cleLecture(cle, auteur, apres);
    const x = preuves[k] || { lus: [], total: 0 };
    if (n > 0) x.lus = fusionner([...x.lus, [Number(decalage) || 0, (Number(decalage) || 0) + n - 1]]);
    x.total = Math.max(x.total, Number(total) || 0);
    preuves[k] = x;
    ecrire(id, e);
  }
  /** Lecture de lignes d'un fichier de Brut [de, a]. */
  function lectureFichier(id, chemin, { de, a } = {}) {
    const e = lire(id); const k = String(chemin).trim();
    const preuves = e.fichiersToutVoir ||= {};
    const x = preuves[k] || { lus: [] };
    if (Number(a) >= Number(de)) x.lus = fusionner([...x.lus, [Number(de), Number(a)]]);
    preuves[k] = x; ecrire(id, e);
  }
  function faitPrive(id) { const e = lire(id); e.n3 = (e.n3 || 0) + 1; ecrire(id, e); }
  const taille = f => { try { return readFileSync(f, 'utf8').length; } catch { return 0; } };  // instantané = taille en caractères
  const mds = d => { try { return readdirSync(d).filter(n => /\.md$/i.test(n)).map(n => join(d, n)); } catch { return []; } };
  /** Au lancement de la tâche : nombre de lignes des fichiers N1/N2 de Suivi (journal/, _propositions/) ; le compte des
   * lignes ajoutées pendant la tâche est ensuite fait par le serveur (#42 : rapport « 24 faits » pour 21 lignes). */
  function instantane(id, dossiers) {
    const e = lire(id); e.instantane = {};
    for (const d of dossiers || []) for (const f of mds(d)) e.instantane[f] = taille(f);
    e.dossiers = dossiers || []; ecrire(id, e);
  }
  /** Lignes [N1 libre] / [N2 perso] ajoutées depuis l'instantané, par fichier. */
  function ajouts(id) {
    const e = lire(id); if (!e.dossiers) return null;
    const out = []; let n1 = 0, n2 = 0;
    for (const d of e.dossiers) for (const f of mds(d)) {
      let tx = ''; try { tx = readFileSync(f, 'utf8'); } catch {}
      const neuves = tx.slice(e.instantane?.[f] || 0).split('\n');
      const a = neuves.filter(x => /\[N1 libre\]/.test(x)).length, b = neuves.filter(x => /\[N2 perso\]/.test(x)).length;
      if (a || b) out.push({ fichier: f, n1: a, n2: b });
      n1 += a; n2 += b;
    }
    return { n1, n2, fichiers: out };
  }

  /** Bilan d'une tâche : { attendus, lus, manquants: [{titre, cle, reste}], n3 }. */
  function bilan(task) {
    const e = lire(task.id); const att = attendus(task.consigne);
    const lus = [], manquants = [];
    for (const x of att) {
      if (x.type === 'fil') {
        const v = e.filsParFiltre?.[cleLecture(x.cle, x.auteur, x.apres)];
        if (v && (v.total === 0 || couvert(v.lus, 0, v.total - 1))) lus.push({ ...x, detail: v.total ? `${v.total}/${v.total} messages (${x.auteur})` : 'aucun message nouveau' });
        else manquants.push({ ...x, reste: v ? `${compte(v.lus)}/${v.total} messages lus : reprendre avec decalage = ${(fusionner(v.lus).find(([a]) => a === 0)?.[1] ?? -1) + 1}` : 'pas ouverte' });
      } else {
        const v = e.fichiersToutVoir?.[x.cle];
        if (v && couvert(v.lus, x.de, x.a)) lus.push({ ...x, detail: `lignes ${x.de} à ${x.a}` });
        else { const deja = v ? fusionner(v.lus).find(([a, b]) => a <= x.de && b >= x.de) : null; manquants.push({ ...x, reste: deja ? `lu jusqu'à la ligne ${deja[1]} : reprendre avec de_ligne = ${deja[1] + 1}` : 'pas ouvert' }); }
      }
    }
    return { attendus: att, lus, manquants, n3: e.n3 || 0, ajouts: ajouts(task.id) };
  }

  /** Relevé pour le vérificateur (aucun contenu, seulement des comptes et des clés). */
  function releve(task) {
    const b = bilan(task);
    if (!b.attendus.length) return '';
    return `Relevé du serveur pour cette routine (noté par Jacquard à chaque appel d'outil, pas par l'agent) :\n` +
      `- Lectures par chercher_conversations : ${b.lus.length}/${b.attendus.length} source(s) lue(s) en entier` +
      (b.lus.length ? `\n${b.lus.map(x => `  ✓ ${x.titre} — ${x.detail}`).join('\n')}` : '') +
      (b.manquants.length ? `\n${b.manquants.map(x => `  ✗ ${x.titre} — ${x.reste}`).join('\n')}` : '') +
      `\n- Faits privés (N3) rangés par l'outil ranger_fait_prive : ${b.n3} (contenu jamais montré, ni à toi ni à l'agent).` +
      (b.ajouts ? `\n- Lignes N1/N2 ajoutées pendant la tâche (compte du serveur) : ${b.ajouts.n1} [N1 libre], ${b.ajouts.n2} [N2 perso]${b.ajouts.fichiers.length ? ` — ${b.ajouts.fichiers.map(x => `${x.fichier.split('/').slice(-2).join('/')} : ${x.n1} N1, ${x.n2} N2`).join(' ; ')}` : ''}. Ce compte fait foi : un écart avec la ligne finale de l'agent n'est pas un manque (Jacquard publie ce compte).` : '') +
      `\nBrut/conversations et Suivi/_prive te sont fermés : pour la lecture des sources et le rangement N3, ce relevé fait foi ; ne demande pas d'autre preuve de ces deux points. ` +
      `Le filtre « messages de l’utilisateur » de la routine extraire-faits est voulu (sa skill ne lit que ses messages) : ce n'est pas un manque.`;
  }

  /** Message de relance de l'agent quand des sources ne sont pas lues en entier. */
  function relance(task) {
    const b = bilan(task);
    if (!b.manquants.length) return null;
    return `(Jacquard, avant la vérification) Le serveur ne voit pas ces sources lues en entier avec chercher_conversations :\n` +
      b.manquants.map(x => `- ${x.titre} (${x.type === 'fil' ? `fil « ${x.cle} » · auteur : ${x.auteur}${x.apres ? ` · après : ${x.apres}` : ''}` : `fichier ${x.cle} lignes ${x.de} à ${x.a}`}) : ${x.reste}`).join('\n') +
      `\nLis-les avec chercher_conversations (pas de script, pas de Read : seules ces lectures comptent), ajoute les faits qui manquent (N3 : ranger_fait_prive), puis refais ta ligne finale. Ne relis pas les autres.`;
  }

  return { lectureFil, lectureFichier, faitPrive, instantane, ajouts, bilan, releve, relance, lire };
}
