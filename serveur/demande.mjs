/* Une demande de la personne : vérifier, préparer, faire travailler les IA,
   enregistrer, répondre. Toute erreur prévue est une ErreurHttp. */
import { CHOIX_NIVEAU, choisirNiveau } from "./aiguilleur.mjs";
import { LIMITE_CONVERSATION, MESSAGE_TROP_GRANDE, idConversationValide, titreDepuisMessage } from "./conversations.mjs";
import { ErreurHttp, repondreJson } from "./http.mjs";
import { construireHistorique, lireConsigne } from "./ia/consignes.mjs";
import { MAX_IA, compterCles, executerAvecRelais, executerEnsemble, relaisPossible } from "./ia/equipe.mjs";
import { executerUnModele } from "./ia/executer.mjs";
import { MESSAGES } from "./ia/messages.mjs";
import { MODELES, modeleDemandeConnu, nomAfficheModele, prixOpenRouter } from "./ia/modeles.mjs";
import { MESSAGES as MESSAGES_MEDIAS } from "./medias.mjs";
import { noteDesPieces, noteDesPiecesDejaJointes, piecesDejaJointes } from "./pieces.mjs";
import { ERREUR_ECONOMIE, autoriseEnModeEconomie } from "./pilotage.mjs";
import { noteSkill } from "./skills.mjs";

const refus = (statut, message, plus) => Object.assign(new ErreurHttp(statut, message), { plus });
const MODES = ["une", "chacun", "ensemble"];
const SANS_JETONS = { entree: null, sortie: null };

/* ---------- 1. Vérifier ---------- */

/* Les IA choisies et la façon de travailler. « une » : une IA répond, une autre
   prend le relais si elle est en panne. « chacun » : chaque IA répond, sans
   relais. « ensemble » : un chef répartit le travail et relit. */
function verifierIA({ modeles, mode = "chacun" }, { env, pilotage }) {
  if (!Array.isArray(modeles) || !modeles.length || modeles.length > MAX_IA
    || new Set(modeles).size !== modeles.length || !modeles.every((id) => typeof id === "string" && modeleDemandeConnu(id))) {
    throw refus(400, MESSAGES.modeles);
  }
  if (!MODES.includes(mode)) throw refus(400, MESSAGES.mode);
  if (!pilotage.economie()) return { ids: modeles, mode };

  /* En équipe, le mode économie retire les IA suspendues au lieu de tout refuser. */
  const permises = modeles.filter((id) => autoriseEnModeEconomie(id, env));
  if (!permises.length || (mode !== "ensemble" && permises.length < modeles.length)) throw refus(403, ERREUR_ECONOMIE);
  return { ids: permises, mode };
}

/* Jamais un modèle payant que la page n'a pas montré : le choix a pu changer
   dans une autre fenêtre depuis qu'elle est ouverte. */
function verifierOpenRouter(montre, env) {
  const defaut = MODELES.openrouter.modeleParDefaut;
  const modele = String(env.AGORA_OPENROUTER_MODEL ?? "").trim() || defaut;
  const gratuit = modele === defaut || (modele.endsWith(":free") && !prixOpenRouter(env, modele));
  if (gratuit || montre === modele) return;
  throw refus(
    409,
    `OpenRouter travaille maintenant avec ${modele.split("/").at(-1)}, un modèle payant. Renvoie ton message si c'est bon.`,
    { modeleOpenRouter: modele }
  );
}

/* Les fichiers sont retrouvés par leur nom dans les dossiers d'Agora, jamais
   par un chemin venu de la demande. */
function trouverFichiers({ mediaJoint, pieces: noms }, { medias, pieces }) {
  const media = mediaJoint == null ? null : medias.depuisReference(mediaJoint);
  if (mediaJoint != null && !media) throw refus(400, MESSAGES_MEDIAS.joint);
  const lues = noms == null ? { liste: [] } : pieces.depuisNoms(noms);
  if (lues.erreur) throw refus(400, lues.erreur);
  return { media, pieces: lues.liste };
}

function verifierDemande(demande, contexte) {
  const { ids, mode } = verifierIA(demande, contexte);
  const message = typeof demande.message === "string" ? demande.message.trim() : "";
  if (!message) throw refus(400, MESSAGES.messageVide);
  if (ids.includes("openrouter")) verifierOpenRouter(demande.modeleOpenRouter, contexte.env);
  const niveau = demande.niveau ?? null;
  if (niveau !== null && !CHOIX_NIVEAU.includes(niveau)) throw refus(400, MESSAGES.niveau);
  if (demande.conversation !== undefined && !idConversationValide(demande.conversation)) {
    throw refus(400, "L'identifiant de la conversation est invalide.");
  }
  return { ids, mode, message, niveau, ...trouverFichiers(demande, contexte) };
}

/* ---------- 2. Préparer ---------- */

