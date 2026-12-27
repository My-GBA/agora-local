/* L'empreinte du mot de passe, au format scrypt:<sel hex>:<empreinte hex>.
   Le mot de passe lui-même n'est jamais écrit. */
import { randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
/* Lent exprès : 64 Mo de mémoire par essai. */
const COUT = { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 27 };
const LONGUEUR_SEL = 16;
const LONGUEUR_HASH = 64;
const HEX_SEL = LONGUEUR_SEL * 2;
const HEX_HASH = LONGUEUR_HASH * 2;

export function hacherMotDePasse(motDePasse) {
  if (typeof motDePasse !== "string" || !motDePasse) {
    throw new Error("Le mot de passe est vide.");
  }
  const sel = randomBytes(LONGUEUR_SEL);
  const hash = scryptSync(motDePasse.normalize("NFC"), sel, LONGUEUR_HASH, COUT);
  return `scrypt:${sel.toString("hex")}:${hash.toString("hex")}`;
}

/* Lit un hash sans jamais lever d'erreur : null si le format ou les longueurs
   ne sont pas exactement ceux produits par hacherMotDePasse. */
export function analyserHash(hash) {
  if (typeof hash !== "string") return null;
  const parties = hash.trim().split(":");
  if (parties.length !== 3 || parties[0] !== "scrypt") return null;
  const selHex = parties[1];
  const hashHex = parties[2];
  const hexPair = (valeur) => /^[0-9a-f]+$/i.test(valeur) && valeur.length % 2 === 0;
  if (!hexPair(selHex) || !hexPair(hashHex)) return null;
  if (selHex.length !== HEX_SEL || hashHex.length !== HEX_HASH) return null;
  return { sel: Buffer.from(selHex, "hex"), hash: Buffer.from(hashHex, "hex") };
}

export async function verifierMotDePasse(motDePasse, hash) {
  const analyse = analyserHash(hash);
  if (!analyse || typeof motDePasse !== "string") return false;
  let calcule;
  try {
    calcule = await scryptAsync(motDePasse.normalize("NFC"), analyse.sel, analyse.hash.length, COUT);
  } catch {
    return false;
  }
  return calcule.length === analyse.hash.length && timingSafeEqual(calcule, analyse.hash);
}

/* Demande un mot de passe au terminal sans l'afficher. */
export function lireMasque(question) {
  return new Promise((resoudre, rejeter) => {
    const entree = process.stdin;
    process.stderr.write(question);
    entree.setEncoding("utf8");
    entree.setRawMode(true);
    entree.resume();

    let valeur = "";
    const terminer = (erreur, resultat) => {
      entree.off("data", surDonnees);
      entree.setRawMode(false);
      entree.pause();
      if (erreur) rejeter(erreur);
      else resoudre(resultat);
    };
    const surDonnees = (morceau) => {
      for (const caractere of morceau) {
        if (caractere === "\r" || caractere === "\n") {
          process.stderr.write("\n");
          terminer(null, valeur);
          return;
        }
        if (caractere === "\u0003" || caractere === "\u0004") {
          process.stderr.write("\n");
          terminer(new Error("Saisie annulée."));
          return;
        }
        if (caractere === "\u007f" || caractere === "\b") {
          valeur = valeur.slice(0, -1);
          continue;
        }
        if (caractere >= " ") valeur += caractere;
      }
    };
    entree.on("data", surDonnees);
  });
}
