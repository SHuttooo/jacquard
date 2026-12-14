// Onglet « Historique » d'un projet (07/12) : une version enregistrée après chaque tour d'agent (Git, à côté du dossier
// du projet, poussé sur Forgejo). Voir ce qui a changé, télécharger un fichier d'une ancienne version, remettre un
// fichier ou tout le projet comme avant. Revenir en arrière ne perd rien : l'état actuel est enregistré d'abord.
const H = { pid: null, ouverte: null, details: {}, diff: null };
const dateFr = iso => new Date(iso).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const jour = iso => new Date(iso).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' });
const ETAT = { 'ajouté': 'hx-a', 'modifié': 'hx-m', 'supprimé': 'hx-d' };

export async function renderHistoriqueProjet(v, { api, esc, toast, confirmer = async t => confirm(t), ago = x => x, ouvrir = null, pid, nom }) {
  if (H.pid !== pid) Object.assign(H, { pid, ouverte: null, details: {}, diff: null });
  const base = `/api/projects/${encodeURIComponent(pid)}/historique`;
  v.innerHTML = `<div class="pane hx-page"><p class="muted">Chargement de l’historique…</p></div>`;
  let D; try { D = await api(`${base}?limite=100`); } catch (e) { v.innerHTML = `<div class="pane"><div class="card"><div class="card-s">${esc(e.message)}</div></div></div>`; return; }

  const etatPoussee = () => {
    if (D.sensible) return `<span class="tag">projet sensible : versions gardées sur le NAS seulement</span>`;
    const p = D.poussee;
    if (!p) return D.forgejo ? `<span class="muted">Copie sur Forgejo à la prochaine version</span>` : '';
    return p.ok ? `<span class="hx-ok">Copié sur Forgejo ${esc(ago(p.quand))}</span>${D.forgejo ? ` · <a href="${esc(D.forgejo)}" target="_blank" rel="noopener">ouvrir le dépôt</a>` : ''}`
      : `<span class="hx-ko" title="${esc(p.raison || '')}">Pas copié sur Forgejo : ${esc(p.raison || 'erreur')}</span> <span class="muted">(les versions restent sur le NAS)</span>`;
  };
  const fichiers = sha => {
    const d = H.details[sha];
    if (!d) return `<p class="muted">Chargement…</p>`;
    if (d.erreur) return `<p class="err">${esc(d.erreur)}</p>`;
    if (!d.fichiers.length) return `<p class="muted">Aucun fichier changé.</p>`;
    return `<ul class="hx-fichiers">${d.fichiers.map(f => `<li><span class="hx-e ${ETAT[f.etat] || ''}">${esc(f.etat)}</span><code>${esc(f.chemin)}</code><span class="grow"></span>
      <button class="btn sm" data-hx-diff="${esc(sha)}|${esc(f.chemin)}">Changements</button>
      ${f.etat !== 'supprimé' ? `<a class="btn sm" href="${base}/${esc(sha)}/fichier?chemin=${encodeURIComponent(f.chemin)}">Télécharger</a>
      <button class="btn sm" data-hx-remettre="${esc(sha)}|${esc(f.chemin)}" title="Remettre ce fichier comme dans cette version">Remettre ce fichier</button>` : ''}</li>
      ${H.diff?.sha === sha && H.diff?.chemin === f.chemin ? `<li class="hx-diff-li">${diffHtml(H.diff.diff)}</li>` : ''}`).join('')}</ul>`;
  };
  const diffHtml = t => {
    if (t == null) return `<p class="muted">Chargement…</p>`;
    if (/^Binary files|GIT binary patch/m.test(t)) return `<p class="muted">Fichier non textuel : télécharge-le pour le voir.</p>`;
    const l = t.split('\n').filter(x => !/^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode)/.test(x));
    return `<pre class="hx-diff">${l.map(x => `<span class="${x.startsWith('+') ? 'hx-plus' : x.startsWith('-') ? 'hx-moins' : x.startsWith('@@') ? 'hx-at' : ''}">${esc(x)}</span>`).join('\n')}</pre>`;
  };
  const ligne = (x, i) => `<div class="hx-v${H.ouverte === x.sha ? ' on' : ''}">
      <button class="hx-tete" data-hx-ouvrir="${esc(x.sha)}"><span class="hx-quand">${esc(dateFr(x.quand))}</span><b>${esc(x.titre)}</b>
        <span class="muted">${x.fichiers} fichier${x.fichiers > 1 ? 's' : ''}${x.ajouts || x.retraits ? ` · <span class="hx-plus">+${x.ajouts}</span> <span class="hx-moins">−${x.retraits}</span>` : ''}</span>${i === 0 ? '<span class="tag">version actuelle</span>' : ''}</button>
      ${H.ouverte === x.sha ? `<div class="hx-corps">${x.details ? `<p class="muted hx-det">${esc(x.details).replace(/\n/g, '<br>')}</p>` : ''}${fichiers(x.sha)}
        ${i > 0 ? `<div class="hx-actions"><button class="btn" data-hx-revenir="${esc(x.sha)}">Revenir à cette version</button><span class="muted">L’état actuel est enregistré avant : tu pourras revenir ici.</span></div>` : ''}</div>` : ''}
    </div>`;
  const parJour = () => { let j = null; return D.versions.map((x, i) => { const k = jour(x.quand); const t = k !== j ? `<h3 class="hx-jour">${esc(k)}</h3>` : ''; j = k; return t + ligne(x, i); }).join(''); };

  function dessiner() {
    v.innerHTML = `<div class="pane hx-page">
      <div class="hx-haut"><h2>Historique de ${esc(nom)}</h2><span class="grow"></span><button class="btn sm" id="hx-sauver">Sauvegarder maintenant</button></div>
      <p class="muted hx-intro">Une version est enregistrée après chaque tour d’agent dans ce projet. ${D.actif ? '' : '<b>Historique coupé dans les réglages.</b> '}${etatPoussee()}</p>
      ${D.versions.length ? parJour() : `<div class="card"><div class="card-s">Pas encore de version : la première sera enregistrée après le prochain tour d’agent (ou avec « Sauvegarder maintenant »).</div></div>`}
      ${D.alertes?.length ? `<details class="hx-exclus hx-alertes"><summary>À vérifier (${D.alertes.length})</summary><p class="muted">Le motif « mot de passe en clair » apparaît sur du code. Ces fichiers restent dans l’historique : vérifie qu’aucun vrai secret n’y est écrit.</p><ul>${D.alertes.map(x => `<li><code>${esc(x.chemin)}</code> <span class="muted">${esc(x.raison)}</span></li>`).join('')}</ul></details>` : ''}
      ${D.exclus?.length ? `<details class="hx-exclus"><summary>Hors de l’historique Git (${D.exclus.length})</summary><p class="muted">Gros fichiers et dossiers qui ont déjà leur propre historique. Les gros fichiers restent protégés par les instantanés du NAS.</p><ul>${D.exclus.map(x => `<li><code>${esc(x.chemin)}</code> <span class="muted">${esc(x.raison)}</span></li>`).join('')}</ul></details>` : ''}
    </div>`;
  }
  dessiner();

  v.onclick = async e => {
    const t = e.target.closest('button'); if (!t || !v.contains(t)) return;
    if (t.id === 'hx-sauver') { t.disabled = true; try { const r = await api(`${base}/sauvegarder`, { method: 'POST' }); toast(r.rien ? 'Rien n’a changé depuis la dernière version' : `Version enregistrée (${r.fichiers} fichier${r.fichiers > 1 ? 's' : ''})`); } catch (err) { toast(err.message, 'bad'); } return renderHistoriqueProjet(v, { api, esc, toast, confirmer, ago, ouvrir, pid, nom }); }
    if (t.dataset.hxOuvrir) {
      const sha = t.dataset.hxOuvrir; H.ouverte = H.ouverte === sha ? null : sha; H.diff = null; dessiner();
      if (H.ouverte && !H.details[sha]) { try { H.details[sha] = await api(`${base}/${sha}`); } catch (err) { H.details[sha] = { erreur: err.message }; } if (H.ouverte === sha) dessiner(); }
      return;
    }
    if (t.dataset.hxDiff) {
      const [sha, chemin] = t.dataset.hxDiff.split('|');
      if (H.diff?.sha === sha && H.diff?.chemin === chemin) { H.diff = null; return dessiner(); }
      H.diff = { sha, chemin, diff: null }; dessiner();
      try { const r = await api(`${base}/${sha}/diff?chemin=${encodeURIComponent(chemin)}`); if (H.diff?.sha === sha) H.diff.diff = r.diff; } catch (err) { if (H.diff) H.diff.diff = `⚠ ${err.message}`; }
      return dessiner();
    }
    const revenir = async (sha, chemin) => {
      const x = D.versions.find(y => y.sha === sha);
      const q = chemin ? `Remettre « ${chemin} » comme dans la version du ${dateFr(x?.quand)} ?` : `Remettre tout le projet comme dans la version du ${dateFr(x?.quand)} ?`;
      if (!await confirmer(`${q}\n\nL’état actuel est enregistré avant : rien n’est perdu, tu pourras y revenir depuis cet historique.`)) return;
      t.disabled = true;
      try { const r = await api(`${base}/${sha}/restaurer`, { method: 'POST', body: { confirmation: 'oui', chemin } }); toast(r.rien ? 'C’était déjà cette version' : chemin ? 'Fichier remis comme avant' : 'Projet remis comme avant'); }
      catch (err) { toast(err.message, 'bad'); }
      H.ouverte = null; H.details = {}; H.diff = null;
      renderHistoriqueProjet(v, { api, esc, toast, confirmer, ago, ouvrir, pid, nom });
    };
    if (t.dataset.hxRevenir) return revenir(t.dataset.hxRevenir, null);
    if (t.dataset.hxRemettre) { const [sha, chemin] = t.dataset.hxRemettre.split('|'); return revenir(sha, chemin); }
  };
}