function messageDeLaPersonne({ message, media, pieces }) {
  return {
    role: "personne",
    modele: null,
    texte: message,
    quand: new Date().toISOString(),
    jetons: null,
    ...(media ? { mediaJoint: { nom: media.nom, url: media.url, type: media.type } } : {}),
    ...(pieces.length ? { pieces: pieces.map(({ nom, url, type, taille }) => ({ nom, url, type, taille })) } : {})
  };
}

/* La limite est vérifiée avant de lancer les IA : inutile de payer une réponse
   qui ne pourra pas être enregistrée. */
function verifierTaille(conversation, messagePersonne) {
  const future = { ...conversation, messages: [...conversation.messages, messagePersonne] };
  if (Buffer.byteLength(JSON.stringify(future), "utf8") > LIMITE_CONVERSATION) throw refus(413, MESSAGE_TROP_GRANDE);
}

/* ---------- 3. Faire travailler les IA ---------- */

async function chacunRepond(ids, commun) {
  return Promise.all(ids.map(async (id) => {
    /* Chaque réponse porte ses propres dépenses. */
    const depenses = [];
    const resultat = await executerUnModele({ ...commun, depenses, id })
      .catch(() => ({ ok: false, code: 500, erreur: MESSAGES.interne }));
    return compterCles({ id, ...resultat }, depenses);
  }));
}

async function uneRepond(id, commun, pannes) {
  return executerAvecRelais({ ...commun, id, ...(pannes ? { pannes } : {}) });
}

async function equipeRepond(ids, commun) {
  const chef = ids.includes("claude") ? "claude" : ids[0];
  const resultat = await executerEnsemble({ ...commun, orchestre: chef, delegues: ids.filter((id) => id !== chef) })
    .catch(() => ({ ok: false, code: 500, erreur: MESSAGES.interne }));
  if (!relaisPossible(resultat)) return { chef, resultat };

  /* Le chef est en panne : une autre IA répond, plutôt que de laisser une erreur. */
  for (const depense of commun.depenses) depense.perdu = true;
  const relais = await uneRepond(chef, commun, [{
    modele: nomAfficheModele(chef),
    erreur: resultat.erreur ?? MESSAGES.interne,
    ...(resultat.aide ? { aide: resultat.aide } : {})
  }]);
  if (relais.ok || relais.abandonne) return { chef, resultat: { ...relais, sousReponses: resultat.sousReponses ?? [] } };
  /* Personne n'a pu répondre : les pannes des autres IA gardent leur lien. */
  return { chef, resultat: { ...resultat, relais: relais.relais ?? [] } };
}

/* ---------- 4. Enregistrer et répondre ---------- */

/* Ce que la page et la conversation montrent toutes les deux d'une réponse. */
function mesures(resultat) {
  return {
    ...(resultat.modeleTechnique ? { modeleTechnique: resultat.modeleTechnique } : {}),
    jetons: resultat.jetons ?? SANS_JETONS,
    dureeMs: resultat.dureeMs ?? null,
    coutUsd: resultat.coutUsd ?? null,
    ...(typeof resultat.coutAbonnement === "boolean" ? { coutAbonnement: resultat.coutAbonnement } : {}),
    ...(resultat.choix ? { choix: resultat.choix } : {}),
    ...(resultat.erreur ? { erreur: resultat.erreur, ...(resultat.aide ? { aide: resultat.aide } : {}) } : {})
  };
}

const reponsePublique = (resultat) => ({
  modele: resultat.modele ?? nomAfficheModele(resultat.id),
  reponse: resultat.ok ? resultat.texte : "",
  ok: resultat.ok === true,
  ...mesures(resultat)
});

function messageDeLIA(resultat, nomDeSecours, { skill, suivi, medias }) {
  const texte = resultat.ok ? resultat.texte : "";
  /* Les images rangées par Agora et citées dans la réponse s'affichent dessous. */
  const images = [...(resultat.medias ?? []), ...medias.depuisTexte(texte)]
    .filter((media, i, liste) => liste.findIndex((autre) => autre.url === media.url) === i)
    .slice(0, medias.parMessage);
  const etapes = suivi?.etapes() ?? [];
  return {
    role: "ia",
    modele: resultat.modele ?? nomDeSecours,
    texte,
    quand: new Date().toISOString(),
    ...mesures(resultat),
    ...("coutPropre" in resultat ? { coutPropre: resultat.coutPropre } : {}),
    ...(resultat.parCle ? { parCle: resultat.parCle } : {}),
    ...(skill ? { skill: skill.titre } : {}),
    ...(resultat.relais?.length ? { relais: resultat.relais } : {}),
    ...(etapes.length ? { etapes } : {}),
    ...(resultat.actions?.length ? { actions: resultat.actions } : {}),
    ...(images.length ? { medias: images } : {}),
    ...(resultat.sousReponses ? { sousReponses: resultat.sousReponses } : {})
  };
}

