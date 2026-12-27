/* Dépenses du jour : calculées avec les conversations gardées et les prix publics. */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";


/* Prix par million de jetons lus (entree), relus dans le cache (cacheLecture)
   et écrits (sortie), en dollars. Le cache créé se paie comme une entrée :
   DeepSeek ne compte pas de supplément d'écriture.
   Relevé le 13 novembre 2026 sur les pages officielles :
   - DeepSeek : https://api-docs.deepseek.com/quick_start/pricing
     (tarif de pointe des heures pleines, pour ne jamais sous-estimer ; hors
     pointe DeepSeek facture la moitié. Le cache relu a son propre tarif) ;
   - Qwen : https://www.alibabacloud.com/help/en/model-studio/model-pricing
     (région internationale, qwen-plus, moins de 256 000 jetons, mode sans
     réflexion). qwen3.7-plus n'a pas de prix officiel publié : il reste
     inconnu plutôt que d'inventer un chiffre ;
   Un changement de prix se règle sans toucher au code avec AGORA_PRIX. */
const PRIX_PAR_DEFAUT = {
  "deepseek-flash": {
    entree: 0.3, cacheLecture: 0.006, sortie: 1.2,
    releve: "2026-11-13", source: "https://api-docs.deepseek.com/quick_start/pricing"
  },
  "deepseek-v4-pro": {
    entree: 1.32, cacheLecture: 0.044, sortie: 3.96,
    releve: "2026-11-13", source: "https://api-docs.deepseek.com/quick_start/pricing"
  },
  "qwen-plus": {
    entree: 0.4, sortie: 1.2,
    releve: "2026-11-12", source: "https://www.alibabacloud.com/help/en/model-studio/model-pricing"
  },
  /* L'aiguilleur d'OpenRouter vers ses modèles gratuits. */
  "openrouter/free": {
    entree: 0, cacheLecture: 0, sortie: 0,
    releve: "2026-12-25", source: "https://openrouter.ai/openrouter/free"
  }
};

/* Une recherche web Qwen est facturée 0,01 $ par requête, en plus des jetons
   (documentation Alibaba Cloud Model Studio, région Singapour, relevé le
   13 novembre 2026). */
export const RECHERCHE_QWEN_USD = 0.01;

/* Les prénoms des modèles dans les conversations, ramenés aux clés de la page.
   Tout autre nom reste compté, mais sans couleur ni prix connus. */
const MODELES_CONNUS = [
  ["claude", ["claude"]],
  ["deepseek", ["deepseek"]],
  ["codex", ["codex"]],
  ["qwen", ["qwen"]],
  ["openrouter", ["openrouter"]],
  ["gemini", ["gemini"]]
];

const NOMS_IA = { claude: "Claude", codex: "Codex", deepseek: "DeepSeek", qwen: "Qwen", openrouter: "OpenRouter", gemini: "Gemini" };

