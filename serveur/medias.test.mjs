/* Tests des photos et vidéos d'Agora. Aucun vrai service n'est appelé,
   aucun crédit n'est dépensé : on utilise de petits fichiers de test. */
import test from "node:test";
import { ouvrirAgora } from "../essai/agora-essai.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { HOTE, lireConfiguration } from "./configuration.mjs";
import { creerServeur } from "./serveur.mjs";
import { creerMedias, lirePlage, nomLisible, PREFIXE_URL } from "./medias.mjs";

const require = createRequire(import.meta.url);
const { adresse, bloc, formaterTaille } = require("../maquette/medias.js");

const ENV = {
  DEEPSEEK_API_KEY: "cle-de-test",
  AGORA_DEEPSEEK_MODEL: "deepseek-chat"
};

async function dossierTemporaire(t, prefixe = "agora-medias-") {
  const base = await realpath(await mkdtemp(join(tmpdir(), prefixe)));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const VIDEO = Buffer.from("0123456789abcdef");

function sortieClaude(texte) {
  return JSON.stringify({
    is_error: false,
    result: texte,
    usage: { input_tokens: 1, output_tokens: 1 }
  });
}

/* Démarre le serveur sur un port libre, avec un dossier de médias isolé. */
async function demarrer(t, options = {}) {
  const base = await dossierTemporaire(t, "agora-serveur-medias-");
  const dossierMedias = options.dossierMedias ?? join(base, "medias");
  const env = { AGORA_CONFIG_DIR: base, ...(options.env ?? ENV) };
  const configuration = lireConfiguration(env);
  const serveur = creerServeur({ sansMotDePasse: true,
    env,
    configuration,
    lancerCommande: options.lancerCommande ?? (() => {
      const cause = new Error("commande absente");
      cause.code = "ENOENT";
      return Promise.reject(cause);
    }),
    medias: options.medias ?? creerMedias({ dossier: dossierMedias })
  });
  await new Promise((resoudre) => serveur.listen(0, HOTE, resoudre));
  t.after(() => new Promise((resoudre) => serveur.close(resoudre)));
  return { port: serveur.address().port, dossierMedias, configuration };
}

async function connecter(port, motDePasse) {
  const reponse = await fetch(`http://${HOTE}:${port}/api/connexion`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ motDePasse })
  });
  assert.equal(reponse.status, 200);
  return reponse.headers.getSetCookie()[0].split(";")[0];
}

/* ---------- Plages de lecture ---------- */

test("plages de lecture : début, fin ouverte et suffixe", () => {
  assert.equal(lirePlage(undefined, 10), null);
  assert.equal(lirePlage("", 10), null);
  assert.deepEqual(lirePlage("bytes=0-3", 10), { debut: 0, fin: 3 });
  assert.deepEqual(lirePlage("bytes=4-", 10), { debut: 4, fin: 9 });
  assert.deepEqual(lirePlage("bytes=-3", 10), { debut: 7, fin: 9 });
  assert.deepEqual(lirePlage("bytes=5-99", 10), { debut: 5, fin: 9 });
  assert.equal(lirePlage("bytes=10-12", 10), false);
  assert.equal(lirePlage("bytes=5-2", 10), false);
  assert.equal(lirePlage("chose=0-2", 10), false);
  assert.equal(lirePlage("bytes=-", 10), false);
});

test("nom lisible : sans l'origine, la date et la partie au hasard", () => {
  assert.equal(nomLisible("colab-2026-01-31-1a2b3c4d-paysage.png"), "paysage.png");
  assert.equal(nomLisible("photo.jpg"), "photo.jpg");
});

/* ---------- Le dossier des médias ---------- */

