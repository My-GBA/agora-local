/* « Mes skills » : les modes d'emploi de la personne. Un skill est un dossier
   avec un fichier SKILL.md, rangé avec ses autres données. Rien n'est lu
   ailleurs sur l'ordinateur. On s'en sert en commençant un message par /nom. */
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ecrirePrive } from "./disque.mjs";

/* Windows refuse quelques noms de dossier (con, nul…). */
const NOM_VALIDE = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)$)[a-z0-9][a-z0-9-]{0,59}$/;
const SKILL_TEXTE_MAX = 12_000;
const SKILLS_MAX = 200;

class ErreurSkill extends Error {
  constructor(statut, message) {
    super(message);
    this.statut = statut;
  }
}

export const nomSkill = (titre) => String(titre ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");

const ligne = (valeur, max) => String(valeur ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function analyser(nom, brut) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(brut);
  const champ = (cle) => ligne(new RegExp(`^${cle}:[ \\t]*(.*)$`, "m").exec(m?.[1] ?? "")?.[1], 300);
  return { nom, titre: champ("titre") || champ("name") || nom, description: champ("description"), texte: (m ? m[2] : brut).trim().slice(0, SKILL_TEXTE_MAX) };
}

export function creerSkills(dossier = null) {
  function lire(nom) {
    if (!dossier || !NOM_VALIDE.test(String(nom ?? ""))) return null;
    try {
      return analyser(nom, readFileSync(join(dossier, nom, "SKILL.md"), "utf8"));
    } catch {
      return null;
    }
  }

  function liste() {
    let noms = [];
    try {
      noms = dossier ? readdirSync(dossier) : [];
    } catch { /* pas encore de skill */ }
    return noms.sort().map(lire).filter(Boolean);
  }

  function enregistrer({ nom = "", titre, description, texte } = {}) {
    if (!dossier) throw new ErreurSkill(500, "Cette Agora n'a pas d'endroit pour garder les skills.");
    const propre = { titre: ligne(titre, 80), description: ligne(description, 300), texte: typeof texte === "string" ? texte.trim() : "" };
    if (!propre.titre || !propre.texte) throw new ErreurSkill(400, "Donne un nom et un mode d'emploi.");
    if (propre.texte.length > SKILL_TEXTE_MAX) throw new ErreurSkill(413, "Ce mode d'emploi est trop long (12 000 signes au maximum).");
    const cible = nom || nomSkill(propre.titre);
    if (!NOM_VALIDE.test(cible)) throw new ErreurSkill(400, "Choisis un autre nom, avec des lettres ou des chiffres.");
    const existe = lire(cible);
    if (nom && !existe) throw new ErreurSkill(404, "Ce skill n'existe plus.");
    if (!nom && existe) throw new ErreurSkill(409, "Un skill porte déjà ce nom.");
    if (!nom && liste().length >= SKILLS_MAX) throw new ErreurSkill(400, "Tu as déjà 200 skills. Efface-en un d'abord.");
    ecrirePrive(join(dossier, cible, "SKILL.md"), `---\nname: ${cible}\ntitre: ${propre.titre}\ndescription: ${propre.description}\n---\n${propre.texte}\n`);
    return lire(cible);
  }

  function effacer({ nom } = {}) {
    if (!lire(nom)) throw new ErreurSkill(404, "Ce skill n'existe plus.");
    rmSync(join(dossier, nom), { recursive: true });
  }

  /* « /resumer-un-texte … » : le skill demandé, sinon rien. */
  const demande = (message) => lire(/^\s*\/([a-z0-9-]+)(?=\s|$)/.exec(String(message ?? ""))?.[1]);

  return { liste, lire, enregistrer, effacer, demande };
}

export const noteSkill = (skill) => (skill
  ? `\n\n[La personne demande ce mode d'emploi. Suis-le.]\n<skill nom="${skill.nom}">\n${skill.texte}\n</skill>`
  : "");
