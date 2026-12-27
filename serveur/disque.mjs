/* Écrire et lire les fichiers privés d'Agora sans jamais les perdre. */
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/* Sur Windows, l'antivirus peut tenir le fichier un instant : on réessaie. */
export function echanger(neuf, fichier) {
  for (let essai = 0; ; essai += 1) {
    try {
      return renameSync(neuf, fichier);
    } catch (erreur) {
      if (process.platform !== "win32" || essai >= 20 || !["EPERM", "EACCES", "EBUSY"].includes(erreur.code)) throw erreur;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

/* Le fichier est écrit à côté, posé sur le disque, puis échangé d'un coup : une
   coupure de courant laisse l'ancien ou le nouveau, jamais un fichier vide. */
export function ecrirePrive(fichier, contenu) {
  const dossier = dirname(fichier);
  mkdirSync(dossier, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dossier, 0o700);
  } catch { /* le dossier appartient peut-être à un autre utilisateur */ }
  const temporaire = `${fichier}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(temporaire, contenu, { mode: 0o600, flush: true });
    echanger(temporaire, fichier);
  } catch (erreur) {
    rmSync(temporaire, { force: true });
    throw erreur;
  }
}

/* Une liste de fiches : chaque élément doit être un objet. */
export const listeDeFiches = (valeur) => Array.isArray(valeur) && valeur.every((v) => v && typeof v === "object" && !Array.isArray(v));

/* Lit un fichier JSON. Absent : le défaut. Abîmé : il est mis de côté, jamais
   effacé, et Agora repart du défaut au lieu de rester bloquée. */
export function lireJsonPrive(fichier, defaut, valide = (valeur) => valeur && typeof valeur === "object") {
  let texte;
  try {
    texte = readFileSync(fichier, "utf8");
  } catch (erreur) {
    if (erreur.code === "ENOENT") return defaut;
    throw erreur;
  }
  try {
    const valeur = JSON.parse(texte);
    if (valide(valeur)) return valeur;
  } catch { /* abîmé */ }
  const cote = `${fichier}.abime-${Date.now()}`;
  renameSync(fichier, cote);
  console.error(`Agora : un fichier abîmé a été mis de côté (${cote}).`);
  return defaut;
}
