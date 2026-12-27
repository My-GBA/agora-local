import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { dossierEssai, coffreOuvert } from "../essai/agora-essai.mjs";
import { creerCles } from "./cles.mjs";
import { creerCoffre } from "./coffre.mjs";
import { trierModeles } from "./openrouter.mjs";
import { coutDepuisUsage, lirePrix } from "./tableau.mjs";

const m = (id, name, prompt, completion, plus = {}) => ({
  id, name, created: 1, context_length: 200_000, supported_parameters: ["tools"],
  architecture: { output_modalities: ["text"] }, pricing: { prompt, completion }, ...plus
});
const LISTE = [
  m("zeta/un", "Zeta: Un", "0.000001", "0.000002"),
  m("alpha/deux", "Alpha: Deux", "0.000001", "0.000002"),
  m("moonshotai/kimi-k2.5", "MoonshotAI: Kimi K2.5", "0.0000006", "0.000003"),
  m("moonshotai/kimi-k3.1-pro", "MoonshotAI: Kimi K3.1 Pro", "0.0000003", "0.000008", { created: 9 }),
  m("moonshotai/kimi-k3.1-pro:batch", "x", "0.0000003", "0.000008"),
  m("~moonshotai/kimi-latest", "x", "0.0000003", "0.000008"),
  m("z-ai/glm:free", "Z.ai: GLM (free)", "0", "0", { created: 5 }),
  m("openrouter/free", "Free Models Router", "0", "0"),
  m("faux/gratuit:free", "Faux: Gratuit (free)", "0", "0.000001"),
  m("routeur/variable", "x", "-1", "-1"),
  m("sans/outils", "x", "0", "0", { supported_parameters: [] }),
  m("musique/x", "x", "0", "0", { architecture: { output_modalities: ["text", "audio"] } })
];

test("ordre : gratuits, Kimi, puis les autres ; le reste est écarté", () => {
  const tries = trierModeles(LISTE);
  assert.deepEqual(tries.map((x) => x.id), ["openrouter/free", "z-ai/glm:free", "moonshotai/kimi-k3.1-pro", "moonshotai/kimi-k2.5", "alpha/deux", "faux/gratuit:free", "zeta/un"]);
  assert.equal(tries.find((x) => x.id === "faux/gratuit:free").groupe, "autre");
  assert.deepEqual([tries[2].nom, tries[2].prix.entree, tries[2].prix.sortie], ["Kimi K3.1 Pro", 0.3, 8]);
  assert.deepEqual(trierModeles(null), []);
});

test("choisir un modèle : gardé, chiffré, et jamais un modèle inventé", async () => {
  const coffre = await coffreOuvert(dossierEssai(null, "or"));
  const env = {};
  const cles = creerCles({ coffre, env, fetchImpl: async () => new Response(JSON.stringify({ data: LISTE })) });
  assert.equal((await cles.modelesOpenRouter()).choisi, "openrouter/free");
  await assert.rejects(cles.choisirOpenRouter("inconnu/x"), /ne propose plus/);
  await assert.rejects(cles.choisirOpenRouter(undefined), /ne propose plus/);
  await cles.choisirOpenRouter("moonshotai/kimi-k3.1-pro");
  await cles.choisirOpenRouter("z-ai/glm:free");
  const apres = {};
  creerCles({ coffre, env: apres }).charger();
  assert.equal(apres.AGORA_OPENROUTER_MODEL, "z-ai/glm:free");
  const { prix } = lirePrix(apres);
  assert.equal(coutDepuisUsage({ entree: 1e6, sortie: 1e6 }, "moonshotai/kimi-k3.1-pro", prix), 8.3);
  assert.equal(coutDepuisUsage({ entree: 1e6, sortie: 1e6 }, "z-ai/glm:free", prix), 0);
});

test("liste en panne : le choix reste, rien ne change", async () => {
  const env = { AGORA_OPENROUTER_MODEL: "moonshotai/kimi-k2.5" };
  const cles = creerCles({ coffre: creerCoffre(tmpdir()), env, fetchImpl: async () => { throw new Error("coupé"); } });
  assert.deepEqual(await cles.modelesOpenRouter(), { choisi: "moonshotai/kimi-k2.5", modeles: [] });
  await assert.rejects(cles.choisirOpenRouter("zeta/un"), /ne répond pas/);
});
