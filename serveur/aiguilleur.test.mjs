import { test } from "node:test";
import assert from "node:assert/strict";
import { argumentsNiveau, choisirNiveau, libelleChoix, niveauParRegle, niveauPrecedent } from "./aiguilleur.mjs";

test("aiguilleur : la règle simple range les demandes", () => {
  assert.equal(niveauParRegle({ texte: "Quelle heure est-il à Tokyo ?" }), "leger");
  assert.equal(niveauParRegle({ texte: "Rédige un e-mail de relance pour un client" }), "normal");
  assert.equal(niveauParRegle({ texte: "Corrige le bug du serveur Agora" }), "fort");
  assert.equal(niveauParRegle({ texte: "x".repeat(1300) }), "fort");
  assert.equal(niveauParRegle({ texte: "Merci", aDesPieces: true }), "normal");
});

test("aiguilleur : un « oui vas-y » garde le niveau du travail en cours", () => {
  const messages = [{ role: "personne" }, { role: "ia", choix: { niveau: "fort" } }];
  assert.equal(niveauPrecedent(messages), "fort");
  assert.equal(niveauParRegle({ texte: "oui vas-y", precedent: "fort" }), "fort");
  /* Une longue demande nouvelle n'est pas tirée vers le haut. */
  assert.equal(niveauParRegle({ texte: "Pourrais-tu me donner trois idées de prénoms pour un chat roux, plutôt courts et doux ?", precedent: "fort" }), "leger");
});

test("aiguilleur : réponse illisible, erreur ou trop lente = règle simple", async () => {
  const illisible = await choisirNiveau({ texte: "Corrige le site", demander: async () => ({ ok: true, texte: "je pense fort" }) });
  assert.equal(illisible.source, "regle");
  assert.equal(illisible.niveau, "fort");
  const panne = await choisirNiveau({ texte: "Bonjour", demander: async () => { throw new Error("réseau"); } });
  assert.equal(panne.source, "regle");
  const lent = await choisirNiveau({ texte: "Bonjour", delai: 20, demander: () => new Promise(() => {}) });
  assert.equal(lent.source, "regle");
  const sansCle = await choisirNiveau({ texte: "Bonjour", demander: null });
  assert.equal(sansCle.source, "regle");
});

test("aiguilleur : un niveau forcé par la personne n'appelle personne", async () => {
  let appele = false;
  const choix = await choisirNiveau({ texte: "Bonjour", demande: "fort", demander: async () => { appele = true; } });
  assert.equal(choix.niveau, "fort");
  assert.equal(choix.auto, false);
  assert.equal(appele, false);
});

test("aiguilleur : arguments ajoutés et libellés", () => {
  assert.deepEqual(argumentsNiveau("claude", "leger"), ["--model", "haiku"]);
  assert.deepEqual(argumentsNiveau("claude", "fort"), ["--model", "opus"]);
  assert.deepEqual(argumentsNiveau("codex", "normal"), ["-c", 'model_reasoning_effort="medium"']);
  assert.deepEqual(argumentsNiveau("autre", "fort"), []);
  assert.deepEqual(argumentsNiveau("claude", "inconnu"), []);
  assert.equal(libelleChoix("claude", { niveau: "normal", auto: true }), "Sonnet, choisi tout seul");
  assert.equal(libelleChoix("codex", { niveau: "fort", auto: false }), "réflexion longue, choisi par toi");
});

