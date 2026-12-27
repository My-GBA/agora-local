import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { dossierEssai } from "../essai/agora-essai.mjs";
import { phraseErreurGemini } from "./gemini.mjs";
import { aidePaiement } from "./paiement.mjs";
import { creerServeur } from "./serveur.mjs";
import { lireConfiguration } from "./configuration.mjs";

test("manque de crédit reconnu, sans confondre avec un simple nombre", () => {
  for (const texte of [
    "API Error: 402 Insufficient Balance", '{"error":{"code":402,"message":"x"}}', "Your account or API key has insufficient credits. Add more credits",
    "Arrearage", "Access denied, please make sure your account is in good standing.", "insufficient_quota"
  ]) assert.deepEqual(aidePaiement("deepseek", texte), { type: "credit", ia: "deepseek" }, texte);
  for (const texte of ['{"usage":{"output_tokens":402}}', "duration_ms: 1402", "API Error: 429 rate limit", "API Error: 500", ""]) assert.equal(aidePaiement("deepseek", texte), null, texte);
  assert.equal(aidePaiement("claude", "You've hit your limit · resets 7pm").type, "limite");
  assert.equal(aidePaiement("claude", "Claude AI usage limit reached|1766").type, "limite");
  assert.equal(aidePaiement("codex", "You've hit your usage limit.").type, "limite");
  for (const texte of ["Codex : Quota exceeded. Check your plan and billing details", "You've hit your monthly spend limit", "You're out of extra usage"]) assert.equal(aidePaiement("codex", texte)?.type, "limite", texte);
  /* Alibaba : trop de demandes à la minute, le compte a encore du crédit. */
  assert.equal(aidePaiement("qwen", 'API Error: 429 {"code":"insufficient_quota","message":"You exceeded your current quota"}'), null);
  assert.equal(aidePaiement("qwen", "The free tier of the model has been exhausted.").type, "credit");
  assert.equal(aidePaiement("openrouter", "API Error: 403 Key limit exceeded").type, "limite");
  assert.equal(aidePaiement("claude", "panne"), null);
  assert.match(phraseErreurGemini(402, {}), /plus de crédit/);
  assert.match(phraseErreurGemini(429, { error: { message: "You exceeded your current quota, please check your plan and billing details." } }), /limite/);
});