function sansAccents(texte) {
  return String(texte ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function cleModele(nom) {
  const propre = sansAccents(nom).trim();
  for (const [cle, noms] of MODELES_CONNUS) {
    if (noms.some((mot) => propre === mot || propre.startsWith(`${mot}-`) || propre.startsWith(`${mot} `))) {
      return cle;
    }
  }
  return null;
}

function cleInconnue(nom) {
  const propre = sansAccents(nom).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `inconnu:${propre || "modele"}`;
}

function jourLocal(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function heureLocale(date) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function nombreFini(valeur) {
  return typeof valeur === "number" && Number.isFinite(valeur) ? valeur : null;
}

function arrondir(valeur) {
  return Math.round(valeur * 1e6) / 1e6;
}

function indisponible(raison, variable = null) {
  return variable ? { disponible: false, raison, variable } : { disponible: false, raison };
}

/* Lit les réponses des IA du jour dans les fichiers de conversations.
   Dossier absent : zéro réponse, ce n'est pas une erreur. */
export function lireActiviteDuJour(dossier, maintenant = Date.now) {
  const reference = new Date(maintenant());
  const jour = jourLocal(reference);
  let entrees;
  try {
    entrees = readdirSync(dossier, { withFileTypes: true });
  } catch (erreur) {
    if (erreur?.code === "ENOENT") {
      return { disponible: true, modeles: [], totalReponses: 0 };
    }
    return indisponible("Le dossier des conversations n'est pas lisible.");
  }

  const parModele = new Map();
  const parCle = {};
  for (const entree of entrees) {
    if (!entree.isFile() || !entree.name.endsWith(".json")) continue;
    let conversation;
    try {
      conversation = JSON.parse(readFileSync(join(dossier, entree.name), "utf8"));
    } catch {
      continue;
    }
    if (!Array.isArray(conversation?.messages)) continue;
    for (const message of conversation.messages) {
      if (!message) continue;
      const quand = new Date(message.quand);
      if (Number.isNaN(quand.getTime()) || jourLocal(quand) !== jour) continue;
      /* Claude et Codex avec la clé de la personne, et les essais perdus des autres IA. */
      for (const { ia: id, nom: nomIA, usd } of Array.isArray(message.parCle) ? message.parCle : []) {
        const ia = nomIA ? cleModele(nomIA) ?? cleInconnue(nomIA) : id;
        parCle[ia] ??= { usd: 0, inconnus: 0 };
        if (nombreFini(usd) === null) parCle[ia].inconnus += 1;
        else parCle[ia].usd += usd;
      }
      if (message.role !== "ia") continue;

      const nom = typeof message.modele === "string" && message.modele.trim()
        ? message.modele.trim()
        : "Modèle inconnu";
      /* Le nom technique configuré (deepseek-flash)
         est celui de la table de prix. Les anciens messages n'en ont pas : leur
         nom affiché reste utilisé, comme avant. */
      const nomPrix = typeof message.modeleTechnique === "string" && message.modeleTechnique.trim()
        ? message.modeleTechnique.trim()
        : nom;
      const cle = cleModele(nom) ?? cleInconnue(nom);
      const jetonEntree = nombreFini(message.jetons?.entree);
      const jetonSortie = nombreFini(message.jetons?.sortie);
      const jetonCacheCreation = nombreFini(message.jetons?.cacheCreation) ?? 0;
      const jetonCacheLecture = nombreFini(message.jetons?.cacheLecture) ?? 0;
      const recherches = nombreFini(message.jetons?.recherches) ?? 0;

      if (!parModele.has(cle)) {
        parModele.set(cle, {
          cle,
          nom,
          connu: !cle.startsWith("inconnu:"),
          reponses: 0,
          entree: 0,
          sortie: 0,
          cacheCreation: 0,
          cacheLecture: 0,
          recherches: 0,
          jetonsInconnus: 0,
          heures: [],
          /* Le nom exact enregistré dans chaque message garde son prix, même
             si deux modèles du même fournisseur se suivent dans la journée. */
          noms: new Map()
        });
      }
      const modele = parModele.get(cle);
      if (!modele.noms.has(nomPrix)) {
        modele.noms.set(nomPrix, {
          nom: nomPrix,
          reponses: 0,
          entree: 0,
          sortie: 0,
          cacheCreation: 0,
          cacheLecture: 0,
          recherches: 0,
          jetonsInconnus: 0,
          coutConnu: 0,
          coutsInconnus: 0,
          sansCout: 0
        });
      }
      const reel = modele.noms.get(nomPrix);
      modele.reponses += 1;
      reel.reponses += 1;
      /* Le coût enregistré avec la réponse (0 pour une offre gratuite). */
      const cout = nombreFini("coutPropre" in message ? message.coutPropre : message.coutUsd);
      if (cout === null) {
        reel.sansCout += 1;
        /* Ses jetons ne couvrent pas toute sa part (plan d'équipe) : rien à estimer. */
        if ("coutPropre" in message) reel.coutsInconnus += 1;
      }
      else reel.coutConnu += cout;
      modele.heures.push(heureLocale(quand));
      modele.cacheCreation += jetonCacheCreation;
      modele.cacheLecture += jetonCacheLecture;
      modele.recherches += recherches;
      reel.cacheCreation += jetonCacheCreation;
      reel.cacheLecture += jetonCacheLecture;
      reel.recherches += recherches;
      if (jetonEntree === null || jetonSortie === null) {
        modele.jetonsInconnus += 1;
        reel.jetonsInconnus += 1;
      } else {
        modele.entree += jetonEntree;
        modele.sortie += jetonSortie;
        reel.entree += jetonEntree;
        reel.sortie += jetonSortie;
      }
    }
  }

  const modeles = [...parModele.values()];
  modeles.sort((a, b) => b.reponses - a.reponses || a.nom.localeCompare(b.nom, "fr"));
  for (const modele of modeles) {
    modele.heures.sort();
    modele.noms = [...modele.noms.values()].sort(
      (a, b) => b.reponses - a.reponses || a.nom.localeCompare(b.nom, "fr")
    );
  }

  return {
    disponible: true,
    modeles,
    totalReponses: modeles.reduce((total, modele) => total + modele.reponses, 0),
    ...(Object.keys(parCle).length ? { parCle } : {})
  };
}

/* Lit AGORA_PRIX (JSON facultatif) et le fusionne avec la table du code.
   Une valeur illisible ne fabrique aucun prix : la dépense devient indisponible. */
export function lirePrix(env = {}) {
  const prix = {};
  for (const [cle, valeur] of Object.entries(PRIX_PAR_DEFAUT)) prix[cle] = { ...valeur, perso: false };

  /* Prix des modèles OpenRouter choisis dans la page (openrouter.mjs). */
  try {
    for (const [cle, valeur] of Object.entries(JSON.parse(env.AGORA_OPENROUTER_PRIX || "{}"))) prix[cle] = { ...valeur, releve: null, source: "https://openrouter.ai/models", perso: false };
  } catch { /* prix inconnus : rien n'est inventé */ }

  const brut = String(env.AGORA_PRIX ?? "").trim();
  if (!brut) return { prix, erreur: null };

  let perso;
  try {
    perso = JSON.parse(brut);
  } catch {
    return { prix, erreur: "AGORA_PRIX n'est pas un JSON valide." };
  }
  if (!perso || typeof perso !== "object" || Array.isArray(perso)) {
    return { prix, erreur: "AGORA_PRIX doit être un objet JSON." };
  }
  for (const [cle, valeur] of Object.entries(perso)) {
    const entree = Number(valeur?.entree);
    const sortie = Number(valeur?.sortie);
    if (!Number.isFinite(entree) || !Number.isFinite(sortie) || entree < 0 || sortie < 0) {
      return { prix, erreur: `Le prix « ${cle} » de AGORA_PRIX est invalide.` };
    }
    let cacheLecture;
    if (valeur?.cacheLecture !== undefined && valeur?.cacheLecture !== null) {
      cacheLecture = Number(valeur.cacheLecture);
      if (!Number.isFinite(cacheLecture) || cacheLecture < 0) {
        return { prix, erreur: `Le prix du cache « ${cle} » de AGORA_PRIX est invalide.` };
      }
    }
    let cacheEcriture;
    if (valeur?.cacheEcriture !== undefined && valeur?.cacheEcriture !== null) {
      cacheEcriture = Number(valeur.cacheEcriture);
      if (!Number.isFinite(cacheEcriture) || cacheEcriture < 0) {
        return { prix, erreur: `Le prix du cache « ${cle} » de AGORA_PRIX est invalide.` };
      }
    }
    prix[cle] = {
      entree,
      sortie,
      ...(cacheLecture !== undefined ? { cacheLecture } : {}),
      ...(cacheEcriture !== undefined ? { cacheEcriture } : {}),
      releve: typeof valeur?.releve === "string" ? valeur.releve : null,
      source: typeof valeur?.source === "string" ? valeur.source : null,
      perso: true
    };
  }
  return { prix, erreur: null };
}

/* Trouve le prix d'un nom de modèle enregistré dans un message. Le modèle
   configuré aujourd'hui n'est jamais utilisé : un nom inconnu reste non chiffré. */
function trouverPrix(prix, nom) {
  const recherche = String(nom ?? "").trim();
  if (!recherche) return null;
  if (Object.prototype.hasOwnProperty.call(prix, recherche)) {
    return { ...prix[recherche], modele: recherche };
  }
  const minuscule = recherche.toLowerCase();
  for (const [candidat, valeur] of Object.entries(prix)) {
    if (candidat.toLowerCase() === minuscule) return { ...valeur, modele: candidat };
  }
  return null;
}

/* Coût d'un appel de fournisseur à partir de l'usage détaillé renvoyé par
   `claude` au format Anthropic. Le cache créé se paie comme une entrée, le
   cache relu a son propre prix. Une recherche web a un prix par requête quand
   le fournisseur la facture (Qwen). Un prix manquant laisse le coût inconnu :
   aucun chiffre n'est inventé. */
export function coutDepuisUsage(usage, nomModele, prix, { rechercheUsd = null } = {}) {
  const entree = nombreFini(usage?.entree);
  const sortie = nombreFini(usage?.sortie);
  const cacheCreation = nombreFini(usage?.cacheCreation) ?? 0;
  const cacheLecture = nombreFini(usage?.cacheLecture) ?? 0;
  const recherches = nombreFini(usage?.recherches) ?? 0;
  if (entree === null || sortie === null || !prix) return null;

  const prixModele = trouverPrix(prix, nomModele);
  if (!prixModele) return null;

  let coutCache = 0;
  if (cacheLecture > 0) {
    if (!Number.isFinite(prixModele.cacheLecture)) return null;
    coutCache = cacheLecture * prixModele.cacheLecture;
  }
  if (recherches > 0 && !(Number.isFinite(rechercheUsd) && rechercheUsd >= 0)) return null;

  const coutJetons =
    (entree * prixModele.entree + cacheCreation * (prixModele.cacheEcriture ?? prixModele.entree) + coutCache + sortie * prixModele.sortie) / 1e6;
  return arrondir(coutJetons + recherches * (rechercheUsd ?? 0));
}

/* Détail par nom de modèle : « deepseek-flash » et « deepseek-v4-pro » gardent
   chacun leur prix même s'ils sont regroupés sous la même IA dans la page. */
function detailNoms(modele, abonnement) {
  if (Array.isArray(modele.noms) && modele.noms.length) {
    return modele.noms.map((entree) => ({ ...entree, abonnement }));
  }
  return [{
    nom: modele.nom,
    reponses: modele.reponses,
    entree: modele.entree,
    sortie: modele.sortie,
    cacheCreation: modele.cacheCreation ?? 0,
    cacheLecture: modele.cacheLecture ?? 0,
    recherches: modele.recherches ?? 0,
    jetonsInconnus: modele.jetonsInconnus ?? 0,
    abonnement
  }];
}

/* Estime la dépense du jour. Claude et Codex sont des abonnements ; un nom de
   modèle sans prix connu ou avec des jetons inconnus est « non chiffré », jamais
   inventé. Le total est partiel dès qu'une dépense manque : la page affiche
   alors « au moins X $ » et la liste des noms non chiffrés. */
export function estimerDepenses(activite, { env = {}, prix = null, erreurPrix = null } = {}) {
  if (!activite || activite.disponible !== true) {
    return indisponible(activite?.raison ?? "L'activité du jour n'est pas disponible.");
  }
  if (erreurPrix) return indisponible(erreurPrix);

  let table = prix;
  if (!table) {
    const lue = lirePrix(env);
    if (lue.erreur) return indisponible(lue.erreur);
    table = lue.prix;
  }

  const modeles = [];
  const nonChiffres = [];
  let total = 0;

  /* Payés par clé : utilisés ainsi aujourd'hui, ou branchés maintenant. */
  const payees = {};
  const perdues = {};
  for (const [cle, somme] of Object.entries(activite.parCle ?? {})) (["claude", "codex"].includes(cle) ? payees : perdues)[cle] = somme;
  for (const [cle, variable] of [["claude", "AGORA_CLAUDE_API_KEY"], ["codex", "AGORA_OPENAI_API_KEY"]]) {
    if (String(env[variable] ?? "").trim()) payees[cle] ??= { usd: 0, inconnus: 0 };
  }
  const absents = Object.keys({ ...payees, ...perdues }).filter((cle) => !(activite.modeles ?? []).some((m) => m.cle === cle))
    .map((cle) => ({ cle, nom: NOMS_IA[cle] ?? cle, connu: true, reponses: 0, entree: 0, sortie: 0, heures: [] }));

  for (const modele of [...(activite.modeles ?? []), ...absents]) {
    if (payees[modele.cle]) {
      const { usd, inconnus } = payees[modele.cle];
      modeles.push({ ...modele, abonnement: false, estimation: arrondir(usd), partiel: inconnus > 0, noms: detailNoms(modele, false) });
      total += usd;
      if (inconnus) nonChiffres.push(modele.nom);
      continue;
    }
    if (modele.cle === "claude" || modele.cle === "codex") {
      modeles.push({ ...modele, abonnement: true, estimation: null, partiel: false, noms: detailNoms(modele, true) });
      continue;
    }

    const details = modele.reponses ? detailNoms(modele, false) : [];
    const { usd: perdu = 0, inconnus = 0 } = perdues[modele.cle] ?? {};
    let estimationGroupe = perdu;
    let partielGroupe = inconnus > 0;
    total += perdu;
    if (inconnus) nonChiffres.push(modele.nom);
    for (const reel of details) {
      if (reel.sansCout === 0) {
        reel.estimation = arrondir(reel.coutConnu);
        reel.raison = null;
        estimationGroupe += reel.estimation;
        total += reel.estimation;
        continue;
      }
      if (reel.coutsInconnus > 0 || reel.jetonsInconnus > 0 || !Number.isFinite(reel.entree) || !Number.isFinite(reel.sortie)) {
        reel.estimation = null;
        reel.raison = reel.coutsInconnus > 0 ? "coût inconnu" : "jetons inconnus";
        partielGroupe = true;
        nonChiffres.push(reel.nom);
        continue;
      }
      const prixModele = trouverPrix(table, reel.nom);
      if (!prixModele) {
        reel.estimation = null;
        reel.raison = "prix inconnu";
        partielGroupe = true;
        nonChiffres.push(reel.nom);
        continue;
      }

      const cacheCreation = reel.cacheCreation ?? 0;
      const cacheLecture = reel.cacheLecture ?? 0;
      const recherches = reel.recherches ?? 0;
      let coutCache = 0;
      if (cacheLecture > 0) {
        if (!Number.isFinite(prixModele.cacheLecture)) {
          reel.estimation = null;
          reel.raison = "prix du cache inconnu";
          partielGroupe = true;
          nonChiffres.push(reel.nom);
          continue;
        }
        coutCache = cacheLecture * prixModele.cacheLecture;
      }

      /* Une recherche web n'est chiffrée que pour Qwen (0,01 $ par requête,
         documentation Alibaba Cloud). Ailleurs, elle rend le coût inconnu
         plutôt que de laisser croire qu'elle est gratuite. */
      let coutRecherche = 0;
      if (recherches > 0) {
        if (modele.cle !== "qwen") {
          reel.estimation = null;
          reel.raison = "prix de la recherche inconnu";
          partielGroupe = true;
          nonChiffres.push(reel.nom);
          continue;
        }
        coutRecherche = recherches * RECHERCHE_QWEN_USD;
      }

      reel.estimation = arrondir(
        (reel.entree * prixModele.entree + cacheCreation * (prixModele.cacheEcriture ?? prixModele.entree) + coutCache + reel.sortie * prixModele.sortie) / 1e6
        + coutRecherche
      );
      reel.raison = null;
      reel.prixUtilise = {
        modele: prixModele.modele,
        entree: prixModele.entree,
        cacheLecture: prixModele.cacheLecture ?? null,
        cacheEcriture: prixModele.cacheEcriture ?? null,
        sortie: prixModele.sortie,
        recherche: modele.cle === "qwen" ? RECHERCHE_QWEN_USD : null,
        releve: prixModele.releve ?? null,
        source: prixModele.source ?? null
      };
      estimationGroupe += reel.estimation;
      total += reel.estimation;
    }
    modeles.push({
      ...modele,
      abonnement: false,
      estimation: arrondir(estimationGroupe),
      partiel: partielGroupe,
      noms: details
    });
  }

  const listeNonChiffres = [...new Set(nonChiffres)].sort((a, b) => a.localeCompare(b, "fr"));
  return {
    disponible: true,
    total: arrondir(total),
    partiel: listeNonChiffres.length > 0,
    nonChiffres: listeNonChiffres,
    modeles,
    abonnements: modeles.filter((modele) => modele.abonnement).map((modele) => modele.nom)
  };
}
