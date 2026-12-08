// Fichiers créés ou modifiés par une commande, et dossier existant le plus proche d'un chemin introuvable (07/12, Astrolab :
// le Pilote cherchait 3 fois resume.txt et hote_00.png alors que verifier-lot-2.ps1 écrivait dans
// <dépôt>\Saved\Jacquard\verif-<date>\ ; rien ne lui disait où). CommonJS : servi au serveur (mcp-fichiers, commande) et à
// l'appli du PC (electron/executeur-pc.cjs, executer_sur_pc et pc_lire).
//
// Coût borné : un seul parcours APRÈS la commande (aucun instantané avant) : un fichier dont la date de modification
// est postérieure au lancement a été créé ou modifié pendant l'exécution. Au plus maxEntrees entrées et maxMs ms ;
// dossiers lourds ignorés (.git, node_modules, Intermediate, DerivedDataCache…). Rien n'est ouvert ni lu.
const fs = require('node:fs');
const path = require('node:path');

const IGNORES = /^(\.git|node_modules|__pycache__|\.venv|venv|\.vs|Intermediate|DerivedDataCache|\.cache|_corbeille)$/i;

function fichiersTouches(dossier, { depuis, maxEntrees = 20000, maxMs = 1500, max = 40, P = path } = {}) {
  const t0 = Date.now(), seuil = Number(depuis) - 1500, res = [];
  let vus = 0, tronque = false;
  const file = [dossier];
  while (file.length) {
    const d = file.shift();
    let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of es) {
      if (++vus > maxEntrees || Date.now() - t0 > maxMs) { tronque = true; file.length = 0; break; }
      if (e.isSymbolicLink()) continue;
      const p = P.join(d, e.name);
      if (e.isDirectory()) { if (!IGNORES.test(e.name)) file.push(p); continue; }
      let st; try { st = fs.statSync(p); } catch { continue; }
      if (st.mtimeMs >= seuil) res.push({ chemin: P.relative(dossier, p), taille: st.size, cree: st.birthtimeMs > 0 && st.birthtimeMs >= seuil, m: st.mtimeMs });
    }
  }
  res.sort((a, b) => b.m - a.m);
  return { dossier, fichiers: res.slice(0, max).map(({ m, ...x }) => x), plus: Math.max(0, res.length - max), tronque };
}

const ko = n => n < 1024 ? `${n} o` : `${Math.round(n / 1024)} Ko`;
function texteFichiersTouches(r) {
  if (!r || (!r.fichiers.length && !r.tronque)) return '';
  const l = r.fichiers.map(f => `${f.chemin} (${f.cree ? 'créé' : 'modifié'}, ${ko(f.taille)})`);
  return `[Fichiers créés ou modifiés pendant l'exécution, dans ${r.dossier}${r.fichiers.length ? '' : ' : aucun'}${l.length ? ' :\n- ' + l.join('\n- ') : ''}${r.plus ? `\n(+${r.plus} autres)` : ''}${r.tronque ? '\n(parcours arrêté avant la fin : dossier trop grand)' : ''}]`;
}

/** Dossier existant le plus proche d'un chemin introuvable, et son contenu (récents d'abord). permis(d) → bool. */
function parentExistant(chemin, { P = path, max = 40, permis = () => true } = {}) {
  let d = P.dirname(P.resolve(String(chemin || '')));
  for (let i = 0; i < 30; i++) {
    let st = null; try { st = fs.statSync(d); } catch {}
    if (st?.isDirectory()) {
      if (!permis(d)) return '';
      let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch {}
      const l = es.map(e => { let m = 0; try { m = fs.statSync(P.join(d, e.name)).mtimeMs; } catch {} return { n: e.name + (e.isDirectory() ? '/' : ''), m }; }).sort((a, b) => b.m - a.m);
      return `Dossier existant le plus proche : ${d} — contenu (récents d'abord) : ${l.slice(0, max).map(x => x.n).join(', ') || '(vide)'}${l.length > max ? ` (+${l.length - max})` : ''}.`;
    }
    const h = P.dirname(d); if (h === d) break; d = h;
  }
  return '';
}

module.exports = { fichiersTouches, texteFichiersTouches, parentExistant };
