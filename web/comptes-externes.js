// Réglages › Connecteurs › « Autres comptes et clés » (lot D, server/comptes-externes-routes.mjs).
// Une boîte mail IMAP, un agenda CalDAV ou un abonnement .ics, en lecture seule ; la clé d'un service déclaré dans
// config/services-cles.yaml. Le mot de passe ou la clé est envoyé une fois au serveur, chiffré, et jamais réaffiché.
const TYPES = {
  imap: { t: 'Boîte mail (IMAP)', d: 'Lecture seule : les agents la cherchent et la lisent (chercher_mails, lire_mail) avec son identifiant comme compte.' },
  caldav: { t: 'Agenda CalDAV', d: 'Lecture seule (lire_agenda). Adresse d’un calendrier : Nextcloud, iCloud, Fastmail…' },
  ics: { t: 'Agenda par abonnement (.ics)', d: 'Lecture seule (lire_agenda). Adresse d’abonnement, par ex. l’emploi du temps de l’école.' },
  api: { t: 'Clé d’un service', d: 'Pour un service déclaré dans config/services-cles.yaml. Les agents l’utilisent par services_nas sans voir la clé.' },
};
const champ = (nom, lib, type = 'text', aide = '', val = '') => `<label class="ce-ch"><span>${lib}</span><input name="${nom}" type="${type}" value="${val}" autocomplete="${type === 'password' ? 'new-password' : 'off'}"${aide ? ` placeholder="${aide}"` : ''}></label>`;

// Saisie d'un secret dans la fenêtre de Jacquard (champ masqué), jamais par window.prompt. Rend le texte, ou null (Annuler).
export function saisirSecret(id, esc) {
  return new Promise(fin => {
    const d = document.createElement('div');
    d.id = 'confiance';
    d.innerHTML = `<form class="dialog"><div class="dialog-h">Nouveau secret pour « ${esc(id)} »</div><div class="dialog-b">
      <p class="muted">Mot de passe ou clé. Il est chiffré sur le serveur et ne sera pas réaffiché.</p>
      <input type="password" name="secret" autocomplete="new-password" required></div>
      <div class="dialog-f"><button type="button" class="btn" data-non>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`;
    document.body.append(d);
    const inp = d.querySelector('input');
    const fermer = v => { inp.value = ''; d.remove(); fin(v); };
    d.querySelector('[data-non]').onclick = () => fermer(null);
    d.addEventListener('keydown', e => { if (e.key === 'Escape') fermer(null); });
    d.querySelector('form').onsubmit = e => { e.preventDefault(); const v = inp.value; fermer(v || null); };
    setTimeout(() => inp.focus(), 0);
  });
}

