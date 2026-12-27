/* Terminal d'Agora : un vrai terminal de l'ordinateur, dans la page.
   - un seul à la fois, ouvert jusqu'à ce que la personne le ferme ;
   - l'environnement est reconstruit : aucune clé d'Agora n'y passe ;
   - le mot de passe d'Agora est obligatoire, et les IA n'y ont pas accès.

   Le transport n'a besoin d'aucune bibliothèque : le serveur envoie
   l'affichage par « événements serveur » (text/event-stream) et la page
   envoie les frappes par de petites requêtes POST. */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { outilWindows, WINDOWS } from "./systeme.mjs";

const ICI = fileURLToPath(new URL(".", import.meta.url));
const PONT = join(ICI, WINDOWS ? "terminal-pont.ps1" : "terminal-pont.py");
const POWERSHELL = outilWindows("WindowsPowerShell", "v1.0", "powershell.exe");
/* Ce que la page revoit si elle se reconnecte (changement d'onglet, téléphone). */
const MEMOIRE_AFFICHAGE = 200 * 1024;
const VERIFICATION_SESSION_MS = 30 * 1000;
const BATTEMENT_MS = 25 * 1000;
export const ENTREE_MAX = 64 * 1024;

export const MESSAGES = {
  absent: "Le terminal n'est pas ouvert.",
  ferme: "Terminal fermé.",
  session: "Terminal fermé : la session Agora est terminée.",
  fini: "Le terminal s'est arrêté.",
  python: "Le terminal a besoin de Python 3. Installe-le depuis python.org, puis relance Agora.",
  demarrage: "Le terminal n'a pas pu démarrer.",
  windows: "Windows a bloqué le terminal. Il faut Windows 10 (version 1809) ou plus récent, et un antivirus qui laisse PowerShell démarrer."
};

/* Windows ne marche pas sans ces variables. Aucune n'est une clé. */
const VARIABLES_WINDOWS = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "OS", "TEMP", "TMP", "PSMODULEPATH",
  "USERPROFILE", "USERNAME", "USERDOMAIN", "COMPUTERNAME", "HOMEDRIVE", "HOMEPATH", "PUBLIC", "ALLUSERSPROFILE",
  "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432",
  "COMMONPROGRAMFILES", "COMMONPROGRAMFILES(X86)", "COMMONPROGRAMW6432", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"
]);

/* Environnement propre, construit de zéro : rien ne vient d'Agora. */
export function environnementTerminal(env = process.env) {
  if (WINDOWS) {
    return { ...Object.fromEntries(Object.entries(process.env).filter(([nom]) => VARIABLES_WINDOWS.has(nom.toUpperCase()))), AGORA_TERMINAL: "1" };
  }
  const maison = homedir();
  let utilisateur = "";
  try {
    utilisateur = userInfo().username;
  } catch {
    /* le terminal marche aussi sans nom */
  }
  return {
    HOME: maison,
    USER: utilisateur,
    LOGNAME: utilisateur,
    /* Le Bash du Mac est trop vieux pour coller sans lancer : zsh sait le faire. */
    SHELL: process.platform === "darwin" ? "/bin/zsh" : "/bin/bash",
    PATH: [
      join(maison, ".local", "bin"),
      join(maison, "bin"),
      "/opt/homebrew/bin",
      "/usr/local/sbin",
      "/usr/local/bin",
      "/usr/sbin",
      "/usr/bin",
      "/sbin",
      "/bin"
    ].join(":"),
    LANG: env.LANG && /^[\w.@-]+$/.test(env.LANG) ? env.LANG : process.platform === "darwin" ? "fr_FR.UTF-8" : "C.UTF-8",
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    AGORA_TERMINAL: "1"
  };
}

/* Sur un Mac neuf, /usr/bin/python3 n'est pas Python : il ouvre une fenêtre
   d'installation. On ne le lance que si les outils d'Apple sont là. */
