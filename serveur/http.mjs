/* Le langage commun du serveur : lire une demande, répondre, refuser. */

export const MESSAGES = {
  methode: "Méthode non autorisée.",
  hote: "Requête refusée : ouvre Agora avec son adresse habituelle.",
  origine: "Requête refusée : cette origine n'est pas autorisée.",
  type: "Requête refusée : le contenu doit être du JSON (application/json).",
  json: "La demande envoyée n'est pas un JSON valide.",
  grand: "La demande est trop longue.",
  interne: "Erreur interne du serveur.",
  introuvable: "Fichier introuvable.",
  session: "Session absente ou expirée. Reconnecte-toi.",
  motDePasseAbsent: "Aucun mot de passe n'est configuré sur ce serveur.",
  motDePasseIncorrect: "Mot de passe incorrect.",
  conversationOccupee: "Attends la réponse en cours.",
  conversationIntrouvable: "Conversation introuvable."
};

/* Une erreur à montrer telle quelle. Les autres modules ont la même forme :
   un `statut` et un message écrit pour la personne. */
export class ErreurHttp extends Error {
  constructor(statut, message) {
    super(message);
    this.statut = statut;
  }
}

export function estJson(entete) {
  return typeof entete === "string" && entete.split(";", 1)[0].trim().toLowerCase() === "application/json";
}

export function repondreJson(reponse, code, corps, entetes = {}) {
  const texte = JSON.stringify(corps);
  reponse.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(texte),
    "cache-control": "no-store",
    ...entetes
  });
  reponse.end(texte);
}

/* Un service peut répéter la clé reçue dans son message d'erreur : elle est
   masquée ici, à la sortie. */
export function repondreErreur(reponse, code, message, plus = {}) {
  repondreJson(reponse, code, { erreur: reponse.masquer?.(message) ?? message, ...plus });
}

export function redirection(reponse, destination) {
  reponse.writeHead(302, { location: destination, "cache-control": "no-store", "content-length": 0 });
  reponse.end();
}

/* Lit le corps en entier, ou refuse dès qu'il dépasse la limite. */
export function lireOctets(requete, limite, tropGrand = MESSAGES.grand) {
  return new Promise((resoudre, rejeter) => {
    let taille = 0;
    let morceaux = [];
    requete.on("data", (morceau) => {
      if (!morceaux) return;
      taille += morceau.length;
      if (taille > limite) {
        morceaux = null;
        rejeter(new ErreurHttp(413, tropGrand));
        return;
      }
      morceaux.push(morceau);
    });
    requete.on("end", () => morceaux && resoudre(Buffer.concat(morceaux)));
    requete.on("error", () => rejeter(new ErreurHttp(400, "La demande n'est pas arrivée en entier.")));
  });
}

/* Lit la réponse d'un autre service, et l'arrête dès qu'elle est trop grosse.
   Rend null dans ce cas. */
export async function lireReponse(reponse, limite) {
  const morceaux = [];
  let taille = 0;
  for await (const morceau of reponse.body ?? []) {
    taille += morceau.length;
    if (taille > limite) return null;
    morceaux.push(morceau);
  }
  return Buffer.concat(morceaux);
}

export async function lireJson(requete, limite = 10_000) {
  const texte = (await lireOctets(requete, limite)).toString("utf8");
  if (!texte.trim()) return {};
  let donnees;
  try {
    donnees = JSON.parse(texte);
  } catch {
    throw new ErreurHttp(400, MESSAGES.json);
  }
  if (!donnees || typeof donnees !== "object" || Array.isArray(donnees)) throw new ErreurHttp(400, MESSAGES.json);
  return donnees;
}