export async function renderComptesExternes(el, { api, esc, toast }) {
  if (!el) return;
  let d;
  try { d = await api('/api/comptes-externes'); } catch (e) { el.innerHTML = `<p class="muted">Autres comptes : ${esc(e.message)}</p>`; return; }
  const ligne = c => `<div class="ce-l"><b>${esc(c.nom)}</b> <span class="muted">· ${esc(TYPES[c.type]?.t || c.type)} · ${esc(c.id)}${c.hote ? ` · ${esc(c.utilisateur || '')}@${esc(c.hote)}` : c.site ? ` · ${esc(c.site)}` : c.service ? ` · service ${esc(c.service)}` : ''}${c.type === 'imap' || c.type === 'api' ? (c.secret_enregistre ? ' · secret enregistré' : ' · <b>secret manquant</b>') : ''}</span>
    <span class="ce-a"><button class="btn sm" data-ce-tester="${esc(c.id)}">Tester</button>${c.type !== 'ics' ? ` <button class="btn sm" data-ce-secret="${esc(c.id)}">${c.type === 'api' ? 'Changer la clé' : 'Changer le mot de passe'}</button>` : ''} <button class="btn sm" data-ce-retirer="${esc(c.id)}">Retirer</button></span></div>`;
  const services = d.services_a_cle.filter(s => !s.sans_cle);
  d.comptes = d.comptes.filter(c => c.type !== 'telegram'); // Telegram a son propre bloc (renderTelegram)
  el.innerHTML = `<h4 style="margin:0 0 6px">Autres comptes et clés</h4>
    <p class="muted" style="margin-top:0">En plus de Google : une boîte mail IMAP ou un agenda en lecture seule, et la clé d’un service. Les mots de passe et les clés sont chiffrés sur le serveur, hors de portée des agents, et ne sont jamais réaffichés.${d.ecartes.length ? ` Déclarations ignorées : ${esc(d.ecartes.join(' ; '))}.` : ''}</p>
    ${d.comptes.length ? d.comptes.map(ligne).join('') : '<p class="muted">Aucun pour l’instant.</p>'}
    <div class="ce-tg"></div>
    <form class="ce-form" autocomplete="off">
      <label class="ce-ch"><span>Ajouter</span><select name="type">${Object.entries(TYPES).filter(([k]) => k !== 'api' || services.length).map(([k, v]) => `<option value="${k}">${v.t}</option>`).join('')}</select></label>
      <div class="ce-champs"></div>
      <div><button class="btn primary">Ajouter</button> <span class="muted ce-info"></span></div>
    </form>`;
  renderTelegram(el.querySelector('.ce-tg'), { api, esc, toast });
  const f = el.querySelector('.ce-form:not([data-tg-form])');
  const champs = () => {
    const t = f.type.value;
    f.querySelector('.ce-info').textContent = TYPES[t].d;
    f.querySelector('.ce-champs').innerHTML = t === 'imap'
      ? champ('nom', 'Nom', 'text', 'Mail de l’école') + champ('hote', 'Serveur IMAP', 'text', 'imap.ecole.fr') + champ('port', 'Port', 'number', '', '993') + champ('utilisateur', 'Identifiant', 'text', 'prenom.nom@ecole-exemple.fr') + champ('secret', 'Mot de passe (d’application si Google, Microsoft, iCloud)', 'password') + champ('dossier', 'Dossier', 'text', '', 'INBOX')
      : t === 'caldav' ? champ('nom', 'Nom', 'text', 'Agenda Nextcloud') + champ('url', 'Adresse du calendrier', 'url', 'https://…/calendars/moi/perso/') + champ('utilisateur', 'Identifiant') + champ('secret', 'Mot de passe d’application', 'password')
      : t === 'ics' ? champ('nom', 'Nom', 'text', 'Emploi du temps') + champ('url', 'Adresse d’abonnement (.ics, webcal://…)', 'url')
      : `<label class="ce-ch"><span>Service</span><select name="service">${services.map(s => `<option value="${esc(s.id)}">${esc(s.nom)}</option>`).join('')}</select></label>` + champ('secret', 'Clé', 'password');
  };
  f.type.onchange = champs; champs();
  const recharger = () => renderComptesExternes(el, { api, esc, toast });
  f.onsubmit = async e => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(f).entries());
    if (b.port) b.port = Number(b.port);
    try { const r = await api('/api/comptes-externes', { method: 'POST', body: b }); toast(`Ajouté : ${r.compte.nom} (${r.compte.id})`); recharger(); }
    catch (err) { toast(err.message, 'bad'); }
  };
  el.querySelectorAll('[data-ce-tester]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { const r = await api(`/api/comptes-externes/${encodeURIComponent(b.dataset.ceTester)}/tester`, { method: 'POST', body: {} }); toast(r.ok === null ? (r.info || 'Réponse du service sans conclusion') : r.ok ? `Connexion OK${r.messages != null ? ` : ${r.messages} mail(s), ${r.non_lus} non lu(s)` : r.evenements_7_jours != null ? ` : ${r.evenements_7_jours} événement(s) sur 7 jours` : r.info ? ` : ${r.info}` : ''}` : `Échec : ${r.info || 'connexion impossible'}`, r.ok === false ? 'bad' : undefined); }
    catch (err) { toast(err.message, 'bad'); }
    b.disabled = false;
  });
  el.querySelectorAll('[data-ce-secret]').forEach(b => b.onclick = async () => {
    const id = b.dataset.ceSecret;
    const s = await saisirSecret(id, esc);
    if (!s) return;
    try { await api(`/api/comptes-externes/${encodeURIComponent(id)}/secret`, { method: 'POST', body: { secret: s } }); toast('Secret enregistré'); recharger(); } catch (err) { toast(err.message, 'bad'); }
  });
  el.querySelectorAll('[data-ce-retirer]').forEach(b => b.onclick = async () => {
    const id = b.dataset.ceRetirer;
    if (!window.confirm(`Retirer « ${id} » ? Jacquard oublie le compte et son secret ; les agents n’y auront plus accès.`)) return;
    try { await api(`/api/comptes-externes/${encodeURIComponent(id)}`, { method: 'DELETE' }); toast('Retiré'); recharger(); } catch (err) { toast(err.message, 'bad'); }
  });
}

