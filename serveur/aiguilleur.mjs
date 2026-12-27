/* Aiguilleur d'Agora : avant chaque demande à Claude ou Codex, il choisit
   le bon niveau pour économiser l'abonnement.
   - léger  : Claude Haiku, Codex réflexion faible
   - normal : Claude Sonnet, Codex réflexion moyenne
   - fort   : Claude Opus, Codex réflexion forte
   Une règle simple choisit, sur place : le message ne part pas chez une autre
   IA pour ça. La personne peut aussi forcer le niveau dans « Choisir les IA ». */

const NIVEAUX = {
  leger: { claude: "haiku", codex: "low", libelle: "Haiku", libelleCodex: "réflexion courte" },
  normal: { claude: "sonnet", codex: "medium", libelle: "Sonnet", libelleCodex: "réflexion moyenne" },
  fort: { claude: "opus", codex: "high", libelle: "Opus", libelleCodex: "réflexion longue" }
};
const ORDRE = ["leger", "normal", "fort"];
export const CHOIX_NIVEAU = ["auto", ...ORDRE];

const SUITE_MAX = 80;

const MOTS_FORTS = /\b(code|bug|erreur|plante|site|serveur|d[ée]ploie|d[ée]ployer|mise en ligne|architecture|strat[ée]gie|business plan|refai[st]|refonte|programme|script|s[ée]curit[ée]|contrat|juridique|l[ée]gal|base de donn[ée]es|automatis|n8n|api)\b/i;
const MOTS_NORMAUX = /\b(r[ée]dige|[ée]cris|r[ée]sume|r[ée]sum[ée]|analyse|compare|cherche|recherche|traduis|corrige|am[ée]liore|plan|liste|email|e-mail|post|article|fiche|pdf|image|photo)\b/i;

function plusHaut(a, b) {
  return ORDRE.indexOf(a) >= ORDRE.indexOf(b) ? a : b;
}

/* Dernier niveau utilisé dans la conversation : un « oui vas-y » qui suit
   un gros travail ne doit pas tomber sur le modèle léger. */
export function niveauPrecedent(messages) {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const niveau = messages[i]?.choix?.niveau;
    if (ORDRE.includes(niveau)) return niveau;
  }
  return null;
}

export function niveauParRegle({ texte, aDesPieces = false, precedent = null }) {
  const propre = String(texte ?? "").trim();
  let niveau;
  if (MOTS_FORTS.test(propre) || propre.length > 1200) niveau = "fort";
  else if (aDesPieces || MOTS_NORMAUX.test(propre) || propre.length > 280) niveau = "normal";
  else niveau = "leger";
  if (aDesPieces) niveau = plusHaut(niveau, "normal");
  if (precedent && propre.length <= SUITE_MAX) niveau = plusHaut(niveau, precedent);
  return niveau;
}

/* Choisit le niveau ici même : le message ne part jamais chez une autre IA pour ça. */
export function choisirNiveau({ texte, demande = "auto", aDesPieces = false, messages = [] }) {
  if (ORDRE.includes(demande)) return { niveau: demande, auto: false, source: "personne", raison: "choisi par la personne" };
  const propre = String(texte ?? "").trim();
  return { niveau: niveauParRegle({ texte: propre, aDesPieces, precedent: niveauPrecedent(messages) }), auto: true, source: "regle", raison: "règle simple" };
}

/* Arguments ajoutés à la commande selon le niveau. Rien pour les autres IA. */
export function argumentsNiveau(commande, niveau) {
  const n = NIVEAUX[niveau];
  if (!n) return [];
  if (commande === "claude") return ["--model", n.claude];
  if (commande === "codex") return ["-c", `model_reasoning_effort="${n.codex}"`];
  return [];
}

/* Petit texte affiché sous la réponse, par exemple « Sonnet, choisi tout seul ». */
export function libelleChoix(id, choix) {
  const n = NIVEAUX[choix?.niveau];
  if (!n) return null;
  const nom = id === "codex" ? n.libelleCodex : n.libelle;
  return `${nom}${choix.auto ? ", choisi tout seul" : ", choisi par toi"}`;
}
