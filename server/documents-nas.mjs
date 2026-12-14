// Seuls les champs construits ici atteignent le service. Aucun chemin ou corps HTTP fourni par l'agent.
import { openSync, fstatSync, closeSync, readSync, realpathSync, lstatSync, constants } from 'node:fs';
import { join, basename } from 'node:path';

export const libres = {
  paperless: ['etiqueter', 'modifier', 'deposer'],
  immich: ['favori', 'archiver', 'desarchiver', 'ajouter_album', 'retirer_album', 'decrire'],
};

export function documentsNas(requete, Erreur) {
  function exiger(ok, message) { if (!ok) throw new Erreur('argument', message); }
  function entier(v) {
    exiger(['string', 'number'].includes(typeof v) && /^[1-9]\d*$/.test(v) && Number.isSafeInteger(+v), 'identifiant positif requis');
    return +v;
  }
  function uuid(v) {
    exiger(typeof v === 'string' && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v), 'identifiant Immich invalide');
    return v;
  }
  function document(base, chemin) {
    exiger(base && typeof chemin === 'string' && /\.(pdf|png|jpe?g|tiff?|txt|docx?|odt)$/i.test(chemin), 'document du projet requis');
    try {
      let f = realpathSync(base);
      for (const part of chemin.split(/[\\/]/)) {
        exiger(part && !/^\.|:|[\x00-\x1f]|^(?:secrets?(?:-services)?|backup|restic|@root-scripts|@instantanes|@ugvault|@usb)$/i.test(part), 'chemin interdit');
        f = join(f, part);
        exiger(!lstatSync(f).isSymbolicLink(), 'lien interdit');
      }
      const st = lstatSync(f);
      exiger(st.isFile() && st.nlink === 1 && st.size > 0 && st.size <= 32 * 1024 ** 2, 'fichier ordinaire requis (32 Mio maximum)');
      const fd = openSync(f, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
      try {
        const reelle = fstatSync(fd);
        exiger(st.dev === reelle.dev && st.ino === reelle.ino && st.size === reelle.size && realpathSync(f) === f, 'fichier modifié');
        const buf = Buffer.alloc(st.size);
        exiger(readSync(fd, buf, 0, buf.length, 0) === buf.length, 'lecture incomplète');
        const form = new FormData();
        form.append('document', new Blob([buf]), basename(f));
        return form;
      } finally { closeSync(fd); }
    } catch (e) {
      if (e instanceof Erreur) throw e;
      throw new Erreur('argument', 'document inaccessible dans le projet');
    }
  }

  async function agir(s, action, a, base) {
    exiger(libres[s.id]?.includes(action), 'action non autorisée');
    const ok = { ok: true, service: s.id, action };
    if (s.id === 'paperless') {
      if (action === 'deposer') {
        const tache = await requete(s, '/api/documents/post_document/', { methode: 'POST', multipart: document(base, a.chemin) });
        exiger(typeof tache === 'string' && /^[\da-f-]{32,36}$/i.test(tache), 'réponse de dépôt non reconnue, vérifier avant de réessayer');
        return { ...ok, tache, info: 'Dépôt accepté, traitement Paperless en attente.' };
      }
      const id = entier(a.id), chemin = '/api/documents/' + id + '/';
      const corps = {};
      if (action === 'etiqueter') {
        const ajouter = a.ajouter ?? [], retirer = a.retirer ?? [];
        exiger(Array.isArray(ajouter) && Array.isArray(retirer) && ajouter.length + retirer.length > 0, 'ajouter ou retirer requis');
        const plus = ajouter.map(entier), moins = retirer.map(entier);
        exiger(!plus.some(t => moins.includes(t)), 'étiquette à la fois ajoutée et retirée');
        const doc = await requete(s, chemin);
        exiger(Array.isArray(doc?.tags), 'étiquettes illisibles');
        corps.tags = [...new Set([...doc.tags.map(entier), ...plus])].filter(t => !moins.includes(t));
      } else {
        if ('titre' in a) {
          exiger(typeof a.titre === 'string' && a.titre.trim(), 'titre vide');
          corps.title = a.titre.trim();
        }
        for (const [k, champ] of [['correspondant', 'correspondent'], ['type_document', 'document_type']]) {
          if (k in a) corps[champ] = a[k] === null ? null : entier(a[k]);
        }
        if ('date' in a) {
          exiger(typeof a.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(a.date) && Number.isFinite(Date.parse(a.date)) && new Date(a.date).toISOString().startsWith(a.date), 'date AAAA-MM-JJ invalide');
          corps.created_date = a.date;
        }
        exiger(Object.keys(corps).length, 'aucun champ modifiable');
      }
      await requete(s, chemin, { methode: 'PATCH', corps });
      return { ...ok, id };
    }
    const id = uuid(a.id);
    if (action.endsWith('_album')) {
      const r = await requete(s, '/api/albums/' + uuid(a.album_id) + '/assets', {
        methode: action === 'ajouter_album' ? 'PUT' : 'DELETE', corps: { ids: [id] },
      });
      exiger(Array.isArray(r) && r.some(x => x.id === id && x.success === true), 'modification de l’album non confirmée');
    } else {
      const corps = {};
      if (action === 'favori') {
        exiger(typeof a.valeur === 'boolean', 'valeur booléenne requise');
        corps.isFavorite = a.valeur;
      } else if (action === 'decrire') {
        exiger(typeof a.description === 'string', 'description requise');
        corps.description = a.description;
      } else corps.visibility = action === 'archiver' ? 'archive' : 'timeline';
      await requete(s, '/api/assets/' + id, { methode: 'PUT', corps });
    }
    return { ...ok, id };
  }

  async function carte(s, a) {
    exiger(!('force' in a || 'permanent' in a), 'effacement définitif interdit');
    const papier = s.id === 'paperless';
    const id = papier ? entier(a.id) : uuid(a.id);
    const cible = await requete(s, papier ? '/api/documents/' + id + '/' : '/api/assets/' + id);
    exiger(cible?.id === id && !cible.isTrashed && !cible.deletedAt, 'élément absent ou déjà en corbeille');
    const titre = String((papier ? cible.title : cible.originalFileName) || '').replace(/[\r\n]/g, ' ').slice(0, 150);
    return { phrase: s.nom + ' — mettre en corbeille « ' + titre + ' » (' + id + ')', input: { service: s.id, action: 'supprimer', id } };
  }
  async function corbeille(s, a) {
    if (s.id === 'paperless') await requete(s, '/api/documents/' + entier(a.id) + '/', { methode: 'DELETE' });
    else {
      const config = await requete(s, '/api/server/config');
      const features = await requete(s, '/api/server/features');
      exiger(features?.trash === true && Number.isInteger(config?.trashDays) && config.trashDays >= 30, 'Immich : conservation de 30 jours non confirmée, suppression refusée');
      await requete(s, '/api/assets', { methode: 'DELETE', corps: { ids: [uuid(a.id)], force: false } });
    }
    return { ok: true, info: 'Mise en corbeille demandée à ' + s.nom };
  }
  return { agir, carte, corbeille };
}
