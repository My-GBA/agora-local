/* Toutes les adresses d'Agora, dans une seule table. Les contrôles (hôte,
   session, origine, type) sont faits une seule fois, avant d'arriver ici : une
   nouvelle route est donc protégée sans rien ajouter. */
import { join } from "node:path";
import { traiterDemande } from "./demande.mjs";
import { idConversationValide } from "./conversations.mjs";
import { ErreurHttp, lireJson, lireOctets, MESSAGES, repondreJson } from "./http.mjs";
import { PREFIXE_URL as PREFIXE_MEDIAS } from "./medias.mjs";
import { PREFIXE_PIECES, TAILLE_PIECE_MAX } from "./pieces.mjs";
import { estimerDepenses, lireActiviteDuJour } from "./tableau.mjs";
import { ENTREE_MAX as ENTREE_TERMINAL_MAX } from "./terminal.mjs";

const refus = (statut, message) => new ErreurHttp(statut, message);
const ID_INVALIDE = "L'identifiant de la conversation est invalide.";

/* `ouverte` : sans session. `cookie` : le cookie suffit (images de la page).
   `octets` : le corps n'est pas du JSON. `limite` : taille maximale du corps. */
export function creerRoutes(contexte) {
  const {
    env, config, sessions, verifierMotDePasse, coffre, preuve, conversations, conversationsEnCours, pilotage, carnets,
    cles, connexions, colab, skills, studio, sume, terminal, reglages, medias, pieces, suivis, maintenant
  } = contexte;
  const routes = [];
  const route = (methode, chemin, faire, options = {}) => routes.push({ methode, segments: chemin.split("/"), faire, ...options });
  let depenses = null;

  /* ---------- Entrée ---------- */

  async function motDePasseJuste(motDePasse, statut = 401) {
    const essai = await verifierMotDePasse(motDePasse);
    if (essai.attendre) throw refus(429, `Trop d'essais. Attends ${essai.attendre} seconde${essai.attendre > 1 ? "s" : ""}.`);
    if (!essai.ok) throw refus(statut, MESSAGES.motDePasseIncorrect);
  }

  route("POST", "/api/connexion", async ({ requete, reponse, corps }) => {
    if (!sessions) throw refus(400, MESSAGES.motDePasseAbsent);
    await motDePasseJuste(corps.motDePasse);
    /* Un coffre abîmé ou fermé par un ancien mot de passe n'empêche pas d'entrer. */
    await coffre.ouvrir(corps.motDePasse).catch(() => {});
    if (!coffre.ferme()) cles.charger();
    const { jeton, cookie } = sessions.ouvrir(requete);
    repondreJson(reponse, 200, { ok: true, jeton }, { "set-cookie": cookie });
  }, { ouverte: true });

  route("POST", "/api/deconnexion", ({ requete, reponse }) => {
    if (!sessions) throw refus(400, MESSAGES.motDePasseAbsent);
    repondreJson(reponse, 200, { ok: true }, { "set-cookie": sessions.fermer(requete) });
  });

  /* Le lanceur demande : « es-tu bien l'Agora que j'ai ouverte ? » */
  route("GET", "/api/presence", ({ url }) => ({ preuve: preuve(url.searchParams.get("defi") ?? "") }), { ouverte: true });

  route("GET", "/api/etat", () => ({
    motDePasse: Boolean(sessions),
    /* Vrai ou faux par modèle à clé, jamais la clé elle-même. */
    modeles: {
      deepseek: Boolean(env.DEEPSEEK_API_KEY),
      "deepseek-v4-pro": Boolean(env.DEEPSEEK_API_KEY),
      qwen: Boolean(env.QWEN_API_KEY),
      openrouter: Boolean(env.OPENROUTER_API_KEY),
      gemini: Boolean(String(env.GEMINI_API_KEY ?? "").trim()),
      /* Les programmes que lancer.mjs n'a pas trouvés sur cet ordinateur. */
      ...Object.fromEntries(String(env.AGORA_ABSENTS ?? "").split(",").filter((id) => id === "claude" || id === "codex").map((id) => [id, false]))
    }
  }));

  route("GET", "/api/reglages", ({ requete }) => reglages.etat({ appareils: sessions?.lister(requete) ?? [] }));
  route("POST", "/api/reglages/deconnecter-autres", ({ requete }) => ({ ok: true, deconnectes: sessions?.fermerAutres(requete) ?? 0 }));

  /* ---------- Discussions ---------- */

  const idValide = (id) => {
    if (!idConversationValide(id)) throw refus(400, ID_INVALIDE);
    return id;
  };
  const trouvee = (conversation) => {
    if (!conversation) throw refus(404, MESSAGES.conversationIntrouvable);
    return conversation;
  };

  route("GET", "/api/conversations", ({ url }) => {
    const espace = url.searchParams.get("espace");
    if (espace !== null) pilotage.espace(espace);
    return { conversations: conversations.lister({ q: url.searchParams.get("q") ?? "", espace }) };
  });
  route("POST", "/api/conversations", ({ reponse, corps: { titre, espace } }) => {
    if (espace !== undefined) pilotage.espace(espace);
    repondreJson(reponse, 201, conversations.creer({ titre, espace }));
  });
  route("GET", "/api/conversations/corbeille", ({ url }) => ({
    conversations: conversations.listerCorbeille({ q: url.searchParams.get("q") ?? "" })
  }));
  route("GET", "/api/conversations/:id", ({ id }) => trouvee(conversations.lire(idValide(id))));
  route("PATCH", "/api/conversations/:id", ({ id, corps }) => conversations.renommer(idValide(id), corps.titre));
  route("DELETE", "/api/conversations/:id", ({ id }) => {
    if (conversationsEnCours.has(idValide(id))) throw refus(409, MESSAGES.conversationOccupee);
    trouvee(conversations.mettreCorbeille(id));
    return { ok: true };
  });
  route("POST", "/api/conversations/:id/restaurer", ({ id }) => trouvee(conversations.restaurer(idValide(id))));

  route("POST", "/api/demande", ({ requete, reponse, corps }) => traiterDemande(requete, reponse, corps, contexte), { limite: 1_000_000 });
  /* Où en est la demande en cours : étapes et début de la réponse. */
  route("GET", "/api/suivi", ({ url }) => suivis.lire(idValide(url.searchParams.get("conversation") ?? "")));
  route("POST", "/api/suivi/accord", ({ corps: { conversation, id, oui } }) => {
    if (!suivis.repondre(conversation, id, oui)) throw refus(409, "Cette demande n'attend plus de réponse.");
    return { ok: true };
  });

  /* ---------- Fichiers ---------- */

  route("POST", "/api/pieces", async ({ requete, reponse }) => {
    let nom;
    try {
      nom = decodeURIComponent(String(requete.headers["x-nom"] ?? ""));
    } catch {
      throw refus(400, "Le nom du fichier est illisible.");
    }
    const octets = await lireOctets(requete, TAILLE_PIECE_MAX, "Ce fichier dépasse 30 Mo.");
    const range = await pieces.ranger(nom, octets);
    if (!range || range.erreur) throw refus(range?.code ?? 500, range?.erreur ?? MESSAGES.interne);
    const { nom: affiche, url, type, taille, fichier } = range;
    repondreJson(reponse, 201, { nom: affiche, url, type, taille, fichier });
  }, { octets: true });
  for (const methode of ["GET", "HEAD"]) {
    route(methode, `${PREFIXE_PIECES}:nom`, ({ chemin, reponse }) => pieces.servir(chemin, reponse, methode), { cookie: true });
    route(methode, `${PREFIXE_MEDIAS}*`, ({ chemin, requete, reponse }) => medias.servir(chemin, requete, reponse, methode), { cookie: true });
  }

  /* ---------- Business, contenu, dépenses ---------- */

  route("GET", "/api/pilotage", () => {
    const { economie, espaces } = pilotage.lire();
    if (!depenses || maintenant() - depenses.instant > 30_000) {
      const activite = lireActiviteDuJour(join(config.donnees, "conversations"), maintenant);
      depenses = { instant: maintenant(), valeur: estimerDepenses(activite, { env }) };
    }
    return {
      economie,
      taches: espaces.flatMap((espace) => espace.entrees).filter((entree) => entree.type === "tache" && !entree.terminee).length,
      agents: pilotage.agents(),
      depenses: depenses.valeur,
      espaces: espaces.map(({ id, nom }) => ({ id, nom }))
    };
  });
  route("GET", "/api/espaces", () => ({ espaces: pilotage.lire().espaces }));
  route("POST", "/api/pilotage/:action", ({ action, corps }) => {
    const etat = pilotage.modifier(action, corps);
    return action === "economie" ? { economie: etat.economie } : { espaces: etat.espaces };
  });
  route("GET", "/api/carnets/:nom", ({ nom }) => carnets.lire(nom));
  route("POST", "/api/carnets/:nom/:action", ({ nom, action, corps }) => carnets.modifier(nom, action, corps), { limite: 32_000 });

  /* ---------- Clés, services connectés, skills ---------- */

  route("GET", "/api/cles", () => (coffre.ferme() ? { ferme: true, services: [] } : { ferme: false, services: cles.etat() }));
  route("POST", "/api/cles/:action", ({ action, corps }) => cles.agir(action, corps));
  route("GET", "/api/openrouter", () => cles.modelesOpenRouter());
  route("POST", "/api/openrouter", ({ corps }) => cles.choisirOpenRouter(corps.id));

  route("GET", "/api/connexions", () => connexions.etat());
  /* Le mot de passe a changé, ou le coffre est abîmé : la personne l'ouvre ici. */
  route("POST", "/api/connexions/ouvrir", async ({ corps }) => {
    const { motDePasse, recommencer } = corps;
    await motDePasseJuste(motDePasse, 403);
    const ancien = String(corps.ancien ?? "");
    const ouvert = await coffre.ouvrir(motDePasse, { ancien, recommencer: recommencer === true });
    if (!ouvert && ancien) throw refus(403, "L'ancien mot de passe n'est pas le bon.");
    if (ouvert) cles.charger();
    return { ok: ouvert, ancien: !ouvert };
  });
  route("POST", "/api/connexions/:action", ({ requete, action, corps }) => connexions.agir(action, corps, {
    origine: requete.headers.origin ?? null,
    session: sessions?.identifiant(requete) ?? ""
  }), { limite: 40_000 });

  route("GET", "/api/skills", () => ({ skills: skills.liste() }));
  route("POST", "/api/skills/:action", ({ action, corps }) => {
    if (action !== "enregistrer" && action !== "effacer") throw refus(404, "Action inconnue.");
    skills[action](corps);
    return { skills: skills.liste() };
  }, { limite: 100_000 });

  /* ---------- Machines louées ---------- */

  route("GET", "/api/colab", () => colab.etat());
  const actionsColab = {
    installer: () => colab.installer(),
    connecter: () => colab.connecter(),
    code: (d) => colab.valider(d.code),
    deconnecter: () => colab.deconnecter(),
    louer: (d) => colab.louer(d.carte, d.confirme),
    arreter: () => colab.arreter(),
    lancer: async (d) => ({ travail: await colab.lancer(d.code) }),
    interrompre: () => colab.interrompre(),
    adresse: async () => ({ adresse: await colab.adresse() }),
    fichier: async (d) => ({ media: await colab.recuperer(d.chemin) })
  };
  route("POST", "/api/colab/:action", async ({ action, corps }) => {
    if (!Object.hasOwn(actionsColab, action)) throw refus(404, "Action Colab inconnue.");
    return (await actionsColab[action](corps)) ?? { ok: true };
  }, { limite: 400_000 });

  route("GET", "/api/sume", () => sume.etat());
  route("GET", "/api/sume/modeles", ({ url }) => sume.modeles(url.searchParams.get("type")));
  route("GET", "/api/sume/modele", ({ url }) => sume.modele(url.searchParams.get("id")));
  route("GET", "/api/sume/creations", () => sume.creations());
  route("GET", "/api/sume/gpu", () => sume.gpu());
  for (const action of ["prix", "creer", "retirer", "louer", "arreter", "ouvrir"]) {
    route("POST", `/api/sume/${action}`, ({ corps }) => sume[action](corps), { limite: 40_000 });
  }
  /* Une image choisie sur l'ordinateur, rangée dans Agora. Elle part chez Sume
     seulement au moment de demander le prix. */
  route("POST", "/api/sume/image", async ({ requete }) => {
    const extension = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[String(requete.headers["content-type"] ?? "").split(";")[0]];
    if (!extension) throw refus(415, "Choisis une image PNG, JPG ou WebP.");
    const media = await medias.enregistrerOctets(`depart.${extension}`, await lireOctets(requete, TAILLE_PIECE_MAX, "Cette image dépasse 30 Mo."), "moi");
    if (!media) throw refus(400, "Cette image est vide.");
    return { url: media.url };
  }, { octets: true });

  route("GET", "/api/studio/offre", ({ requete, reponse }) => studio.offre(requete, reponse));
  route("GET", "/api/studio/etat", ({ requete, reponse }) => studio.etat(requete, reponse));
  for (const action of ["demarrer", "arreter", "relancer", "demande"]) {
    route("POST", `/api/studio/${action}`, ({ corps, reponse }) => studio[action](corps, reponse), { limite: 100_000 });
  }
  route("POST", "/api/studio/reference", ({ requete, reponse }) => studio.reference(requete, reponse), { octets: true });
  route("GET", "/api/studio/demande/:id", ({ requete, reponse, id }) => studio.demandeStatut(requete, reponse, id));

  /* ---------- Terminal ---------- */

  const terminalPermis = () => {
    if (!sessions) throw refus(403, "Le terminal exige le mot de passe d'Agora.");
  };
  route("GET", "/api/terminal/etat", () => (terminalPermis(), terminal.etat()));
  route("GET", "/api/terminal/flux", ({ requete, reponse }) => {
    terminalPermis();
    return terminal.flux(requete, reponse, () => sessions.valable(requete));
  });
  const actionsTerminal = {
    ouvrir: (d) => terminal.ouvrir({ colonnes: d.colonnes, lignes: d.lignes }),
    entree: (d) => terminal.ecrire(typeof d.texte === "string" ? d.texte : ""),
    taille: (d) => terminal.taille(d.colonnes, d.lignes),
    fermer: () => ({ ok: terminal.fermer() })
  };
  route("POST", "/api/terminal/:action", ({ action, corps }) => {
    terminalPermis();
    if (!Object.hasOwn(actionsTerminal, action)) throw refus(404, "Action du terminal inconnue.");
    const resultat = actionsTerminal[action](corps);
    if (resultat.ok === false && resultat.erreur) throw refus(409, resultat.erreur);
    return { ...resultat, ok: true };
  }, { limite: ENTREE_TERMINAL_MAX * 2 });

  /* ---------- Aiguillage ---------- */

  function comparer(segments, demandes) {
    const etoile = segments.at(-1) === "*";
    if (etoile ? demandes.length < segments.length : demandes.length !== segments.length) return null;
    const parametres = {};
    for (const [i, segment] of segments.entries()) {
      if (segment === "*") return parametres;
      if (segment.startsWith(":")) {
        if (!demandes[i]) return null;
        parametres[segment.slice(1)] = demandes[i];
      } else if (segment !== demandes[i]) return null;
    }
    return parametres;
  }

  /* Rend la route, ou l'erreur à donner. Une adresse fixe passe avant « :id ». */
  function trouver(methode, chemin) {
    let demandes;
    try {
      demandes = chemin.split("/").map(decodeURIComponent);
    } catch {
      return { erreur: refus(400, "Cette adresse est invalide.") };
    }
    const possibles = routes.map((r) => ({ ...r, parametres: comparer(r.segments, demandes) })).filter((r) => r.parametres);
    if (!possibles.length) return { erreur: refus(404, "Cette adresse n'existe pas.") };
    const fixes = possibles.filter((r) => !Object.keys(r.parametres).length);
    const choix = (fixes.length ? fixes : possibles).find((r) => r.methode === methode);
    return choix ?? { erreur: refus(405, MESSAGES.methode) };
  }

  async function executer(route, { requete, reponse, url }) {
    const corps = requete.method === "GET" || requete.method === "HEAD" || route.octets ? {} : await lireJson(requete, route.limite);
    const resultat = await route.faire({ ...route.parametres, requete, reponse, url, chemin: url.pathname, corps });
    if (resultat !== undefined && !reponse.headersSent && !reponse.destroyed) repondreJson(reponse, 200, resultat);
  }

  return { trouver, executer };
}
