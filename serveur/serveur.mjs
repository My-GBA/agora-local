/* Le serveur local d'Agora : il sert la page et envoie les demandes aux IA.
   Modules de Node seulement, aucune dépendance. */
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { creerCarnets } from "./carnets.mjs";
import { creerCles } from "./cles.mjs";
import { creerCoffre } from "./coffre.mjs";
import { creerColab } from "./colab.mjs";
import { HOTE, lireConfiguration } from "./configuration.mjs";
import { creerConnexions } from "./connexions.mjs";
import { StockageConversations } from "./conversations.mjs";
import { creerGardien, creerSessions } from "./entree.mjs";
import { estJson, MESSAGES, redirection, repondreErreur, repondreJson } from "./http.mjs";
import { arreterTout, lancerCommandeProcessus } from "./ia/processus.mjs";
import { masquerSecrets } from "./masquage.mjs";
import { creerMedias } from "./medias.mjs";
import { creerPieces } from "./pieces.mjs";
import { creerPilotage } from "./pilotage.mjs";
import { creerReglages } from "./reglages.mjs";
import { creerRoutes } from "./routes.mjs";
import { creerSkills } from "./skills.mjs";
import { ENTETES_COMMUNS, servirFichier } from "./statique.mjs";
import { creerStudio } from "./studio-gpu.mjs";
import { creerSume } from "./sume.mjs";
import { creerSuivi } from "./suivi.mjs";
import { creerTerminal } from "./terminal.mjs";

const MAQUETTE = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "maquette");

/* La page du mot de passe, l'aperçu fermé et le retour d'un service : sans
   session, car ils ne contiennent aucune donnée. */
const PAGES = { "/": "/index.html", "/connexion": "/connexion.html", "/connexions/retour": "/connexions-retour.html", "/apercu": "/apercu.html" };
const PUBLICS = new Set(["/connexion.html", "/connexion.css", "/connexion.js", "/polices.css", "/session.js", "/connexions-retour.html", "/connexions-retour.js", "/apercu.html"]);

/* Les options servent aux tests. `sansMotDePasse` n'existe que là : lancée
   normalement, Agora refuse de démarrer sans mot de passe. */