test("rangement : nom au hasard, droits privés, types connus seulement", async (t) => {
  const dossier = join(await dossierTemporaire(t), "medias");
  const medias = creerMedias({ dossier, env: { AGORA_MEDIA_MAX_MO: "1" } });
  const un = await medias.enregistrerOctets("../../Ma Photo.PNG", PNG, "service");
  const deux = await medias.enregistrerOctets("../../Ma Photo.PNG", PNG, "service");
  assert.match(un.url, /^\/api\/media\/service-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}-ma-photo\.png$/);
  assert.notEqual(un.url, deux.url);
  assert.equal(un.nom, "ma-photo.png");
  const range = join(dossier, un.url.slice(PREFIXE_URL.length));
  assert.deepEqual(await readFile(range), PNG);
  if (process.platform !== "win32") {
    assert.equal((await stat(range)).mode & 0o077, 0);
    assert.equal((await stat(dossier)).mode & 0o077, 0);
  }

  assert.equal(await medias.enregistrerOctets("page.html", PNG), null);
  assert.equal(await medias.enregistrerOctets("dessin.svg", PNG), null);
  assert.equal(await medias.enregistrerOctets("gros.png", Buffer.alloc(1024 * 1024 + 1)), null);
});

test("une IA qui écrit le chemin d'un fichier de l'ordinateur ne le fait pas entrer dans Agora", async (t) => {
  const base = await dossierTemporaire(t);
  await writeFile(join(base, "prive.png"), PNG);
  const dossier = join(base, "medias");
  const medias = creerMedias({ dossier });
  for (const texte of [`Voici : ${join(base, "prive.png")}`, `file://${join(base, "prive.png")}`, "/api/media/../prive.png", "/api/media/inconnu.png"]) {
    assert.deepEqual(medias.depuisTexte(texte), []);
  }
  assert.deepEqual(await readdir(dossier), []);
});

test("référence jointe : adresse acceptée, chemin étranger refusé", async (t) => {
  const dossier = join(await dossierTemporaire(t), "medias");
  const medias = creerMedias({ dossier });
  const { url } = await medias.enregistrerOctets("photo.png", PNG);
  assert.equal(medias.depuisReference(url).chemin, join(dossier, url.slice(PREFIXE_URL.length)));
  for (const refusee of ["/api/media/../photo.png", "/api/media/inconnu.png", "https://exemple.test/photo.png", "", null, {}]) {
    assert.equal(medias.depuisReference(refusee), null);
  }
});

/* ---------- Service HTTP ---------- */

test("média : avec le cookie de la session, l'image arrive avec son type", async (t) => {
  const agora = await ouvrirAgora(t);
  await mkdir(join(agora.dossier, "medias"), { recursive: true });
  await writeFile(join(agora.dossier, "medias", "photo.png"), PNG);
  assert.equal((await fetch(`${agora.adresse}/api/media/photo.png`)).status, 401);
  const { jetons } = await agora.entrer();
  const avec = await fetch(`${agora.adresse}/api/media/photo.png`, { headers: { cookie: jetons.cookie } });
  assert.equal(avec.status, 200);
  assert.equal(avec.headers.get("content-type"), "image/png");
  assert.equal(avec.headers.get("accept-ranges"), "bytes");
  assert.deepEqual(Buffer.from(await avec.arrayBuffer()), PNG);
});

test("média : plage vidéo, téléchargement, fichier absent et chemin trompeur", async (t) => {
  const base = await dossierTemporaire(t);
  const mediateque = join(base, "medias");
  await mkdir(mediateque);
  await writeFile(join(mediateque, "visite.mp4"), VIDEO);
  const { port } = await demarrer(t, { env: ENV, dossierMedias: mediateque });

  const plage = await fetch(`http://${HOTE}:${port}/api/media/visite.mp4`, {
    headers: { range: "bytes=2-5" }
  });
  assert.equal(plage.status, 206);
  assert.equal(plage.headers.get("content-range"), `bytes 2-5/${VIDEO.length}`);
  assert.equal(await plage.text(), VIDEO.subarray(2, 6).toString());

  const telecharger = await fetch(`http://${HOTE}:${port}/api/media/visite.mp4?telecharger=1`);
  assert.equal(telecharger.status, 200);
  assert.match(telecharger.headers.get("content-disposition"), /^attachment; filename="visite\.mp4"$/);

  assert.equal((await fetch(`http://${HOTE}:${port}/api/media/absent.mp4`)).status, 404);
  assert.equal((await fetch(`http://${HOTE}:${port}/api/media/..%2Fvisite.mp4`)).status, 404);
  assert.equal((await fetch(`http://${HOTE}:${port}/api/media/photo.txt`)).status, 404);
  assert.equal((await fetch(`http://${HOTE}:${port}/api/media/visite.mp4`, { method: "POST" })).status, 405);
});

