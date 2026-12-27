/* Aide des tests : une Agora complète dans un dossier temporaire, sans réseau. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lireConfiguration } from "../serveur/configuration.mjs";
import { creerCoffre } from "../serveur/coffre.mjs";
import { ecrirePrive } from "../serveur/disque.mjs";
import { hacherMotDePasse } from "../serveur/mot-de-passe.mjs";
import { creerServeur } from "../serveur/serveur.mjs";

export const MOT_DE_PASSE = "mot-de-passe-de-test";
let empreinte = null;
export const hashEssai = () => (empreinte ??= hacherMotDePasse(MOT_DE_PASSE));

/* Sans test (`t`), le dossier est effacé à la fin du programme. */
export function dossierEssai(t, nom = "essai") {
  const dossier = mkdtempSync(join(tmpdir(), `agora-${nom}-`));
  const effacer = () => rmSync(dossier, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  if (t) t.after(effacer);
  else process.once("exit", effacer);
  return dossier;
}

export async function coffreOuvert(dossier, motDePasse = MOT_DE_PASSE) {
  const coffre = creerCoffre(dossier);
  await coffre.ouvrir(motDePasse);
  return coffre;
}

/* `protegee` : avec un mot de passe, comme chez une vraie personne. */
export async function ouvrirAgora(t, { protegee = true, env: plus = {}, dossier = dossierEssai(t), ...options } = {}) {
  const env = {
    PATH: "/usr/bin:/bin", HOME: dossier, AGORA_CONFIG_DIR: dossier, ...plus
  };
  if (protegee) ecrirePrive(join(dossier, "mot-de-passe.hash"), hashEssai());
  const serveur = creerServeur({
    env, configuration: lireConfiguration(env), sansMotDePasse: !protegee,
    fetchImpl: async () => { throw new Error("pas de réseau"); }, ...options
  });
  await new Promise((pret) => serveur.listen(0, "127.0.0.1", pret));
  const fermer = () => new Promise((fin) => {
    serveur.closeAllConnections();
    serveur.close(fin);
  });
  t.after(fermer);
  const adresse = `http://127.0.0.1:${serveur.address().port}`;
  const session = {};
  const appeler = async (methode, chemin, corps, entetes = {}) => {
    const reponse = await fetch(`${adresse}${chemin}`, {
      method: methode, redirect: "manual",
      headers: { ...(corps === undefined ? {} : { "content-type": "application/json" }), ...session, ...entetes },
      ...(corps === undefined ? {} : { body: typeof corps === "string" ? corps : JSON.stringify(corps) })
    });
    const texte = await reponse.text();
    let lu = null;
    try { lu = JSON.parse(texte); } catch { /* une page, pas du JSON */ }
    return { code: reponse.status, corps: lu, texte, entetes: reponse.headers };
  };
  /* Entre comme la page : le cookie, et le second jeton dans un en-tête. */
  const entrer = async (motDePasse = MOT_DE_PASSE, garder = true) => {
    const r = await appeler("POST", "/api/connexion", { motDePasse });
    const jetons = r.code === 200 ? { cookie: r.entetes.getSetCookie()[0].split(";")[0], "x-agora-jeton": r.corps.jeton } : null;
    if (garder && jetons) Object.assign(session, jetons);
    return { ...r, jetons };
  };
  return { serveur, adresse, port: serveur.address().port, dossier, env, session, appeler, entrer, fermer };
}
