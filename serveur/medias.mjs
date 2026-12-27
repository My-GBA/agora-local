/* Les images, sons et vidéos fabriqués avec Agora : rangés dans un dossier privé,
   affichés sous la réponse et servis par « /api/media/<fichier> », derrière la
   session. Le nom contient une partie tirée au hasard. Une IA ne peut pas faire
   entrer ici un fichier de l'ordinateur en écrivant son chemin. */
import { envoyerFichier } from "./envoi.mjs";
import { randomBytes } from "node:crypto";
import { chmodSync, createReadStream, mkdirSync, realpathSync, statSync } from "node:fs";
import { readdir, readFile, realpath, stat, unlink, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const PREFIXE_URL = "/api/media/";
const TAILLE_MAX_MO_MAX = 2000;
const MEDIAS_PAR_MESSAGE_DEFAUT = 8;
const MEDIAS_PAR_MESSAGE_MAX = 50;
/* Types servis. Le SVG est volontairement absent : il peut contenir du script. */
const TYPES_MEDIA = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".m4v": "video/x-m4v",
  ".ogv": "video/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4"
};

/* Fichiers produits par une IA : jamais affichés dans la page,
   toujours servis en téléchargement. */
const TYPES_DOCUMENT = {
  ".csv": "text/csv",
  ".txt": "text/plain; charset=utf-8",
  ".pdf": "application/pdf",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
};
const typeDe = (extension) => TYPES_MEDIA[extension] ?? TYPES_DOCUMENT[extension];

const NOM_FICHIER = /^[a-z0-9][a-z0-9._-]{0,140}\.[a-z0-9]{2,4}$/i;

export const MESSAGES = {
  joint: "Ce média joint n'existe pas dans le dossier des médias d'Agora.",
  introuvable: "Média introuvable.",
  plage: "Plage de lecture invalide."
};

function estDedans(chemin, dossier) {
  const base = resolve(chemin);
  const cible = resolve(dossier);
  return base === cible || base.startsWith(`${cible}${sep}`);
}

/* Nom montré dans la page : sans l'origine, la date et la partie au hasard. */
export function nomLisible(fichier) {
  return String(fichier).replace(/^[a-z]+-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}-/, "");
}

const URL_MEDIA = /\/api\/media\/[a-z0-9][a-z0-9._-]{0,140}\.[a-z0-9]{2,4}/gi;

