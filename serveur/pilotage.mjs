import { randomBytes } from "node:crypto";
import { ecrirePrive, lireJsonPrive, listeDeFiches } from "./disque.mjs";

const TYPES = new Set(["tache", "prospect", "veille"]);
const IA_AUTORISEES = new Set(["claude", "codex"]);

export const ERREUR_ECONOMIE = "Le mode économie suspend cette IA. Choisis une IA de ton abonnement, ou ouvre Dépenses.";

const CLES = { claude: "AGORA_CLAUDE_API_KEY", codex: "AGORA_OPENAI_API_KEY" };

/* Avec une clé, Claude et Codex sont payés à chaque réponse : suspendus aussi. */
export function autoriseEnModeEconomie(id, env = {}) {
  return IA_AUTORISEES.has(id) && !(CLES[id] && String(env[CLES[id]] ?? "").trim());
}

class ErreurPilotage extends Error {
  constructor(statut, message) {
    super(message);
    this.statut = statut;
  }
}

function texte(valeur, max, obligatoire = false) {
  const contenu = typeof valeur === "string" ? valeur.trim() : "";
  if (contenu.length > max || (obligatoire && !contenu)) {
    throw new ErreurPilotage(400, "Vérifie les champs du formulaire.");
  }
  return contenu;
}

function lienWeb(valeur) {
  const contenu = texte(valeur, 2048);
  if (!contenu) return "";
  try {
    const url = new URL(contenu);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // Une URL invalide est signalée comme un champ à corriger.
  }
  throw new ErreurPilotage(400, "Saisis un lien qui commence par https:// ou http://.");
}

export function creerPilotage(fichier, economieParDefaut = false) {
  const agents = new Map();
  const valide = (etat) => typeof etat?.economie === "boolean" && listeDeFiches(etat.espaces)
    && etat.espaces.every((e) => typeof e.id === "string" && typeof e.nom === "string" && listeDeFiches(e.entrees));
  const lire = () => lireJsonPrive(fichier, { economie: economieParDefaut, espaces: [] }, valide);
  const enregistrer = (etat) => ecrirePrive(fichier, JSON.stringify(etat));

  function espaceDans(etat, id) {
    const espace = etat.espaces.find((entree) => entree.id === id);
    if (!espace) throw new ErreurPilotage(404, "Espace business introuvable.");
    return espace;
  }

  return {
    lire,
    economie() {
      try { return lire().economie; } catch { return true; }
    },
    agents: () => Array.from(agents.keys()),
    async suivre(id, appel) {
      agents.set(id, (agents.get(id) ?? 0) + 1);
      try {
        return await appel();
      } finally {
        const restants = agents.get(id) - 1;
        if (restants) agents.set(id, restants);
        else agents.delete(id);
      }
    },
    espace: (id) => espaceDans(lire(), id),
    modifier(action, donnees) {
      const etat = lire();
      if (action === "economie") {
        if (typeof donnees.active !== "boolean") throw new ErreurPilotage(400, "Choisis un état pour le mode économie.");
        etat.economie = donnees.active;
      } else if (action === "espace") {
        if (etat.espaces.length >= 100) throw new ErreurPilotage(409, "La liste des espaces business est pleine.");
        const nom = texte(donnees.nom, 80, true);
        if (etat.espaces.some((espace) => espace.nom.toLocaleLowerCase("fr") === nom.toLocaleLowerCase("fr"))) {
          throw new ErreurPilotage(409, "Un espace porte déjà ce nom.");
        }
        etat.espaces.push({ id: randomBytes(16).toString("hex"), nom, objectif: texte(donnees.objectif, 400), entrees: [] });
      } else if (action === "entree") {
        const espace = espaceDans(etat, donnees.espace);
        if (espace.entrees.length >= 250) throw new ErreurPilotage(409, "La liste de cet espace est pleine.");
        if (!TYPES.has(donnees.type)) throw new ErreurPilotage(400, "Choisis un type d’entrée.");
        espace.entrees.unshift({
          id: randomBytes(16).toString("hex"),
          type: donnees.type,
          titre: texte(donnees.titre, 160, true),
          note: texte(donnees.note, 1200),
          url: lienWeb(donnees.url),
          terminee: false
        });
      } else if (action === "terminer") {
        const espace = espaceDans(etat, donnees.espace);
        const entree = espace.entrees.find((element) => element.id === donnees.id);
        if (!entree || entree.type === "veille") throw new ErreurPilotage(404, "Entrée introuvable.");
        if (typeof donnees.terminee !== "boolean") throw new ErreurPilotage(400, "Choisis un état pour cette entrée.");
        entree.terminee = donnees.terminee;
      } else {
        throw new ErreurPilotage(404, "Action inconnue.");
      }
      enregistrer(etat);
      return etat;
    }
  };
}
