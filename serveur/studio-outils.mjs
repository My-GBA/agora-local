/* Petits outils partagés par le Studio : lancement de processus et génération de clé SSH. Node 22,
   aucune dépendance. */
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { enCours } from "./ia/processus.mjs";
import { preparer } from "./systeme.mjs";

export function arrondir2(valeur) {
  return Math.round(valeur * 100) / 100;
}

/* Une variable d'environnement mal écrite ne doit jamais faire tomber Agora :
   on revient à la valeur par défaut et on note un avertissement. */
export function lireEntier(env, nom, defaut, journal = console) {
  const brut = env[nom];
  if (brut === undefined || brut === null || String(brut).trim() === "") return defaut;
  const nombre = Number(String(brut).trim());
  if (!Number.isInteger(nombre) || nombre < 1) {
    journal?.error?.(`Studio : ${nom} est mal écrit (« ${String(brut).trim()} »), la valeur par défaut ${defaut} est utilisée.`);
    return defaut;
  }
  return nombre;
}

/* Ce que ssh reçoit : le strict nécessaire, jamais les clés des IA. */
const ENV_UTILE = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "TMPDIR", "SystemRoot", "USERPROFILE", "TEMP", "ProgramData"];

function environnementUtile(env = process.env) {
  return Object.fromEntries(ENV_UTILE.filter((nom) => env[nom]).map((nom) => [nom, env[nom]]));
}

const ABSENT = (commande) => `Le programme ${commande} manque sur cet ordinateur. Installe OpenSSH, puis relance Agora.`;

/* Lance un processus sans shell, avec délai maximum. */
export function lancerProcessus(commande, args, { stdin = null, delaiMs = 60_000 }) {
  return new Promise((resoudre) => {
    const env = environnementUtile();
    let enfant;
    try {
      enfant = spawn(...preparer(commande, args, env), { shell: false, stdio: ["pipe", "pipe", "pipe"], env });
    } catch {
      return resoudre({ code: -1, sortie: "", erreur: ABSENT(commande) });
    }
    const arreter = () => enfant.kill("SIGKILL");
    enCours.add(arreter);
    enfant.once("close", () => enCours.delete(arreter));
    let sortie = "";
    let erreur = "";
    let fini = false;
    const minuteur = setTimeout(() => {
      if (!fini) {
        fini = true;
        enfant.kill("SIGKILL");
        resoudre({ code: -1, sortie, erreur: erreur || "Délai dépassé." });
      }
    }, delaiMs);
    enfant.stdout.setEncoding("utf8").on("data", (d) => { sortie += d; });
    enfant.stderr.setEncoding("utf8").on("data", (d) => { erreur += d; });
    enfant.on("error", () => {
      if (!fini) { fini = true; clearTimeout(minuteur); resoudre({ code: -1, sortie, erreur: erreur || ABSENT(commande) }); }
    });
    enfant.on("close", (code) => {
      if (!fini) { fini = true; clearTimeout(minuteur); resoudre({ code, sortie, erreur }); }
    });
    enfant.stdin.on("error", () => {});
    enfant.stdin.end(stdin ?? "");
  });
}

export async function genererCleSsh(chemin) {
  const publique = `${chemin}.pub`;
  if (existsSync(chemin) && existsSync(publique)) {
    return { privee: chemin, publique: readFileSync(publique, "utf8").trim() };
  }
  mkdirSync(dirname(chemin), { recursive: true, mode: 0o700 });
  const resultat = await lancerProcessus(
    "ssh-keygen", ["-t", "ed25519", "-f", chemin, "-N", "", "-C", "agora-studio", "-q"], { delaiMs: 30_000 }
  );
  if (resultat.code !== 0) throw new Error(`Impossible de créer la clé SSH : ${resultat.erreur}`);
  chmodSync(chemin, 0o600);
  return { privee: chemin, publique: readFileSync(publique, "utf8").trim() };
}