export function creerMedias({ dossier, env = process.env }) {
  /* Le vrai chemin, même derrière un raccourci : servir() compare avec lui. */
  mkdirSync(dossier, { recursive: true, mode: 0o700 });
  const racine = realpathSync.native(dossier);
  const tailleMaxMo = Math.min(
    TAILLE_MAX_MO_MAX,
    Math.max(1, Number(env.AGORA_MEDIA_MAX_MO ?? 200) || 200)
  );
  const tailleMax = Math.round(tailleMaxMo) * 1024 * 1024;
  const parMessage = Math.min(
    MEDIAS_PAR_MESSAGE_MAX,
    Math.max(1, Number(env.AGORA_MEDIA_MAX_PAR_MESSAGE ?? MEDIAS_PAR_MESSAGE_DEFAUT) || MEDIAS_PAR_MESSAGE_DEFAUT)
  );

  function assurerDossier() {
    mkdirSync(racine, { recursive: true, mode: 0o700 });
    try {
      chmodSync(racine, 0o700);
    } catch {
      /* le dossier existe peut-être déjà avec un autre propriétaire */
    }
  }

  /* Chemin relatif sûr dans le dossier des médias, ou null. */
  function relatifSur(fichier) {
    if (!NOM_FICHIER.test(fichier)) return null;
    const complet = resolve(racine, fichier);
    if (!estDedans(complet, racine) || complet === racine) return null;
    const relatif = relative(racine, complet);
    if (!relatif || relatif.startsWith("..") || isAbsolute(relatif)) return null;
    return relatif;
  }

  function entree(fichier) {
    const relatif = relatifSur(fichier);
    if (!relatif) return null;
    const type = typeDe(extname(relatif).toLowerCase());
    if (!type) return null;
    let infos;
    try {
      infos = statSync(join(racine, relatif));
    } catch {
      return null;
    }
    if (!infos.isFile()) return null;
    return {
      nom: nomLisible(relatif),
      url: `${PREFIXE_URL}${relatif}`,
      type,
      taille: infos.size,
      image: type.startsWith("image/"),
      video: type.startsWith("video/"),
      audio: type.startsWith("audio/"),
      document: Boolean(TYPES_DOCUMENT[extname(relatif).toLowerCase()])
    };
  }

  /* Les médias d'Agora cités par leur adresse dans une réponse. */
  function depuisTexte(texte) {
    return [...new Set(String(texte ?? "").match(URL_MEDIA))]
      .map((adresse) => entree(adresse.slice(PREFIXE_URL.length)))
      .filter(Boolean)
      .slice(0, parMessage);
  }

  /* Valide une référence envoyée par la page : adresse `/api/media/…` ou nom
     de fichier. Rend l'entrée et le chemin absolu, ou null. */
  function depuisReference(reference) {
    if (typeof reference !== "string") return null;
    let brut = reference.trim();
    if (brut.startsWith(PREFIXE_URL)) brut = brut.slice(PREFIXE_URL.length);
    const relatif = relatifSur(brut);
    if (!relatif) return null;
    const media = entree(relatif);
    if (!media) return null;
    return { ...media, chemin: join(racine, relatif) };
  }

  /* Sert un média. GET et HEAD seulement. Une plage « bytes » est acceptée :
     le lecteur vidéo peut alors avancer sans télécharger tout le fichier. */
  async function servir(cheminUrl, requete, reponse, methode) {
    const brut = String(cheminUrl).startsWith(PREFIXE_URL)
      ? String(cheminUrl).slice(PREFIXE_URL.length)
      : String(cheminUrl);
    let fichier;
    try {
      fichier = decodeURIComponent(brut);
    } catch {
      return repondreErreur(reponse, 404, MESSAGES.introuvable);
    }
    const relatif = relatifSur(fichier);
    if (!relatif) return repondreErreur(reponse, 404, MESSAGES.introuvable);

    let reel;
    let infos;
    try {
      reel = await realpath(join(racine, relatif));
      infos = await stat(reel);
    } catch {
      return repondreErreur(reponse, 404, MESSAGES.introuvable);
    }
    if (!estDedans(reel, racine) || !infos.isFile()) {
      return repondreErreur(reponse, 404, MESSAGES.introuvable);
    }

    const type = typeDe(extname(reel).toLowerCase()) ?? "application/octet-stream";
    const telecharger = new URL(requete.url ?? "/", "http://localhost").searchParams.get("telecharger") === "1"
      || Boolean(TYPES_DOCUMENT[extname(reel).toLowerCase()]);
    const entetes = {
      "content-type": type,
      "accept-ranges": "bytes",
      /* Rien dans la mémoire du navigateur : après la déconnexion, plus rien. */
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff"
    };
    if (telecharger) {
      entetes["content-disposition"] = `attachment; filename="${nomLisible(relatif)}"`;
      entetes["cache-control"] = "private, no-store";
    }

    const plage = lirePlage(requete.headers.range, infos.size);
    if (plage === false) {
      reponse.writeHead(416, { "content-range": `bytes */${infos.size}`, ...entetes });
      return reponse.end();
    }
    if (plage) {
      reponse.writeHead(206, {
        ...entetes,
        "content-range": `bytes ${plage.debut}-${plage.fin}/${infos.size}`,
        "content-length": plage.fin - plage.debut + 1
      });
      if (methode === "HEAD") return reponse.end();
      envoyerFichier(createReadStream(reel, { start: plage.debut, end: plage.fin }), reponse);
      return undefined;
    }

    reponse.writeHead(200, { ...entetes, "content-length": infos.size });
    if (methode === "HEAD") return reponse.end();
    envoyerFichier(createReadStream(reel), reponse);
    return undefined;
  }

  /* Range des octets produits par une IA sous un nom neuf et rend leur entrée. */
  async function enregistrerOctets(nom, octets, origine = "ia") {
    const extension = extname(String(nom ?? "")).toLowerCase();
    if (!typeDe(extension) || !Buffer.isBuffer(octets) || octets.length < 1 || octets.length > tailleMax) return null;
    const base = String(nom).slice(0, -extension.length).toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 40) || "fichier";
    const date = new Date().toISOString().slice(0, 10);
    const fichier = `${origine}-${date}-${randomBytes(4).toString("hex")}-${base}${extension}`;
    if (!relatifSur(fichier)) return null;
    assurerDossier();
    await writeFile(join(racine, fichier), octets, { mode: 0o600, flag: "wx" });
    return entree(fichier);
  }

  /* Les octets d'un média déjà validé par depuisReference(). */
  const lire = (media) => readFile(media.chemin);

  return { tailleMax, parMessage, enregistrerOctets, depuisTexte, depuisReference, lire, servir };
}

/* « bytes=debut-fin », « bytes=debut- » ou « bytes=-fin ». null : pas d'en-tête.
   false : plage invalide (416). */
export function lirePlage(entete, taille) {
  if (entete === undefined || entete === null || String(entete).trim() === "") return null;
  const correspondance = /^bytes=(\d*)-(\d*)$/.exec(String(entete).trim());
  if (!correspondance) return false;
  const [, debutTexte, finTexte] = correspondance;
  if (!debutTexte && !finTexte) return false;
  let debut;
  let fin;
  if (!debutTexte) {
    const longueur = Number(finTexte);
    if (!Number.isSafeInteger(longueur) || longueur < 1) return false;
    debut = Math.max(0, taille - longueur);
    fin = taille - 1;
  } else {
    debut = Number(debutTexte);
    fin = finTexte === "" ? taille - 1 : Number(finTexte);
    if (!Number.isSafeInteger(debut) || !Number.isSafeInteger(fin)) return false;
    if (debut > fin || debut >= taille) return false;
    fin = Math.min(fin, taille - 1);
  }
  if (debut < 0 || fin < debut || taille === 0) return false;
  return { debut, fin };
}

function repondreErreur(reponse, code, message) {
  const contenu = JSON.stringify({ erreur: message });
  reponse.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(contenu),
    "cache-control": "no-store"
  });
  reponse.end(contenu);
}