function trouverPython({ env = process.env, plateforme = process.platform, existe = existsSync, outilsApple = () => spawnSync("/usr/bin/xcode-select", ["-p"], { stdio: "ignore" }).status === 0 } = {}) {
  for (const dossier of [...String(env.PATH ?? "").split(":"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]) {
    const chemin = join(dossier || "/usr/bin", "python3");
    if (!existe(chemin) || (plateforme === "darwin" && chemin === "/usr/bin/python3" && !outilsApple())) continue;
    return chemin;
  }
  return null;
}

function bornes(valeur, min, max, defaut) {
  const nombre = Math.round(Number(valeur));
  if (!Number.isFinite(nombre)) return defaut;
  return Math.max(min, Math.min(max, nombre));
}

function trame(genre, contenu) {
  const tete = Buffer.alloc(5);
  tete.write(genre, 0, "latin1");
  tete.writeUInt32BE(contenu.length, 1);
  return Buffer.concat([tete, contenu]);
}

export function creerTerminal({
  env = process.env,
  python = null,
  pont = PONT,
  verificationSession = VERIFICATION_SESSION_MS,
  battement = BATTEMENT_MS
} = {}) {
  /* Le seul terminal possible. */
  let courant = null;

  function envoyerPage(session, evenement, donnees) {
    const page = session.page;
    if (!page || page.destroyed || page.writableEnded) return true;
    return page.write(`${evenement ? `event: ${evenement}\n` : ""}data: ${JSON.stringify(donnees)}\n\n`);
  }

  function fermer(raison = MESSAGES.ferme, session = courant) {
    if (!session || session.fini) return false;
    session.fini = true;
    session.raison = raison;
    clearInterval(session.minuterieSession);
    clearInterval(session.minuterieBattement);
    try {
      session.enfant.stdin.end();
    } catch {
      /* déjà fermé */
    }
    try {
      session.enfant.kill("SIGTERM");
    } catch {
      /* déjà parti */
    }
    const tueur = setTimeout(() => {
      try {
        session.enfant.kill("SIGKILL");
      } catch {
        /* déjà parti */
      }
    }, 3000);
    tueur.unref?.();
    session.enfant.stdout?.resume();
    envoyerPage(session, "fin", { raison });
    if (session.page && !session.page.writableEnded) session.page.end();
    session.page = null;
    if (courant === session) courant = null;
    return true;
  }

  /* Ouvre le terminal, ou garde celui qui tourne déjà (un seul à la fois). */
  function ouvrir({ colonnes = 100, lignes = 30 } = {}) {
    if (courant && !courant.fini) {
      taille(colonnes, lignes);
      return { ok: true, nouveau: false };
    }
    const c = bornes(colonnes, 10, 500, 100);
    const l = bornes(lignes, 4, 200, 30);
    const programme = python ?? (WINDOWS ? POWERSHELL : trouverPython({ env }));
    if (!programme) return { ok: false, erreur: MESSAGES.python };
    let enfant;
    try {
      enfant = spawn(programme, [...(WINDOWS ? ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"] : ["-I"]), pont, String(c), String(l)], {
        env: environnementTerminal(env),
        cwd: homedir(),
        stdio: ["pipe", "pipe", "ignore"]
      });
    } catch {
      return { ok: false, erreur: MESSAGES.demarrage };
    }
    const session = {
      enfant,
      fini: false,
      raison: null,
      page: null,
      memoire: [],
      tailleMemoire: 0
    };
    courant = session;

    enfant.on("error", () => fermer(MESSAGES.demarrage, session));
    enfant.stdin.on("error", () => {
      /* le pont est parti : la fermeture suit */
    });
    enfant.stdout.on("data", (morceau) => {
      session.memoire.push(morceau);
      session.tailleMemoire += morceau.length;
      while (session.tailleMemoire > MEMOIRE_AFFICHAGE && session.memoire.length > 1) {
        session.tailleMemoire -= session.memoire.shift().length;
      }
      /* Une page qui ne suit plus fait attendre le terminal, au lieu de remplir
         la mémoire. */
      if (envoyerPage(session, null, { d: morceau.toString("base64") })) return;
      enfant.stdout.pause();
      const { page } = session;
      if (session.enPause === page) return;
      session.enPause = page;
      const reprendre = () => {
        page.off("drain", reprendre);
        page.off("close", reprendre);
        if (session.enPause !== page) return;
        session.enPause = null;
        enfant.stdout.resume();
      };
      page.once("drain", reprendre);
      page.once("close", reprendre);
    });
    enfant.on("close", () => fermer(WINDOWS && !session.memoire.length ? MESSAGES.windows : MESSAGES.fini, session));

    return { ok: true, nouveau: true };
  }

  function ecrire(texte) {
    if (!courant || courant.fini) return { ok: false, erreur: MESSAGES.absent };
    const donnees = Buffer.from(String(texte ?? ""), "utf8");
    if (donnees.length === 0) return { ok: true };
    if (donnees.length > ENTREE_MAX) return { ok: false, erreur: "Texte trop long pour le terminal." };
    courant.enfant.stdin.write(trame("d", donnees));
    return { ok: true };
  }

  function taille(colonnes, lignes) {
    if (!courant || courant.fini) return { ok: false, erreur: MESSAGES.absent };
    const contenu = Buffer.alloc(4);
    contenu.writeUInt16BE(bornes(colonnes, 10, 500, 100), 0);
    contenu.writeUInt16BE(bornes(lignes, 4, 200, 30), 2);
    courant.enfant.stdin.write(trame("r", contenu));
    return { ok: true };
  }

  /* Flux d'affichage vers la page. Une seule page à la fois : une nouvelle
     page remplace l'ancienne (par exemple après un rechargement). */
  function flux(requete, reponse, sessionValide = () => true) {
    const session = courant;
    reponse.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
      connection: "keep-alive"
    });
    if (!session || session.fini) {
      reponse.write(`event: fin\ndata: ${JSON.stringify({ raison: MESSAGES.absent })}\n\n`);
      return reponse.end();
    }
    if (session.page && session.page !== reponse && !session.page.writableEnded) {
      session.page.write(`event: remplace\ndata: {}\n\n`);
      session.page.end();
    }
    session.page = reponse;
    session.enfant.stdout.resume();
    reponse.write(": ok\n\n");
    if (session.memoire.length) {
      /* « rejeu » : la page efface puis réaffiche, sans doublon après une reconnexion. */
      envoyerPage(session, "rejeu", { d: Buffer.concat(session.memoire).toString("base64") });
    }

    clearInterval(session.minuterieBattement);
    session.minuterieBattement = setInterval(() => {
      if (session.page === reponse && !reponse.writableEnded) reponse.write(": battement\n\n");
    }, battement);
    session.minuterieBattement.unref?.();

    clearInterval(session.minuterieSession);
    session.minuterieSession = setInterval(() => {
      if (!sessionValide()) fermer(MESSAGES.session, session);
    }, verificationSession);
    session.minuterieSession.unref?.();

    reponse.on("close", () => {
      if (session.page !== reponse) return;
      session.page = null;
      session.enfant.stdout.resume();
      clearInterval(session.minuterieBattement);
      clearInterval(session.minuterieSession);
    });
  }

  function etat() {
    if (!courant || courant.fini) return { ouvert: false };
    return { ouvert: true };
  }

  return { ouvrir, ecrire, taille, fermer: (raison) => fermer(raison ?? MESSAGES.ferme), flux, etat };
}
