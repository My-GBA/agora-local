/* Le coffre : les clés des IA et les accès aux services, chiffrés par le mot de
   passe d'Agora. Le mot de passe n'est jamais écrit et la clé du coffre reste
   en mémoire jusqu'à l'arrêt. Copier le fichier ne suffit donc pas à le lire. */
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { ecrirePrive } from "./disque.mjs";
import { ErreurMcp } from "./mcp.mjs";

const refus = (statut, message) => new ErreurMcp(message, { statut });
const scryptAsync = promisify(scrypt);
const deriver = (motDePasse, sel) => scryptAsync(motDePasse.normalize("NFC"), sel, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 });
export const COFFRE_FERME = "Ton coffre est fermé. Ouvre « Mes connexions » et écris ton mot de passe Agora.";

/* Node ouvre son débogueur au signal SIGUSR1 : un autre programme du même
   utilisateur pourrait alors lire la mémoire. Ce signal ne fait plus rien. */
process.on("SIGUSR1", () => {});

function chiffrer(cle, contenu) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", cle, iv);
  const corps = Buffer.concat([c.update(contenu), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), corps]);
}

function dechiffrer(cle, brut) {
  const d = createDecipheriv("aes-256-gcm", cle, brut.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(brut.subarray(12, 28));
  return Buffer.concat([d.update(brut.subarray(28)), d.final()]);
}

/* « agora.coffre » contient la clé des données, elle-même chiffrée par le mot
   de passe, puis les données, rangées par section (« cles », « connexions »). */
export function creerCoffre(dossier) {
  const fichier = join(dossier, "agora.coffre");
  let cle = null;
  let emballage = null;
  let sections = {};
  /* Une ouverture à la fois : deux clés ne doivent jamais se croiser. */
  let file = Promise.resolve();

  const illisible = (faire) => {
    try {
      return faire();
    } catch {
      throw refus(500, "Ton coffre est abîmé. Rien n'a été effacé.");
    }
  };
  const emballer = async (motDePasse, neuve) => {
    const sel = randomBytes(16);
    return { sel: sel.toString("hex"), cle: chiffrer(await deriver(motDePasse, sel), neuve).toString("hex") };
  };
  const poser = (avecCle, paquet, donnees) => ecrirePrive(fichier, JSON.stringify({
    version: 1, ...paquet, donnees: chiffrer(avecCle, JSON.stringify(donnees)).toString("base64")
  }));

  /* Rend faux si le coffre a été fermé avec un autre mot de passe. */
  async function ouvrirSeul(motDePasse, ancien) {
    if (cle) return true;
    if (!existsSync(fichier)) {
      const neuve = randomBytes(32);
      emballage = await emballer(motDePasse, neuve);
      cle = neuve;
      sections = {};
      return true;
    }
    const garde = illisible(() => JSON.parse(readFileSync(fichier, "utf8")));
    const derivee = await deriver(ancien || motDePasse, illisible(() => Buffer.from(garde.sel, "hex")));
    let trouvee;
    try {
      trouvee = dechiffrer(derivee, Buffer.from(garde.cle, "hex"));
    } catch {
      return false;
    }
    const lues = illisible(() => JSON.parse(dechiffrer(trouvee, Buffer.from(garde.donnees, "base64"))));
    let paquet = { sel: garde.sel, cle: garde.cle };
    if (ancien) {
      paquet = await emballer(motDePasse, trouvee);
      poser(trouvee, paquet, lues);
    }
    emballage = paquet;
    sections = lues;
    cle = trouvee;
    return true;
  }

  return {
    ferme: () => !cle,
    /* Les accès des services connectés, pour les masquer s'ils ressortent. */
    secrets: () => Object.values(sections.connexions ?? {})
      .flatMap((f) => [f?.cle, f?.client?.secret, f?.jetons?.acces, f?.jetons?.renouvellement])
      .filter((secret) => typeof secret === "string" && secret.length >= 4),
    lire(section) {
      if (!cle) throw refus(423, COFFRE_FERME);
      return structuredClone(sections[section] ?? {});
    },
    ecrire(section, donnees) {
      if (!cle) throw refus(423, COFFRE_FERME);
      const nouvelles = { ...sections, [section]: structuredClone(donnees) };
      poser(cle, emballage, nouvelles);
      sections = nouvelles;
    },
    /* « recommencer » : ancien mot de passe oublié ou coffre abîmé. L'ancien
       coffre est mis de côté, jamais effacé, et seulement s'il ne s'ouvre pas. */
    ouvrir(motDePasse, { ancien = "", recommencer = false } = {}) {
      const faite = file.then(async () => {
        if (recommencer && !(await ouvrirSeul(motDePasse, "").catch(() => false))) {
          renameSync(fichier, `${fichier}.ancien-${Date.now()}`);
        }
        return ouvrirSeul(motDePasse, ancien);
      });
      file = faite.catch(() => {});
      return faite;
    }
  };
}
