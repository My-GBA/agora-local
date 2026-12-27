/* L'entrée d'Agora : mot de passe et sessions.
   - Une session vit en mémoire : arrêter Agora déconnecte tout le monde.
   - Il faut deux jetons. Le cookie part vers tous les programmes ouverts sur
     127.0.0.1, quel que soit leur port : seul, il n'ouvre donc aucune donnée.
     Le second reste dans la page, que le navigateur sépare par port. */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { verifierMotDePasse } from "./mot-de-passe.mjs";
import { decrireNavigateur } from "./reglages.mjs";

export const DUREE_SESSION = 7 * 24 * 3600 * 1000;
export const ESSAIS_LIBRES = 5;
const ATTENTE_MAX = 60_000;
const VERIFICATIONS_MAX = 3;

const empreinte = (jeton) => createHash("sha256").update(String(jeton ?? "")).digest("hex");
const nouveauJeton = () => randomBytes(32).toString("base64url");

function lireCookie(entete, nom) {
  for (const partie of String(entete ?? "").split(";")) {
    const [cle, ...valeur] = partie.split("=");
    if (cle.trim() === nom) return valeur.join("=").trim();
  }
  return "";
}

export function creerSessions({ port, maintenant = Date.now }) {
  /* empreinte du cookie : { page: empreinte du second jeton, cree, expire, navigateur } */
  const sessions = new Map();
  const nomCookie = () => `agora_${port()}`;
  const enteteCookie = (valeur, secondes) => `${nomCookie()}=${valeur}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${secondes}`;
  const cle = (requete) => empreinte(lireCookie(requete.headers.cookie, nomCookie()));

  function trouver(requete) {
    const id = cle(requete);
    const session = sessions.get(id);
    if (!session) return null;
    if (session.expire > maintenant()) return session;
    sessions.delete(id);
    return null;
  }

  return {
    ouvrir(requete) {
      for (const [id, session] of sessions) if (session.expire <= maintenant()) sessions.delete(id);
      const cookie = nouveauJeton();
      const jeton = nouveauJeton();
      sessions.set(empreinte(cookie), {
        page: empreinte(jeton), cree: maintenant(), expire: maintenant() + DUREE_SESSION,
        navigateur: decrireNavigateur(requete.headers["user-agent"])
      });
      return { jeton, cookie: enteteCookie(cookie, DUREE_SESSION / 1000) };
    },
    /* Assez pour afficher une page vide ou une image, jamais pour lire une donnée. */
    cookieValable: (requete) => Boolean(trouver(requete)),
    valable(requete) {
      const session = trouver(requete);
      return Boolean(session) && timingSafeEqual(
        Buffer.from(session.page), Buffer.from(empreinte(requete.headers["x-agora-jeton"]))
      );
    },
    identifiant: cle,
    fermer(requete) {
      sessions.delete(cle(requete));
      return enteteCookie("", 0);
    },
    fermerAutres(requete) {
      const garde = cle(requete);
      const autres = [...sessions.keys()].filter((id) => id !== garde);
      for (const id of autres) sessions.delete(id);
      return autres.length;
    },
    lister(requete) {
      const actuelle = cle(requete);
      return [...sessions]
        .filter(([, session]) => session.expire > maintenant())
        .map(([id, session]) => ({ date: new Date(session.cree).toISOString(), navigateur: session.navigateur, actuel: id === actuelle }))
        .sort((a, b) => Number(b.actuel) - Number(a.actuel) || b.date.localeCompare(a.date));
    }
  };
}

/* Vérifie le mot de passe. Après quelques erreurs, il faut attendre de plus en
   plus longtemps, une minute au plus : un programme qui se trompe exprès ne peut
   pas fermer la porte pour longtemps. Seuls les mauvais mots de passe comptent. */
export function creerGardien({ hash, maintenant = Date.now }) {
  let rates = 0;
  let libreA = 0;
  let enCours = 0;
  return async function verifier(motDePasse) {
    const attente = libreA - maintenant();
    if (attente > 0) return { attendre: Math.ceil(attente / 1000) };
    if (enCours >= VERIFICATIONS_MAX) return { attendre: 1 };
    enCours += 1;
    try {
      if (typeof motDePasse === "string" && motDePasse && await verifierMotDePasse(motDePasse, hash)) {
        rates = 0;
        return { ok: true };
      }
      rates += 1;
      if (rates >= ESSAIS_LIBRES) libreA = maintenant() + Math.min(ATTENTE_MAX, 2000 * 2 ** (rates - ESSAIS_LIBRES));
      return { ok: false };
    } finally {
      enCours -= 1;
    }
  };
}
