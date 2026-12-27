/* Les réglages d'Agora. lancer.mjs les prépare ; tout vit dans un seul dossier. */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DELAI_MAX } from "./ia/processus.mjs";
import { analyserHash } from "./mot-de-passe.mjs";

/* Agora n'écoute que cet ordinateur. Ce n'est pas un réglage. */
export const HOTE = "127.0.0.1";
const PORT = 8790;

function lireEntier(env, nom, defaut, min, max) {
  const brut = String(env[nom] ?? "").trim();
  if (!brut) return defaut;
  const nombre = Number(brut);
  if (!Number.isInteger(nombre) || nombre < min || nombre > max) {
    throw new Error(`${nom} doit être un entier entre ${min} et ${max}.`);
  }
  return nombre;
}

const FICHIER_MOT_DE_PASSE = "mot-de-passe.hash";

function lireHash(fichier) {
  if (!existsSync(fichier)) return null;
  const hash = readFileSync(fichier, "utf8").trim();
  if (!analyserHash(hash)) throw new Error("Le fichier du mot de passe est abîmé.");
  return hash;
}

export function lireConfiguration(env = process.env) {
  /* Aucun dossier par défaut : un essai ne doit jamais écrire chez la personne. */
  if (!env.AGORA_CONFIG_DIR) throw new Error("Lance Agora avec lancer.mjs.");
  const donnees = resolve(env.AGORA_CONFIG_DIR);

  const hash = lireHash(join(donnees, FICHIER_MOT_DE_PASSE));

  /* La clé Qwen part à cette adresse : jamais en clair. */
  const baseQwen = String(env.AGORA_QWEN_BASE ?? "").trim();
  if (baseQwen && !(URL.canParse(baseQwen) && new URL(baseQwen).protocol === "https:")) {
    throw new Error("AGORA_QWEN_BASE doit être une adresse https.");
  }

  const delai = lireEntier(env, "AGORA_DELAI_SECONDES", DELAI_MAX / 1000, 1, 24 * 3600) * 1000;
  return {
    hash,
    donnees,
    port: lireEntier(env, "AGORA_PORT", PORT, 1, 65_535),
    delai,
    /* Délai propre à chaque IA quand plusieurs travaillent ensemble. */
    delaiIA: lireEntier(env, "AGORA_DELAI_IA_SECONDES", delai / 1000, 1, 24 * 3600) * 1000,
    historiqueMax: lireEntier(env, "AGORA_HISTORIQUE_MAX", 60_000, 100, 1_000_000),
    fichierConsigne: join(donnees, "consigne.md")
  };
}
