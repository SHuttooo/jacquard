'use strict';
// Une appli graphique peut survivre au terminal/lanceur qui lisait ses journaux.
// Ne traiter que la rupture de ces deux canaux de sortie, jamais une erreur métier.
const installations = new WeakMap();
const pipeBrise = erreur => erreur?.code === 'EPIPE' && erreur.syscall === 'write';
function installerJournalFlux({ stdout = process.stdout, stderr = process.stderr, consoleCible = console } = {}) {
  const precedente = installations.get(consoleCible);
  if (precedente) return precedente;
  const sorties = { stdout: { flux: stdout, ferme: false }, stderr: { flux: stderr, ferme: false } };
  for (const sortie of Object.values(sorties)) {
    sortie.flux.on('error', erreur => {
      if (!pipeBrise(erreur)) throw erreur;
      sortie.ferme = true;
    });
  }
  function ecrire(canal, texte) {
    const sortie = sorties[canal];
    if (!sortie) throw new TypeError('Canal de journal inconnu');
    if (sortie.ferme) return false;
    try { return sortie.flux.write(texte); }
    catch (erreur) {
      if (!pipeBrise(erreur)) throw erreur;
      sortie.ferme = true;
      return false;
    }
  }
  // Electron peut fournir un console.error qui lève EPIPE directement dans write.
  // Le listener ci-dessus couvre aussi la livraison asynchrone de la même erreur.
  for (const [nom, canal] of Object.entries({ log: 'stdout', info: 'stdout', debug: 'stdout', warn: 'stderr', error: 'stderr' })) {
    if (typeof consoleCible[nom] !== 'function') continue;
    const originale = consoleCible[nom];
    consoleCible[nom] = function (...argumentsJournal) {
      const sortie = sorties[canal];
      if (sortie.ferme) return;
      try { return originale.apply(this, argumentsJournal); }
      catch (erreur) {
        if (!pipeBrise(erreur)) throw erreur;
        sortie.ferme = true;
      }
    };
  }
  const installation = { ecrire, etat: () => ({ stdoutFerme: sorties.stdout.ferme, stderrFerme: sorties.stderr.ferme }) };
  installations.set(consoleCible, installation);
  return installation;
}
module.exports = { installerJournalFlux };