test("le lien arrive avec la réponse, même quand une autre IA prend le relais", async () => {
  const racine = dossierEssai(null, "pay");
  const env = { HOME: racine, PATH: "/usr/bin:/bin", AGORA_CONFIG_DIR: racine, DEEPSEEK_API_KEY: "cle-d-essai-123", OPENROUTER_API_KEY: "cle-d-essai-456" };
  const config = lireConfiguration(env);
  let claude = true;
  let panne = "API Error: 402 Insufficient Balance";
  let appels = 0;
  const serveur = creerServeur({ sansMotDePasse: true, env, configuration: config, lancerCommande: async (p) => (appels += 1, JSON.stringify(p).includes("api.deepseek.com") ? { code: 1, sortie: "", erreur: panne }
    : claude ? { code: 0, sortie: JSON.stringify({ type: "result", result: "Oui.", usage: {} }), erreur: "" } : { code: 1, sortie: "", erreur: "You've hit your limit" }) });
  await new Promise((fin) => serveur.listen(0, "127.0.0.1", fin));
  const adresse = `http://127.0.0.1:${serveur.address().port}`;
  const poster = async (chemin, corps) => (await fetch(adresse + chemin, { method: "POST", headers: { "content-type": "application/json", origin: adresse }, body: JSON.stringify(corps) })).json();
  const dernier = async () => {
    const conv = await poster("/api/conversations", {});
    const id = conv.id ?? conv.conversation.id;
    await poster("/api/demande", { modeles: ["deepseek"], mode: "une", message: "Bonjour", conversation: id });
    return (await (await fetch(`${adresse}/api/conversations/${id}`)).json()).messages.at(-1);
  };
  try {
    const relaye = await dernier();
    assert.equal(relaye.texte, "Oui.");
    assert.deepEqual(relaye.relais[0].aide, { type: "credit", ia: "deepseek" });
    claude = false;
    const vide = await dernier();
    assert.deepEqual(vide.aide, { type: "credit", ia: "deepseek" });
    assert.match(vide.erreur, /plus de crédit sur ton compte DeepSeek/);
    assert.equal(vide.relais[0].aide.type, "limite");

    /* Un nombre qui contient 401 n'accuse pas la clé. */
    panne = 'API Error: 500 {"duration_ms":14012,"session_id":"a-401-b"}';
    const ordinaire = await dernier();
    assert.equal(ordinaire.aide, undefined);
    panne = "API Error: 529 overloaded";
    assert.match((await dernier()).erreur, /trop de demandes/);
    panne = "API Error: 401 authentication_error";
    const refusee = await dernier();
    assert.deepEqual(refusee.aide, { type: "cle", ia: "deepseek" });
    assert.doesNotMatch(refusee.erreur, /API_KEY/);

    /* En équipe, quand tout est en panne, chaque IA garde son lien. */
    panne = "API Error: 402 Insufficient Balance";
    const conv = await poster("/api/conversations", {});
    const id = conv.id ?? conv.conversation.id;
    await poster("/api/demande", { modeles: ["claude", "codex", "deepseek"], mode: "ensemble", message: "Bonjour", conversation: id });
    const chef = (await (await fetch(`${adresse}/api/conversations/${id}`)).json()).messages.at(-1);
    assert.equal(chef.aide.ia, "claude");
    assert.deepEqual(chef.relais.map((r) => r.aide?.ia), ["codex", "deepseek"]);

    /* Un modèle payant jamais montré par la page ne part pas. */
    env.AGORA_OPENROUTER_MODEL = "moonshotai/kimi-k3";
    const avant = appels;
    const demander = async (plus) => fetch(`${adresse}/api/demande`, { method: "POST", headers: { "content-type": "application/json", origin: adresse }, body: JSON.stringify({ modeles: ["openrouter"], mode: "une", message: "Bonjour", ...plus }) });
    for (const plus of [{}, { modeleOpenRouter: "openrouter/free" }]) {
      const refus = await demander(plus);
      assert.equal(refus.status, 409);
      assert.equal((await refus.json()).modeleOpenRouter, "moonshotai/kimi-k3");
    }
    assert.equal(appels, avant);
    env.AGORA_OPENROUTER_MODEL = "essai/x:free";
    env.AGORA_OPENROUTER_PRIX = JSON.stringify({ "essai/x:free": { entree: 0, sortie: 1 } });
    assert.equal((await demander({})).status, 409);
    env.AGORA_OPENROUTER_MODEL = "moonshotai/kimi-k3";
    await demander({ modeleOpenRouter: "moonshotai/kimi-k3" });
    assert.ok(appels > avant);
  } finally {
    serveur.closeAllConnections();
    await new Promise((fin) => serveur.close(fin));
  }
});

test("les liens de la page : toujours les adresses écrites dans Agora", () => {
  globalThis.window = {};
  globalThis.document = { createElement: () => ({}) };
  createRequire(import.meta.url)("../maquette/paiement.js");
  const lien = globalThis.window.AgoraPaiement;
  assert.equal(lien({ type: "credit", ia: "deepseek" }).href, "https://platform.deepseek.com/top_up");
  assert.equal(lien({ type: "limite", ia: "gemini" }).href, "https://aistudio.google.com/usage");
  assert.equal(lien({ type: "cle", ia: "qwen" }).href, "#/cles");
  assert.equal(lien({ type: "credit", ia: "https://mechant.example" }), null);
  assert.equal(lien({ type: "credit", ia: "constructor" }), null);
  assert.equal(lien(undefined), null);
  delete globalThis.window;
  delete globalThis.document;
});
