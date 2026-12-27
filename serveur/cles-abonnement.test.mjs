/* Claude et Codex avec la clé de la personne, à la place de l'abonnement. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { dossierEssai, coffreOuvert } from "../essai/agora-essai.mjs";
import { creerCles } from "./cles.mjs";
import { aidePaiement } from "./paiement.mjs";
import { autoriseEnModeEconomie } from "./pilotage.mjs";
import { creerServeur } from "./serveur.mjs";
import { lireConfiguration } from "./configuration.mjs";
import { estimerDepenses, lireActiviteDuJour } from "./tableau.mjs";

const CLAUDE = "sk-ant-essai-1234567890";
const OPENAI = "sk-proj-essai-1234567890";

async function monter(t, plus = {}) {
  const racine = dossierEssai(null, "abo");
  const env = { HOME: racine, PATH: "/usr/bin:/bin", AGORA_CONFIG_DIR: racine,
    ANTHROPIC_API_KEY: "cle-d-un-autre-programme", ANTHROPIC_BASE_URL: "https://ailleurs.example", CLAUDECODE: "1", OPENAI_BASE_URL: "https://ailleurs.example", ...plus };
  const config = lireConfiguration(env);
  const etat = { env, vus: [], reponse: null };
  const serveur = creerServeur({ sansMotDePasse: true, env, configuration: config, fetchImpl: (...a) => (etat.fetch ?? fetch)(...a), lancerCommande: async (p) => {
    etat.vus.push(p);
    const prevue = typeof etat.reponse === "function" ? etat.reponse(p) : etat.reponse;
    if (prevue === "absente") throw Object.assign(new Error("absente"), { code: "ENOENT" });
    if (prevue) return prevue;
    return p.commande === "codex"
      ? { code: 0, sortie: `${JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Oui." } })}\n${JSON.stringify({ type: "turn.completed", usage: { input_tokens: 5, output_tokens: 2 } })}\n`, erreur: "" }
      : { code: 0, sortie: JSON.stringify({ type: "result", result: `Oui. ${CLAUDE}`, usage: { input_tokens: 5, output_tokens: 2 }, total_cost_usd: 0.0123 }), erreur: "" };
  } });
  await new Promise((fin) => serveur.listen(0, "127.0.0.1", fin));
  t.after(() => serveur.close());
  const adresse = `http://127.0.0.1:${serveur.address().port}`;
  const poster = async (chemin, corps) => (await fetch(adresse + chemin, { method: "POST", headers: { "content-type": "application/json", origin: adresse }, body: JSON.stringify(corps) })).json();
  etat.poster = poster;
  etat.demander = async (ia, plus = {}) => {
    const conv = await poster("/api/conversations", {});
    const id = conv.id ?? conv.conversation.id;
    await poster("/api/demande", { modeles: [ia], mode: "une", message: "Bonjour", conversation: id, ...plus });
    const lue = await (await fetch(`${adresse}/api/conversations/${id}`)).json();
    return (lue.messages ?? lue.conversation.messages).at(-1);
  };
  return etat;
}

test("sans clé : l'abonnement, et la clé d'un autre programme ne sert jamais", async (t) => {
  const e = await monter(t);
  const m = await e.demander("claude");
  assert.equal(e.vus[0].env.ANTHROPIC_API_KEY, undefined);
  assert.equal(m.coutAbonnement, true);
  assert.equal(m.coutUsd, null);
  assert.equal(m.parCle, undefined);
});

test("avec sa clé : chaque IA reçoit la sienne seulement, et le coût est montré", async (t) => {
  const e = await monter(t, { AGORA_CLAUDE_API_KEY: CLAUDE, AGORA_OPENAI_API_KEY: OPENAI });
  const claude = await e.demander("claude");
  const vuClaude = e.vus[0].env;
  assert.equal(vuClaude.ANTHROPIC_API_KEY, CLAUDE);
  for (const nom of ["CODEX_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDECODE", "AGORA_CLAUDE_API_KEY", "AGORA_OPENAI_API_KEY"]) assert.equal(vuClaude[nom], undefined, nom);
  assert.equal(claude.coutAbonnement, false);
  assert.equal(claude.coutUsd, 0.0123);
  assert.doesNotMatch(claude.texte, new RegExp(CLAUDE));
  const codex = await e.demander("codex");
  const vuCodex = e.vus.at(-1).env;
  assert.equal(vuCodex.CODEX_API_KEY, OPENAI);
  assert.equal(vuCodex.ANTHROPIC_API_KEY, undefined);
  assert.equal(vuCodex.OPENAI_BASE_URL, undefined);
  assert.equal(codex.coutAbonnement, false);
  assert.equal(codex.coutUsd, null);
  const d = estimerDepenses(lireActiviteDuJour(join(e.env.AGORA_CONFIG_DIR, "conversations")), { env: {} });
  assert.equal(d.total, 0.0123);
  assert.deepEqual(d.nonChiffres, ["Codex"]);
  assert.deepEqual(d.abonnements, []);
});

test("clé refusée ou sans crédit : le bon lien, sans repasser par l'abonnement", async (t) => {
  const e = await monter(t, { AGORA_CLAUDE_API_KEY: CLAUDE });
  e.reponse = { code: 1, sortie: JSON.stringify({ is_error: true, result: "Invalid API key · Fix external API key" }), erreur: "" };
  await e.demander("claude");
  for (const vu of e.vus.filter((v) => v.commande === "claude")) assert.equal(vu.env.ANTHROPIC_API_KEY, CLAUDE);
  const cle = { avecCle: true };
  assert.deepEqual(aidePaiement("claude", "Credit balance is too low", cle), { type: "credit", ia: "anthropic" });
  for (const texte of ["Quota exceeded. Check your plan and billing details.", "credit_balance_exhausted", "insufficient_quota"]) assert.deepEqual(aidePaiement("codex", texte, cle), { type: "credit", ia: "openai" }, texte);
  assert.equal(aidePaiement("codex", "project_spend_limit_exceeded", cle).type, "limite");
  assert.equal(aidePaiement("claude", "API Error: 429 rate limit", cle), null);
});

test("Mes clés : les deux services, vérifiés chez le bon fournisseur", async () => {
  const coffre = await coffreOuvert(dossierEssai(null, "abo"));
  const vus = [];
  const env = {};
  const cles = creerCles({ coffre, env, fetchImpl: async (url, o) => (vus.push([String(url), o.headers]), new Response("{}", { status: 200 })) });
  assert.deepEqual(cles.etat().filter((s) => s.abonnement).map((s) => [s.id, s.branchee]), [["claude", false], ["openai", false]]);
  await cles.agir("enregistrer", { id: "claude", cle: CLAUDE });
  await cles.agir("enregistrer", { id: "openai", cle: OPENAI });
  assert.match(vus[0][0], /^https:\/\/api\.anthropic\.com\//);
  assert.equal(vus[0][1]["x-api-key"], CLAUDE);
  assert.match(vus[1][0], /^https:\/\/api\.openai\.com\//);
  assert.equal(env.AGORA_CLAUDE_API_KEY, CLAUDE);
  await cles.agir("enlever", { id: "claude" });
  assert.equal(env.AGORA_CLAUDE_API_KEY, undefined);
});

const rate = (texte, usd) => ({ code: 1, sortie: JSON.stringify({ is_error: true, result: texte, ...(usd === undefined ? {} : { total_cost_usd: usd }) }), erreur: "" });
const depensesDe = (e) => estimerDepenses(lireActiviteDuJour(join(e.env.AGORA_CONFIG_DIR, "conversations")), { env: e.env });

test("une réponse ratée mais payée est comptée, jamais « incluse dans l'abonnement »", async (t) => {
  const e = await monter(t, { AGORA_CLAUDE_API_KEY: CLAUDE });
  e.reponse = (p) => (p.commande === "claude" ? rate("panne", 0.42) : null);
  /* Codex, par abonnement, prend le relais. */
  const m = await e.demander("claude");
  assert.equal(m.modele, "Codex");
  assert.equal(m.coutAbonnement, false);
  assert.equal(m.coutUsd, 0.42);
  const d = depensesDe(e);
  assert.equal(d.total, 0.42);
  assert.deepEqual(d.abonnements, ["Codex"]);
  /* Coût inconnu : dit, pas mis à zéro. */
  e.reponse = (p) => (p.commande === "claude" ? { code: 1, sortie: "", erreur: "panne" } : { code: 1, sortie: "", erreur: "panne" });
  const n = await e.demander("claude");
  assert.equal(n.coutAbonnement, false);
  assert.equal(n.coutUsd, null);
  assert.equal(depensesDe(e).partiel, true);
});

