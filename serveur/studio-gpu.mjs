/* Studio vidéo d'Agora : prépare une machine RunPod qui fait tourner Maestro,
   puis laisse la personne écrire sa demande. Deux règles absolues : aucune dépense
   sans son clic de confirmation sur un prix affiché, et jamais d'arrêt ni de
   suppression automatique de la machine (seulement des alertes). Node 22,
   aucune dépendance. Les routes vivent dans studio-routes.mjs, la préparation
   dans studio-preparation.mjs, les demandes dans studio-demandes.mjs et les
   petits outils dans studio-outils.mjs. */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ecrirePrive, lireJsonPrive, listeDeFiches } from "./disque.mjs";
import { PRIX_DISQUE_GO_HEURE } from "./studio-runpod.mjs";
import { creerPreparation } from "./studio-preparation.mjs";
import { creerDemandes } from "./studio-demandes.mjs";
import { creerRoutes } from "./studio-routes.mjs";
import {
  arrondir2,
  genererCleSsh,
  lancerProcessus,
  lireEntier
} from "./studio-outils.mjs";

const ICI = fileURLToPath(new URL(".", import.meta.url));
const CHEMIN_RELANCER = resolve(ICI, "..", "installation", "studio-pod", "relancer.sh");
const CHEMIN_MAESTRO_ENV = resolve(ICI, "..", "installation", "studio-pod", "maestro.env");
const CHEMIN_RECETTE = resolve(ICI, "..", "installation", "studio-pod", "recette-video.meta.json");

const GPU_DEFAUT = "NVIDIA L40S";
const GPU_SECOURS_DEFAUT = ["NVIDIA RTX 6000 Ada Generation", "NVIDIA A40", "NVIDIA RTX A6000"];
const IMAGE_DEFAUT = "runpod/pytorch:2.1.0-cu1320-torch280-ubuntu2404";
const DISQUE_GO_DEFAUT = 80;
const INACTIVITE_MIN_DEFAUT = 60;
const NOMS_ETAPES = [
  "Machine demandée à RunPod",
  "Machine en route",
  "Connexion",
  "Pinokio",
  "Maestro démarre",
  "Téléchargement des modèles (environ 4 min la première fois)",
  "Prêt"
];

const PORT_MAESTRO = 42003;
const PORT_PINOKIO = 42000;

const MESSAGES = {
  cleManquante: "Ajoute d'abord ta clé RunPod dans « Mes clés ».",
  confirmation: "Écris « oui » pour confirmer.",
  dejaMachine: "Une machine Studio d'Agora existe déjà.",
  runpodMuet: "RunPod ne répond pas ou refuse ta clé. Vérifie ta clé dans « Mes clés », puis réessaie.",
  prixInconnu: "Le prix de la carte n'a pas pu être lu.",
  pasDeStockage: "Aucun stockage réseau trouvé. Crée-en un sur ton compte RunPod (100 Go ou plus). Si tu en as plusieurs, mets « studio » dans le nom du bon.",
  pasDeMachine: "Aucune machine Studio en route.",
  pasPret: "Maestro n'est pas encore prêt."
};

function etatInitial() {
  return {
    pod: null,
    etapes: NOMS_ETAPES.map((nom) => ({ nom, debut: null, fin: null, erreur: null, note: null })),
    etape: -1,
    erreurs: [],
    derniereActivite: null,
    demandes: [],
    coutFinal: null,
    derniereMachine: null
  };
}

function etatValide(donnees) {
  return donnees
    && typeof donnees === "object"
    && !Array.isArray(donnees)
    && "pod" in donnees
    && (donnees.pod === null || typeof donnees.pod?.id === "string")
    && [donnees.etapes, donnees.erreurs, donnees.demandes].every(listeDeFiches);
}

class StockageStudio {
  constructor(fichier) {
    this.fichier = fichier;
    this.donnees = null;
  }
  lire() {
    if (this.donnees) return this.donnees;
    this.donnees = lireJsonPrive(this.fichier, null, etatValide) ?? etatInitial();
    /* Migration : complète les étapes manquantes si un état plus ancien est
       relu (par exemple avant l'étape « Téléchargement des modèles »). */
    while (this.donnees.etapes.length < NOMS_ETAPES.length) {
      this.donnees.etapes.push({
        nom: NOMS_ETAPES[this.donnees.etapes.length],
        debut: null, fin: null, erreur: null, note: null
      });
    }
    return this.donnees;
  }
  sauvegarder() {
    ecrirePrive(this.fichier, JSON.stringify(this.donnees, null, 2));
  }
}

