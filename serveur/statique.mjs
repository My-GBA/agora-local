/* Les fichiers de la page. */
import { readFile, realpath } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { MESSAGES, repondreErreur } from "./http.mjs";

/* Sur toutes les réponses : aucun autre site ne peut lire, charger ou encadrer Agora. */
export const ENTETES_COMMUNS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
  "x-frame-options": "SAMEORIGIN"
};

/* La page ne peut parler qu'à Agora et ne lance que ses propres programmes. Les
   styles en ligne restent permis : le terminal (xterm) en crée. */
const reglesPage = (hote) => [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self'", "connect-src 'self'",
  "img-src 'self' blob: data:", "media-src 'self' blob:", `frame-src http://${hote}/apercu`,
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"
].join("; ");

/* L'aperçu d'un programme écrit par une IA : une boîte fermée, sans accès à
   Agora. Les chargements sont coupés, mais un navigateur laisse encore des
   sorties (WebRTC, préchargement) : le programme peut envoyer ce qu'il contient. */
const REGLES_APERCU = [
  "sandbox allow-scripts allow-forms", "default-src 'none'", "script-src 'unsafe-inline' 'unsafe-eval' data: blob:", "style-src 'unsafe-inline' data:",
  "img-src data: blob:", "media-src data: blob:", "font-src data:", "worker-src blob:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'"
].join("; ");

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

/* Retrouve un fichier de la maquette sans sortir du dossier. */
function cheminFichier(cheminUrl, racine) {
  let relatif;
  try {
    relatif = decodeURIComponent(cheminUrl);
  } catch {
    return null;
  }
  if (relatif === "/" || relatif === "") relatif = "/index.html";
  if (relatif.split("/").some((partie) => partie.startsWith("."))) return null;
  const base = resolve(racine) + sep;
  const complet = resolve(racine, "." + relatif);
  if (!complet.startsWith(base)) return null;
  return complet;
}

export async function servirFichier(cheminUrl, reponse, racine, methode, hote) {
  const chemin = cheminFichier(cheminUrl, racine);
  if (!chemin) return repondreErreur(reponse, 404, MESSAGES.introuvable);

  /* realpath suit les liens symboliques : un lien qui sort de la maquette est refusé. */
  let cheminReel;
  let racineReelle;
  try {
    [cheminReel, racineReelle] = await Promise.all([realpath(chemin), realpath(racine)]);
  } catch {
    return repondreErreur(reponse, 404, MESSAGES.introuvable);
  }
  if (!cheminReel.startsWith(racineReelle + sep)) {
    return repondreErreur(reponse, 404, MESSAGES.introuvable);
  }

  let contenu;
  try {
    contenu = await readFile(cheminReel);
  } catch {
    return repondreErreur(reponse, 404, MESSAGES.introuvable);
  }

  const type = TYPES[extname(cheminReel).toLowerCase()] ?? "application/octet-stream";
  reponse.writeHead(200, {
    "content-type": type,
    ...(type.startsWith("text/html") ? { "content-security-policy": cheminUrl === "/apercu.html" ? REGLES_APERCU : reglesPage(hote), "x-dns-prefetch-control": "off" } : {}),
    "content-length": contenu.length,
    "cache-control": "no-store"
  });
  reponse.end(methode === "HEAD" ? undefined : contenu);
}
