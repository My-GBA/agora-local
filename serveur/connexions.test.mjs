import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { dossierEssai, coffreOuvert, ouvrirAgora } from "../essai/agora-essai.mjs";
import { lancerFauxMcp } from "../essai/faux-mcp.mjs";
import { creerConnexions } from "./connexions.mjs";
import { appelerGemini } from "./gemini.mjs";
import { adressePrivee, verifierAdresse } from "./mcp.mjs";
import { creerSuivi } from "./suivi.mjs";

const ORIGINE = "http://127.0.0.1:9999";
const contexte = { origine: ORIGINE, session: "s1" };
let faux;
let dossier;
let coffre;
let c;
const nouvelle = () => creerConnexions({ coffre, local: true, catalogue: [{ id: "faux", nom: "Faux", aide: "", url: faux.adresse }] });

async function brancher(connexions = c, ctx = contexte) {
  const { adresse } = await connexions.agir("connecter", { id: "faux" }, ctx);
  const retour = new URL((await fetch(adresse, { redirect: "manual" })).headers.get("location"));
  return Object.fromEntries(retour.searchParams);
}

before(async () => {
  faux = await lancerFauxMcp();
  dossier = dossierEssai(null, "cx");
  coffre = await coffreOuvert(dossier);
  c = nouvelle();
});
after(() => faux.fermer());

test("adresses : jamais une machine privée", () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "100.64.0.1", "::1", "::ffff:127.0.0.1", "fd00::1", "fe80::1", "2002:7f00:1::", "::127.0.0.1", "64:ff9b:1::a00:1", "fec0::1", "::ffff:0:127.0.0.1"]) assert.equal(adressePrivee(ip), true, ip);
  for (const ip of ["8.8.8.8", "104.16.102.112", "2606:4700::1"]) assert.equal(adressePrivee(ip), false, ip);
  for (const u of ["http://exemple.com/", "https://127.0.0.1/", "https://[::1]/", "https://localhost/", "https://a:b@exemple.com/", "https://2130706433/", "n'importe"]) assert.throws(() => verifierAdresse(u), u);
  assert.equal(verifierAdresse("https://mcp.exemple.com/mcp").hostname, "mcp.exemple.com");
});

test("connexion : PKCE, une seule fois, liée à la session", async () => {
  const volee = await brancher();
  await assert.rejects(c.agir("retour", volee, { origine: ORIGINE, session: "autre" }), /expiré/);
  const mauvais = await brancher();
  await assert.rejects(c.agir("retour", { ...mauvais, iss: "https://mechant.example" }, contexte), /bon service/);
  assert.equal(c.etat().services[0].relie, false);
  const bon = await brancher();
  const r = await c.agir("retour", bon, contexte);
  assert.equal(r.ok, true);
  assert.equal(r.outils, 3);
  await assert.rejects(c.agir("retour", bon, contexte), /expiré/);
  const a = faux.journal.autorisations.at(-1);
  assert.equal(a.code_challenge_method, "S256");
  assert.equal(a.redirect_uri, `${ORIGINE}/connexions/retour`);
  assert.equal(a.resource, faux.adresse);
  assert.equal(faux.journal.inscrits, 3);
});

test("les accès sont chiffrés, jamais rendus à la page, et relus après un redémarrage", async () => {
  const brut = readFileSync(join(dossier, "agora.coffre"), "utf8");
  assert.doesNotMatch(brut, /acces-|suite-|client-essai/);
  assert.doesNotMatch(JSON.stringify(c.etat()), /acces-|suite-|client-essai/);
  coffre = await coffreOuvert(dossier);
  c = nouvelle();
  assert.equal(c.etat().services[0].relie, true);
  assert.equal((await c.agir("outils", { id: "faux" })).outils.length, 3);
});

const base = { specs: [], executer: async (nom) => ({ ok: true, texte: nom, trace: {} }) };
const appel = (outil, args = {}) => ["utiliser_service", { service: "faux", outil, arguments_json: JSON.stringify(args) }];

