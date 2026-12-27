/* Tests de Gemini avec un faux Google : aucun appel réel, aucun coût. */
import assert from "node:assert/strict";
import test from "node:test";
import { GEMINI_SECOURS, appelerGemini, outilsGemini, versGemini } from "./gemini.mjs";
const SPECS_ACTIONS = [{ toolSpec: { name: "utiliser_service", description: "Un service connecté.", inputSchema: { json: { type: "object", properties: {} } } } }];
import { creerSuivi } from "./suivi.mjs";

const env = { GEMINI_API_KEY: "cle-essai", AGORA_GEMINI_GRATUIT: "1" };
const flux = (...morceaux) => new Response(morceaux.map((m) => `data: ${JSON.stringify(m)}\r\n\r\n`).join(""), { status: 200 });
const texte = (t, plus = {}) => ({ candidates: [{ content: { role: "model", parts: [{ text: t }] }, ...plus }] });
const usage = { usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 3 } };
const question = [{ role: "system", content: "consigne" }, { role: "user", content: "Bonjour" }];

function fauxGoogle(...reponses) {
  const appels = [];
  return {
    appels,
    fetchImpl: async (adresse, options) => {
      appels.push({ adresse, entetes: options.headers, corps: JSON.parse(options.body) });
      return reponses.shift();
    }
  };
}

test("une réponse simple : texte en direct, jetons, gratuit, clé hors de l'adresse", async () => {
  const google = fauxGoogle(flux(texte("Bon"), { candidates: [{ content: { parts: [{ text: "secret", thought: true }, { text: "jour." }] }, finishReason: "STOP" }], ...usage }));
  const suivi = creerSuivi();
  const r = await appelerGemini({ messages: question, env, fetchImpl: google.fetchImpl, suivi: suivi.ouvrir("a") });
  assert.equal(r.texte, "Bonjour.");
  assert.equal(suivi.lire("a").texte, "Bonjour.");
  assert.deepEqual(r.jetons, { entree: 10, sortie: 8 });
  assert.equal(r.coutUsd, 0);
  assert.ok(!google.appels[0].adresse.includes("cle-essai"));
  assert.equal(google.appels[0].entetes["x-goog-api-key"], "cle-essai");
  assert.equal(google.appels[0].corps.systemInstruction.parts[0].text, "consigne");
});

test("une action : la signature repart telle quelle et le résultat revient à Gemini", async () => {
  const demande = { functionCall: { id: "f1", name: "executer_python", args: { code: "print(2)" } }, thoughtSignature: "sig" };
  const google = fauxGoogle(flux({ candidates: [{ content: { parts: [demande] } }], ...usage }), flux(texte("Le résultat est 2."), usage));
  const suivi = creerSuivi();
  const fiche = suivi.ouvrir("a");
  const actions = { specs: SPECS_ACTIONS, executer: async (nom, e) => ({ ok: true, texte: `Sortie : ${e.code}`, trace: { nom, ok: true } }) };
  const r = await appelerGemini({ messages: question, env, fetchImpl: google.fetchImpl, actions, suivi: fiche });
  assert.equal(r.texte, "Le résultat est 2.");
  assert.equal(r.actions.length, 1);
  assert.ok(!JSON.stringify(google.appels[0].corps.tools).includes("chercher_google"), "pas de recherche avec une clé gratuite");
  assert.equal(r.jetons.entree, 20);
  const [, modele, retour] = google.appels[1].corps.contents;
  assert.deepEqual(modele.parts, [demande]);
  assert.deepEqual(retour.parts[0].functionResponse, { name: "executer_python", id: "f1", response: { result: "Sortie : print(2)" } });
  assert.deepEqual(fiche.etapes(), ["Travaille"]);
});

test("après une recherche Google, les actions ouvertes sur l'extérieur sont fermées", async () => {
  const cherche = { candidates: [{ content: { parts: [{ functionCall: { name: "chercher_google", args: { question: "météo" } } }] } }] };
  const page = { candidates: [{ content: { parts: [{ functionCall: { name: "lire_page_web", args: { url: "https://x.test" } } }] } }] };
  const trouve = texte("Soleil.", { groundingMetadata: { groundingChunks: [{ web: { uri: "https://meteo.test", title: "Météo" } }] } });
  const google = fauxGoogle(flux(cherche), flux(trouve), flux(page), flux(texte("Il fait beau.")));
  let expose = null;
  const actions = { specs: SPECS_ACTIONS, executer: async (nom, e, { etat }) => { expose = etat.expose; return { ok: false, texte: "bloqué", trace: { nom } }; } };
  const r = await appelerGemini({ messages: question, env: { GEMINI_API_KEY: "x" }, fetchImpl: google.fetchImpl, actions });
  assert.equal(r.coutUsd, null);
  assert.equal(r.texte, "Il fait beau.");
  assert.equal(expose, true);
  assert.deepEqual(google.appels[1].corps.tools, [{ google_search: {} }]);
  assert.match(google.appels[2].corps.contents.at(-1).parts[0].functionResponse.response.result, /Soleil[\s\S]*meteo\.test/);
});

