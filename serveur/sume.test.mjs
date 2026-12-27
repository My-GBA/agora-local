import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { join } from "node:path";
import { dossierEssai, coffreOuvert } from "../essai/agora-essai.mjs";
import { lancerFauxMcp } from "../essai/faux-mcp.mjs";
import { creerFauxSume } from "../essai/faux-sume.mjs";
import { CATALOGUE, creerConnexions } from "./connexions.mjs";
import { ecrirePrive } from "./disque.mjs";
import { creerMedias } from "./medias.mjs";
import { creerSume } from "./sume.mjs";

const ctx = { origine: "http://127.0.0.1:9999", session: "s1" };
let faux, service, connexions, medias, sume, horloge, dossier;
const appels = (nom) => service.journal.appels.filter((a) => a.name === nom);
const image = { type: "image", modele: "google/nano-banana-3", demande: "Une tasse", format: "1:1" };
const nouveau = () => creerSume({ connexions, medias, dossier: join(dossier, "sume"), fetchImpl: (a, o) => faux.reseau(a, o), maintenant: () => horloge });

before(async () => {
  faux = creerFauxSume({ dureeMs: 0 });
  service = await lancerFauxMcp(faux);
  dossier = dossierEssai(null, "sume");
  connexions = creerConnexions({ coffre: await coffreOuvert(dossier), local: true, catalogue: [{ id: "sume", nom: "Sume", aide: "", url: service.adresse, iaLecture: CATALOGUE.find((s) => s.id === "sume").iaLecture }] });
  medias = creerMedias({ dossier: join(dossier, "medias"), env: {} });
});
after(() => service.fermer());
beforeEach(() => { horloge = 1e12; sume = nouveau(); Object.assign(faux.etat, { solde: 12.4, lectureSeule: false, prixL4: 1.1852, muet: false, panne: false, machines: [] }); });

