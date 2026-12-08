// Part de quota d'abonnement (26/11) : l’utilisateur n'a que des abonnements, un montant en $ « équivalent API » ne lui parle pas.
// Ce qui compte pour lui : quelle part de sa fenêtre de la semaine (et des 5 h) une réponse, un fil ou une limite représente.
//
// - L'état RÉEL des fenêtres vient des fournisseurs (évènements rate_limit_event de Claude Code, rate_limits de Codex,
//   agy /usage) : module quota.mjs.
// - La part d'UN tour ou d'UN fil n'est donnée par aucun fournisseur : on l'ESTIME à partir de son équivalent API et d'un
//   étalon « 100 % de la semaine ≈ N $ d'équivalent API ». L'étalon part d'une valeur par plan (fournisseurs.yaml,
//   abonnements.<id>.equivalent_semaine_usd) et s'apprend tout seul : entre deux mesures de la jauge hebdomadaire, la hausse
//   observée (en %) et l'équivalent API des tours de Jacquard donnent N ≥ ΔC / Δ%. Comme l’utilisateur utilise aussi Claude ailleurs
//   (Claude Code sur le PC), chaque mesure est une borne BASSE de N : on garde la plus haute. Une part estimée est donc
//   prudente (au plus), et toujours marquée « estimé ».
const n = x => (Number.isFinite(+x) ? +x : 0);
// Valeurs de départ par plan (équivalent API d'une semaine pleine, en $), tant que rien n'est appris ni réglé.
export const ETALON_PAR_PLAN = { claude: { pro: 150, max: 800, ultra: 1500 }, codex: { plus: 150, pro: 1500 } };
const DELTA_MIN = 3;        // points de % minimum entre deux mesures pour apprendre (la jauge est arrondie au point)
const CACHE_MS = 10 * 60e3;

