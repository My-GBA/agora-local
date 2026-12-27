/* Le lanceur, en vrai : un dossier neuf, un port libre, une fermeture propre. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dossierEssai, hashEssai } from "./essai/agora-essai.mjs";

const WINDOWS = process.platform === "win32";
const LANCEUR = fileURLToPath(new URL("./lancer.mjs", import.meta.url));

function lancer(t, donnees, plus = {}) {
  const enfant = spawn(process.execPath, [LANCEUR], {
    env: { ...(WINDOWS ? { PATH: "", SystemRoot: process.env.SystemRoot } : { PATH: "/usr/bin:/bin" }), HOME: donnees, AGORA_DONNEES: donnees, AGORA_SANS_PAGE: "1", ...plus },
    stdio: ["ignore", "pipe", "pipe"]
  });
  t.after(() => enfant.kill("SIGKILL"));
  let sortie = "";
  const suivre = (morceau) => { sortie += morceau; };
  enfant.stdout.setEncoding("utf8").on("data", suivre);
  enfant.stderr.setEncoding("utf8").on("data", suivre);
  const fin = new Promise((resoudre) => enfant.on("close", (code) => resoudre({ code, sortie })));
  const ouverte = new Promise((resoudre, rejeter) => {
    enfant.stdout.on("data", () => {
      const adresse = /Agora est ouverte : (\S+)/.exec(sortie)?.[1];
      if (adresse) resoudre(adresse);
    });
    fin.then(() => rejeter(new Error(sortie)));
  });
  ouverte.catch(() => {});
  return { enfant, fin, ouverte };
}

test("sans mot de passe et sans Terminal : refus clair, rien ne s'ouvre", async (t) => {
  const donnees = dossierEssai(t);
  const { code, sortie } = await lancer(t, donnees).fin;
  assert.equal(code, 1);
  assert.match(sortie, /pour choisir ton mot de passe/);
  assert.equal(existsSync(join(donnees, "ouverte.json")), false);
});

test("ouverture, deuxième lancement, fermeture", async (t) => {
  const donnees = dossierEssai(t);
  writeFileSync(join(donnees, "mot-de-passe.hash"), hashEssai());
  const agora = lancer(t, donnees, { OPENAI_API_KEY: "cle-d-un-autre-programme" });
  const adresse = await agora.ouverte;

  assert.match(adresse, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await fetch(`${adresse}/api/etat`)).status, 401);
  if (process.platform !== "win32") assert.equal(statSync(donnees).mode & 0o077, 0);
  assert.ok(readdirSync(join(donnees, "skills")).length > 0);

  const deuxieme = await lancer(t, donnees).fin;
  assert.equal(deuxieme.code, 0);
  assert.ok(deuxieme.sortie.includes(`Agora est déjà ouverte : ${adresse}`));

  agora.enfant.kill("SIGTERM");
  /* Sur Windows, cet arrêt est toujours brutal : le serveur doit partir quand même. */
  const { code } = await agora.fin;
  if (!WINDOWS) {
    assert.equal(code, 0);
    assert.equal(existsSync(join(donnees, "ouverte.json")), false);
  }
  for (let i = 0; i < 40 && await fetch(adresse).then(() => true, () => false); i += 1) await new Promise((r) => setTimeout(r, 100));
  await assert.rejects(fetch(adresse));
});

test("lanceur tué de force : le serveur ne reste pas seul", async (t) => {
  const donnees = dossierEssai(t);
  writeFileSync(join(donnees, "mot-de-passe.hash"), hashEssai());
  const agora = lancer(t, donnees);
  const adresse = await agora.ouverte;
  agora.enfant.kill("SIGKILL");
  for (let i = 0; i < 40 && await fetch(adresse).then(() => true, () => false); i += 1) await new Promise((r) => setTimeout(r, 100));
  await assert.rejects(fetch(adresse));
});

test("un faux Agora à la même adresse ne reçoit jamais la personne", async (t) => {
  const donnees = dossierEssai(t);
  writeFileSync(join(donnees, "mot-de-passe.hash"), hashEssai());
  const faux = createServer((_, reponse) => reponse.end(JSON.stringify({ preuve: "0".repeat(64) })));
  await new Promise((pret) => faux.listen(0, "127.0.0.1", pret));
  t.after(() => faux.close());
  const piege = `http://127.0.0.1:${faux.address().port}`;
  writeFileSync(join(donnees, "ouverte.json"), JSON.stringify({ adresse: piege, secret: "a".repeat(64) }));
  assert.notEqual(await lancer(t, donnees).ouverte, piege);
});

test("les réglages avancés passent, une adresse de clé ne passe pas", async (t) => {
  const donnees = dossierEssai(t);
  writeFileSync(join(donnees, "mot-de-passe.hash"), hashEssai());
  const { code, sortie } = await lancer(t, donnees, { AGORA_DELAI_SECONDES: "abc" }).fin;
  assert.equal(code, 1);
  assert.match(sortie, /AGORA_DELAI_SECONDES doit être un entier/);
  const agora = lancer(t, donnees, { AGORA_QWEN_BASE: "http://pirate.example" });
  await agora.ouverte;
  agora.enfant.kill("SIGTERM");
  const fin = await agora.fin;
  if (!WINDOWS) assert.equal(fin.code, 0);
});