test("sans compte : rien ne part", async () => {
  assert.deepEqual(await sume.etat(), { ferme: false, relie: false, aReconnecter: false, solde: null });
  await assert.rejects(sume.prix(image), /Connecte d'abord Sume/);
  const { adresse } = await connexions.agir("connecter", { id: "sume" }, ctx);
  const retour = new URL((await fetch(adresse, { redirect: "manual" })).headers.get("location"));
  await connexions.agir("retour", Object.fromEntries(retour.searchParams), ctx);
  assert.equal((await sume.etat()).solde, 12.4);
});

test("les réglages d'un modèle sont lus, image comme vidéo", async () => {
  assert.equal((await sume.modeles("image")).modeles.length, 2);
  assert.equal((await sume.modeles("video")).modeles.length, 2, "un doublage n'a pas sa place ici");
  const v = (await sume.modeles("video")).modeles[0];
  assert.deepEqual([v.formats, v.tailles, v.durees, v.premiereImage, v.son], [["16:9", "9:16", "1:1"], ["480p", "720p", "1080p"], [5, 10, 15], true, true]);
  const [nano, gpt] = (await sume.modeles("image")).modeles;
  assert.deepEqual([nano.tailles, nano.image, gpt.qualites, gpt.image], [["1K", "2K", "4K"], true, ["low", "medium", "high"], false]);
  const avant = appels("models_explore").length;
  await sume.modeles("image");
  assert.equal(appels("models_explore").length, avant, "gardé une heure");
});

test("une création : devis, accord, une seule fois, jamais plus cher", async () => {
  const d = await sume.prix(image);
  assert.equal(d.prix, 0.05);
  assert.equal(appels("generate_image").length, 0);
  await assert.rejects(sume.creer({ devis: d.devis }), /Confirme/);
  await assert.rejects(sume.creer({ devis: "faux", confirmation: "oui" }), /plus valable/);
  const deux = await Promise.allSettled([1, 2].map(() => sume.creer({ devis: d.devis, confirmation: "oui" })));
  assert.deepEqual(deux.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(appels("generate_image").length, 1);
  assert.equal(appels("generate_image")[0].arguments.max_spend_usd, 0.05);
  const { creations } = await sume.creations();
  assert.equal(creations[0].statut, "fini");
  assert.equal(creations[0].medias[0].image, true);
  assert.equal(creations[0].medias[0].chemin, undefined);
  assert.equal(nouveau().creations instanceof Function, true);
  assert.equal((await nouveau().creations()).creations.length, 1);
});

test("un devis vieux de plus de dix minutes ne paie rien", async () => {
  const d = await sume.prix(image);
  horloge += 11 * 60_000;
  const avant = appels("generate_image").length;
  await assert.rejects(sume.creer({ devis: d.devis, confirmation: "oui" }), /plus valable/);
  assert.equal(appels("generate_image").length, avant);
});

test("solde vide, lecture seule, échec : dit clairement", async () => {
  let d = await sume.prix(image);
  faux.etat.solde = 0;
  await assert.rejects(sume.creer({ devis: d.devis, confirmation: "oui" }), /solde Sume/);
  Object.assign(faux.etat, { solde: 5, lectureSeule: true });
  d = await sume.prix(image);
  await assert.rejects(sume.creer({ devis: d.devis, confirmation: "oui" }), /lecture seule/);
  faux.etat.lectureSeule = false;
  d = await sume.prix({ ...image, demande: "échoue" });
  await sume.creer({ devis: d.devis, confirmation: "oui" });
  const { creations } = await sume.creations();
  assert.equal(creations[0].statut, "echec");
  assert.match(creations[0].erreur, /refusé/);
});

test("départ incertain : jamais présenté comme un échec gratuit", async () => {
  const d = await sume.prix(image);
  faux.etat.panne = true;
  await assert.rejects(sume.creer({ devis: d.devis, confirmation: "oui" }), /On ne sait pas/);
  assert.match((await sume.creations()).creations[0].erreur, /upstream timeout/);
  assert.equal((await sume.creations()).creations[0].statut, "incertain");
  const bon = { type: "blender", carte: "L4", heures: 1, pause: 10, prixVu: 1.1852, conditions: true, confirmation: "oui" };
  await assert.rejects(sume.louer(bon), /si une machine tourne/);
  await assert.rejects(sume.louer(bon), /si une machine tourne/);
  const cles = appels("gpu_start").slice(-2).map((a) => a.arguments.idempotency_key);
  assert.equal(cles[0], cles[1]);
  service.journal.appels.length = 0;
});

test("Agora coupée pendant un envoi : la création n'attend pas pour toujours", async () => {
  const autre = join(dossier, "coupee");
  ecrirePrive(join(autre, "creations.json"), JSON.stringify([{ id: "x", type: "image", modele: "m", demande: "d", prix: 0.05, statut: "envoi", travail: null, medias: [] }]));
  const s = creerSume({ connexions, medias, dossier: autre });
  const [c] = (await s.creations()).creations;
  assert.equal(c.statut, "incertain");
  assert.match(c.erreur, /avant de recommencer/);
  s.retirer({ id: "x" });
  assert.equal((await s.creations()).creations.length, 0);
});

test("une image de départ : envoyée puis posée au bon endroit", async () => {
  const depart = await medias.enregistrerOctets("a.png", Buffer.from("png"), "moi");
  await sume.prix({ type: "video", modele: "seedance-2.6", demande: "Elle bouge", duree: 5, image: depart.url, premiereImage: true, son: false });
  const p = appels("estimate_video_cost").at(-1).arguments.payload;
  assert.equal(p.frame_images[0].image_url.url, "https://media.sume.com/assets/asset_1/source.png");
  assert.equal(p.generate_audio, false);
  await assert.rejects(sume.prix({ ...image, image: "/etc/passwd" }), /plus dans Agora/);
});

test("un fichier hors de chez Sume n'est jamais pris", async () => {
  const vus = [];
  const s = creerSume({ connexions: { ...connexions, etat: connexions.etat, appelerOutil: async (_, o) => ({ ok: true, valeur: o === "estimate_image_cost" ? { charged_usd: "0" } : o === "generate_image" ? { response: { id: "job_x" } } : { response: { data: { job: { status: "completed", result: { artifacts: [{ type: "image", url: "https://media.sume.com.mechant.example/a.png" }] } } } } }, texte: "" }) }, medias, dossier: join(dossier, "autre"), fetchImpl: async (a) => { vus.push(a); return new Response("x"); } });
  await s.creer({ devis: (await s.prix(image)).devis, confirmation: "oui" });
  const { creations } = await s.creations();
  assert.deepEqual([vus, creations[0].medias, creations[0].statut], [[], [], "fini"]);
  assert.match(creations[0].erreur, /pas pu être rangé/);
});

test("machine : prix relu, règles acceptées, durée maximale, arrêt", async () => {
  const bon = { type: "blender", carte: "L4", heures: 1, pause: 10, prixVu: 1.1852, conditions: true, confirmation: "oui" };
  await assert.rejects(sume.louer({ ...bon, confirmation: "" }), /Confirme/);
  await assert.rejects(sume.louer({ ...bon, conditions: false }), /règles/);
  await assert.rejects(sume.louer({ ...bon, heures: 500 }), /durée/);
  faux.etat.prixL4 = 3;
  await assert.rejects(sume.louer(bon), /prix a changé/);
  assert.equal(appels("gpu_start").length, 0);
  faux.etat.prixL4 = 1.1852;
  const deux = await Promise.allSettled([sume.louer(bon), sume.louer(bon)]);
  assert.deepEqual(deux.map((r) => r.status), ["fulfilled", "rejected"]);
  const a = appels("gpu_start")[0].arguments;
  assert.deepEqual([a.max_usd_per_hour, a.max_hours, a.idle_minutes], [1.1852, 1, 10]);
  const [m] = (await sume.gpu()).machines;
  assert.equal(m.prixHeure, 1.1852);
  assert.equal((await sume.ouvrir({ id: m.id })).adresse, "https://www.sume.com/gpu/gpu_1");
  await assert.rejects(sume.arreter({ id: m.id }), /Confirme/);
  await sume.arreter({ id: m.id, confirmation: "oui" });
  assert.equal((await sume.gpu()).machines.length, 0);
});

test("machines illisibles : jamais « aucune machine »", async () => {
  faux.etat.muet = true;
  assert.match((await sume.gpu()).souci, /n'arrive pas à lire/);
});

test("une IA lit chez Sume mais ne dépense jamais", async () => {
  const ia = connexions.pourIA({ specs: [], executer: async () => ({}) });
  const avant = appels("generate_image").length;
  const r = await ia.executer("utiliser_service", { service: "sume", outil: "generate_image", arguments_json: "{}" }, { confirmer: async () => true, etat: { faites: 0 } });
  assert.equal(r.ok, false);
  assert.match(r.texte, /Studio Sume/);
  assert.equal(appels("generate_image").length, avant);
  assert.equal((await ia.executer("utiliser_service", { service: "sume", outil: "balance", arguments_json: "{}" }, { confirmer: async () => false, etat: { faites: 0 } })).ok, true);
});
