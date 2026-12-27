/* Google Colab depuis Agora : louer une machine (carte graphique comprise),
   y lancer du code et l'arrêter, avec l'outil officiel de Google
   (google-colab-cli, commande `colab`).

   Le compte est celui de la personne qui se connecte. Sa connexion reste dans
   un dossier à part, lisible par ce seul serveur : un dossier par personne
   suffit donc à séparer les comptes. Rien n'est loué sans un clic, et aucune
   clé d'Agora n'est transmise à l'outil. */
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { creerInstallation } from "./colab-installation.mjs";

const SESSION = "agora";
const MACHINES = [
  { id: "T4", nom: "T4", aide: "La plus économique. Images, petits modèles." },
  { id: "L4", nom: "L4", aide: "Plus rapide. Bonne pour les images et la vidéo." },
  { id: "A100", nom: "A100", aide: "Très puissante. Gros modèles." },
  { id: "H100", nom: "H100", aide: "La plus rapide et la plus chère." },
  { id: "CPU", nom: "Sans carte graphique", aide: "Calculs simples, tableaux." }
];
const CODE_MAX = 150_000;
const SORTIE_MAX = 400_000;
const FICHIER_MAX = 200 * 1024 * 1024;
const TRAVAUX_MAX = 10;
const ETAT_MS = 20_000;

class ErreurColab extends Error {
  constructor(statut, message) {
    super(message);
    this.statut = statut;
  }
}

const sansCouleur = (texte) => String(texte).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

export function lireSolde(sortie) {
  const nombre = (motif) => {
    const trouve = motif.exec(sortie);
    return trouve ? Number(trouve[1]) : null;
  };
  const solde = nombre(/Current balance:\s*(-?[\d.]+)/);
  return solde === null ? null : { solde, parHeure: nombre(/Usage rate:\s*([\d.]+)/), machines: nombre(/Active assignments:\s*(\d+)/) };
}

/* « [agora] gpu-t4-s-xyz | Hardware: T4 | Shape: Standard | Variant: GPU » */
export function lireMachine(sortie) {
  const ligne = sansCouleur(sortie).split("\n").find((l) => l.startsWith(`[${SESSION}] `));
  return ligne ? { carte: /Hardware:\s*([^|]+)/.exec(ligne)?.[1].trim() ?? "inconnue" } : null;
}

function phraseErreurColab(sortie) {
  const t = sansCouleur(sortie);
  if (/visit this URL|EOF when reading/i.test(t)) return "Ton compte Google n'est pas connecté.";
  if (/too many active sessions|Allocation refused/i.test(t)) return "Google refuse pour l'instant : trop de machines ouvertes, ou limite du moment. Réessaie plus tard ou choisis une autre carte.";
  if (/Backend rejected accelerator/i.test(t)) return "Ton compte n'a pas droit à cette carte. Choisis-en une autre.";
  if (/accept the Colab Terms|Backend returned HTTP 50/i.test(t)) return "Google n'a pas de machine libre. Si c'est ta première fois, ouvre une fois colab.research.google.com et accepte les conditions.";
  if (/timed out/i.test(t)) return "Google n'a pas répondu à temps. Regarde l'état de la machine avant de recommencer.";
  if (/appears to be lost|Session '.*' not found/i.test(t)) return "La machine n'existe plus : Google l'a arrêtée.";
  return "L'outil Colab a renvoyé une erreur. Réessaie plus tard.";
}

function chercherCommande(env, dossierDefaut) {
  const voulue = String(env.AGORA_COLAB_CLI ?? "").trim();
  if (voulue) return existsSync(voulue) ? voulue : null;
  for (const dossier of [...String(env.PATH ?? "").split(":"), join(String(env.HOME ?? ""), ".local/bin"), dossierDefaut]) {
    if (dossier && existsSync(join(dossier, "colab"))) return join(dossier, "colab");
  }
  return null;
}

