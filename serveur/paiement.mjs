/* Une IA qui s'arrête faute de crédit ou de clé : la réponse porte une « aide »
   { type, ia }, et la page affiche le bon lien juste en dessous
   (maquette/paiement.js). Aucune adresse n'est prise dans l'erreur elle-même. */
const CREDIT = /API Error:? *\(?402\b|"?(?:status|code)"?\s*[:=]\s*"?402\b|insufficient[ _-]?(?:balance|credits?|funds)|(?:requires|need) more credits|credit balance is too low|out of credits|arrearage|(?:prepayment )?credits are depleted|account is in good standing|INVALID_PAYMENT_INSTRUMENT/i;
const LIMITE = /(?:usage|session|weekly|5-hour|opus|sonnet)[ -]limit (?:reached|exceeded)|out of extra usage|spend limit reached|quota exceeded|(?:hit|reached) your (?:\w+[ -]){0,3}limit/i;
/* Chez Alibaba, ces mots désignent une simple limite de vitesse : pas un manque de crédit. */
const QUOTA = /insufficient_quota|exceeded your current quota/i;
/* Seulement chez l'IA concernée. */
const PROPRES = {
  qwen: ["credit", /free ?tier[^.\n]{0,60}(?:exhausted|used up)|AllocationQuota\.FreeTierOnly/i],
  openrouter: ["limite", /key limit exceeded/i]
};
const ABONNEMENTS = ["claude", "codex"];

/* Claude et Codex avec la clé de la personne : payés à l'usage, chez le fournisseur. */
/* La limite de dépense que la personne a fixée chez Anthropic ou OpenAI. */
const LIMITE_CLE = /(?:spend|usage)_limit_exceeded|reached your specified (?:\w+ )?API usage limits/i;
export const COMPTES_CLE = { claude: "anthropic", codex: "openai" };

export function aidePaiement(ia, details, { avecCle = false } = {}) {
  const texte = String(details ?? "");
  if (avecCle) {
    if (LIMITE_CLE.test(texte)) return { type: "limite", ia: COMPTES_CLE[ia] };
    return CREDIT.test(texte) || QUOTA.test(texte) || /quota exceeded|credit_balance_exhausted|billing_error/i.test(texte) ? { type: "credit", ia: COMPTES_CLE[ia] } : null;
  }
  if (ABONNEMENTS.includes(ia)) return LIMITE.test(texte) || CREDIT.test(texte) ? { type: "limite", ia } : null;
  const propre = Object.hasOwn(PROPRES, ia) ? PROPRES[ia] : null;
  if (propre?.[1].test(texte)) return { type: propre[0], ia };
  if (ia !== "qwen" && QUOTA.test(texte)) return { type: "credit", ia };
  return CREDIT.test(texte) ? { type: "credit", ia } : null;
}

export const phrasePaiement = (nom, aide) => (aide.type === "limite"
  ? `La limite de ${ABONNEMENTS.includes(aide.ia) ? "ton abonnement" : "ta clé"} ${nom} est atteinte.`
  : `Il n'y a plus de crédit sur ton compte ${aide.ia === "openai" ? "OpenAI" : nom}.`);