test("les pannes donnent une phrase simple, sans la clé", async () => {
  const cas = [[400, { error: { details: [{ reason: "API_KEY_INVALID" }] } }, /refuse la clé/], [429, {}, /limite/], [503, {}, /surchargé/], [404, {}, /modèle/]];
  for (const [status, corps, attendu] of cas) {
    const r = await appelerGemini({ messages: question, env, pause: 0, fetchImpl: async () => new Response(JSON.stringify(corps), { status }) });
    assert.equal(r.ok, false);
    assert.match(r.erreur, attendu);
  }
  const reseau = await appelerGemini({ messages: question, env, pause: 0, fetchImpl: async () => { throw new Error("cle-essai"); } });
  assert.ok(!JSON.stringify(reseau).includes("cle-essai"));
  assert.equal((await appelerGemini({ messages: question, env: {} })).ok, false);
});

test("arrêt demandé, réponse refusée, formats", async () => {
  const controle = new AbortController();
  const arret = await appelerGemini({ messages: question, env, signal: controle.signal, fetchImpl: async () => { controle.abort(); throw new Error("x"); } });
  assert.equal(arret.abandonne, true);
  const refus = await appelerGemini({ messages: question, env, fetchImpl: fauxGoogle(flux({ promptFeedback: { blockReason: "SAFETY" } })).fetchImpl });
  assert.match(refus.erreur, /refusé/);
  assert.equal(versGemini([{ role: "assistant", content: "a" }, { role: "user", content: "b" }, { role: "user", content: "c" }]).contents.length, 1);
  assert.equal(outilsGemini(SPECS_ACTIONS).find((o) => o.name === "utiliser_service").parameters, undefined);
});

/* Un Google muet : il ne finit que si on le coupe, avant ou au milieu du flux. */
const muet = (debut = "") => async (adresse, { signal }) => {
  if (!debut) return new Promise((_, rejeter) => signal.addEventListener("abort", () => rejeter(signal.reason)));
  return new Response(new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(debut));
      signal.addEventListener("abort", () => c.error(signal.reason));
    }
  }));
};
const suite = (...etapes) => {
  const recu = { appels: 0 };
  recu.fetchImpl = (...a) => etapes[Math.min(recu.appels++, etapes.length - 1)](...a);
  return recu;
};
const rapide = { silences: [40, 40], pause: 0 };

test("Gemini muet ou surchargé : une relance, puis la réponse, sans le début du premier essai", async () => {
  const debut = `data: ${JSON.stringify(texte("Moitié"))}\r\n\r\n`;
  for (const panne of [muet(), muet(debut), async () => new Response("{}", { status: 503 })]) {
    const google = suite(panne, async () => flux(texte("Entier."), usage));
    const suivis = creerSuivi();
    const fiche = suivis.ouvrir("a");
    const r = await appelerGemini({ messages: question, env, fetchImpl: google.fetchImpl, suivi: fiche, ...rapide });
    assert.equal(r.texte, "Entier.");
    assert.equal(suivis.lire("a").texte, "Entier.");
    assert.equal(google.appels, 2);
    assert.deepEqual(fiche.etapes(), ["Gemini ne répond pas, je le relance"]);
  }
});

test("une seule relance ; aucune si la clé ou la limite est en cause, ni après un arrêt", async () => {
  const perdu = suite(muet());
  const r = await appelerGemini({ messages: question, env, fetchImpl: perdu.fetchImpl, ...rapide });
  assert.match(r.erreur, /pas répondu à temps/);
  assert.equal(perdu.appels, 2);
  for (const status of [403, 404]) {
    const google = suite(async () => new Response("{}", { status }));
    assert.equal((await appelerGemini({ messages: question, env, fetchImpl: google.fetchImpl, ...rapide })).ok, false);
    assert.equal(google.appels, 1);
  }
  const controle = new AbortController();
  const coupe = suite(muet());
  setTimeout(() => controle.abort(), 10);
  assert.equal((await appelerGemini({ messages: question, env, signal: controle.signal, fetchImpl: coupe.fetchImpl, silences: [500, 500], pause: 0 })).abandonne, true);
  assert.equal(coupe.appels, 1);
});