export function createPartQuota({ db, getAbonnements = () => ({}) }) {
  const cache = new Map();

  // Mesures de la jauge hebdomadaire de Claude gardées en base (quota_snapshots), avec la date de remise à zéro.
  function mesuresClaude(depuis) {
    const rows = db.raw.prepare(`SELECT data, at FROM quota_snapshots WHERE provider = 'claude' AND at >= ? ORDER BY at`).all(depuis);
    const out = [];
    for (const r of rows) {
      let j; try { j = JSON.parse(r.data); } catch { continue; }
      const i = j?.rate_limit_info || j || {};
      const w = i.unifiedWindows?.seven_day || (i.rateLimitType === 'seven_day' ? i : null);
      if (w?.utilization == null) continue;
      out.push({ at: r.at, pct: n(w.utilization) * 100, reset: w.resetsAt ?? i.resetsAt ?? null });
    }
    return out;
  }

  /** Étalon d'un abonnement : { semaine_usd, source: 'appris'|'plan'|'reglage', appris_usd, mesures } */
  function etalon(provider = 'claude') {
    const c = cache.get(provider);
    if (c && Date.now() - c.t < CACHE_MS) return c.v;
    const abo = getAbonnements()?.[provider] || {};
    const regle = Number(abo.equivalent_semaine_usd) > 0 ? Number(abo.equivalent_semaine_usd) : null;
    const plan = ETALON_PAR_PLAN[provider]?.[abo.plan] ?? ETALON_PAR_PLAN[provider]?.max ?? null;
    let appris = null, paires = 0;
    if (provider === 'claude') {
      try {
        // Seulement depuis que les coûts par tour sont justes (lignes avec « neufs »).
        const debut = db.raw.prepare(`SELECT MIN(started_at) d FROM runs WHERE neufs IS NOT NULL AND provider = 'claude'`).get()?.d;
        if (debut) {
          const depuis = new Date(Math.max(Date.parse(debut) - 86400e3, Date.now() - 14 * 86400e3)).toISOString(); // avec la mesure d'avant (borne basse prudente)
          const m = mesuresClaude(depuis);
          const cout = db.raw.prepare(`SELECT COALESCE(SUM(cost_equiv_usd), 0) c FROM runs WHERE provider = 'claude' AND neufs IS NOT NULL AND started_at >= ? AND started_at < ?`);
          // Segments entre deux mesures d'une même semaine, d'au moins DELTA_MIN points.
          let a = 0;
          for (let b = 1; b < m.length; b++) {
            if (m[b].reset !== m[a].reset || m[b].pct < m[a].pct) { a = b; continue; }
            const dp = m[b].pct - m[a].pct;
            if (dp < DELTA_MIN) continue;
            const dc = cout.get(m[a].at, m[b].at).c;
            if (dc > 0) { appris = Math.max(appris ?? 0, (dc / dp) * 100); paires++; }
            a = b;
          }
        }
      } catch { /* base sans mesures */ }
    }
    let v;
    if (regle) v = { semaine_usd: regle, source: 'reglage' };
    else if (appris && (!plan || appris > plan)) v = { semaine_usd: Math.round(appris), source: 'appris' };
    else v = { semaine_usd: plan, source: 'plan' };
    v = { ...v, appris_usd: appris ? Math.round(appris) : null, mesures: paires, plan: abo.plan || null };
    cache.set(provider, { t: Date.now(), v });
    return v;
  }

  /** Part estimée (en % de la semaine) d'un montant en équivalent API. null si inconnu. */
  function part(usd, provider = 'claude') {
    if (usd == null || !Number.isFinite(+usd)) return null;
    const e = etalon(provider);
    if (!e.semaine_usd) return null;
    return (100 * Number(usd)) / e.semaine_usd;
  }
  /** Montant en équivalent API correspondant à une part (en %) de la semaine. */
  function usdDePart(pct, provider = 'claude') {
    const e = etalon(provider);
    return e.semaine_usd ? (n(pct) / 100) * e.semaine_usd : null;
  }
  const oublier = () => cache.clear();

  /**
   * Bloc compact donné à l'agent en fin de message : part de quota par abonnement (mesurée ou estimée) et coût du fil.
   * quotas : liste { provider, fenetres[] } (dernière lecture, sans relancer de CLI). fil : { usd, tours } (enfants compris).
   */
  function ligneAgent({ quotas = [], fil = null, provider = 'claude', noms = {} } = {}) {
    const morceaux = [];
    for (const q of quotas || []) {
      if (!q?.provider || q.plan === 'local') continue;
      const fen = (q.fenetres || []).filter(w => w.usedPct != null);
      const nom = noms[q.provider] || q.provider;
      if (!fen.length) { morceaux.push(`${nom} : pas de mesure`); continue; }
      morceaux.push(`${nom} : ${fen.map(w => `${String(w.nom || w.id).replace(/^Semaine, tous modèles$/, 'semaine')} ${fmtPct(w.usedPct)}${w.confiance === 'estime' ? ' (estimé)' : ''}${w.resetsAt && Date.parse(w.resetsAt) > Date.now() ? `, remise à zéro ${dateCourte(w.resetsAt)}` : ''}`).join(' ; ')}`);
    }
    if (!quotas?.some(q => q?.provider === 'claude' && (q.fenetres || []).some(w => /five_hour/.test(w.id || ''))) && quotas?.some(q => q?.provider === 'claude')) morceaux.push('Claude 5 h : non communiqué par Claude');
    let filTxt = '';
    if (fil && fil.usd != null) {
      const fam = provider === 'codex' ? 'codex' : 'claude';
      const p = part(fil.usd, fam);
      const a = fil.allocation || {};
      const pa = a.usd != null ? part(a.usd, fam) : null;
      const alloc = pa != null || a.tokens != null
        ? ` Ton allocation${fil.jour ? ' (24 h glissantes)' : ''} : ${[pa != null ? `≈ ${fmtPct(pa)}` : null, a.tokens != null ? `${a.tokens} tokens` : null].filter(Boolean).join(' ou ')} ; utilisé ${Math.round(Math.max(p != null && pa ? (100 * p) / pa : 0, a.tokens ? (100 * (fil.tokens || 0)) / a.tokens : 0))} %. ${CONSIGNE_REPERE}`
        : '';
      filTxt = `Ce fil${fil.jour ? ' sur 24 h' : ''} (agents lancés compris) : ${p != null ? `≈ ${fmtPct(p)} de la semaine ${fam === 'codex' ? 'Codex' : 'Claude'} (estimé)` : 'part inconnue'}, ${fil.tours || 0} tour(s).${alloc}`;
    }
    if (!morceaux.length && !filTxt) return '';
    return `<consommation>\nQuotas d'abonnement utilisés : ${morceaux.join(' · ') || 'pas de mesure'}.${filTxt ? `\n${filTxt}` : ''}\n</consommation>`;
  }

  return { etalon, part, usdDePart, oublier, mesuresClaude, ligneAgent };
}

// 07/12 (Pilote Astrolab : « j'ai dépassé le budget prévu pour ce fil aujourd'hui (≈1,3×), je confie le reste à des modèles
// moins chers ») : règle de l’utilisateur, pas de budget par fil par-dessus l'agent. L'allocation reste affichée, pour information
// seulement : elle ne fait jamais changer de modèle, réduire la méthode, s'arrêter ni annoncer un dépassement. Seuls restent le
// filet anti-emballement (filet.mjs, vraie boucle) et la bascule sur quota d'abonnement réel (seuils-quota.mjs, annoncée).
export const CONSIGNE_REPERE = " Information seulement, jamais un budget ni un plafond : même au-delà, ne change ni de modèle ni de méthode, ne raccourcis rien pour économiser, ne t'arrête pas et n'annonce aucun dépassement ; continue le travail tel quel. Seul un quota d'abonnement réellement serré ou épuisé fait changer de moteur : Jacquard le fait lui-même et le dit.";
export const fmtPct = p => (p == null ? '?' : p < 0.01 && p > 0 ? '< 0,01 %' : `${(p < 1 ? Math.round(p * 100) / 100 : p < 10 ? Math.round(p * 10) / 10 : Math.round(p)).toLocaleString('fr-FR')} %`);
const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
function dateCourte(iso) {
  const d = new Date(iso);
  // Heure de Paris (le serveur peut être en UTC).
  const f = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
  return f || `${JOURS[d.getDay()]} ${d.getHours()}h`;
}