test("en équipe : le plan payé reste compté quand le chef tombe en panne", async (t) => {
  const e = await monter(t, { AGORA_CLAUDE_API_KEY: CLAUDE });
  let appel = 0;
  e.reponse = (p) => {
    if (p.commande !== "claude") return null;
    appel += 1;
    return appel === 1 ? { code: 0, sortie: JSON.stringify({ result: '{"taches":[{"ia":"codex","consigne":"Relire"}]}', usage: {}, total_cost_usd: 0.05 }), erreur: "" } : rate("panne", 0.01);
  };
  const m = await e.demander("claude", { modeles: ["claude", "codex"], mode: "ensemble" });
  assert.equal(m.coutAbonnement, false);
  assert.ok(Math.abs(m.coutUsd - 0.06) < 1e-9, String(m.coutUsd));
  assert.ok(Math.abs(depensesDe(e).total - 0.06) < 1e-9);
});

test("clé branchée sans réponse du jour : pas « abonnement »", () => {
  const vide = { disponible: true, modeles: [], totalReponses: 0 };
  assert.equal(estimerDepenses(vide, { env: { AGORA_OPENAI_API_KEY: OPENAI } }).modeles[0].abonnement, false);
  assert.deepEqual(estimerDepenses(vide, { env: {} }).modeles, []);
});

