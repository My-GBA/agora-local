/* Faire travailler plusieurs IA : relais en cas de panne, et chef d'équipe. */
import { autoriseEnModeEconomie } from "../pilotage.mjs";
import { executerUnModele } from "./executer.mjs";
import { MESSAGES } from "./messages.mjs";
import { MODELES, MODELES_CLI, MODELES_DIRECTS, nomAfficheModele } from "./modeles.mjs";

export const MAX_IA = 6;

/* Une panne peut passer à une autre IA. Pas un arrêt demandé, ni un délai
   dépassé (relancer un travail de 15 minutes ailleurs le ferait deux fois),
   ni une équipe déjà occupée. */
const RELAIS_ORDRE = ["claude", "codex", "deepseek"];

const RELAIS_MAX = 2;

export function relaisPossible(resultat) {
  return !resultat.ok && !resultat.abandonne && ![403, 429, 504].includes(resultat.code);
}

function relaisPour(id, env, pilotage) {
  return RELAIS_ORDRE.filter((autre) => {
    if (autre === id) return false;
    if (pilotage?.economie() && !autoriseEnModeEconomie(autre, env)) return false;
    const cle = MODELES[autre]?.variableCle;
    return !cle || Boolean(String(env[cle] ?? "").trim());
  }).slice(0, RELAIS_MAX);
}

/* Mode « une » : une seule IA répond. Si elle est en panne, la suivante prend
   le relais, et la réponse dit laquelle a été remplacée. */
export async function executerAvecRelais({ id, message, suivi = null, pannes = [], ...commun }) {
  let resultat = null;
  /* Ce que les IA tombées en panne ont déjà fait : gardé, et dit à la suivante. */
  const actions = [];
  const medias = [];
  /* `pannes` déjà remplie : l'IA demandée vient d'échouer, on part du relais. */
  const candidats = [...(pannes.length ? [] : [id]), ...relaisPour(id, commun.env, commun.pilotage)];
  for (const candidat of candidats) {
    const nom = nomAfficheModele(candidat);
    suivi?.modele(nom);
    if (pannes.length) suivi?.etape(`${pannes.at(-1).modele} ne répond pas, ${nom} prend le relais`);
    const complet = message + (pannes.length
      ? "\n\n[Note d'Agora : une autre IA a commencé cette demande puis est tombée en panne. " +
        "Si la demande modifie quelque chose, vérifie d'abord ce qui est déjà fait.]" +
        (actions.some((a) => a.ok) ? `\n[Déjà fait, à ne pas refaire :\n${actions.filter((a) => a.ok).map((a) => `${a.titre} : ${String(a.detail ?? "").slice(0, 500)}`).join("\n")}]` : "")
      : "");
    const choix = commun.choix ?? null;
    try {
      resultat = { id: candidat, ...(await executerUnModele({ ...commun, choix, suivi, id: candidat, message: complet })) };
    } catch {
      resultat = { id: candidat, ok: false, code: 500, erreur: MESSAGES.interne };
    }
    if (resultat.actions) actions.push(...resultat.actions);
    if (resultat.medias) medias.push(...resultat.medias);
    if (!relaisPossible(resultat)) break;
    for (const d of commun.depenses ?? []) d.perdu = true;
    pannes.push({ modele: nom, erreur: resultat.erreur ?? MESSAGES.interne, ...(resultat.aide ? { aide: resultat.aide } : {}) });
  }
  if (!resultat) return { ok: false, code: 502, erreur: pannes[0]?.erreur ?? MESSAGES.interne };
  resultat = { ...resultat, ...(actions.length ? { actions } : {}), ...(medias.length ? { medias } : {}) };
  /* Tout a échoué : on montre la panne de l'IA demandée, la plus utile à lire. */
  if (!resultat.ok && !resultat.abandonne && pannes.length) {
    return { ...resultat, id, modele: nomAfficheModele(id), erreur: pannes[0].erreur, aide: pannes[0].aide, relais: pannes.slice(1) };
  }
  return pannes.length ? { ...resultat, relais: pannes } : resultat;
}

/* Lit le plan JSON du chef d'orchestre. Un plan illisible ne bloque pas le
   mode ensemble : l'appelant retombe alors sur la demande entière. */
function extraireTaches(texte, delegues) {
  const debut = String(texte ?? "").indexOf("{");
  const fin = String(texte ?? "").lastIndexOf("}");
  if (debut === -1 || fin <= debut) return [];
  let plan;
  try {
    plan = JSON.parse(String(texte).slice(debut, fin + 1));
  } catch {
    return [];
  }
  const brutes = Array.isArray(plan?.taches) ? plan.taches : Array.isArray(plan?.tasks) ? plan.tasks : [];
  const taches = [];
  const vues = new Set();
  for (const brute of brutes) {
    const ia = String(brute?.ia ?? brute?.model ?? "").trim();
    const tache = String(brute?.consigne ?? brute?.tache ?? brute?.task ?? "").trim();
    if (!delegues.includes(ia) || !tache || vues.has(ia)) continue;
    vues.add(ia);
    taches.push({ ia, consigne: tache.slice(0, 4000) });
    if (taches.length >= MAX_IA) break;
  }
  return taches;
}