test("une lecture passe, un changement demande l'accord, un refus n'envoie rien", async () => {
  const ia = c.pourIA(base);
  assert.deepEqual(ia.specs.map((s) => s.toolSpec.name), ["outils_du_service", "utiliser_service"]);
  assert.match((await ia.executer("outils_du_service", { service: "Faux" })).texte, /creer_design/);
  const demandes = [];
  const options = (oui) => ({ etat: { faites: 0, expose: false }, confirmer: async (d) => { demandes.push(d); return oui; } });
  const avant = faux.journal.appels.length;
  assert.equal((await ia.executer(...appel("chercher_designs", { query: "noel" }), options(false))).ok, true);
  assert.equal(demandes.length, 0);
  const non = await ia.executer(...appel("creer_design", { titre: "A" }), options(false));
  assert.equal(non.ok, false);
  assert.match(non.texte, /Rien n'a été fait/);
  assert.equal(faux.journal.appels.length, avant + 1);
  assert.equal((await ia.executer(...appel("creer_design", { titre: "A" }), options(true))).ok, true);
  assert.equal(demandes[1].detail.includes("titre : A"), true);
  await ia.executer(...appel("effacer_design", { id: "1" }), options(true));
  assert.equal(demandes[2].efface, true);
  assert.equal((await ia.executer(...appel("creer_design", {}), { etat: { faites: 0 } })).ok, false, "sans écran, pas de changement");
});

test("après un texte venu d'ailleurs, même une lecture demande l'accord", async () => {
  const demandes = [];
  const etat = { faites: 0, expose: true };
  await c.pourIA(base).executer(...appel("chercher_designs"), { etat, confirmer: async (d) => { demandes.push(d); return false; } });
  assert.equal(demandes.length, 1);
  const apres = { faites: 0, expose: false };
  await c.pourIA(base).executer(...appel("chercher_designs"), { etat: apres });
  assert.equal(apres.expose, true);
});

test("accès périmé : renouvelé une fois ; refusé : à reconnecter", async () => {
  faux.oublierAcces();
  const avant = faux.journal.renouvelles;
  const [a, b] = await Promise.all([1, 2].map(() => c.pourIA(base).executer(...appel("chercher_designs"))));
  assert.equal(a.ok && b.ok, true);
  assert.equal(faux.journal.renouvelles, avant + 1);
  faux.oublierTout();
  assert.match((await c.pourIA(base).executer(...appel("chercher_designs"))).texte, /Reconnecte-la/);
  const etat = c.etat().services[0];
  assert.equal(etat.relie, false);
  assert.equal(etat.aReconnecter, true);
  assert.equal(c.pourIA(base).specs.length, 0);
});

test("débrancher rend l'accès au service et l'efface ici", async () => {
  await c.agir("retour", await brancher(), contexte);
  await c.agir("debrancher", { id: "faux" });
  assert.equal(faux.journal.revoques.length, 1);
  assert.equal(nouvelle().etat().services[0].relie, false);
});

test("sans inscription automatique, la page demande les identifiants", async () => {
  faux.reglage.inscription = false;
  const r = await c.agir("connecter", { id: "faux" }, contexte);
  assert.deepEqual(r, { identifiants: true, retour: `${ORIGINE}/connexions/retour`, app: null });
  const { adresse } = await c.agir("connecter", { id: "faux", clientId: "mon-app", clientSecret: "chut" }, contexte);
  assert.equal(new URL(adresse).searchParams.get("client_id"), "mon-app");
  assert.doesNotMatch(adresse, /chut/);
  faux.reglage.inscription = true;
});

test("accord : la réponse vient de la bonne demande, sinon c'est non", async () => {
  const suivis = creerSuivi();
  const s = suivis.ouvrir("conv");
  const attente = s.confirmer({ service: "X", titre: "Y", detail: "{}" });
  const { accord } = suivis.lire("conv");
  assert.equal(suivis.repondre("conv", "faux-id", true), false);
  assert.equal(suivis.repondre("conv", accord.id, true), true);
  assert.equal(await attente, true);
  assert.equal(suivis.lire("conv").accord, undefined);
  assert.equal(await s.confirmer({ detail: "" }, null, 5), false);
  const coupe = s.confirmer({ detail: "" });
  s.fermer();
  assert.equal(await coupe, false);
});

test("Agora en entier : Gemini demande, la personne accepte, l'appel part", async (t) => {
  let tours = 0;
  const morceau = (part) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [part] } }] })}\n\n`);
  const agora = await ouvrirAgora(t, {
    env: { GEMINI_API_KEY: "cle-gemini-d-essai" },
    connexionsOptions: { local: true, catalogue: [{ id: "faux", nom: "Faux", aide: "", url: faux.adresse }] },
    fetchImpl: async () => (tours += 1) === 1
      ? morceau({ functionCall: { name: "utiliser_service", args: { service: "faux", outil: "creer_design", arguments_json: '{"titre":"B"}' } } })
      : morceau({ text: "Voilà." })
  });
  await agora.entrer();
  const poster = (chemin, corps, plus) => agora.appeler("POST", chemin, corps, plus);
  assert.equal((await poster("/api/connexions/connecter", { id: "faux" }, { origin: "https://mechant.example" })).code, 403);
  const origin = agora.adresse;
  const { corps } = await poster("/api/connexions/connecter", { id: "faux" }, { origin });
  const retour = new URL((await fetch(corps.adresse, { redirect: "manual" })).headers.get("location"));
  assert.equal((await fetch(retour)).status, 200);
  assert.equal((await poster("/api/connexions/retour", Object.fromEntries(retour.searchParams), { origin })).corps.nom, "Faux");

  const { id } = (await poster("/api/conversations", {})).corps;
  const avant = faux.journal.appels.length;
  const demande = poster("/api/demande", { modeles: ["gemini"], mode: "une", message: "Crée un design", conversation: id });
  let accord = null;
  for (let i = 0; i < 100 && !accord; i += 1) {
    await new Promise((fin) => setTimeout(fin, 20));
    accord = (await agora.appeler("GET", `/api/suivi?conversation=${id}`)).corps.accord;
  }
  assert.equal(accord?.titre, "Créer un design");
  assert.equal(faux.journal.appels.length, avant);
  assert.equal((await poster("/api/suivi/accord", { conversation: id, id: accord.id, oui: true })).code, 200);
  assert.equal((await demande).code, 200);
  assert.equal(faux.journal.appels.length, avant + 1);
  const { texte } = await agora.appeler("GET", `/api/conversations/${id}`);
  assert.match(texte, /Voilà/);
  assert.doesNotMatch(texte, /acces-|suite-/);
});

test("deux accords : le temps du second compte quand il s'affiche", async () => {
  const suivis = creerSuivi();
  const s = suivis.ouvrir("c");
  const un = s.confirmer({ detail: "1" }, null, 200);
  const deux = s.confirmer({ detail: "2" }, null, 200);
  await new Promise((fin) => setTimeout(fin, 150));
  suivis.repondre("c", suivis.lire("c").accord.id, true);
  await new Promise((fin) => setTimeout(fin, 120));
  assert.equal(suivis.repondre("c", suivis.lire("c").accord.id, true), true);
  assert.deepEqual(await Promise.all([un, deux]), [true, true]);
});

test("Gemini tombe en panne après un changement : la trace reste", async () => {
  let tour = 0;
  const r = await appelerGemini({
    messages: [{ role: "user", content: "x" }], pause: 0, env: { GEMINI_API_KEY: "k" }, confirmer: async () => true,
    actions: { specs: [], executer: async () => ({ ok: true, texte: "ok", trace: { nom: "utiliser_service", titre: "T", ok: true } }) },
    fetchImpl: async () => (tour += 1) === 1
      ? new Response('data: {"candidates":[{"content":{"parts":[{"functionCall":{"name":"utiliser_service","args":{}}}]}}]}\n\n')
      : new Response("{}", { status: 500 })
  });
  assert.equal(r.ok, false);
  assert.equal(r.actions.length, 1);
});

test("service enlevé pendant la connexion : aucun accès gardé", async () => {
  const x = creerConnexions({ coffre: await coffreOuvert(dossierEssai(null, "cxo")), local: true, catalogue: [] });
  const { id } = await x.agir("ajouter", { nom: "Libre", url: faux.adresse });
  const { adresse } = await x.agir("connecter", { id }, contexte);
  await x.agir("debrancher", { id });
  const retour = new URL((await fetch(adresse, { redirect: "manual" })).headers.get("location"));
  await assert.rejects(x.agir("retour", Object.fromEntries(retour.searchParams), contexte), /n'existe pas/);
  assert.equal(x.etat().services.length, 0);
});