test("mode économie : une IA payée par clé est suspendue aussi", () => {
  assert.equal(autoriseEnModeEconomie("claude", {}), true);
  assert.equal(autoriseEnModeEconomie("claude", { AGORA_CLAUDE_API_KEY: CLAUDE }), false);
  assert.equal(autoriseEnModeEconomie("codex", { AGORA_CLAUDE_API_KEY: CLAUDE }), true);
});

test("trop de demandes avec sa clé : la phrase le dit", async (t) => {
  const e = await monter(t, { AGORA_CLAUDE_API_KEY: CLAUDE });
  e.reponse = (p) => (p.commande === "claude" ? rate("API Error: Request rejected (429) · This request would exceed your limit", 0) : { code: 1, sortie: "", erreur: "panne" });
  assert.match((await e.demander("claude")).erreur, /trop de demandes/);
  const f = await monter(t, { AGORA_OPENAI_API_KEY: OPENAI });
  const dit = (texte) => ({ code: 1, sortie: JSON.stringify({ type: "turn.failed", error: { message: texte } }), erreur: "" });
  f.reponse = () => dit("exceeded retry limit, last status: 429 Too Many Requests");
  assert.match((await f.demander("codex")).erreur, /trop de demandes/);
  f.reponse = (p) => (p.commande === "codex" ? dit("unexpected status 403 Forbidden: This organization has been disabled") : rate("panne"));
  const m = await f.demander("codex");
  assert.equal(m.aide.ia, "openai");
  assert.equal(m.coutUsd, 0);
  /* Codex avait déjà travaillé : coût inconnu, pas zéro. */
  f.reponse = (p) => (p.commande === "codex" ? { code: 1, sortie: JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "401 unauthorized, je corrige" } }), erreur: "" } : rate("panne"));
  assert.equal((await f.demander("codex")).coutUsd, null);
});

/* DeepSeek passe par la commande `claude`, avec sa propre adresse. Un appel
   d'un million de jetons lus coûte ici 1 $. */
const DEEPSEEK = { DEEPSEEK_API_KEY: "ds-essai", AGORA_PRIX: JSON.stringify({ "deepseek-flash": { entree: 1, cacheLecture: 1, sortie: 1 } }) };
const estDeepseek = (p) => /deepseek/.test(p.env?.ANTHROPIC_BASE_URL ?? "");
const UN = { entree: 1, cacheLecture: 1, sortie: 1 };
const AVEC_QWEN = { ...DEEPSEEK, AGORA_PRIX: JSON.stringify({ "deepseek-flash": UN, "qwen-plus": UN }),
  QWEN_API_KEY: "qwen-essai", AGORA_QWEN_MODEL: "qwen-plus", AGORA_QWEN_BASE: "https://espace-essai.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1" };
const estQwen = (p) => /aliyuncs/.test(p.env?.ANTHROPIC_BASE_URL ?? "");
const estPlan = (p) => /Découpe le travail/.test(p.entree);
const PLAN_QWEN = '{"taches":[{"ia":"qwen","consigne":"Relire"}]}';
const paye = (texte, rateAussi = false) => ({ code: rateAussi ? 1 : 0, erreur: "", sortie: JSON.stringify({ type: "result", is_error: rateAussi, result: texte, usage: { input_tokens: 1_000_000, output_tokens: 0 }, total_cost_usd: 9 }) });
const totalDe = (e) => { const { total, partiel } = depensesDe(e); return { total, partiel }; };

test("une IA payée qui rate reste comptée quand une autre répond", async (t) => {
  const e = await monter(t, DEEPSEEK);
  e.reponse = (p) => (estDeepseek(p) ? paye("panne", true) : null);
  const m = await e.demander("deepseek");
  assert.equal(m.modele, "Claude");
  assert.equal(m.coutUsd, 1);
  assert.deepEqual(totalDe(e), { total: 1, partiel: false });
});

test("en équipe : chaque dépense est comptée une fois, chef et délégués", async (t) => {
  const e = await monter(t, AVEC_QWEN);
  e.reponse = (p) => paye(/Découpe le travail/.test(p.entree) ? '{"taches":[{"ia":"qwen","consigne":"Relire"}]}' : "Fini.");
  const m = await e.demander("deepseek", { modeles: ["deepseek", "qwen"], mode: "ensemble" });
  /* DeepSeek : le plan et la relecture. Qwen : sa partie. */
  assert.equal(m.coutUsd, 3);
  assert.deepEqual(totalDe(e), { total: 3, partiel: false });
});

