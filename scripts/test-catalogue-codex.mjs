import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCodexCli } from '../server/providers/codex-cli.mjs';
import { creerSuiviPublication } from '../server/providers/versions-codex.mjs';

const home = mkdtempSync(join(tmpdir(),'catalogue-codex-'));
try {
  let appels = 0, maintenant = 0, publier;
  const publication = creerSuiviPublication(async () => {
    appels++;
    return new Promise(ok => { publier = ok; });
  }, () => maintenant);
  const cli = { chemin_cli:'codex-simule', version_cli:'0.172.0' };
  const options = { profil:{ home }, detecter:async()=>cli, publication, etatConnexion:async bin=>{
    assert.equal(bin,cli.chemin_cli);
    return {out:'Logged in using ChatGPT'};
  }};
  const fournisseur = createCodexCli({isolement:false},options);
  const fichier = join(home,'models_cache.json');
  const catalogue = {client_version:'0.171.0', fetched_at:new Date().toISOString(), models:[
    {slug:'a', display_name:'Premier'}, {slug:'invisible', visibility:'hide'}
  ]};
  writeFileSync(fichier,JSON.stringify(catalogue));
  const etat = await fournisseur.status();
  assert.equal(etat.chemin_cli,cli.chemin_cli);
  assert.equal(etat.version_cli,cli.version_cli);
  assert.deepEqual(etat.models,['a'],'Catalogue visible sans attendre npm');
  assert.equal(etat.client_version,catalogue.client_version);
  assert.equal(etat.fetched_at,catalogue.fetched_at);
  assert.equal(etat.catalogue_perime,false);
  publier('0.177.4');
  await new Promise(ok=>setImmediate(ok));
  for (const texte of ['{','', '{"models":[]}', '{"models":[{}]}']) {
    writeFileSync(fichier,texte);
    const st = await fournisseur.status({rafraichir:true});
    assert.deepEqual(st.models,['a'],'Dernier catalogue valide conservé');
    assert.equal(st.noms.a,'Premier');
    assert.equal(st.catalogue_perime,true);
    assert.equal(st.client_version,catalogue.client_version);
    assert.equal(st.cli_obsolete,true,'CLI obsolète détecté');
    assert.equal(st.derniere_version_cli,'0.177.4');
  }
  assert.equal(appels,1,'Une seule requête quotidienne');
  assert.deepEqual((await createCodexCli({isolement:false},{...options,profil:{home:join(home,'autre')}}).status()).models,[],'Aucune fuite entre profils');
  maintenant += 86400000;
  writeFileSync(fichier,JSON.stringify({...catalogue,models:[{slug:'b'}]}));
  const aJour = await fournisseur.status({rafraichir:true});
  assert.equal(appels,2);
  assert.deepEqual(aJour.models,['b'],'Relecture forcée avant expiration');
  assert.equal(aJour.catalogue_perime,false);
  // Le signal arrête le tour juste après le choix du modèle, sans lancer de CLI.
  async function substitution() {
    const tour = fournisseur._chatExec({compte:home, model:'explicite', signal:AbortSignal.abort()});
    const {value} = await tour.next();
    await tour.return();
    return value?.text;
  }
  assert.match(await substitution(),/non proposé/);
  for (const fetched_at of ['2020-01-01T00:00:00Z','invalide',undefined]) {
    writeFileSync(fichier,JSON.stringify({...catalogue,fetched_at}));
    const st = await fournisseur.status({rafraichir:true});
    assert.equal(st.catalogue_perime,true,'Date ancienne, invalide ou absente');
    assert.equal(await substitution(),undefined,'Un catalogue périmé ne remplace pas le choix du fil');
  }
  writeFileSync(fichier,JSON.stringify(catalogue));
  await fournisseur.status({rafraichir:true});
  writeFileSync(fichier,'{');
  assert.equal(await substitution(),undefined,'Le dernier catalogue conservé ne peut pas imposer un modèle');
  const absent = creerSuiviPublication(async()=>{ throw Error('npm absent'); });
  assert.equal(absent(cli.version_cli).cli_obsolete,false);
  console.log('Statut, cache par profil, reprise et publication asynchrone OK');
} finally { rmSync(home,{recursive:true,force:true}); }
