/* Pièces jointes de la personne : images, PDF et documents envoyés depuis la page.

   Le fichier arrive brut (POST /api/pieces, nom dans l'en-tête x-nom), il est
   rangé dans un dossier privé avec un nom au hasard, puis relu par
   GET /api/pieces/<nom> (session Agora obligatoire, jamais en cache).
   Une demande cite ses pièces par leur nom : le chemin n'est jamais pris dans
   la requête, il est retrouvé dans le dossier. Claude et Codex lisent ensuite
   le fichier sur le disque. */
import { echanger } from "./disque.mjs";
import { envoyerFichier } from "./envoi.mjs";
import { randomBytes } from "node:crypto";
import { chmodSync, createReadStream, mkdirSync, statSync } from "node:fs";
import { readdir, stat, unlink, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";

export const PREFIXE_PIECES = "/api/pieces/";
export const TAILLE_PIECE_MAX = 30 * 1024 * 1024;
const PIECES_PAR_MESSAGE = 8;

/* Types acceptés. Le SVG et le HTML sont absents : ils peuvent contenir du script. */
const TYPES_PIECES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8",
  ".json": "text/plain; charset=utf-8",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime"
};

/* Affichés dans la page : le reste se télécharge. */
const EN_LIGNE = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".pdf", ".mp3", ".m4a", ".wav", ".mp4", ".mov"]);

/* Nom rangé : 16 caractères au hasard, un tiret, le nom nettoyé. */
const NOM_RANGE = /^[0-9a-f]{16}-[a-z0-9][a-z0-9._-]{0,80}\.[a-z0-9]{2,4}$/;

const MESSAGES_PIECES = {
  type: "Ce type de fichier n'est pas accepté (images, PDF, textes, Word, Excel, PowerPoint, son, vidéo).",
  taille: "Ce fichier dépasse 30 Mo.",
  vide: "Le fichier est vide.",
  introuvable: "Une pièce jointe n'existe plus. Rejoins-la.",
  trop: `Huit pièces jointes au maximum par message.`
};

export function nomNettoye(brut) {
  const texte = String(brut ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "");
  /* « .png » seul : extname le prend pour un fichier caché, on garde l'extension. */
  const extension = (extname(texte) || (/^\.[a-z0-9]{2,4}$/i.test(texte) ? texte : "")).toLowerCase();
  const base = texte.slice(0, texte.length - extension.length)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, 80) || "fichier";
  return `${base}${extension}`;
}

