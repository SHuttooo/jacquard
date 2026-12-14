import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, truncateSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';
import { verifierCondition } from '../server/attente.mjs';
import { lotHorsFile } from '../server/retour-porte.mjs';
import { planChantier } from './chantier-codex-nas.mjs';

function depot(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'preuve-git-')));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const git = (args, cwd = root) => execFileSync('git', args, {cwd, windowsHide:true, encoding:'utf8',
    env:{...process.env,...ENV_GIT_AGENT}, stdio:['ignore','pipe','pipe']}).trim();
  git(['init','-q','-b','master']);
  git(['commit','--allow-empty','-qm','base']);
  git(['worktree','add','-qb','next',join(root,'data','jacquard-next')]);
  const ch = createChantiers({root});
  return {root, git, ch};
}

test('Deux chantiers publient immédiatement dans des répertoires de branches disjoints', t => {
  const {root,git,ch} = depot(t);
  const a = ch.assurer('aaaaaaaa-1'), b = ch.assurer('bbbbbbbb-2');
  for (const [c,id] of [[a,'aaaaaaaa'],[b,'bbbbbbbb']]) {
    const refs = join(root,'.git','refs','heads','chantier');
    assert.ok(!c.ecritureGit.includes(refs));
    assert.ok(c.ecritureGit.includes(join(refs,id)));
    assert.ok(c.ecritureGit.includes(join(root,'.git','logs','refs','heads','chantier',id)));
    git(['commit','--allow-empty','-qm',id], c.dir);
    assert.equal(git(['log','-1','--format=%s',c.branche]),id);
    assert.ok(verifierCondition({commit:{hash:git(['rev-parse',c.branche]),branche:c.branche}}).verification);
    assert.equal(lotHorsFile({branche:c.branche,resoudre:fil=>({thread:{id:fil}})})?.fil,id);
  }
  assert.equal(git(['log','-1','--format=%s',a.branche]),'aaaaaaaa');
  assert.equal(git(['log','-1','--format=%s','next']),'base');
});

test('Un index illisible ne vaut ni propre ni livré', async t => {
  const {git,ch} = depot(t), id='aaaaaaaa-1', a=ch.assurer(id);
  writeFileSync(join(a.admin,'index'),'index incomplet');
  assert.equal(ch.tonChantier(id).git_status.propre, false);
  assert.equal((await ch.livrer(id)).ok,false);
  assert.equal(git(['log','-1','--format=%s','next']),'base');
});

test('Un chantier historique reste consultable et livrable sans donner accès à toutes les branches', async t => {
  const {git,ch} = depot(t), id='aaaaaaaa-1';
  git(['branch','chantier/aaaaaaaa','next']);
  const a = ch.assurer(id);
  assert.equal(a.branche,'chantier/aaaaaaaa');
  assert.ok(!a.ecritureGit.some(p=>p.endsWith('chantier')));
  git(['commit','--allow-empty','-qm','ancien'],a.dir);
  const commit = git(['rev-parse',a.branche]);
  assert.equal((await ch.livrer(id)).livre,1);
  git(['merge-base','--is-ancestor',commit,'next']);
  assert.equal(git(['rev-parse',a.branche]),git(['rev-parse','next']));
});

test('Un fil différent avec le même préfixe ne reprend pas le chantier du premier', t => {
  const {ch} = depot(t);
  ch.assurer('aaaaaaaa-1');
  assert.throws(()=>ch.assurer('aaaaaaaa-2'),/autre fil/);
  assert.ok(ch.assurer('aaaaaaaa-1'));
});

test('Le plan NAS refuse toute écriture dans les références communes', t => {
  const {root,ch} = depot(t), id='aaaaaaaa', a=ch.assurer(id);
  // Même worktree, avec les chemins POSIX vus par le service NAS.
  const admin = '/projet/.git/worktrees/'+id, racine = '/projet/data/chantiers';
  truncateSync(join(a.dir,'.git'),0);
  writeFileSync(join(a.dir,'.git'),'gitdir: '+admin+'\n',{flag:'r+'});
  writeFileSync(join(a.admin,'gitdir'),racine+'/'+id+'/.git\n');
  const config={racines:[{hote:join(root,'data','chantiers'),service:racine}],correspondances:[{hote:root,service:'/projet'}]};
  const plan=planChantier(config,id);
  for (const sous of ['refs/heads/chantier','logs/refs/heads/chantier']) {
    const cible='/projet/.git/'+sous;
    assert.ok(!plan.montages.some(m=>!m.readonly && m.target===cible));
    assert.ok(plan.montages.some(m=>!m.readonly && m.target===cible+'/'+id));
  }
  writeFileSync(join(a.admin,'HEAD'),'ref: refs/heads/chantier/'+id+'\n');
  assert.throws(()=>planChantier(config,id),/branche/);
});