export function creerServeur({
  env = process.env,
  fetchImpl = globalThis.fetch,
  lancerCommande = lancerCommandeProcessus,
  racine = MAQUETTE,
  configuration = null,
  maintenant = Date.now,
  sansMotDePasse = false,
  medias: mediasFournis = null,
  pieces: piecesFournies = null,
  version = null,
  connexionsOptions = {},
  sumeOptions = {},
  colabOptions = {},
  studio: studioFourni = null,
  terminal = creerTerminal({ env }),
  actions: actionsDeBase = { specs: [], executer: async (nom) => ({ ok: false, texte: `Action inconnue : ${nom}.`, trace: { nom, titre: `Action ${nom}`, detail: "", ok: false, dureeMs: 0 } }) }
} = {}) {
  const config = configuration ?? lireConfiguration(env);
  if (!config.hash && !sansMotDePasse) throw new Error("Agora refuse de démarrer sans mot de passe. Lance-la avec lancer.mjs.");
  const donnees = config.donnees;
  const port = () => serveurHttp.address()?.port ?? config.port;

  const medias = mediasFournis ?? creerMedias({ env, dossier: join(donnees, "medias") });
  const pieces = piecesFournies ?? creerPieces({ dossier: join(donnees, "pieces") });
  const coffre = creerCoffre(join(donnees, "coffre"));
  const masquer = (texte) => masquerSecrets(texte, env, coffre.secrets());
  const cles = creerCles({ coffre, env, fetchImpl });
  const connexions = creerConnexions({ coffre, medias, masquer, ...connexionsOptions });
  const studio = studioFourni ?? creerStudio({ env, fetchImpl, maintenant, medias });
  const contexte = {
    env, config, fetchImpl, lancerCommande, maintenant, medias, pieces, coffre, cles, connexions, studio, terminal,
    sume: creerSume({ connexions, medias, dossier: join(donnees, "sume"), fetchImpl, maintenant, ...sumeOptions }),
    sessions: config.hash ? creerSessions({ port, maintenant }) : null,
    verifierMotDePasse: creerGardien({ hash: config.hash, maintenant }),
    preuve: (defi) => createHmac("sha256", env.AGORA_PREUVE || "aucune").update(defi).digest("hex"),
    actions: connexions.pourIA(actionsDeBase),
    processus: { actifs: 0 },
    conversationsEnCours: new Set(),
    conversations: new StockageConversations({ dossier: join(donnees, "conversations"), maintenant }),
    suivis: creerSuivi(masquer),
    pilotage: creerPilotage(join(donnees, "pilotage.json"), env.AGORA_MODE_ECONOMIE === "1"),
    carnets: creerCarnets(join(donnees, "carnets")),
    skills: creerSkills(join(donnees, "skills")),
    colab: creerColab({ env, dossier: join(donnees, "colab"), medias, ...colabOptions }),
    reglages: creerReglages({ demarrage: maintenant(), version })
  };
  const { sessions } = contexte;
  const routes = creerRoutes(contexte);

  /* Jamais d'arrêt automatique de la machine louée : seulement une alerte. */
  const minuteurStudio = setInterval(() => studio.verifierInactivite().catch(() => {}), 5 * 60_000);
  minuteurStudio.unref();

  async function traiter(requete, reponse) {
    for (const [nom, valeur] of Object.entries(ENTETES_COMMUNS)) reponse.setHeader(nom, valeur);
    /* Un site piégé peut faire pointer son nom vers cet ordinateur : seule
       l'adresse habituelle d'Agora est acceptée. */
    const hote = requete.headers.host;
    const hotes = [`${HOTE}:${port()}`, `localhost:${port()}`];
    if (!hotes.includes(hote)) return repondreErreur(reponse, 421, MESSAGES.hote);
    if (!URL.canParse(requete.url, `http://${hote}`) || !requete.url.startsWith("/") || requete.url.startsWith("//")) {
      return repondreErreur(reponse, 400, "Cette adresse est invalide.");
    }
    const url = new URL(requete.url, `http://${hote}`);
    const lecture = requete.method === "GET" || requete.method === "HEAD";

    if (!url.pathname.startsWith("/api/")) {
      if (!lecture) return repondreErreur(reponse, 405, MESSAGES.methode);
      const page = PAGES[url.pathname] ?? url.pathname;
      if (sessions && !PUBLICS.has(page) && !page.startsWith("/polices/") && !sessions.cookieValable(requete)) return redirection(reponse, "/connexion");
      return servirFichier(page, reponse, racine, requete.method, hote);
    }

    const route = routes.trouver(requete.method, url.pathname);
    if (sessions && !route.ouverte && !(route.cookie ? sessions.cookieValable(requete) : sessions.valable(requete))) {
      return repondreErreur(reponse, 401, MESSAGES.session);
    }
    if (!lecture) {
      const { origin } = requete.headers;
      if (origin !== undefined && !hotes.some((h) => origin === `http://${h}`)) return repondreErreur(reponse, 403, MESSAGES.origine);
      const sansCorps = requete.headers["content-length"] === "0" || (!requete.headers["content-length"] && !requete.headers["transfer-encoding"]);
      if (!route.erreur && !route.octets && !sansCorps && !estJson(requete.headers["content-type"])) return repondreErreur(reponse, 403, MESSAGES.type);
    }
    if (route.erreur) throw route.erreur;
    return routes.executer(route, { requete, reponse, url });
  }

  const serveurHttp = createServer(async (requete, reponse) => {
    reponse.masquer = masquer;
    try {
      await traiter(requete, reponse);
    } catch (erreur) {
      /* Le corps refusé en route est vidé, sinon le navigateur ne lit pas la réponse. */
      requete.resume();
      const prevue = Number.isInteger(erreur?.statut);
      if (!prevue) console.error(`Agora : ${masquer(String(erreur?.stack ?? erreur))}`);
      if (reponse.destroyed || reponse.writableEnded) return;
      if (reponse.headersSent) reponse.end();
      else repondreErreur(reponse, prevue ? erreur.statut : 500, prevue ? erreur.message : MESSAGES.interne, prevue ? erreur.plus : {});
    }
  });

  /* À l'arrêt, rien ne continue seul : ni terminal, ni IA en plein travail. */
  const fermer = serveurHttp.close.bind(serveurHttp);
  serveurHttp.close = (...args) => {
    clearInterval(minuteurStudio);
    terminal.fermer();
    contexte.colab.fermer();
    arreterTout();
    return fermer(...args);
  };
  return serveurHttp;
}

function demarrer() {
  const config = lireConfiguration();
  const medias = creerMedias({ dossier: join(config.donnees, "medias") });
  const pieces = creerPieces({ dossier: join(config.donnees, "pieces") });
  const serveur = creerServeur({ configuration: config, medias, pieces });

  const arreter = () => {
    serveur.close(() => process.exit(0));
    serveur.closeAllConnections();
    setTimeout(() => process.exit(0), 3000).unref();
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, arreter);
  /* Le lanceur a disparu, même tué de force : Agora ne reste pas seule. */
  process.on("disconnect", arreter);
  serveur.on("error", (erreur) => {
    console.error(`Agora ne peut pas s'ouvrir (${erreur.code}).`);
    process.exit(1);
  });
  serveur.listen(config.port, HOTE, () => process.send?.("prete"));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    demarrer();
  } catch (erreur) {
    console.error(erreur.message);
    process.exit(1);
  }
}
