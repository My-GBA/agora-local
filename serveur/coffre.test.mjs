/* Le coffre : les clés et les accès, chiffrés par le mot de passe. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { coffreOuvert, dossierEssai, MOT_DE_PASSE, ouvrirAgora } from "../essai/agora-essai.mjs";
import { creerCoffre } from "./coffre.mjs";
import { hacherMotDePasse } from "./mot-de-passe.mjs";
import { ecrirePrive } from "./disque.mjs";

const CLE = "sk-essai-1234567890";

test("fermé, il ne donne rien ; ouvert, il garde tout, chiffré", async (t) => {
  const dossier = dossierEssai(t);
  const coffre = creerCoffre(dossier);
  assert.throws(() => coffre.lire("cles"), /fermé/);
  assert.throws(() => coffre.ecrire("cles", {}), /fermé/);
  assert.equal(await coffre.ouvrir("mot un"), true);
  coffre.ecrire("cles", { deepseek: CLE });
  coffre.ecrire("connexions", { canva: 1 });
  const fichier = join(dossier, "agora.coffre");
  assert.doesNotMatch(readFileSync(fichier, "utf8"), /deepseek|sk-essai|canva/);
  if (process.platform !== "win32") assert.equal(statSync(fichier).mode & 0o777, 0o600);
  const apres = creerCoffre(dossier);
  assert.equal(await apres.ouvrir("mot deux"), false);
  assert.equal(apres.ferme(), true);
  assert.equal(await apres.ouvrir("mot un"), true);
  assert.deepEqual([apres.lire("cles"), apres.lire("connexions")], [{ deepseek: CLE }, { canva: 1 }]);
});

test("mot de passe changé : l'ancien sert une fois, puis ne marche plus", async (t) => {
  const dossier = dossierEssai(t);
  (await coffreOuvert(dossier, "ancien")).ecrire("cles", { a: 1 });
  const coffre = creerCoffre(dossier);
  assert.equal(await coffre.ouvrir("nouveau"), false);
  assert.equal(await coffre.ouvrir("nouveau", { ancien: "faux" }), false);
  assert.equal(await coffre.ouvrir("nouveau", { ancien: "ancien" }), true);
  const apres = creerCoffre(dossier);
  assert.equal(await apres.ouvrir("ancien"), false);
  assert.equal(await apres.ouvrir("nouveau"), true);
  assert.deepEqual(apres.lire("cles"), { a: 1 });
});

test("abîmé ou oublié : mis de côté, jamais effacé ; bon, « recommencer » n'y touche pas", async (t) => {
  const dossier = dossierEssai(t);
  const fichier = join(dossier, "agora.coffre");
  (await coffreOuvert(dossier, "bon")).ecrire("cles", { a: 1 });
  const intact = creerCoffre(dossier);
  assert.equal(await intact.ouvrir("bon", { recommencer: true }), true);
  assert.deepEqual(intact.lire("cles"), { a: 1 });
  writeFileSync(fichier, readFileSync(fichier, "utf8").slice(0, 40));
  const abime = creerCoffre(dossier);
  await assert.rejects(abime.ouvrir("bon"), /abîmé/);
  assert.equal(await abime.ouvrir("bon", { recommencer: true }), true);
  assert.deepEqual(abime.lire("cles"), {});
  assert.equal(readdirSync(dossier).filter((nom) => nom.includes(".ancien-")).length, 1);
});

test("un fichier modifié d'un seul caractère est refusé", async (t) => {
  const dossier = dossierEssai(t);
  const fichier = join(dossier, "agora.coffre");
  (await coffreOuvert(dossier, "bon")).ecrire("cles", { a: 1 });
  const garde = JSON.parse(readFileSync(fichier, "utf8"));
  garde.donnees = (garde.donnees[0] === "A" ? "B" : "A") + garde.donnees.slice(1);
  writeFileSync(fichier, JSON.stringify(garde));
  await assert.rejects(creerCoffre(dossier).ouvrir("bon"), /abîmé/);
});

test("Agora entière : entrer ouvre le coffre et branche les clés ; un mot de passe changé demande l'ancien", async (t) => {
  const dossier = dossierEssai(t);
  const fetchImpl = async () => new Response("{}");
  const une = await ouvrirAgora(t, { dossier, fetchImpl });
  await une.entrer();
  assert.equal((await une.appeler("POST", "/api/cles/enregistrer", { id: "openrouter", cle: CLE })).code, 200);
  assert.doesNotMatch((await une.appeler("GET", "/api/cles")).texte, new RegExp(CLE));
  await une.fermer();

  const deux = await ouvrirAgora(t, { dossier, fetchImpl });
  assert.equal(deux.env.OPENROUTER_API_KEY, undefined);
  await deux.entrer();
  assert.equal(deux.env.OPENROUTER_API_KEY, CLE);
  await deux.fermer();

  const trois = await ouvrirAgora(t, { dossier, fetchImpl });
  await trois.fermer();
  ecrirePrive(join(dossier, "mot-de-passe.hash"), hacherMotDePasse("tout nouveau"));
  const quatre = await ouvrirAgora(t, { dossier, fetchImpl, protegee: false, sansMotDePasse: false });
  assert.equal((await quatre.entrer(MOT_DE_PASSE)).code, 401);
  assert.equal((await quatre.entrer("tout nouveau")).code, 200);
  assert.deepEqual((await quatre.appeler("GET", "/api/cles")).corps, { ferme: true, services: [] });
  assert.equal((await quatre.appeler("POST", "/api/cles/enregistrer", { id: "openrouter", cle: CLE })).code, 423);
  const ouvrir = (corps) => quatre.appeler("POST", "/api/connexions/ouvrir", corps);
  assert.equal((await ouvrir({ motDePasse: "faux" })).code, 403);
  assert.deepEqual((await ouvrir({ motDePasse: "tout nouveau" })).corps, { ok: false, ancien: true });
  assert.equal((await ouvrir({ motDePasse: "tout nouveau", ancien: "faux" })).code, 403);
  assert.deepEqual((await ouvrir({ motDePasse: "tout nouveau", ancien: MOT_DE_PASSE })).corps, { ok: true, ancien: false });
  assert.equal(quatre.env.OPENROUTER_API_KEY, CLE);
});
