import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { dossierEssai, coffreOuvert, ouvrirAgora } from "../essai/agora-essai.mjs";
import { creerCles } from "./cles.mjs";
import { creerCoffre } from "./coffre.mjs";
import { masquerSecrets } from "./masquage.mjs";

const CLE = "sk-essai-1234567890";
const nouveau = () => coffreOuvert(dossierEssai(null, "cles"));
const ouvertes = (options) => {
  const cles = creerCles(options);
  cles.charger();
  return cles;
};
const repond = (statut, corps, vus = []) => async (url, options) => {
  vus.push({ url: String(url), options });
  return new Response(typeof corps === "string" ? corps : JSON.stringify(corps), { status: statut });
};

test("clé acceptée : active tout de suite, privée, gardée au redémarrage", async () => {
  const coffre = await nouveau();
  const env = { DEEPSEEK_API_KEY: "ancienne-cle-du-lanceur" };
  const vus = [];
  const cles = creerCles({ coffre, env, fetchImpl: repond(200, { is_available: false }, vus) });
  const r = await cles.agir("enregistrer", { id: "deepseek", cle: ` ${CLE}\n` });
  assert.match(r.note, /plus de crédit/);
  assert.equal(env.DEEPSEEK_API_KEY, CLE);
  assert.equal(vus[0].options.headers.authorization, `Bearer ${CLE}`);
  assert.doesNotMatch(JSON.stringify([r, cles.etat()]), new RegExp(CLE));
  const apres = { DEEPSEEK_API_KEY: "ancienne-cle-du-lanceur" };
  ouvertes({ coffre, env: apres });
  assert.equal(apres.DEEPSEEK_API_KEY, CLE);
});

test("clé refusée ou service en panne : rien ne change", async () => {
  const env = { GEMINI_API_KEY: "cle-qui-marche-deja" };
  const essais = [
    [repond(401, {}), /refuse cette clé/], [repond(400, "API key not valid"), /refuse cette clé/],
    [repond(500, {}), /pas pu vérifier/], [async () => { throw new Error("coupé"); }, /ne répond pas/]
  ];
  for (const [fetchImpl, message] of essais) {
    const cles = creerCles({ coffre: await nouveau(), env, fetchImpl });
    await assert.rejects(cles.agir("enregistrer", { id: "gemini", cle: CLE }), message);
  }
  assert.equal(env.GEMINI_API_KEY, "cle-qui-marche-deja");
  const cles = creerCles({ coffre: await nouveau(), env, fetchImpl: () => assert.fail("rien ne doit partir") });
  for (const cle of ["", "court", "deux mots dans la cle", "clé-avec-accent-é", 12]) await assert.rejects(cles.agir("enregistrer", { id: "gemini", cle }));
  await assert.rejects(cles.agir("enregistrer", { id: "__proto__", cle: CLE }), /n'existe pas/);
});

test("enlever coupe aussi la clé du lanceur, même après un redémarrage", async () => {
  const coffre = await nouveau();
  const env = { OPENROUTER_API_KEY: CLE };
  await creerCles({ coffre, env }).agir("enlever", { id: "openrouter" });
  assert.equal(env.OPENROUTER_API_KEY, undefined);
  const apres = { OPENROUTER_API_KEY: CLE };
  assert.equal(ouvertes({ coffre, env: apres }).etat().find((s) => s.id === "openrouter").branchee, false);
  assert.equal(apres.OPENROUTER_API_KEY, undefined);
});

test("enlever pendant une vérification lente : la clé ne revient pas, l'ancienne reste masquée", async () => {
  const env = { OPENROUTER_API_KEY: "ancienne-cle-1234567" };
  let finir;
  const cles = creerCles({ coffre: await nouveau(), env, fetchImpl: () => new Promise((fin) => { finir = () => fin(new Response("{}")); }) });
  const lente = cles.agir("enregistrer", { id: "openrouter", cle: CLE });
  await cles.agir("enlever", { id: "openrouter" });
  finir();
  await assert.rejects(lente, /changée ailleurs/);
  assert.equal(env.OPENROUTER_API_KEY, undefined);
  assert.equal(masquerSecrets("voici ancienne-cle-1234567", env), "voici [masqué]");
});

test("Qwen : la clé ne part que chez Alibaba Cloud", async () => {
  const vus = [];
  const env = {};
  const cles = creerCles({ coffre: await nouveau(), env, fetchImpl: repond(200, {}, vus) });
  for (const adresse of ["", "http://a.maas.aliyuncs.com", "https://maas.aliyuncs.com.mechant.example", "https://mechant.example/.maas.aliyuncs.com", "https://x@a.maas.aliyuncs.com", "https://a.maas.aliyuncs.com:99"]) {
    await assert.rejects(cles.agir("enregistrer", { id: "qwen", cle: CLE, adresse }), /adresse de ton espace/);
  }
  assert.equal(vus.length, 0);
  await cles.agir("enregistrer", { id: "qwen", cle: CLE, adresse: "https://a.eu.maas.aliyuncs.com/nimporte" });
  assert.equal(vus[0].url, "https://a.eu.maas.aliyuncs.com/compatible-mode/v1/models");
  assert.equal(env.AGORA_QWEN_BASE, "https://a.eu.maas.aliyuncs.com/compatible-mode/v1");
});

test("Gemini : une clé payante n'est jamais affichée à 0 $", async () => {
  const env = { AGORA_GEMINI_GRATUIT: "1" };
  const cles = creerCles({ coffre: await nouveau(), env, fetchImpl: repond(200, {}) });
  await cles.agir("enregistrer", { id: "gemini", cle: CLE });
  assert.equal(env.AGORA_GEMINI_GRATUIT, "");
  await cles.agir("enregistrer", { id: "gemini", cle: CLE, gratuite: true });
  assert.equal(env.AGORA_GEMINI_GRATUIT, "1");
});

test("coffre fermé : rien n'est enregistré, la clé du lanceur reste", async () => {
  const env = { DEEPSEEK_API_KEY: CLE };
  const cles = creerCles({ coffre: creerCoffre(tmpdir()), env, fetchImpl: repond(200, {}) });
  await assert.rejects(cles.agir("enlever", { id: "deepseek" }), /fermé/);
  assert.equal(env.DEEPSEEK_API_KEY, CLE);
});

test("adresses /api/cles : page d'Agora seulement, et l'IA apparaît dans l'état", async (t) => {
  const agora = await ouvrirAgora(t, { fetchImpl: repond(200, {}) });
  await agora.entrer();
  const poser = (origin) => agora.appeler("POST", "/api/cles/enregistrer", { id: "openrouter", cle: CLE }, { origin });
  const pret = async () => (await agora.appeler("GET", "/api/etat")).corps.modeles.openrouter;
  assert.equal((await poser("https://mechant.example")).code, 403);
  assert.equal(await pret(), false);
  assert.equal((await poser(agora.adresse)).code, 200);
  assert.equal(await pret(), true);
  const { texte } = await agora.appeler("GET", "/api/cles");
  assert.match(texte, /"branchee":true/);
  assert.doesNotMatch(texte, new RegExp(CLE));
});