export function creerColab({ env = process.env, dossier, medias = null, demarrerProcessus = spawn, maintenant = Date.now, installationOptions = {}, windows = process.platform === "win32" }) {
  const ouverts = new Set();
  let connexion = null;
  let etatGarde = null;
  let location = null;
  let enCours = null;
  let numero = 0;
  const travaux = [];

  /* Google ne propose pas son outil pour Windows (décembre 2026). */
  const commande = () => (windows ? null : chercherCommande(env, join(dossier, "bin")));
  const environnement = () => ({
    PATH: env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: dossier,
    XDG_DATA_HOME: join(dossier, "data"),
    /* La connexion est rangée dans un fichier de ce dossier, ouvert à la
       personne seulement. */
    PYTHON_KEYRING_BACKEND: "keyrings.alt.file.PlaintextKeyring",
    LANG: "C.UTF-8",
    COLUMNS: "160",
    NO_COLOR: "1"
  });

  const installation = creerInstallation({ dossier, environnement, demarrerProcessus, ...installationOptions });

  function ouvrir(args) {
    const programme = commande();
    if (!programme) throw new ErreurColab(503, "L'outil Google Colab n'est pas encore installé.");
    mkdirSync(dossier, { recursive: true, mode: 0o700 });
    chmodSync(dossier, 0o700);
    const processus = demarrerProcessus(programme, args, { cwd: dossier, env: environnement(), stdio: ["pipe", "pipe", "pipe"] });
    ouverts.add(processus);
    processus.once("close", () => ouverts.delete(processus));
    return processus;
  }

  /* Lance une commande courte et rend tout ce qu'elle a affiché. */
  function lancer(args, { entree = "", delai = 60_000, surSortie = null, surProcessus = null } = {}) {
    return new Promise((resoudre, rejeter) => {
      const processus = ouvrir(args);
      surProcessus?.(processus);
      let sortie = "";
      const lire = (morceau) => {
        const texte = String(morceau);
        if (sortie.length < SORTIE_MAX) sortie += texte;
        surSortie?.(texte);
      };
      processus.stdout.setEncoding("utf8").on("data", lire);
      processus.stderr.setEncoding("utf8").on("data", lire);
      processus.stdin.on("error", () => {});
      const minuteur = delai ? setTimeout(() => {
        sortie += "\ntimed out";
        processus.kill("SIGKILL");
      }, delai) : null;
      processus.on("error", (erreur) => { clearTimeout(minuteur); rejeter(erreur); });
      processus.on("close", (code) => { clearTimeout(minuteur); resoudre({ code, sortie }); });
      processus.stdin.end(entree);
    });
  }

  async function lireEtat(force = false) {
    if (!commande()) return { installe: false, connecte: false, ...(windows ? { sansWindows: true } : {}) };
    if (!force && etatGarde && maintenant() - etatGarde.quand < ETAT_MS) return etatGarde.valeur;
    const usage = await lancer(["usage"], { delai: 30_000 });
    const compte = lireSolde(usage.sortie);
    let valeur = { installe: true, connecte: Boolean(compte), compte, machine: null };
    if (compte) {
      const depart = maintenant();
      const sessions = await lancer(["sessions"], { delai: 30_000 });
      valeur.machine = lireMachine(sessions.sortie);
      if (sessions.code !== 0) {
        /* Google n'a pas répondu : une machine peut être allumée. On ne dit
           jamais « aucune machine » sans l'avoir vérifié. */
        valeur.inconnu = true;
        valeur.souci = phraseErreurColab(sessions.sortie);
      } else if (!valeur.machine) {
        valeur.autres = compte.machines ?? 0;
        /* La machine n'existe plus : le travail resté ouvert est terminé. */
        if (enCours && enCours.debut < depart) {
          enCours.statut = "interrompu";
          enCours.processus?.kill("SIGKILL");
          enCours = null;
        }
      }
    } else if (!/visit this URL|EOF when reading/i.test(usage.sortie)) {
      valeur = { ...valeur, souci: "Google Colab ne répond pas pour l'instant." };
    }
    etatGarde = { quand: maintenant(), valeur };
    return valeur;
  }

  const exigerConnu = (etat) => {
    if (etat.inconnu) throw new ErreurColab(503, "Google ne répond pas : une machine est peut-être allumée. Réessaie dans un instant.");
  };

  const exigerMachine = async () => {
    const etat = await lireEtat();
    exigerConnu(etat);
    if (!etat.machine) throw new ErreurColab(409, "Aucune machine n'est louée. Loue-en une d'abord.");
  };

  async function lancerCode(code) {
    const source = typeof code === "string" ? code : "";
    if (!source.trim()) throw new ErreurColab(400, "Écris le code à lancer.");
    if (source.length > CODE_MAX) throw new ErreurColab(413, "Le code est trop long.");
    await exigerMachine();
    if (enCours) throw new ErreurColab(409, "Un travail tourne déjà sur la machine. Attends la fin ou interromps-le.");
    const travail = { id: `t${numero += 1}`, origine: "toi", code: source, sortie: "", statut: "en-cours", debut: maintenant(), fin: null, medias: [] };
    enCours = travail;
    travaux.unshift(travail);
    travaux.splice(TRAVAUX_MAX);
    const image = join(dossier, `image-${travail.id}.png`);
    travail.promesse = (async () => {
      try {
        const { code: retour } = await lancer(
          ["exec", "-s", SESSION, "--timeout", "0", "--output-image", image],
          { entree: source, delai: 0, surProcessus: (p) => { travail.processus = p; }, surSortie: (t) => { travail.sortie = (travail.sortie + sansCouleur(t)).slice(-SORTIE_MAX); } }
        );
        if (travail.statut === "en-cours") travail.statut = retour === 0 ? "fini" : "erreur";
        if (existsSync(image) && medias) {
          const media = await medias.enregistrerOctets("image.png", readFileSync(image), "colab");
          if (media) travail.medias.push(media);
        }
      } catch {
        travail.statut = "erreur";
        travail.sortie += "\nL'outil Colab s'est arrêté.";
      } finally {
        rmSync(image, { force: true });
        travail.fin = maintenant();
        if (enCours === travail) enCours = null;
        etatGarde = null;
      }
    })();
    return travail;
  }

  const montrer = ({ promesse, processus, ...travail }) => ({ ...travail, sortie: travail.sortie.slice(-60_000) });

  return {
    async etat({ force = false } = {}) {
      const etat = await lireEtat(force);
      return {
        ...etat,
        machines: MACHINES,
        ...installation.lire(),
        location: location ? { carte: location.carte } : null,
        connexionOuverte: Boolean(connexion),
        travaux: travaux.map(montrer)
      };
    },

    installer() {
      if (windows) throw new ErreurColab(409, "Google ne propose pas cet outil pour Windows.");
      if (!commande()) installation.demarrer();
    },

    /* L'outil affiche une adresse Google puis attend un code : on garde le
       processus ouvert le temps que la personne se connecte. */
    async connecter() {
      connexion?.processus.kill("SIGKILL");
      const processus = ouvrir(["usage"]);
      const c = { processus, sortie: "" };
      connexion = c;
      processus.stdin.on("error", () => {});
      const minuteur = setTimeout(() => processus.kill("SIGKILL"), 10 * 60_000);
      minuteur.unref?.();
      c.fin = new Promise((resoudre) => {
        const terminer = (code) => {
          clearTimeout(minuteur);
          if (connexion === c) connexion = null;
          resoudre(code);
        };
        processus.on("close", terminer);
        processus.on("error", () => terminer(1));
      });
      const adresse = await new Promise((resoudre) => {
        const delai = setTimeout(() => resoudre(null), 30_000);
        const lire = (morceau) => {
          c.sortie += String(morceau);
          const trouve = /https:\/\/accounts\.google\.com\/\S+(?=\s)/.exec(c.sortie);
          if (trouve) { clearTimeout(delai); resoudre(trouve[0]); }
        };
        processus.stderr.setEncoding("utf8").on("data", lire);
        processus.stdout.setEncoding("utf8").on("data", lire);
        c.fin.then(() => { clearTimeout(delai); resoudre(null); });
      });
      if (adresse) return { adresse };
      processus.kill("SIGKILL");
      etatGarde = null;
      if (lireSolde(c.sortie)) return { adresse: null, connecte: true };
      throw new ErreurColab(502, "L'outil Colab n'a pas donné l'adresse de connexion. Réessaie.");
    },

    async valider(code) {
      const propre = String(code ?? "").trim();
      if (!/^[\w/.\-]{10,400}$/.test(propre)) throw new ErreurColab(400, "Ce code ne ressemble pas à un code Google. Copie-le en entier.");
      if (!connexion) throw new ErreurColab(409, "La demande a expiré. Clique de nouveau sur « Connecter mon compte Google ».");
      const c = connexion;
      c.processus.stdin.end(`${propre}\n`);
      const retour = await c.fin;
      etatGarde = null;
      if (retour !== 0 || !lireSolde(c.sortie)) throw new ErreurColab(400, "Google a refusé ce code. Recommence la connexion.");
    },

    async deconnecter() {
      const etat = await lireEtat(true);
      exigerConnu(etat);
      if (etat.machine) throw new ErreurColab(409, "Arrête d'abord la machine, sinon elle continue de coûter.");
      await lancer(["logout"], { delai: 30_000 });
      etatGarde = null;
    },

    async louer(carte, confirme) {
      const machine = MACHINES.find((m) => m.id === carte);
      if (!machine) throw new ErreurColab(400, "Choisis une carte de la liste.");
      if (confirme !== true) throw new ErreurColab(400, "Confirme la location avant de continuer.");
      if (location) throw new ErreurColab(409, "Une location est déjà en cours.");
      location = { carte };
      try {
        const etat = await lireEtat(true);
        if (!etat.connecte) throw new ErreurColab(409, "Connecte d'abord ton compte Google.");
        exigerConnu(etat);
        if (etat.machine) throw new ErreurColab(409, "Une machine est déjà louée.");
        if (!(etat.compte.solde > 0)) {
          throw new ErreurColab(402, "Ton compte n'a pas d'unités Colab. Google demande un solde payé pour travailler depuis une autre page que la sienne.");
        }
        const r = await lancer(["new", "-s", SESSION, ...(carte === "CPU" ? [] : ["--gpu", carte])], { delai: 180_000 });
        etatGarde = null;
        if (r.code !== 0) throw new ErreurColab(502, phraseErreurColab(r.sortie));
      } finally {
        location = null;
      }
    },

    async arreter() {
      const r = await lancer(["stop", "-s", SESSION], { delai: 60_000 });
      const etat = await lireEtat(true);
      /* On ne dit « arrêtée » qu'après l'avoir vérifié chez Google. */
      if (etat.machine || etat.souci || !etat.connecte) {
        throw new ErreurColab(502, `La machine n'est peut-être pas arrêtée : ${phraseErreurColab(r.sortie)} Vérifie sur colab.research.google.com.`);
      }
    },

    /* Agora se ferme : aucun programme de Google ne reste derrière. La machine
       louée, elle, continue : seule la personne l'arrête. */
    fermer() {
      installation.fermer();
      for (const processus of ouverts) processus.kill("SIGKILL");
    },

    lancer: async (code) => montrer(await lancerCode(code)),

    async interrompre() {
      if (!enCours) throw new ErreurColab(409, "Aucun travail en cours.");
      const travail = enCours;
      const r = await lancer(["restart-kernel", "-s", SESSION], { delai: 60_000 });
      if (r.code !== 0) throw new ErreurColab(502, phraseErreurColab(r.sortie));
      travail.statut = "interrompu";
    },

    async adresse() {
      await exigerMachine();
      const r = await lancer(["url", "-s", SESSION], { delai: 30_000 });
      const lien = /https:\/\/colab\.research\.google\.com\/\S+/.exec(sansCouleur(r.sortie))?.[0];
      if (!lien) throw new ErreurColab(502, phraseErreurColab(r.sortie));
      return lien;
    },

    async recuperer(chemin) {
      const distant = String(chemin ?? "").trim();
      if (!distant || distant.length > 400 || distant.startsWith("-") || /[\0\n]/.test(distant)) throw new ErreurColab(400, "Écris le nom du fichier à récupérer.");
      await exigerMachine();
      const local = join(dossier, `recu-${numero += 1}${extname(distant).toLowerCase().replace(/[^.a-z0-9]/g, "")}`);
      try {
        const r = await lancer(["download", "-s", SESSION, distant, local], { delai: 600_000 });
        if (r.code !== 0 || !existsSync(local)) throw new ErreurColab(404, "Ce fichier n'existe pas sur la machine.");
        if (statSync(local).size > FICHIER_MAX) throw new ErreurColab(413, "Ce fichier dépasse 200 Mo. Prends-le dans Colab.");
        const media = await medias?.enregistrerOctets(basename(distant), readFileSync(local), "colab");
        if (!media) throw new ErreurColab(415, "Agora accepte les images, vidéos, sons, PDF, CSV, TXT et Excel. Prends les autres fichiers dans Colab.");
        return media;
      } finally {
        rmSync(local, { force: true });
      }
    }
  };
}
