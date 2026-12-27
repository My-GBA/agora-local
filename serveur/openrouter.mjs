/* OpenRouter : la liste de ses modèles, pour que la personne choisisse.
   La liste est publique : aucune clé ne part. */
const ADRESSE = "https://openrouter.ai/api/v1/models";
const GARDE_MS = 60 * 60_000;
export const OPENROUTER_GRATUIT = "openrouter/free";

const parMillion = (prix) => {
  const n = Number(prix);
  return prix !== undefined && prix !== null && Number.isFinite(n) && n >= 0 ? Math.round(n * 1e12) / 1e6 : null;
};

/* Gardés : les modèles qui écrivent du texte, savent se servir des outils
   d'Agora, ont assez de place et un prix connu. Les doublons (« ~ » : dernière
   version, « :batch », « :tee ») sont laissés de côté. */
export function trierModeles(bruts) {
  const modeles = [];
  for (const m of Array.isArray(bruts) ? bruts : []) {
    if (typeof m?.id !== "string" || !/^[\w.-]+\/[\w.:-]+$/.test(m.id) || /:(batch|tee)$/.test(m.id)) continue;
    if (!m.supported_parameters?.includes?.("tools") || !(m.context_length >= 64_000)) continue;
    if (m.architecture?.output_modalities?.join() !== "text") continue;
    const entree = parMillion(m.pricing?.prompt);
    const sortie = parMillion(m.pricing?.completion);
    if (entree === null || sortie === null) continue;
    const gratuit = m.id === OPENROUTER_GRATUIT || (m.id.endsWith(":free") && entree === 0 && sortie === 0);
    const kimi = m.id.startsWith("moonshotai/kimi");
    const nom = String(m.name ?? m.id).replace(/\s*\(free\)/i, "").trim();
    modeles.push({
      id: m.id,
      nom: m.id === OPENROUTER_GRATUIT ? "OpenRouter choisit" : gratuit || kimi ? nom.replace(/^[^:]+:\s*/, "") : nom,
      groupe: gratuit ? "gratuit" : kimi ? "kimi" : "autre",
      prix: { entree, sortie, cacheLecture: parMillion(m.pricing?.input_cache_read) ?? entree, cacheEcriture: parMillion(m.pricing?.input_cache_write) ?? entree },
      date: Number(m.created) || 0
    });
  }
  const rang = { gratuit: 0, kimi: 1, autre: 2 };
  return modeles.sort((a, b) => rang[a.groupe] - rang[b.groupe]
    || (b.id === OPENROUTER_GRATUIT) - (a.id === OPENROUTER_GRATUIT)
    || (a.groupe === "autre" ? a.nom.localeCompare(b.nom, "fr") : b.date - a.date))
    .map(({ date, ...reste }) => reste);
}

export function creerListeOpenRouter({ fetchImpl = globalThis.fetch, maintenant = Date.now, delaiMs = 12_000 } = {}) {
  let garde = null;
  let enCours = null;
  return async function lister() {
    if (garde && maintenant() - garde.quand < GARDE_MS) return garde.modeles;
    enCours ??= (async () => {
      try {
        const r = await fetchImpl(ADRESSE, { redirect: "error", signal: AbortSignal.timeout(delaiMs) });
        const modeles = r.ok ? trierModeles((await r.json())?.data) : [];
        if (modeles.length) garde = { quand: maintenant(), modeles };
      } catch { /* l'ancienne liste reste, s'il y en a une */ }
      return garde?.modeles ?? null;
    })().finally(() => { enCours = null; });
    return enCours;
  };
}