const messageDuDelegue = ({ modele, tache, reponse, ok, ...reste }) => ({
  role: "ia",
  modele,
  tache: tache ?? null,
  texte: reponse,
  quand: new Date().toISOString(),
  ...reste,
  delegue: true
});

/* Le code de l'échec : celui de l'IA quand elle était seule. */
const codeEchec = (resultats) => (resultats.length === 1 ? resultats[0].code ?? 502 : 502);

/* Fait travailler les IA et rend ce qu'il faut enregistrer et répondre. */
async function travailler({ ids, mode }, commun, affichage) {
  if (mode === "ensemble") {
    const equipe = await equipeRepond(ids, commun);
    const chef = nomAfficheModele(equipe.chef);
    const resultat = compterCles(equipe.resultat, commun.depenses);
    const reponses = resultat.sousReponses ?? [];
    return {
      abandonne: resultat.abandonne,
      messages: [...reponses.map(messageDuDelegue), { ...messageDeLIA(resultat, chef, affichage), chef: true }],
      code: resultat.ok ? 200 : resultat.code ?? 502,
      corps: resultat.ok
        ? { reponse: resultat.texte, modele: resultat.modele, orchestre: resultat.relais?.length ? resultat.modele : chef, ...mesures(resultat), reponses }
        : { erreur: resultat.erreur ?? MESSAGES.interne, reponses }
    };
  }

  const resultats = mode === "une"
    ? [compterCles(await uneRepond(ids[0], commun), commun.depenses)]
    : await chacunRepond(ids, commun);
  const reussie = resultats.some((resultat) => resultat.ok);
  const reponses = resultats.map(reponsePublique);
  return {
    abandonne: !reussie && resultats.some((resultat) => resultat.abandonne),
    messages: resultats.map((resultat) => messageDeLIA(resultat, nomAfficheModele(resultat.id), affichage)),
    code: reussie ? 200 : codeEchec(resultats),
    corps: reussie
      ? { reponses }
      : { erreur: resultats.length === 1 ? resultats[0].erreur ?? MESSAGES.interne : "Aucune IA n'a pu répondre.", reponses }
  };
}

export async function traiterDemande(requete, reponse, demande, contexte) {
  const { actions, config, conversations, conversationsEnCours, env, fetchImpl, lancerCommande, medias, pieces, pilotage, processus, skills, suivis } = contexte;
  const verifiee = verifierDemande(demande, contexte);
  const { message, media, mode } = verifiee;

  /* Sans identifiant, une conversation est créée et son identifiant repart avec la réponse. */
  const id = demande.conversation ?? conversations.creer({ titre: titreDepuisMessage(message) }).id;

  if (conversationsEnCours.has(id)) throw refus(409, MESSAGES.conversationOccupee);
  conversationsEnCours.add(id);
  const suivi = mode === "chacun" ? null : suivis?.ouvrir(id) ?? null;
  try {
    /* Lue après la réservation : deux demandes ne se mélangent jamais. */
    const conversation = conversations.lire(id);
    if (!conversation) throw refus(404, MESSAGES.conversationIntrouvable);
    const messagePersonne = messageDeLaPersonne(verifiee);
    verifierTaille(conversation, messagePersonne);

    /* Une image à modifier est donnée à l'IA comme un fichier joint. */
    const nouvelles = media ? [...verifiee.pieces, media] : verifiee.pieces;
    const anciennes = piecesDejaJointes(conversation.messages, (noms) => pieces.depuisNoms(noms), nouvelles);
    const skill = skills?.demande(message) ?? null;
    const commun = {
      requete,
      reponse,
      suivi,
      actions,
      config,
      env,
      fetchImpl,
      lancerCommande,
      pilotage,
      processus,
      message: message + noteDesPieces(nouvelles) + noteDesPiecesDejaJointes(anciennes) + noteSkill(skill),
      consigne: lireConsigne(config.fichierConsigne),
      historique: construireHistorique(conversation.messages, config.historiqueMax),
      piecesJointes: [...nouvelles, ...anciennes],
      choix: verifiee.niveau === null ? null : choisirNiveau({
        texte: message, demande: verifiee.niveau, aDesPieces: nouvelles.length > 0, messages: conversation.messages
      }),
      confirmer: suivi?.confirmer ?? null,
      delai: config.delaiIA,
      depenses: []
    };

    const fait = await travailler(verifiee, commun, { skill, suivi, medias });
    conversations.ajouterMessages(id, [messagePersonne, ...fait.messages]);
    if (fait.abandonne || reponse.destroyed || reponse.writableEnded) return;
    repondreJson(reponse, fait.code, { ...fait.corps, conversation: id });
  } finally {
    suivi?.fermer();
    conversationsEnCours.delete(id);
  }
}