test("une réponse lente mais vivante n'est pas coupée", async () => {
  const lente = suite(async () => new Response(new ReadableStream({
    async start(c) {
      for (const mot of ["un ", "deux ", "trois ", "quatre"]) {
        await new Promise((fin) => setTimeout(fin, 60));
        c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(texte(mot))}\n\n`));
      }
      c.close();
    }
  })));
  const r = await appelerGemini({ messages: question, env, fetchImpl: lente.fetchImpl, silences: [150, 150], pause: 0 });
  assert.equal(r.texte, "un deux trois quatre");
  assert.equal(lente.appels, 1);
});

test("panne après une action : la relance ne refait pas l'action", async () => {
  let faites = 0;
  const demande = { candidates: [{ content: { parts: [{ functionCall: { name: "x", args: {} } }] } }] };
  const google = suite(async () => flux(demande), muet(), async () => flux(texte("Fini.")));
  const actions = { specs: [], executer: async () => { faites += 1; return { ok: true, texte: "ok", trace: { nom: "x", ok: true } }; } };
  const r = await appelerGemini({ messages: question, env, fetchImpl: google.fetchImpl, actions, ...rapide });
  assert.equal(r.texte, "Fini.");
  assert.equal(faites, 1);
  assert.equal(r.actions.length, 1);
});

test("une panne annoncée au milieu du flux n'est jamais prise pour une réponse", async () => {
  const casse = (code, plus = {}) => async () => flux(texte("Moitié"), { error: { code, ...plus } });
  const google = suite(casse(503), async () => flux(texte("Entier."), usage));
  const r = await appelerGemini({ messages: question, env, fetchImpl: google.fetchImpl, ...rapide });
  assert.equal(r.texte, "Entier.");
  assert.equal(r.jetons.entree, null, "les jetons du premier essai sont inconnus");
  const limite = suite(casse(429, { details: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }));
  const l = await appelerGemini({ messages: question, env: { GEMINI_API_KEY: "x" }, fetchImpl: limite.fetchImpl, ...rapide });
  assert.match(l.erreur, /aujourd'hui/);
  assert.equal(l.texte, undefined);
  assert.equal(limite.appels, 1);
});

test("temps total dépassé pendant une réponse vivante : pas de relance", async () => {
  const google = suite(async (adresse, { signal }) => new Response(new ReadableStream({
    start(c) {
      const envoi = setInterval(() => c.enqueue(new TextEncoder().encode(": vivant\n\n")), 10);
      signal.addEventListener("abort", () => { clearInterval(envoi); c.error(signal.reason); });
    }
  })));
  const r = await appelerGemini({ messages: question, env, fetchImpl: google.fetchImpl, delai: 120, silences: [80, 80], pause: 0 });
  assert.match(r.erreur, /pas répondu à temps/);
  assert.equal(google.appels, 1);
});

test("clé gratuite : à la limite, un autre modèle gratuit finit le travail et le nom affiché est le bon", async () => {
  const demande = { functionCall: { name: "x", args: {} }, thoughtSignature: "sig" };
  let faites = 0;
  const actions = { specs: [], executer: async () => { faites += 1; return { ok: true, texte: "ok", trace: { nom: "x", ok: true } }; } };
  const google = fauxGoogle(
    flux({ candidates: [{ content: { parts: [demande] } }], ...usage }),
    new Response("{}", { status: 429 }),
    flux({ candidates: [{ content: { parts: [demande] } }], ...usage }),
    flux(texte("Fini."), usage)
  );
  const suivis = creerSuivi();
  const fiche = suivis.ouvrir("a");
  const r = await appelerGemini({ messages: question, env, fetchImpl: google.fetchImpl, actions, suivi: fiche, ...rapide });
  assert.equal(r.texte, "Fini.");
  assert.equal(faites, 2);
  assert.equal(r.modeleTechnique, GEMINI_SECOURS[0]);
  assert.deepEqual(google.appels.map((a) => /models\/([^:]+)/.exec(a.adresse)[1]), ["gemini-helium", "gemini-helium", GEMINI_SECOURS[0], GEMINI_SECOURS[0]]);
  assert.deepEqual(google.appels[2].corps, google.appels[1].corps);
  assert.ok(fiche.etapes().includes("Limite de Gemini atteinte, je passe à un autre modèle Gemini"));
});

test("toutes les limites atteintes : on s'arrête ; clé facturée : jamais d'autre modèle", async () => {
  const plein = () => suite(async () => new Response(JSON.stringify({ error: { details: [{ quotaId: "XPerDayY" }] } }), { status: 429 }));
  const gratuit = plein();
  assert.match((await appelerGemini({ messages: question, env, fetchImpl: gratuit.fetchImpl, ...rapide })).erreur, /aujourd'hui/);
  assert.equal(gratuit.appels, 1 + GEMINI_SECOURS.length);
  const facture = plein();
  assert.equal((await appelerGemini({ messages: question, env: { GEMINI_API_KEY: "x" }, fetchImpl: facture.fetchImpl, ...rapide })).ok, false);
  assert.equal(facture.appels, 1);
});

test("un modèle de secours retiré par Google : le suivant répond, sinon la limite est dite", async () => {
  const code = (status) => async () => new Response("{}", { status });
  const google = suite(async () => flux({ error: { status: "RESOURCE_EXHAUSTED" } }), code(404), async () => flux(texte("Ouf."), usage));
  const r = await appelerGemini({ messages: question, env, fetchImpl: google.fetchImpl, ...rapide });
  assert.equal(r.texte, "Ouf.");
  assert.equal(r.modeleTechnique, GEMINI_SECOURS[1]);
  const rien = suite(code(429), code(404));
  assert.match((await appelerGemini({ messages: question, env, fetchImpl: rien.fetchImpl, ...rapide })).erreur, /limite de Gemini/);
  assert.equal(rien.appels, 3);
});
