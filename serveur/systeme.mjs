/* Ce qui change d'un système à l'autre : trouver un programme, le lancer,
   l'arrêter avec ses enfants, ouvrir une page. */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, win32 } from "node:path";

export const WINDOWS = process.platform === "win32";

/* Un programme de Windows, par son adresse complète : jamais celui qu'un autre
   aurait posé dans le dossier courant. */
export const outilWindows = (...morceaux) => win32.join(process.env.SystemRoot || "C:\\Windows", "System32", ...morceaux);

const lire = (env, nom) => env[nom] ?? env[Object.keys(env).find((cle) => cle.toUpperCase() === nom)] ?? "";

function dossiersWindows(env) {
  const maison = lire(env, "USERPROFILE");
  const donnees = lire(env, "APPDATA");
  return [...lire(env, "PATH").split(";"), maison && join(maison, ".local", "bin"), donnees && join(donnees, "npm")]
    .map((dossier) => dossier.trim().replace(/^"|"$/g, ""))
    .filter((dossier) => dossier && isAbsolute(dossier));
}

/* npm pose un petit fichier .cmd à la place du programme. Le lancer passerait par
   l'interprète de Windows, qui comprend certains signes de travers : on y lit
   seulement où est le vrai programme. */
export function lireRaccourciNpm(texte, dossier) {
  const relatif = /"%(?:~dp0|dp0%)\\?([^"%]+\.(?:js|mjs|cjs|exe))"\s+%\*/i.exec(texte)?.[1];
  if (!relatif) return null;
  const cible = join(dossier, ...relatif.split("\\").filter(Boolean));
  return /\.exe$/i.test(cible) ? { commande: cible, avant: [] } : { commande: process.execPath, avant: [cible] };
}

/* Rend la commande et les arguments à donner à spawn. Hors de Windows, rien ne
   change. Introuvable : la même erreur que sur les autres systèmes. */
export function preparer(commande, args = [], env = process.env, windows = WINDOWS) {
  if (!windows || isAbsolute(commande)) return [commande, args];
  for (const dossier of dossiersWindows(env)) {
    const programme = join(dossier, `${commande}.exe`);
    if (existsSync(programme)) return [programme, args];
    const raccourci = join(dossier, `${commande}.cmd`);
    if (!existsSync(raccourci)) continue;
    const vrai = lireRaccourciNpm(readFileSync(raccourci, "utf8"), dirname(raccourci));
    if (vrai && existsSync(vrai.avant[0] ?? vrai.commande)) return [vrai.commande, [...vrai.avant, ...args]];
  }
  throw Object.assign(new Error(`${commande} est introuvable`), { code: "ENOENT" });
}

/* Arrête un programme et tout ce qu'il a lancé. Ailleurs que sur Windows, il
   doit avoir été lancé avec `detached`, pour avoir son propre groupe. */
export function arreterArbre(enfant) {
  if (!enfant?.pid) return;
  try {
    if (WINDOWS) {
      if (enfant.exitCode === null) spawnSync(outilWindows("taskkill.exe"), ["/PID", String(enfant.pid), "/T", "/F"], { stdio: "ignore", timeout: 5000 });
    } else process.kill(-enfant.pid, "SIGKILL");
  } catch { /* déjà parti, ou sans groupe */ }
  try {
    enfant.kill("SIGKILL");
  } catch { /* déjà parti */ }
}

export function ouvrirAdresse(adresse) {
  const [commande, args] = WINDOWS ? [outilWindows("rundll32.exe"), ["url.dll,FileProtocolHandler", adresse]]
    : [process.platform === "darwin" ? "/usr/bin/open" : "xdg-open", [adresse]];
  spawn(commande, args, { stdio: "ignore", detached: !WINDOWS }).on("error", () => {}).unref();
}