export function creerStudio({
  env = process.env,
  fetchImpl = globalThis.fetch,
  config = {},
  maintenant = Date.now,
  medias = null,
  ssh: sshFourni = null,
  sommeil = (ms) => new Promise((resoudre) => { const t = setTimeout(resoudre, ms); t.unref?.(); }),
  aleatoire = () => Math.floor(Math.random() * 2 ** 32),
  genererCle = genererCleSsh,
  relancer = null,
  environnementMaestro = null,
  journal = console
} = {}) {
  const base = resolve(env.AGORA_CONFIG_DIR);
  const fichierEtat = join(base, "studio.json");
  const cheminSsh = join(base, "studio_ssh");
  const fichierHotes = join(base, "studio_known_hosts");

  const gpu = String(env.AGORA_STUDIO_GPU ?? "").trim() || GPU_DEFAUT;
  const gpuSecours = String(env.AGORA_STUDIO_GPU_SECOURS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const secours = gpuSecours.length ? gpuSecours : [...GPU_SECOURS_DEFAUT];
  const volumeFixe = String(env.AGORA_STUDIO_VOLUME ?? "").trim() || null;
  const template = String(env.AGORA_STUDIO_TEMPLATE ?? "").trim() || null;
  const image = String(env.AGORA_STUDIO_IMAGE ?? "").trim() || IMAGE_DEFAUT;
  const disqueGo = lireEntier(env, "AGORA_STUDIO_DISQUE_GO", DISQUE_GO_DEFAUT, journal);
  const inactiviteMin = lireEntier(env, "AGORA_STUDIO_INACTIVITE_MIN", INACTIVITE_MIN_DEFAUT, journal);

  const executerSsh = sshFourni ?? (async ({ commande, stdin = null, cle, hote, port, delaiMs = 60_000 }) => {
    const args = [
      "-F", "none",
      "-i", cle,
      "-p", String(port),
      "-o", "StrictHostKeyChecking=accept-new",
      "-o", `UserKnownHostsFile="${fichierHotes.replace(/\\/g, "/").replace(/%/g, "%%")}"`,
      "-o", "ConnectTimeout=20",
      "-o", "BatchMode=yes",
      "-o", "IdentitiesOnly=yes",
      "-o", "ForwardAgent=no",
      `root@${hote}`,
      commande
    ];
    return lancerProcessus("ssh", args, { stdin, delaiMs });
  });

  const stockage = new StockageStudio(fichierEtat);
  const preparations = [];
  const verrou = { enCreation: false };

  function lireCle() {
    return String(env.RUNPOD_API_KEY ?? "").trim() || null;
  }

  function contenuRelancer() {
    if (relancer !== null) return relancer;
    return readFileSync(CHEMIN_RELANCER, "utf8");
  }

  function contenuMaestroEnv() {
    if (environnementMaestro !== null) return environnementMaestro;
    return readFileSync(CHEMIN_MAESTRO_ENV, "utf8");
  }

  let recetteVideo = null;
  function paramsVideoBase() {
    if (recetteVideo) return recetteVideo;
    try { recetteVideo = JSON.parse(readFileSync(CHEMIN_RECETTE, "utf8")).params ?? {}; } catch { recetteVideo = {}; }
    return recetteVideo;
  }

  function lienMaestro(pod) { return `https://${pod.id}-${PORT_MAESTRO}.proxy.runpod.net`; }
  function lienPinokio(pod) { return `https://${pod.id}-${PORT_PINOKIO}.proxy.runpod.net`; }
  function pret(etat) { return Boolean(etat.etapes?.[6]?.fin); }
  function prixDisque() { return disqueGo * PRIX_DISQUE_GO_HEURE; }
  function prixHoraireTotal(pod) {
    const carte = Number.isFinite(Number(pod.costPerHr)) ? Number(pod.costPerHr) : null;
    if (carte === null) return null;
    const disque = Number.isFinite(Number(pod.prixDisque)) ? Number(pod.prixDisque) : prixDisque();
    return carte + disque;
  }

  function choisirVolume(volumes) {
    if (!volumes.length) return null;
    if (volumeFixe) {
      return volumes.find((v) => v.id === volumeFixe)
        ?? { id: volumeFixe, nom: volumeFixe, taille: null, centre: null };
    }
    if (volumes.length === 1) return volumes[0];
    return volumes.find((v) => /maestro|studio/i.test(v.nom ?? "")) ?? null;
  }

  function noterErreur(etat, message) {
    etat.erreurs.push({ instant: maintenant(), message });
    if (etat.erreurs.length > 20) etat.erreurs.shift();
    stockage.sauvegarder();
  }

  function marquerEtape(etat, index) {
    etat.etape = index;
    etat.etapes[index].debut = etat.etapes[index].debut ?? maintenant();
    stockage.sauvegarder();
  }

  function terminerEtape(etat, index) {
    etat.etapes[index].fin = maintenant();
    etat.etape = index + 1;
    stockage.sauvegarder();
  }

  function echouerEtape(etat, index, message) {
    etat.etapes[index].erreur = message;
    noterErreur(etat, message);
    throw new Error(message);
  }

  const contexte = {
    stockage,
    lireCle,
    executerSsh,
    fetchImpl,
    maintenant,
    sommeil,
    aleatoire,
    cheminSsh,
    lienMaestro,
    lienPinokio,
    pret,
    marquerEtape,
    terminerEtape,
    echouerEtape,
    noterErreur,
    contenuRelancer,
    contenuMaestroEnv,
    paramsVideoBase,
    medias,
    inactiviteMin,
    prixHoraireTotal,
    arrondir2,
    MESSAGES,
    gpu,
    secours,
    choisirVolume,
    prixDisque,
    genererCle,
    fichierHotes,
    disqueGo,
    template,
    image,
    verrou,
    lancerPreparation
  };

  const demandes = creerDemandes(contexte);
  contexte.relireStatutsEnCours = demandes.relireStatutsEnCours;
  const preparation = creerPreparation(contexte);
  const routes = creerRoutes(contexte);

  /* Lance la préparation en arrière-plan et garde la promesse pour attendre. */
  function lancerPreparation(podId) {
    const lancement = preparation.preparer(podId).catch((erreur) => journal?.error?.(`Studio : ${erreur.message}`));
    preparations.push(lancement);
  }

  /* Reprise après un redémarrage d'Agora : une machine dont la préparation
     n'est ni finie ni en erreur reprend à l'étape en cours. */
  const etatInitiale = stockage.lire();
  if (etatInitiale.pod && !pret(etatInitiale) && !etatInitiale.etapes.some((e) => e?.erreur)) {
    lancerPreparation(etatInitiale.pod.id);
  }

  return {
    ...routes,
    demande: demandes.demande,
    reference: demandes.reference,
    demandeStatut: demandes.demandeStatut,
    verifierInactivite: preparation.verifierInactivite,
    attendre: () => Promise.all(preparations),
    fermer: () => {}
  };
}