// Telegram (lot F, server/telegram.mjs) : jeton du bot (BotFather), identifiant Telegram de l’utilisateur, expéditeurs refusés.
export async function renderTelegram(el, { api, esc, toast }) {
  if (!el) return;
  let d; try { d = await api('/api/telegram'); } catch (e) { el.innerHTML = `<p class="muted">Telegram : ${esc(e.message)}</p>`; return; }
  const recharger = () => renderTelegram(el, { api, esc, toast });
  el.innerHTML = `<h4 style="margin:14px 0 6px">Telegram</h4>
    <p class="muted" style="margin-top:0">Parle à Jacquard depuis Telegram : tes messages arrivent dans la conversation principale, la réponse revient en court avec le lien du fil. Seul ton identifiant est accepté. Un « ok Q12 » envoyé par Telegram ne valide rien : les accords se donnent ici. Étapes : docs/telegram.md.</p>
    <div class="ce-l"><b>${d.configure ? 'Bot relié' : 'Aucun bot'}</b><span class="muted">${d.configure ? ` · identifiant autorisé : ${d.autorise ? esc(d.autorise) : '<b>aucun (le bot ignore tout le monde)</b>'}` : ' · désactivé tant qu’aucun jeton n’est saisi'}</span>
      <span class="ce-a">${d.configure ? '<button class="btn sm" data-tg-tester>Tester</button> <button class="btn sm" data-tg-retirer>Retirer</button>' : ''}</span></div>
    <form class="ce-form" data-tg-form autocomplete="off">
      <label class="ce-ch"><span>${d.configure ? 'Nouveau jeton (laisser vide pour garder l’actuel)' : 'Jeton du bot (BotFather)'}</span><input name="jeton" type="password" autocomplete="new-password"></label>
      <label class="ce-ch"><span>Ton identifiant Telegram</span><input name="autorise" inputmode="numeric" value="${esc(d.autorise || '')}" placeholder="123456789"></label>
      <div><button class="btn primary">Enregistrer</button></div>
    </form>
    ${d.inconnus.length ? `<p class="muted" style="margin-bottom:4px">Messages refusés récemment (ignorés, sans réponse) :</p>${d.inconnus.map(x => `<div class="ce-l"><span>${esc(x.nom || '?')}${x.pseudo ? ` @${esc(x.pseudo)}` : ''} · id ${esc(x.id)}${x.prive ? '' : ' · groupe'}</span><span class="ce-a">${x.prive ? `<button class="btn sm" data-tg-moi="${esc(x.id)}">C’est moi</button>` : ''}</span></div>`).join('')}` : ''}`;
  const f = el.querySelector('[data-tg-form]');
  f.onsubmit = async e => {
    e.preventDefault();
    const b = { autorise: f.autorise.value.trim() }; if (f.jeton.value.trim()) b.jeton = f.jeton.value.trim();
    f.jeton.value = '';
    try { await api('/api/telegram', { method: 'POST', body: b }); toast('Telegram enregistré'); recharger(); } catch (err) { toast(err.message, 'bad'); }
  };
  el.querySelectorAll('[data-tg-moi]').forEach(b => b.onclick = async () => { try { await api('/api/telegram', { method: 'POST', body: { autorise: b.dataset.tgMoi } }); toast('Identifiant autorisé'); recharger(); } catch (err) { toast(err.message, 'bad'); } });
  el.querySelector('[data-tg-tester]')?.addEventListener('click', async () => { try { const r = await api('/api/telegram/tester', { method: 'POST', body: {} }); toast(r.ok ? `Bot joignable : ${r.bot}` : `Échec : ${r.info}`, r.ok ? undefined : 'bad'); } catch (err) { toast(err.message, 'bad'); } });
  el.querySelector('[data-tg-retirer]')?.addEventListener('click', async () => { if (!window.confirm('Retirer le bot Telegram ? Jacquard oublie son jeton et n’écoute plus Telegram.')) return; try { await api('/api/telegram', { method: 'DELETE' }); toast('Bot retiré'); recharger(); } catch (err) { toast(err.message, 'bad'); } });
}
