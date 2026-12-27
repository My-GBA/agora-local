/* Lire ce que rendent les programmes Claude et Codex : texte, jetons, coût. */
import { RECHERCHE_QWEN_USD, coutDepuisUsage, lirePrix } from "../tableau.mjs";
import { nomModeleDemande } from "./modeles.mjs";

/* Nombre de jetons : une valeur absente reste absente, on n'invente jamais de chiffre. */
export function nombreJeton(valeur) {
  return Number.isFinite(valeur) ? valeur : null;
}

/* Coût en dollars : seulement si le fournisseur le renvoie. Une valeur absente
   reste « coût inconnu », jamais 0,00 $ inventé. */
function nombreCout(valeur) {
  return Number.isFinite(valeur) && valeur >= 0 ? valeur : null;
}

export function coutDepuis(donnees) {
  const candidats = [
    donnees?.total_cost_usd,
    donnees?.cost_usd,
    donnees?.usage?.total_cost_usd,
    donnees?.usage?.cost_usd,
    donnees?.usage?.cost
  ];
  for (const valeur of candidats) {
    const cout = nombreCout(valeur);
    if (cout !== null) return cout;
  }
  return null;
}

/* Coût réel d'un fournisseur, calculé depuis son usage et la table de prix.
   Le `total_cost_usd` de Claude Code n'est jamais utilisé pour ces modèles :
   c'est une estimation aux prix Anthropic, donc un chiffre faux. */
export function coutFournisseur(analyse, modele, env) {
  const { prix, erreur } = lirePrix(env);
  if (erreur) return null;
  const nom = modele.nomModele ?? nomModeleDemande(modele, env);
  return coutDepuisUsage(analyse.usage ?? analyse.jetons, nom, prix, {
    rechercheUsd: modele.id === "qwen" ? RECHERCHE_QWEN_USD : null
  });
}

/* Claude répond en un seul JSON : result, is_error, usage. `total_cost_usd`
   est au prix d'Anthropic : executer.mjs ne le garde pas pour un autre
   fournisseur, dont le coût vient de la table de prix. */
export function analyserClaude(sortie) {
  let donnees;
  try {
    donnees = JSON.parse(sortie);
  } catch {
    return { ok: false };
  }
  if (!donnees || typeof donnees !== "object") return { ok: false };
  const coutUsd = Number.isFinite(donnees.total_cost_usd) ? donnees.total_cost_usd : null;
  const usage = donnees.usage ?? {};
  const entree = nombreJeton(usage.input_tokens);
  const jetonSortie = nombreJeton(usage.output_tokens);
  const cacheCreation = nombreJeton(usage.cache_creation_input_tokens);
  const cacheLecture = nombreJeton(usage.cache_read_input_tokens);
  const recherches = nombreJeton(usage.server_tool_use?.web_search_requests);
  const jetons = { entree, sortie: jetonSortie };
  if (cacheCreation !== null) jetons.cacheCreation = cacheCreation;
  if (cacheLecture !== null) jetons.cacheLecture = cacheLecture;
  if (recherches !== null) jetons.recherches = recherches;
  const detail = {
    entree,
    sortie: jetonSortie,
    cacheCreation: cacheCreation ?? 0,
    cacheLecture: cacheLecture ?? 0,
    recherches: recherches ?? 0
  };
  /* Une réponse ratée peut avoir coûté : son usage est rendu aussi. */
  if (donnees.is_error || typeof donnees.result !== "string" || !donnees.result.trim()) return { ok: false, coutUsd, usage: detail };
  return { ok: true, texte: donnees.result, jetons, coutUsd, usage: detail };
}

/* Codex répond en JSONL : le dernier agent_message donne le texte,
   turn.completed donne les jetons et prouve que le tour est fini. */
export function analyserCodex(sortie) {
  let texte = "";
  let termine = false;
  let jetons = { entree: null, sortie: null };
  for (const ligne of sortie.split(/\r?\n/)) {
    const brut = ligne.trim();
    if (!brut) continue;
    let evenement;
    try {
      evenement = JSON.parse(brut);
    } catch {
      continue;
    }
    if (!evenement || typeof evenement !== "object") continue;
    if (
      evenement.type === "item.completed" &&
      evenement.item?.type === "agent_message" &&
      typeof evenement.item.text === "string" &&
      evenement.item.text.trim()
    ) {
      texte = evenement.item.text;
    }
    if (evenement.type === "turn.completed") {
      termine = true;
      const usage = evenement.usage ?? {};
      jetons = {
        entree: nombreJeton(usage.input_tokens),
        sortie: nombreJeton(usage.output_tokens)
      };
    }
  }
  return texte && termine ? { ok: true, texte, jetons } : { ok: false };
}

/* Les phrases des vrais programmes Claude et Codex. */
export const TROP_DE_DEMANDES = /API Error:? *(?:Request rejected *)?\(?(?:429|529)\b|(?:unexpected|last) status:? (?:429|503|529)\b/i;

export const CLE_DESACTIVEE = /organization has been disabled/i;
