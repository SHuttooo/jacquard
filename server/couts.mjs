// Coût en euros d'un ensemble d'appels, calculé sur la PART D'ABONNEMENT consommée (pas au tarif API).
// Principe : pour chaque abonnement, sur les 7 derniers jours, Jacquard connaît le % du quota hebdomadaire utilisé
// (mesuré chez le fournisseur) et le prix mensuel déclaré. Le coût de la semaine = % × prix / 4,345.
// Il est réparti entre les appels de la semaine au prorata de leur poids (équivalent API si connu, sinon tokens).
// Les modèles locaux coûtent 0 €. Le prix API reste affiché à part, converti en euros, pour comparer.

export function createCouts({ db, getAbonnements, getQuotas, tauxUsdEur = 0.86 }) {
  const poids = r => (r.cost_equiv_usd ?? null) != null ? r.cost_equiv_usd : ((r.input_tokens || 0) + (r.output_tokens || 0)) / 1e6;

  async function facteurs() {
    const abos = getAbonnements() || {};
    const quotas = await getQuotas().catch(() => []);
    const depuis = new Date(Date.now() - 7 * 86400e3).toISOString();
    const out = {};
    for (const [provider, a] of Object.entries(abos)) {
      const q = quotas.find(x => x.provider === provider);
      const w = q?.fenetres?.find(f => /seven_day$|secondary|semaine/i.test(f.id || '') || /^Semaine/.test(f.nom || ''));
      const prix = a.prix_mensuel_eur ?? null;
      const runs = db.raw.prepare(`SELECT cost_equiv_usd, input_tokens, output_tokens FROM runs WHERE provider = ? AND started_at >= ?`).all(provider, depuis);
      const total = runs.reduce((s, r) => s + poids(r), 0);
      const semaineEur = prix != null && w?.usedPct != null ? (w.usedPct / 100) * (prix / 4.345) : null;
      out[provider] = { prix_mensuel_eur: prix, semaine_pct: w?.usedPct ?? null, semaine_eur: semaineEur, facteur: semaineEur != null && total > 0 ? semaineEur / total : null };
    }
    return out;
  }

  /** rows : appels (table runs). Renvoie { abonnement_eur, api_eur, manque_prix: [fournisseurs sans prix] }. */
  function chiffrer(rows, f) {
    let abonnement = 0, api = 0, inconnu = false;
    const manque = new Set();
    for (const r of rows) {
      if (r.cost_equiv_usd) api += r.cost_equiv_usd * tauxUsdEur;
      const fp = f[r.provider];
      if (!fp) continue; // fournisseur local : 0 €
      if (fp.facteur == null) { inconnu = true; if (fp.prix_mensuel_eur == null) manque.add(r.provider); continue; }
      abonnement += poids(r) * fp.facteur;
    }
    return { abonnement_eur: inconnu && abonnement === 0 ? null : abonnement, api_eur: api, manque_prix: [...manque] };
  }

  return { facteurs, chiffrer, tauxUsdEur };
}
