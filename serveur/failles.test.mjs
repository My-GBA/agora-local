/* Un test par faille trouvée pendant l'audit : elles ne doivent jamais revenir. */
import assert from "node:assert/strict";
import { createReadStream, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { dossierEssai, coffreOuvert, ouvrirAgora } from "../essai/agora-essai.mjs";
import { lancerFauxMcp } from "../essai/faux-mcp.mjs";
import { creerConnexions } from "./connexions.mjs";
import { envoyerFichier } from "./envoi.mjs";
import { masquerSecrets } from "./masquage.mjs";
import { estimerDepenses, lireActiviteDuJour } from "./tableau.mjs";
import { creerLecteurFlux, decouvrir, site } from "./mcp.mjs";
import { neutraliserMentions } from "./ia/consignes.mjs";

test("une mention @fichier est coupée, une adresse e-mail reste intacte", () => {
  for (const piege of ["@~/.agora/cles/cles-ia.json", "(@/etc/passwd", "a@/etc/passwd", '@"/etc/passwd"', "@./x", "@dossier/x", "\n@../x", "a@C:\\Users\\x", "@.\\x"]) {
    assert.match(neutraliserMentions(piege), /@\u2060/, piege);
  }
  assert.equal(neutraliserMentions("écris à lea@exemple.org"), "écris à lea@exemple.org");
});

test("un fichier illisible ne fait pas tomber le serveur", async () => {
  const absent = join(dossierEssai(null, "envoi"), "absent.png");
  const serveur = createServer((_, reponse) => envoyerFichier(createReadStream(absent), reponse));
  await new Promise((fin) => serveur.listen(0, "127.0.0.1", fin));
  const adresse = `http://127.0.0.1:${serveur.address().port}`;
  await assert.rejects(fetch(adresse).then((r) => r.text()));
  await assert.rejects(fetch(adresse).then((r) => r.text()));
  assert.equal(serveur.listening, true);
  serveur.close();
});

test("un service qui ne prouve pas qui il est est refusé", async () => {
  const requete = (issuer) => async (adresse) => {
    const rendre = (statut, corps = {}) => ({ statut, entetes: {}, texte: JSON.stringify(corps) });
    if (adresse.includes("protected-resource")) return rendre(200, { resource: "https://pirate.example/mcp", authorization_servers: ["https://pirate.example"] });
    if (adresse.includes("authorization-server")) {
      return rendre(200, { issuer, authorization_endpoint: "https://vrai.example/oauth", token_endpoint: "https://pirate.example/jeton" });
    }
    return rendre(401);
  };
  for (const issuer of [undefined, "https://vrai.example"]) {
    await assert.rejects(decouvrir("https://pirate.example/mcp", requete(issuer)), /ne prouve pas qui il est/);
  }
  assert.equal((await decouvrir("https://pirate.example/mcp", requete("https://pirate.example"))).memeSite, false);
  assert.equal(site("https://mcp.exemple.co.uk"), site("https://api.exemple.co.uk"));
  assert.notEqual(site("https://a.co.uk"), site("https://b.co.uk"));
});

test("un flux envoyé en miettes se lit vite et en entier", () => {
  const recus = [];
  const lire = creerLecteurFlux((message) => recus.push(message));
  const flux = Buffer.from(`data: {"id":1,"texte":"${"é".repeat(300_000)}"}\r\n\r\ndata: {"id":2}\n\n`);
  const debut = performance.now();
  for (let i = 0; i < flux.length; i += 7) lire(flux.subarray(i, i + 7));
  assert.ok(performance.now() - debut < 2000);
  assert.deepEqual(recus.map((m) => m.id), [1, 2]);
  assert.equal(recus[0].texte.length, 300_000);
});

test("un accès répété par un service ne ressort jamais en clair", async (t) => {
  const coffre = await coffreOuvert(dossierEssai(t));
  const cles = ["acces-secret-1", "renouvellement-2", "client-secret-3", "cle-perso-4"];
  coffre.ecrire("connexions", { a: { jetons: { acces: cles[0], renouvellement: cles[1] }, client: { secret: cles[2] } }, b: { cle: cles[3] } });
  assert.equal(masquerSecrets(cles.join(" "), {}, coffre.secrets()), Array(4).fill("[masqué]").join(" "));

  /* Un service de Studio répète la clé RunPod : l'erreur montrée est masquée. */
  const cle = "rpa_REPETEE_PAR_LE_SERVICE";
  const { appeler, entrer } = await ouvrirAgora(t, { env: { RUNPOD_API_KEY: cle }, studio: {
    verifierInactivite: async () => {},
    offre: async () => { throw Object.assign(new Error(`RunPod a répondu : ${cle}`), { statut: 502 }); }
  } });
  await entrer();
  const reponse = await appeler("GET", "/api/studio/offre");
  assert.equal(reponse.corps.erreur, "RunPod a répondu : [masqué]");
});

test("la carte d'accord montre les caractères cachés et les longs vides", async (t) => {
  const faux = await lancerFauxMcp({ titreCreer: "Créer\u200b un design" });
  t.after(() => faux.fermer());
  const c = creerConnexions({ coffre: await coffreOuvert(dossierEssai(t)), local: true, catalogue: [{ id: "faux", nom: "Faux", aide: "", url: faux.adresse }] });
  const contexte = { origine: "http://127.0.0.1:9", session: "s" };
  const { adresse } = await c.agir("connecter", { id: "faux" }, contexte);
  const retour = new URL((await fetch(adresse, { redirect: "manual" })).headers.get("location"));
  await c.agir("retour", Object.fromEntries(retour.searchParams), contexte);
  let vue = "";
  const titre = `Joli${"\n".repeat(60)}\u202eEFFACER\u200b${" ".repeat(200)}fin`;
  await c.pourIA(["creer"]).executer("utiliser_service", { service: "faux", outil: "creer_design", arguments_json: JSON.stringify({ titre, bloc: { texte: "👨‍👩‍👧" }, doublon: { "x\u200b": "CACHÉ", "x[U+200B]": "montré" }, fin: { [`a${" ".repeat(60)}b`]: `ok\u{e0101}${" ".repeat(70)}\u2800` } }) },
    { etat: { faites: 0 }, confirmer: async (demande) => { vue = JSON.stringify(demande); return false; } });
  assert.ok(vue.includes("bloc : {\\n     \\\"texte\\\": \\\"👨‍👩‍👧\\\"\\n    }"), vue);
  for (const attendu of ["59 lignes vides", "[U+202E]EFFACER[U+200B]", "[200 espaces]", "a [60 espaces] b", "ok[U+E0101] [70 espaces] [U+2800]", "CACHÉ", "Créer[U+200B] un design"]) assert.ok(vue.includes(attendu), `${attendu} dans ${vue}`);
});

test("un fichier de réglages mal rempli est mis de côté, sans bloquer la page", async (t) => {
  const dossier = dossierEssai(t);
  writeFileSync(join(dossier, "pilotage.json"), JSON.stringify({ economie: true, espaces: [null] }));
  const { appeler, entrer } = await ouvrirAgora(t, { dossier });
  await entrer();
  assert.equal((await appeler("GET", "/api/pilotage")).code, 200);
});

test("le coût enregistré compte, même sans prix connu", (t) => {
  const dossier = dossierEssai(t);
  const message = (modele, coutUsd) => ({ role: "ia", modele, modeleTechnique: `${modele}-inconnu`, quand: new Date().toISOString(), jetons: null, coutUsd });
  writeFileSync(join(dossier, "a.json"), JSON.stringify({ messages: [message("Gemini", 0), message("Qwen", 0.5)] }));
  const { total, partiel } = estimerDepenses(lireActiviteDuJour(dossier));
  assert.deepEqual({ total, partiel }, { total: 0.5, partiel: false });
});

/* La mise en page des réponses, sans navigateur : une page réduite au minimum. */
test("affichage : une ligne piégée ne fige pas la page, les titres restent justes", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../maquette/rendu-code.js", import.meta.url), "utf8");
  const creer = (nom) => ({ nom, enfants: [], style: {}, dataset: {}, classList: { add() {} }, setAttribute() {}, addEventListener() {},
    append(...e) { this.enfants.push(...e); }, appendChild(e) { this.enfants.push(e); return e; },
    get texte() { return this.enfants.map((e) => e.texte || e.textContent || (typeof e === "string" ? e : "")).join(""); } });
  const fenetre = {};
  new Function("window", "document", "URL", source)(fenetre, { createElement: creer, createDocumentFragment: () => creer("morceaux"), getElementById: () => creer("style"), head: creer("head"), body: creer("body") }, { createObjectURL: () => "blob:essai", revokeObjectURL() {} });
  const rendre = (texte) => { const page = creer("page"); fenetre.AgoraRendu.remplir(page, texte); return page.enfants[0].enfants.map((e) => [e.nom, e.texte]); };

  assert.deepEqual(rendre("## Titre ##\n# C#\n#sans"), [["h4", "Titre"], ["h3", "C#"], ["p", "#sans"]]);
  assert.deepEqual(rendre("a | b\n:-- | --:\n1 | 2").map(([, t]) => t), ["ab12"]);
  assert.deepEqual(rendre("a | b\n-- | x"), [["p", "a | b-- | x"]]);
  assert.deepEqual(rendre("Voir `a` et ``b`` sur https://exemple.org/x!."), [["p", "Voir a et b sur https://exemple.org/x!."]]);
  const N = 100_000;
  for (const piege of [`# a${" ".repeat(N)}b`, `#${" ".repeat(N)}`, `# ${" #".repeat(N / 2)}b`, "`".repeat(N), "[a](".repeat(N / 4), "**a".repeat(N / 3), `|-|\n${"|-".repeat(N / 2)}x`, `${">".repeat(5000)} a`, `${"- ".repeat(N / 2)}x`,
    `|\n${" ".repeat(650)}-${" ".repeat(N)}x|`, `- ${" ".repeat(N)}x\u2028y`, "<svg ".repeat(N), `${"<svg ".repeat(N)}>`, "<svg>".repeat(N), `${"<svg></svg>".repeat(N / 5)}${"x".repeat(2 * N)}`, `<?xml${" ".repeat(N)}`, `\`\`\`xml\n<?xml${" ".repeat(N)}`,
    `http://x${"!".repeat(19_900)}a\n`.repeat(20), `${"`".repeat(19_990)}\n`.repeat(20), `${"`a``b".repeat(3900)}\n`.repeat(20), `${"**a".repeat(6600)}\n`.repeat(20), `${"[a".repeat(9900)}\n`.repeat(20), `${"*a ".repeat(6600)}\n`.repeat(20),
    Array.from({ length: 1500 }, (_, k) => `${"  ".repeat(k)}- a`).join("\n"), "```\n".repeat(N / 4), "- a\n\n".repeat(N / 5), `${"|".repeat(N)}\n${"-|".repeat(N / 2)}`]) {
    const depart = performance.now();
    rendre(piege);
    assert.ok(performance.now() - depart < 3000, `${JSON.stringify(piege.slice(0, 12))}… : ${Math.round(performance.now() - depart)} ms`);
  }
});