/* ---------- Intégration avec une réponse d'IA ---------- */

test("une image d'Agora citée s'affiche sous la réponse, puis se joint à la demande suivante", async (t) => {
  const dossierMedias = join(await dossierTemporaire(t), "medias");
  const medias = creerMedias({ dossier: dossierMedias });
  const { url } = await medias.enregistrerOctets("rendu.png", PNG);
  const vus = [];
  const lancerCommande = async (options) => {
    vus.push({ ...options, fichiers: await readdir(options.dossier) });
    return { code: 0, sortie: sortieClaude(`Voici le rendu : ${url}, encore ${url}`), erreur: "" };
  };
  const { port } = await demarrer(t, { env: ENV, lancerCommande, medias });
  const demander = async (corps) => {
    const reponse = await fetch(`http://${HOTE}:${port}/api/demande`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ modeles: ["claude"], mode: "une", ...corps })
    });
    return { code: reponse.status, corps: await reponse.json() };
  };
  const lire = async (id) => (await fetch(`http://${HOTE}:${port}/api/conversations/${id}`)).json();

  const { corps: { conversation } } = await demander({ message: "Une image" });
  const reponseIA = (await lire(conversation)).messages.find((message) => message.role === "ia");
  assert.deepEqual(reponseIA.medias.map((media) => media.url), [url]);

  assert.equal((await demander({ message: "Change le fond en bleu", mediaJoint: url, conversation })).code, 200);
  /* L'IA reçoit une copie qu'elle peut ouvrir, jamais l'adresse du dossier d'Agora. */
  assert.deepEqual(vus[1].fichiers, [url.slice(PREFIXE_URL.length)]);
  assert.ok(vus[1].entree.includes("rendu.png (image/png)"));
  assert.ok(!vus[1].entree.includes(dossierMedias));
  assert.ok(vus[1].arguments.includes("Read"));
  const demande = (await lire(conversation)).messages.find((message) => message.texte === "Change le fond en bleu");
  assert.deepEqual([demande.mediaJoint.url, demande.mediaJoint.nom], [url, "rendu.png"]);

  /* Une adresse inventée est refusée avant tout appel. */
  assert.equal((await demander({ message: "Encore", mediaJoint: "/api/media/inconnu.png" })).code, 400);
  assert.equal(vus.length, 2);
});

/* ---------- Affichage côté page ---------- */

test("affichage : taille lisible et adresse seulement locale", () => {
  assert.equal(formaterTaille(512), "512 octets");
  assert.equal(formaterTaille(2048), "2,0 Ko");
  assert.equal(formaterTaille(3 * 1024 * 1024), "3,0 Mo");
  assert.equal(formaterTaille(undefined), "-");
  assert.equal(adresse({ url: "https://exemple.test/photo.png" }), null);
  assert.equal(adresse({ url: "/api/media/photo.png" }), "/api/media/photo.png");
  /* Sans page, aucun bloc n'est créé. */
  assert.equal(bloc([{ url: "/api/media/photo.png", nom: "photo.png" }]), null);
  assert.equal(bloc([]), null);
});

test("la page charge le module des médias avant le script principal", async () => {
  const { readFile: lire } = await import("node:fs/promises");
  const html = await lire(new URL("../maquette/index.html", import.meta.url), "utf8");
  const medias = html.indexOf('src="medias.js"');
  const principal = html.indexOf('src="agora.js"');
  assert.ok(medias > 0);
  assert.ok(principal > medias);
  assert.match(html, /href="medias\.css"/);
  assert.ok(existsSync(new URL("../maquette/medias.css", import.meta.url)));
});

test("média : jamais gardé dans la mémoire du navigateur", async (t) => {
  const base = await dossierTemporaire(t);
  const dossier = join(base, "medias");
  await mkdir(dossier);
  await writeFile(join(dossier, "photo.png"), PNG);
  const { port } = await demarrer(t, { dossierMedias: dossier });
  const reponse = await fetch(`http://${HOTE}:${port}/api/media/photo.png`);
  assert.equal(reponse.status, 200);
  assert.equal(reponse.headers.get("cache-control"), "private, no-store");
});
