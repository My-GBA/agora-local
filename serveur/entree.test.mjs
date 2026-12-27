/* L'entrée d'Agora : mot de passe, sessions, hôte, origine. */
import assert from "node:assert/strict";
import { request } from "node:http";
import { connect } from "node:net";
import { test } from "node:test";
import { dossierEssai, hashEssai, MOT_DE_PASSE, ouvrirAgora } from "../essai/agora-essai.mjs";
import { lireConfiguration } from "./configuration.mjs";
import { ecrirePrive } from "./disque.mjs";
import { creerGardien, creerSessions, DUREE_SESSION, ESSAIS_LIBRES } from "./entree.mjs";
import { creerServeur } from "./serveur.mjs";

test("sans mot de passe, ou avec un fichier abîmé, Agora refuse de démarrer", (t) => {
  const dossier = dossierEssai(t);
  assert.throws(() => creerServeur({ env: { AGORA_CONFIG_DIR: dossier } }), /mot de passe/);
  for (const abime of ["", "scrypt:aa:bb", hashEssai().slice(0, -2)]) {
    ecrirePrive(`${dossier}/mot-de-passe.hash`, abime);
    assert.throws(() => lireConfiguration({ AGORA_CONFIG_DIR: dossier }), /abîmé/);
  }
});

test("rien ne sort sans session, et le cookie seul ne donne aucune donnée", async (t) => {
  const agora = await ouvrirAgora(t);
  const lectures = ["/api/etat", "/api/conversations", "/api/cles", "/api/connexions", "/api/reglages", "/api/skills", "/api/pilotage", "/api/colab", "/api/studio/etat", "/api/terminal/etat", "/api/terminal/flux", "/api/inconnue", "/api/media/x.png"];
  for (const chemin of lectures) assert.equal((await agora.appeler("GET", chemin)).code, 401, chemin);
  assert.equal((await agora.appeler("GET", "/")).entetes.get("location"), "/connexion");
  assert.equal((await agora.appeler("GET", "/agora.js")).code, 302);
  for (const chemin of ["/connexion", "/connexion.js", "/polices.css", "/polices/inter-latin.woff2", "/session.js"]) {
    assert.equal((await agora.appeler("GET", chemin)).code, 200, chemin);
  }

  const { jetons } = await agora.entrer(MOT_DE_PASSE, false);
  for (const chemin of lectures.slice(0, -1)) assert.equal((await agora.appeler("GET", chemin, undefined, { cookie: jetons.cookie })).code, 401, chemin);
  assert.equal((await agora.appeler("GET", "/api/etat", undefined, { "x-agora-jeton": jetons["x-agora-jeton"] })).code, 401);
  assert.equal((await agora.appeler("GET", "/api/etat", undefined, jetons)).code, 200);
  /* Les images n'ont que le cookie : un navigateur ne sait pas y ajouter d'en-tête. */
  assert.equal((await agora.appeler("GET", "/api/media/x.png", undefined, { cookie: jetons.cookie })).code, 404);
  assert.equal((await agora.appeler("GET", "/", undefined, { cookie: jetons.cookie })).code, 200);
});

test("le cookie est fermé aux programmes et aux autres sites", async (t) => {
  const agora = await ouvrirAgora(t);
  const cookie = (await agora.entrer()).entetes.getSetCookie()[0];
  assert.match(cookie, new RegExp(`^agora_${agora.port}=[\\w-]{43}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800$`));
  const { jetons } = await agora.entrer(MOT_DE_PASSE, false);
  assert.equal((await agora.appeler("POST", "/api/deconnexion")).code, 200);
  assert.equal((await agora.appeler("GET", "/api/etat")).code, 401);
  assert.equal((await agora.appeler("GET", "/api/etat", undefined, jetons)).code, 200);
});

test("deux jetons de deux sessions ne se mélangent pas, et une session finit", () => {
  let heure = 1_000_000;
  const sessions = creerSessions({ port: () => 1, maintenant: () => heure });
  const entrer = () => {
    const { jeton, cookie } = sessions.ouvrir({ headers: {} });
    return { cookie: cookie.split(";")[0], "x-agora-jeton": jeton };
  };
  const a = entrer();
  const b = entrer();
  assert.equal(sessions.valable({ headers: a }), true);
  assert.equal(sessions.valable({ headers: { ...a, "x-agora-jeton": b["x-agora-jeton"] } }), false);
  assert.equal(sessions.fermerAutres({ headers: a }), 1);
  assert.equal(sessions.valable({ headers: b }), false);
  heure += DUREE_SESSION;
  assert.equal(sessions.valable({ headers: a }), false);
});

test("mots de passe faux : l'attente grandit, reste courte, et le bon remet à zéro", async () => {
  let heure = 0;
  const verifier = creerGardien({ hash: hashEssai(), maintenant: () => heure });
  for (let i = 0; i < ESSAIS_LIBRES; i += 1) assert.deepEqual(await verifier("faux"), { ok: false });
  assert.deepEqual(await verifier(MOT_DE_PASSE), { attendre: 2 });
  for (let i = 0; i < 8; i += 1) {
    heure += 60_000;
    assert.deepEqual(await verifier("faux"), { ok: false });
  }
  assert.ok((await verifier("faux")).attendre <= 60);
  heure += 60_000;
  assert.deepEqual(await verifier(MOT_DE_PASSE), { ok: true });
  assert.deepEqual(await verifier("faux"), { ok: false });
  for (const vide of ["", null, 12, {}]) assert.equal((await verifier(vide)).ok ?? false, false);
});