export function creerPieces({ dossier, maintenant = Date.now }) {
  const racine = resolve(dossier);

  function assurerDossier() {
    mkdirSync(racine, { recursive: true, mode: 0o700 });
    try { chmodSync(racine, 0o700); } catch { /* propriétaire différent : sans gravité */ }
  }

  function entree(nom) {
    if (typeof nom !== "string" || !NOM_RANGE.test(nom)) return null;
    const type = TYPES_PIECES[extname(nom).toLowerCase()];
    if (!type) return null;
    let infos;
    try { infos = statSync(join(racine, nom)); } catch { return null; }
    if (!infos.isFile()) return null;
    return {
      nom: nom.slice(17),
      fichier: nom,
      url: `${PREFIXE_PIECES}${nom}`,
      type: type.split(";")[0],
      taille: infos.size,
      chemin: join(racine, nom)
    };
  }

  /* Range un fichier reçu. Rend l'entrée ou { erreur }. */
  async function ranger(nomBrut, contenu) {
    const propre = nomNettoye(nomBrut);
    const extension = extname(propre).toLowerCase();
    if (!TYPES_PIECES[extension]) return { erreur: MESSAGES_PIECES.type, code: 415 };
    if (!contenu || contenu.length < 1) return { erreur: MESSAGES_PIECES.vide, code: 400 };
    if (contenu.length > TAILLE_PIECE_MAX) return { erreur: MESSAGES_PIECES.taille, code: 413 };
    assurerDossier();
    const nom = `${randomBytes(8).toString("hex")}-${propre}`;
    const destination = join(racine, nom);
    const temporaire = `${destination}.${process.pid}.tmp`;
    await writeFile(temporaire, contenu, { mode: 0o600 });
    echanger(temporaire, destination);
    return entree(nom);
  }

  /* Liste de noms venue d'une demande : null si l'une manque. */
  function depuisNoms(noms) {
    if (!Array.isArray(noms)) return { erreur: MESSAGES_PIECES.introuvable };
    if (noms.length > PIECES_PAR_MESSAGE) return { erreur: MESSAGES_PIECES.trop };
    const liste = [];
    for (const nom of noms) {
      const trouve = entree(nom);
      if (!trouve) return { erreur: MESSAGES_PIECES.introuvable };
      liste.push(trouve);
    }
    return { liste };
  }

  function servir(chemin, reponse, methode) {
    let nom;
    try { nom = decodeURIComponent(chemin.slice(PREFIXE_PIECES.length)); } catch { nom = ""; }
    const trouve = entree(nom);
    if (!trouve) {
      reponse.writeHead(404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      reponse.end(JSON.stringify({ erreur: "Fichier introuvable." }));
      return;
    }
    const extension = extname(nom).toLowerCase();
    reponse.writeHead(200, {
      "content-type": TYPES_PIECES[extension],
      "content-length": trouve.taille,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      /* Le lecteur PDF du navigateur ne marche pas en bac à sable : le PDF en est dispensé. */
      ...(extension === ".pdf" ? {} : { "content-security-policy": "sandbox" }),
      "content-disposition": `${EN_LIGNE.has(extension) ? "inline" : "attachment"}; filename="${trouve.nom.replace(/"/g, "")}"`
    });
    if (methode === "HEAD") { reponse.end(); return; }
    envoyerFichier(createReadStream(trouve.chemin), reponse);
  }

  return { racine, ranger, entree, depuisNoms, servir };
}

/* Texte ajouté à la demande pour que l'IA sache où lire les fichiers. */
export function noteDesPieces(liste) {
  if (!Array.isArray(liste) || !liste.length) return "";
  const lignes = liste.map((piece) => `- ${piece.nom} (${piece.type}) : ${piece.chemin}`);
  return `\n\n[Fichiers joints par la personne, à lire avant de répondre :\n${lignes.join("\n")}]`;
}

/* Les fichiers déjà joints plus tôt dans la discussion : ils restent lisibles
   aux messages suivants, les plus récents d'abord, tant qu'ils existent. */
export function piecesDejaJointes(messages, depuisNoms, nouvelles = []) {
  const vus = new Set(nouvelles.map((piece) => piece.chemin));
  const liste = [];
  for (const message of [...(messages ?? [])].reverse()) {
    if (message?.role !== "personne" || !Array.isArray(message.pieces)) continue;
    for (const { url } of message.pieces) {
      if (nouvelles.length + liste.length >= PIECES_PAR_MESSAGE) return liste;
      if (typeof url !== "string" || !url.startsWith(PREFIXE_PIECES)) continue;
      let nom;
      try { nom = decodeURIComponent(url.slice(PREFIXE_PIECES.length)); } catch { continue; }
      const piece = depuisNoms([nom]).liste?.[0];
      if (!piece || vus.has(piece.chemin)) continue;
      vus.add(piece.chemin);
      liste.push(piece);
    }
  }
  return liste;
}

export function noteDesPiecesDejaJointes(liste) {
  if (!liste.length) return "";
  const lignes = liste.map((piece) => `- ${piece.nom} (${piece.type}) : ${piece.chemin}`);
  return `\n\n[Fichiers joints plus tôt dans cette discussion, à relire si la demande en parle :\n${lignes.join("\n")}]`;
}

/* Une IA jointe directement par internet ne peut pas ouvrir les fichiers : elle
   reçoit leur nom, jamais leur chemin sur l'ordinateur. */
export function sansCheminsDesPieces(texte, liste) {
  if (!liste.length) return texte;
  let resultat = String(texte);
  for (const piece of liste) resultat = resultat.split(` : ${piece.chemin}`).join("").split(piece.chemin).join(piece.nom);
  return `${resultat}\n[Tu ne peux pas ouvrir ces fichiers. Si la demande en a besoin, dis-le et n'invente jamais leur contenu.]`;
}
