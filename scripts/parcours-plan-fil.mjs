// Parcours 1 sur un instantané : un tour Codex et une lecture du plan, sans modification.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { relative, isAbsolute, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { apiLocale } from './parcours-code-reel.mjs';

const modele = 'gpt-6.2-sol';
const objet = v => typeof v === 'string' ? JSON.parse(v) : v;
export const CONSIGNE_PLAN = 'Lis maintenant le plan de ce fil en appelant une seule fois l’outil MCP Jacquard plan_du_fil avec exactement {"action":"voir"}. Si cet outil est différé, appelle utiliser_outil avec {"nom":"plan_du_fil","arguments":{"action":"voir"}}. Ne crée ni plan, ni étape, ni fichier. Réponds brièvement après la lecture.';

export function verifierLecture({ fil, projet, vue, activite, run }) {
  assert.equal(vue.thread.id, fil);
  assert.equal(vue.thread.project_id, projet);
  assert.ok(vue.plan === null, 'Le plan initialement vide a été modifié');
  assert.ok(run?.ok === 1 && run.provider === 'codex' && run.modele_exact === modele, 'Tour Codex Sol réussi requis');
  const traces = activite.filter(a => a.thread_id === fil && a.project_id === projet);
  const routes = traces.filter(a => a.agent === 'agent' && a.texte === 'Outil Jacquard : plan_du_fil');
  assert.equal(routes.length, 1, 'Une lecture serveur du plan est requise');
  const { _project, _thread, ...args } = objet(routes[0].detail);
  assert.equal(_thread, fil); assert.equal(_project, projet);
  assert.ok(args.action === 'voir' && Object.keys(args).length === 1, 'Arguments de lecture inattendus');
  const outils = vue.messages.filter(m => m.thread_id === fil && m.role === 'assistant' && m.author === 'codex')
    .flatMap(m => objet(m.meta)?.tools || []);
  const candidats = outils.filter(t => ['mcp__jacquard__plan_du_fil', 'mcp__jacquard__utiliser_outil'].includes(t.name));
  const preuves = candidats.filter(t => {
    if (!t.id || t.error !== false || !t.result) return false;
    const r = (() => { try { return objet(t.result); } catch { return null; } })();
    if (r?.ok !== true || Object.keys(r).length !== 2 || !(r.plan === null || r.plan_present === false)) return false;
    // L'événement d'entrée consigne les arguments réellement présentés par le moteur.
    return traces.some(a => {
      if (a.agent !== 'codex ' + modele || !a.detail) return false;
      const ev = objet(a.detail);
      if (ev.outil !== t.name || ev.id !== t.id) return false;
      const input = objet(ev.input);
      const args = t.name.endsWith('__plan_du_fil') ? input : input?.nom === 'plan_du_fil' ? objet(input.arguments) : null;
      return args?.action === 'voir' && Object.keys(args).length === 1;
    });
  });
  assert.equal(preuves.length, 1, 'Résultat MCP de lecture manquant ou non corrélé au fil et à l’appel');
  return { fil, appel: preuves[0].id, statut: 'vert', plan_present: false };
}

async function parcours({ url, instantane, base }) {
  const checkout = realpathSync(instantane), chemin = realpathSync(base);
  const rel = relative(checkout, chemin);
  assert.ok(rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep), 'Copie SQLite dans l’instantané requise');
  const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8', windowsHide: true }).trim();
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
  const api = apiLocale(url);
  assert.equal((await api('/api/version-en-service')).commit, git('rev-parse', 'HEAD'));
  const db = new DatabaseSync(chemin, { readOnly: true });
  let fil, termine = false, lance = false;
  try {
    const name = 'Parcours lecture ' + randomUUID();
    const projet = (await api('/api/projects', 'POST', { name, architecture: 'solo', niveau: 'lecture', rediger: false })).project.id;
    assert.ok(db.prepare('SELECT 1 FROM projects WHERE id=? AND name=?').get(projet, name), 'La base et le serveur diffèrent');
    fil = (await api('/api/threads', 'POST', { project_id: projet, niveau: 'lecture', hors_pilote: true })).id;
    const cheminFil = '/api/threads/' + fil;
    const initial = await api(cheminFil + '/plan');
    assert.equal(initial.id, fil); assert.ok(initial.plan === null, 'Plan initial non vide');
    lance = true;
    await api(cheminFil + '/messages', 'POST', { text: CONSIGNE_PLAN, sel: 'codex:' + modele, effort: 'low', origine: 'test' });
    const fin = Date.now() + 180_000;
    while (Date.now() < fin) {
      const vue = await api(cheminFil + '?vu=0');
      const runs = db.prepare('SELECT ok, provider, modele_exact FROM runs WHERE thread_id=?').all(fil);
      if (!vue.occupe && runs.length) {
        termine = true; assert.equal(runs.length, 1);
        const activite = await api('/api/activity?' + new URLSearchParams({ project: projet, thread: fil }));
        return verifierLecture({ fil, projet, vue, activite, run: runs[0] });
      }
      await new Promise(r => setTimeout(r, 500));
    }
    throw new Error('Délai du parcours de lecture dépassé');
  } finally {
    try { if (lance && !termine) await api('/api/fils/' + fil + '/arreter-arbre', 'POST', {}); }
    finally { db.close(); }
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({ options: { url: { type: 'string' }, instantane: { type: 'string' }, base: { type: 'string' } } });
  if (!values.url || !values.instantane || !values.base) throw new Error('Options requises : --url --instantane --base');
  console.log(JSON.stringify(await parcours(values)));
}
