/* Page Réglages : les appareils connectés et la version. Rien de secret. */
import { readFileSync } from "node:fs";

/* Décrit un navigateur à partir de son User-Agent, sans garder l'en-tête
   complet. Une valeur inconnue donne « Navigateur inconnu ». */
export function decrireNavigateur(entete) {
  const ua = typeof entete === "string" ? entete.trim() : "";
  if (!ua) return null;

  const navigateurs = [
    [/Edg(?:e|A|iOS)?\//, "Edge"],
    [/OPR\/|Opera[ /]/, "Opera"],
    [/SamsungBrowser\//, "Samsung Internet"],
    [/CriOS\//, "Chrome"],
    [/FxiOS\//, "Firefox"],
    [/Firefox\//, "Firefox"],
    [/Chrome\//, "Chrome"],
    [/Safari\//, "Safari"]
  ];
  const systemes = [
    [/Windows Phone/, "Windows Phone"],
    [/Windows NT|Windows/, "Windows"],
    [/Android/, "Android"],
    [/iPhone|iPad|iPod/, "iOS"],
    [/CrOS/, "ChromeOS"],
    [/Mac OS X|Macintosh/, "macOS"],
    [/Linux/, "Linux"]
  ];

  const navigateur = navigateurs.find(([motif]) => motif.test(ua))?.[1] ?? null;
  const systeme = systemes.find(([motif]) => motif.test(ua))?.[1] ?? null;
  if (navigateur && systeme) return `${navigateur} sur ${systeme}`;
  return navigateur ?? systeme ?? "Navigateur inconnu";
}

/* La version écrite dans package.json. */
function lireVersion() {
  try {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version ?? null;
  } catch {
    return null;
  }
}

export function creerReglages({ demarrage, version = null }) {
  const affichee = version ?? lireVersion();
  return {
    etat: ({ appareils }) => ({
      securite: { motDePasse: true, appareils },
      agora: { version: affichee, demarrage: new Date(demarrage).toISOString() }
    })
  };
}