test("vingt essais en même temps : trois vérifications au plus", async () => {
  const verifier = creerGardien({ hash: hashEssai() });
  const essais = await Promise.all(Array.from({ length: 20 }, () => verifier("faux")));
  assert.equal(essais.filter((e) => e.ok === false).length, 3);
});

test("un autre nom de site, une autre origine ou un autre type est refusé", async (t) => {
  const agora = await ouvrirAgora(t);
  await agora.entrer();
  const avecHote = (host) => new Promise((fin) => request({ host: "127.0.0.1", port: agora.port, path: "/connexion", headers: { host } }, (r) => { r.resume(); fin(r.statusCode); }).end());
  assert.equal(await avecHote("mechant.example"), 421);
  assert.equal(await avecHote(`mechant.example:${agora.port}`), 421);
  assert.equal(await avecHote("127.0.0.1"), 421);
  assert.equal(await avecHote(`localhost:${agora.port}`), 200);
  for (const origin of ["https://mechant.example", "null", `http://127.0.0.1:${agora.port + 1}`, `https://127.0.0.1:${agora.port}`]) {
    assert.equal((await agora.appeler("POST", "/api/conversations", { titre: "x" }, { origin })).code, 403, origin);
  }
  for (const origin of [agora.adresse, `http://localhost:${agora.port}`]) assert.equal((await agora.appeler("POST", "/api/conversations", { titre: "x" }, { origin })).code, 201);
  assert.equal((await agora.appeler("POST", "/api/conversations", "{}", { "content-type": "text/plain" })).code, 403);
});

test("une adresse mal écrite ne casse rien", async (t) => {
  const agora = await ouvrirAgora(t);
  await agora.entrer();
  const brute = (chemin) => new Promise((fin) => {
    const prise = connect(agora.port, "127.0.0.1", () => prise.write(`GET ${chemin} HTTP/1.1\r\nHost: 127.0.0.1:${agora.port}\r\nCookie: ${agora.session.cookie}\r\nx-agora-jeton: ${agora.session["x-agora-jeton"]}\r\nConnection: close\r\n\r\n`));
    let texte = "";
    prise.on("data", (d) => { texte += d; }).on("close", () => fin(Number(texte.split(" ")[1])));
  });
  assert.equal(await brute("//"), 400);
  assert.equal(await brute("//mechant.example/api/etat"), 400);
  assert.equal(await brute("/api/conversations/%E0%A4%A"), 400);
  assert.equal(await brute("/%E0%A4%A"), 404);
  assert.equal(await brute("/../serveur/serveur.mjs"), 404);
  assert.equal(await brute("/%2e%2e%2fserveur/serveur.mjs"), 404);
  assert.equal((await agora.appeler("GET", "/api/inconnue")).code, 404);
  assert.equal((await agora.appeler("PUT", "/api/etat", {})).code, 405);
  assert.equal((await agora.appeler("POST", "/api/conversations", "[1]")).code, 400);
  assert.equal((await agora.appeler("POST", "/api/conversations", `"${"a".repeat(20_000)}"`)).code, 413);
});

test("les protections du navigateur sont sur chaque réponse", async (t) => {
  const agora = await ouvrirAgora(t);
  await agora.entrer();
  for (const chemin of ["/", "/api/etat", "/agora.js", "/api/inconnue"]) {
    const { entetes } = await agora.appeler("GET", chemin);
    assert.equal(entetes.get("x-content-type-options"), "nosniff", chemin);
    assert.equal(entetes.get("cross-origin-resource-policy"), "same-origin", chemin);
    assert.equal(entetes.get("referrer-policy"), "no-referrer", chemin);
  }
  const page = await agora.appeler("GET", "/");
  assert.match(page.entetes.get("content-security-policy"), /script-src 'self';/);
  assert.match(page.entetes.get("content-security-policy"), /connect-src 'self';/);
  assert.doesNotMatch(page.texte, /<script>|https?:\/\/(?!www\.w3\.org)/);
  const apercu = (await agora.appeler("GET", "/apercu")).entetes.get("content-security-policy");
  assert.match(apercu, /^sandbox allow-scripts allow-forms; default-src 'none'/);
  assert.doesNotMatch(apercu, /connect-src|https?:/);
});

test("le lanceur reconnaît son Agora, et seulement elle", async (t) => {
  const agora = await ouvrirAgora(t, { env: { AGORA_PREUVE: "secret-du-lanceur" } });
  const { createHmac } = await import("node:crypto");
  const { corps } = await agora.appeler("GET", "/api/presence?defi=abc");
  assert.equal(corps.preuve, createHmac("sha256", "secret-du-lanceur").update("abc").digest("hex"));
});