/* Total des appels payés. Une IA d'abonnement ne compte pas dans le montant
   et n'empêche pas le total. Dès qu'un appel payé n'a pas de coût connu, le
   total reste inconnu : jamais un chiffre inventé. */
function coutConnu(resultats) {
  let total = 0;
  let paye = false;
  for (const resultat of resultats) {
    if (resultat?.coutAbonnement === true) continue;
    if (!Number.isFinite(resultat?.coutUsd)) return { coutUsd: null, coutAbonnement: false };
    total += resultat.coutUsd;
    paye = true;
  }
  return { coutUsd: paye ? total : null, coutAbonnement: !paye };
}

/* Le coût d'un délégué en panne : la somme de ses essais, ou inconnu. */
function coutRate(resultat, depenses) {
  if (resultat.ok || !depenses.length) return {};
  return { coutAbonnement: false, coutUsd: depenses.every((d) => Number.isFinite(d.usd)) ? depenses.reduce((t, d) => t + d.usd, 0) : null };
}

/* Ajoute ce qu'une demande a coûté en plus de sa réponse : essais ratés, plan et
   relais. « perdu » : pas déjà dans le coût du résultat. « delegue » : déjà
   enregistré avec son propre message. `parCle` garde tout pour Claude et Codex
   avec une clé, et seulement les essais perdus pour les autres IA. Un coût inconnu rend le total inconnu, jamais zéro.
   `coutPropre` garde le coût de l'IA qui répond, seule : le tableau de bord
   additionne les IA une par une. */
export function compterCles(resultat, depenses) {
  const enPlus = resultat.ok ? depenses.filter((d) => d.perdu) : depenses;
  const parCle = depenses
    .filter((d) => MODELES_CLI[d.ia] || (enPlus.includes(d) && !d.delegue && d.usd !== 0))
    .map(({ ia, usd }) => (MODELES_CLI[ia] ? { ia, usd } : { ia, nom: nomAfficheModele(ia), usd }));
  if (!parCle.length && !enPlus.some((d) => d.usd !== 0)) return resultat.ok || !depenses.length ? resultat : { ...resultat, coutPropre: 0 };
  /* Une réponse ratée n'a pas de coût à elle : tout est dans `parCle`. */
  const coutPropre = !resultat.ok ? 0 : "coutPropre" in resultat ? resultat.coutPropre : resultat.coutUsd ?? null;
  if (!enPlus.length) return { ...resultat, coutPropre, parCle };
  const base = !resultat.ok || resultat.coutAbonnement === true ? 0 : resultat.coutUsd;
  const montants = [base, ...enPlus.map((d) => d.usd)];
  return { ...resultat, coutPropre, parCle, coutAbonnement: false, coutUsd: montants.every(Number.isFinite) ? montants.reduce((t, m) => t + m, 0) : null };
}