test("en équipe : un chef DeepSeek en panne laisse son plan et son essai dans le total", async (t) => {
  const e = await monter(t, DEEPSEEK);
  e.reponse = (p) => (!estDeepseek(p) ? null : /Découpe le travail/.test(p.entree)
    ? paye('{"taches":[{"ia":"codex","consigne":"Relire"}]}') : paye("panne", true));
  const m = await e.demander("deepseek", { modeles: ["deepseek", "codex"], mode: "ensemble" });
  assert.equal(m.modele, "Claude");
  assert.deepEqual(totalDe(e), { total: 2, partiel: false });
});

test("deux relais : chaque essai garde son prix", async (t) => {
  const e = await monter(t, { ...DEEPSEEK, AGORA_CLAUDE_API_KEY: CLAUDE });
  e.reponse = (p) => (estDeepseek(p) ? paye("Oui.") : p.commande === "claude" ? rate("panne", 0.5) : { code: 1, sortie: "", erreur: "panne" });
  const m = await e.demander("claude");
  assert.equal(m.coutUsd, 1.5);
  assert.deepEqual(totalDe(e), { total: 1.5, partiel: false });
});

test("en équipe : un délégué n'est compté qu'une fois, même si lui ou le chef rate", async (t) => {
  const equipe = { modeles: ["deepseek", "qwen"], mode: "ensemble" };
  const chef = await monter(t, AVEC_QWEN);
  chef.reponse = (p) => (estQwen(p) ? paye("Fait.") : estDeepseek(p) ? (estPlan(p) ? paye(PLAN_QWEN) : paye("panne", true)) : null);
  assert.equal((await chef.demander("deepseek", equipe)).modele, "Claude");
  assert.deepEqual(totalDe(chef), { total: 3, partiel: false });
  const delegue = await monter(t, AVEC_QWEN);
  delegue.reponse = (p) => (estQwen(p) ? paye("panne", true) : paye(estPlan(p) ? PLAN_QWEN : "Fini."));
  await delegue.demander("deepseek", equipe);
  assert.deepEqual(totalDe(delegue), { total: 3, partiel: false });
});

test("en équipe : un plan au coût inconnu rend le total incomplet", async (t) => {
  const e = await monter(t, AVEC_QWEN);
  e.reponse = (p) => (estPlan(p) ? { code: 0, erreur: "", sortie: JSON.stringify({ result: '{"taches":[]}' }) } : paye("Fini."));
  await e.demander("deepseek", { modeles: ["deepseek", "qwen"], mode: "ensemble" });
  assert.equal(totalDe(e).partiel, true);
});

test("par l'API simple : le cache relu a son prix, une réponse illisible reste inconnue", async (t) => {
  const e = await monter(t, { ...DEEPSEEK, AGORA_PRIX: JSON.stringify({ "deepseek-flash": { entree: 1, cacheLecture: 0.5, sortie: 1 } }) });
  e.reponse = (p) => (p.commande === "claude" ? "absente" : null);
  e.fetch = async () => Response.json({ choices: [{ message: { content: "Oui." } }], usage: { prompt_tokens: 1_000_000, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 500_000 } } });
  assert.equal((await e.demander("deepseek")).coutUsd, 0.75);
  assert.deepEqual(totalDe(e), { total: 0.75, partiel: false });
  e.fetch = async () => new Response("pas du JSON");
  assert.equal((await e.demander("deepseek")).modele, "Codex");
  assert.equal(totalDe(e).partiel, true);
});

test("Gemini : gratuit et limité, rien n'est dû ; payant et coupé en route, le coût est inconnu", async (t) => {
  const limite = () => Response.json({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "quota" } }, { status: 429 });
  const gratuit = await monter(t, { GEMINI_API_KEY: "g", AGORA_GEMINI_GRATUIT: "1" });
  gratuit.fetch = async () => limite();
  await gratuit.demander("gemini", { mode: "chacun" });
  assert.deepEqual(totalDe(gratuit), { total: 0, partiel: false });
  const payant = await monter(t, { GEMINI_API_KEY: "g" });
  let appels = 0;
  payant.fetch = async () => ((appels += 1) > 1 ? limite() : new Response(`data: ${JSON.stringify({
    candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "outils_du_service", args: {} } }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5 }
  })}\r\n\r\n`));
  assert.equal((await payant.demander("gemini")).modele, "Claude");
  assert.ok(appels > 1);
  assert.equal(totalDe(payant).partiel, true);
});