export async function executerEnsemble({
  orchestre,
  delegues,
  consigne,
  historique,
  message,
  lancerCommande,
  processus,
  config,
  env,
  fetchImpl,
  requete,
  reponse,
  delai,
  choix = null,
  pilotage,
  suivi = null,
  piecesJointes = [],
  depenses = []
}) {
  const nomOrchestre = nomAfficheModele(orchestre);
  const commun = {
    choix,
    requete,
    reponse,
    consigne,
    historique,
    lancerCommande,
    processus,
    config,
    env,
    fetchImpl,
    delai,
    pilotage,
    piecesJointes,
    depenses
  };

  if (!delegues.length) {
    suivi?.modele(nomOrchestre);
    const seul = await executerUnModele({ ...commun, suivi, id: orchestre, message });
    return { ...seul, sousReponses: [] };
  }

  const consignePlan = `${consigne}\n\nMode ensemble : tu es le chef d'orchestre. ` +
    "Tu reçois la demande de la personne et la liste des IA disponibles. Découpe le travail " +
    "et confie à chaque IA une tâche précise. Si la demande est simple et que tu peux y répondre " +
    'seul aussi bien, réponds {"taches":[]} : tu répondras ensuite toi-même. ' +
    "Réponds uniquement par un JSON valide, sans " +
    'texte autour, de la forme {"taches":[{"ia":"identifiant","consigne":"travail précis"}]}. ' +
    `Utilise au plus une tâche par IA. Identifiants possibles : ${delegues.join(", ")}.`;
  const messagePlan = `${message}\n\nIA que tu peux faire travailler : ` +
    delegues.map((id) => `${id} (${nomAfficheModele(id)}${MODELES_DIRECTS[id] ? ", chat seulement : ni fichiers ni commandes" : ""})`).join(", ") + ".";

  suivi?.etape(`${nomOrchestre} répartit le travail`);
  const plan = await executerUnModele({
    ...commun,
    id: orchestre,
    consigne: consignePlan,
    message: messagePlan
  });
  if (!plan.ok) return plan;

  let repartition = extraireTaches(plan.texte, delegues);
  if (!repartition.length && /\{\s*"taches"\s*:\s*\[\s*\]\s*\}/.test(plan.texte)) {
    /* Demande simple : le chef répond seul, personne d'autre n'est dérangé. */
    suivi?.modele(nomOrchestre);
    const seul = await executerUnModele({ ...commun, suivi, id: orchestre, message });
    if (!seul.ok) return { ...seul, sousReponses: [] };
    const cout = coutConnu([plan, seul]);
    return { ...seul, dureeMs: (plan.dureeMs ?? 0) + (seul.dureeMs ?? 0), ...cout, coutPropre: cout.coutUsd, sousReponses: [] };
  }
  if (!repartition.length) {
    /* Plan illisible : chaque IA cochée travaille sur la demande entière. */
    repartition = delegues.map((id) => ({ ia: id, consigne: message }));
  }

  suivi?.etape(`Au travail : ${repartition.map((tache) => nomAfficheModele(tache.ia)).join(", ")}`);
  const resultats = await Promise.all(repartition.map(async (tache) => {
    const siennes = [];
    try {
      const resultat = await executerUnModele({
        ...commun,
        depenses: siennes,
        id: tache.ia,
        message:
          `${nomOrchestre} te confie une partie du travail (mode ensemble) : ${tache.consigne}\n\n` +
          `Demande d'origine de la personne : ${message}`
      });
      suivi?.etape(resultat.ok
        ? `${nomAfficheModele(tache.ia)} a fini sa partie`
        : `${nomAfficheModele(tache.ia)} n'a pas pu faire sa partie`);
      return { ...resultat, ...coutRate(resultat, siennes), ia: tache.ia, tache: tache.consigne };
    } catch {
      return { ok: false, code: 500, erreur: MESSAGES.interne, ...coutRate({ ok: false }, siennes), ia: tache.ia };
    } finally {
      depenses.push(...siennes.map((d) => ({ ...d, perdu: false, delegue: true })));
    }
  }));

  const travail = resultats
    .map((resultat) => `--- ${nomAfficheModele(resultat.ia)} ---\n${resultat.ok ? resultat.texte : `Échec : ${resultat.erreur}`}`)
    .join("\n\n");
  const consigneFinale = `${consigne}\n\nMode ensemble : tu es le chef d'orchestre. ` +
    "Relis le travail des autres IA, corrige ce qui doit l'être et rends une réponse " +
    "finale claire à la personne.";
  const messageFinal = `${message}\n\nVoici le travail des autres IA :\n${travail}\n\n` +
    "Relis ce travail et rends maintenant la réponse finale à la personne.";

  suivi?.etape(`${nomOrchestre} relit et rédige la réponse`);
  suivi?.modele(nomOrchestre);
  const final = await executerUnModele({
    ...commun,
    suivi,
    id: orchestre,
    consigne: consigneFinale,
    message: messageFinal
  });
  const sousReponses = resultats.map((resultat) => ({
    modele: resultat.modele ?? nomAfficheModele(resultat.ia),
    tache: resultat.tache ?? null,
    reponse: resultat.ok ? resultat.texte : "",
    ok: resultat.ok === true,
    ...(resultat.erreur ? { erreur: resultat.erreur } : {}),
      ...(resultat.erreur && resultat.aide ? { aide: resultat.aide } : {}),
    ...(resultat.choix ? { choix: resultat.choix } : {}),
    jetons: resultat.jetons ?? { entree: null, sortie: null },
    dureeMs: resultat.dureeMs ?? null,
    coutUsd: resultat.coutUsd ?? null,
    ...(typeof resultat.coutAbonnement === "boolean" ? { coutAbonnement: resultat.coutAbonnement } : {}),
    ...(resultat.modeleTechnique ? { modeleTechnique: resultat.modeleTechnique } : {})
  }));

  if (!final.ok) return { ...final, sousReponses };
  const durees = resultats.map((resultat) => resultat.dureeMs).filter(Number.isFinite);
  const cout = coutConnu([plan, ...resultats, final]);
  return {
    ...final,
    dureeMs: (plan.dureeMs ?? 0) + (durees.length ? Math.max(...durees) : 0) + (final.dureeMs ?? 0),
    coutUsd: cout.coutUsd,
    coutPropre: coutConnu([plan, final]).coutUsd,
    coutAbonnement: cout.coutAbonnement,
    sousReponses
  };
}
