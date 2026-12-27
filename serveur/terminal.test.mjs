/* Tests du terminal d'Agora : vrai Bash, sans clé, un seul à la fois,
   fermeture après inactivité, session et origine obligatoires. */
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { HOTE, lireConfiguration } from "./configuration.mjs";
import { creerServeur } from "./serveur.mjs";
import { hacherMotDePasse } from "./mot-de-passe.mjs";
import { creerTerminal, environnementTerminal, MESSAGES } from "./terminal.mjs";
import { creerMedias } from "./medias.mjs";

const require = createRequire(import.meta.url);
const WINDOWS = process.platform === "win32";
/* Chaque shell a sa langue : zsh ou Bash d'un côté, PowerShell de l'autre. */
const calcul = (nom, somme) => (WINDOWS ? `"${nom}-$(${somme})"\r` : `echo ${nom}-$((${somme}))\r`);
const SECRET = "cle-secrete-de-test-123";

/* Une fausse réponse HTTP qui garde tout ce que le terminal envoie. */
function faussePage() {
  const page = new EventEmitter();
  page.morceaux = [];
  page.destroyed = false;
  page.writableEnded = false;
  page.writeHead = () => {};
  page.write = (texte) => page.morceaux.push(texte);
  page.end = () => {
    page.writableEnded = true;
    page.emit("close");
  };
  page.texte = () => {
    let sortie = "";
    for (const morceau of page.morceaux) {
      for (const ligne of morceau.split("\n")) {
        if (!ligne.startsWith("data: ")) continue;
        try {
          const donnees = JSON.parse(ligne.slice(6));
          if (donnees.d) sortie += Buffer.from(donnees.d, "base64").toString("utf8");
          if (donnees.raison) sortie += `[fin:${donnees.raison}]`;
        } catch {
          /* ligne vide */
        }
      }
    }
    return sortie;
  };
  return page;
}

async function attendre(condition, delai = 8000) {
  const fin = Date.now() + delai;
  while (Date.now() < fin) {
    if (condition()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

/* Le terminal annonce qu'il attend une commande. Une frappe envoyée avant serait perdue,
   et un shell fermé avant laisse son verrou d'historique 10 secondes au suivant. */
const pret = async (page) => assert.ok(await attendre(() => (WINDOWS ? /PS [A-Z]:\\[^>]*>/.test(page.texte()) : page.texte().includes("\x1b[?2004h")), WINDOWS ? 30_000 : 8000), page.texte());

test("environnement du terminal : aucune clé, et les commandes de la personne trouvées", () => {
  const env = environnementTerminal({
    DEEPSEEK_API_KEY: SECRET,
    AGORA_GITHUB_TOKEN: SECRET,
    AGORA_MOT_DE_PASSE_HASH: SECRET,
    LANG: "fr_CH.UTF-8"
  });
  assert.ok(!JSON.stringify(env).includes(SECRET));
  if (WINDOWS) return assert.ok(env.SystemRoot ?? env.SYSTEMROOT);
  assert.ok(env.PATH.split(":")[0].endsWith("/.local/bin"));
  assert.equal(env.SHELL, process.platform === "darwin" ? "/bin/zsh" : "/bin/bash");
  assert.equal(env.LANG, "fr_CH.UTF-8");
});

test("terminal : vrai Bash, sans clé, pas en administrateur", async (t) => {
  const terminal = creerTerminal({ env: { DEEPSEEK_API_KEY: SECRET } });
  t.after(() => terminal.fermer());
  assert.deepEqual(terminal.ouvrir({ colonnes: 80, lignes: 24 }), { ok: true, nouveau: true });
  const page = faussePage();
  terminal.flux({}, page);
  await pret(page);
  terminal.ecrire(WINDOWS ? '"cle:[$env:DEEPSEEK_API_KEY]"; "FIN-$(40+2)"\r' : "echo \"cle:[$DEEPSEEK_API_KEY]\"; echo \"id:$(id -u)\"; echo FIN-$((40+2))\r");
  assert.ok(await attendre(() => page.texte().includes("FIN-42")), page.texte());
  const texte = page.texte();
  assert.ok(texte.includes("cle:[]"));
  assert.ok(!texte.includes(SECRET));
  assert.ok(!texte.includes("id:0\r"));
});

test("terminal : un seul à la fois, et une commande collée ne part pas toute seule", { skip: WINDOWS }, async (t) => {
  const terminal = creerTerminal();
  t.after(() => terminal.fermer());
  assert.equal(terminal.ouvrir().nouveau, true);
  assert.equal(terminal.ouvrir().nouveau, false);
  const page = faussePage();
  terminal.flux({}, page);
  await pret(page);
  /* Collage protégé : la ligne attend Entrée. */
  terminal.ecrire("\x1b[200~echo COLLE-$((1+1))\x1b[201~");
  await new Promise((r) => setTimeout(r, 1200));
  assert.ok(!page.texte().includes("COLLE-2"), page.texte());
  terminal.ecrire("\r");
  assert.ok(await attendre(() => page.texte().includes("COLLE-2")), page.texte());
});

test("terminal : fermé quand la session Agora n'est plus valide", async (t) => {
  const terminal = creerTerminal({ verificationSession: 100 });
  t.after(() => terminal.fermer());
  terminal.ouvrir();
  const page = faussePage();
  let valide = true;
  terminal.flux({}, page, () => valide);
  await pret(page);
  valide = false;
  assert.ok(await attendre(() => page.texte().includes(MESSAGES.session), 3000));
  assert.equal(terminal.etat().ouvert, false);
});

test("terminal : il reste ouvert quand la page est fermée", async (t) => {
  const terminal = creerTerminal();
  t.after(() => terminal.fermer());
  terminal.ouvrir();
  const page = faussePage();
  terminal.flux({}, page);
  await pret(page);
  page.emit("close");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(terminal.etat().ouvert, true);
});

test("terminal : une page qui se reconnecte revoit l'écran sans doublon", async (t) => {
  const terminal = creerTerminal();
  t.after(() => terminal.fermer());
  terminal.ouvrir();
  const premiere = faussePage();
  terminal.flux({}, premiere);
  await pret(premiere);
  terminal.ecrire(calcul("REVU", "3*3"));
  assert.ok(await attendre(() => premiere.texte().includes("REVU-9")));
  const seconde = faussePage();
  terminal.flux({}, seconde);
  assert.ok(premiere.morceaux.some((m) => m.startsWith("event: remplace")));
  assert.ok(seconde.morceaux.some((m) => m.startsWith("event: rejeu") && m.includes("data: ")));
  assert.ok(seconde.texte().includes("REVU-9"));
});

test("terminal : une page qui ne lit plus le met en attente, au lieu de remplir la mémoire", async (t) => {
  const terminal = creerTerminal();
  t.after(() => terminal.fermer());
  terminal.ouvrir();
  const page = faussePage();
  terminal.flux({}, page);
  await pret(page);
  const ecrire = page.write.bind(page);
  let recus = 0;
  page.write = (morceau) => { recus += 1; ecrire(morceau); return false; };
  terminal.ecrire(WINDOWS ? "while(1){'y'*60}\r" : "yes\r");
  assert.ok(await attendre(() => recus > 0));
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(recus < 5, `${recus} morceaux reçus`);
  page.emit("drain");
  assert.ok(await attendre(() => recus > 1));
});

/* ---------- Par le serveur HTTP ---------- */

let jeton = "";

async function demarrer(t) {
  const base = await mkdtemp(join(tmpdir(), "agora-terminal-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const env = { DEEPSEEK_API_KEY: SECRET, AGORA_DEEPSEEK_MODEL: "deepseek-chat" };
  const configuration = { ...lireConfiguration({ ...env, AGORA_CONFIG_DIR: base }), hash: hacherMotDePasse("mot-de-passe-de-test") };
  const terminal = creerTerminal({ env });
  env.AGORA_CONFIG_DIR = base;
  const serveur = creerServeur({
    env,
    configuration,
    lancerCommande: () => Promise.reject(Object.assign(new Error("absent"), { code: "ENOENT" })),
    medias: creerMedias({ dossier: join(base, "medias") }),
    terminal
  });
  await new Promise((resoudre) => serveur.listen(0, HOTE, resoudre));
  t.after(() => new Promise((resoudre) => serveur.close(resoudre)));
  return { port: serveur.address().port, terminal };
}

function poster(port, action, { cookie = "", origine, corps = {} } = {}) {
  const entetes = { "content-type": "application/json" };
  if (cookie) Object.assign(entetes, { cookie, "x-agora-jeton": jeton });
  if (origine) entetes.origin = origine;
  return fetch(`http://${HOTE}:${port}/api/terminal/${action}`, {
    method: "POST",
    headers: entetes,
    body: JSON.stringify(corps)
  });
}

test("terminal par HTTP : connexion obligatoire, origine vérifiée, flux privé", async (t) => {
  const { port, terminal } = await demarrer(t);
  const sans = await poster(port, "ouvrir");
  assert.equal(sans.status, 401);
  const fluxSans = await fetch(`http://${HOTE}:${port}/api/terminal/flux`);
  assert.equal(fluxSans.status, 401);

  const connexion = await fetch(`http://${HOTE}:${port}/api/connexion`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ motDePasse: "mot-de-passe-de-test" })
  });
  const cookie = connexion.headers.getSetCookie()[0].split(";")[0];
  jeton = (await connexion.json()).jeton;

  const etranger = await poster(port, "ouvrir", { cookie, origine: "https://pirate.example" });
  assert.equal(etranger.status, 403);
  assert.equal(terminal.etat().ouvert, false);

  const ouvert = await poster(port, "ouvrir", { cookie, corps: { colonnes: 90, lignes: 20 } });
  assert.equal(ouvert.status, 200);
  assert.equal((await ouvert.json()).nouveau, true);

  const controleur = new AbortController();
  t.after(() => controleur.abort());
  const flux = await fetch(`http://${HOTE}:${port}/api/terminal/flux`, {
    headers: { cookie, "x-agora-jeton": jeton },
    signal: controleur.signal
  });
  assert.equal(flux.status, 200);
  assert.match(flux.headers.get("content-type"), /text\/event-stream/);

  const entree = await poster(port, "entree", { cookie, corps: { texte: calcul("HTTP", "5+5") } });
  assert.equal(entree.status, 200);
  const lecteur = flux.body.getReader();
  let recu = "";
  const fin = Date.now() + 30_000;
  while (Date.now() < fin && !recu.includes(Buffer.from("HTTP-10").toString("base64").slice(0, 6))) {
    const { value, done } = await lecteur.read();
    if (done) break;
    const morceau = Buffer.from(value).toString("utf8");
    for (const ligne of morceau.split("\n")) {
      if (!ligne.startsWith("data: ")) continue;
      try {
        const d = JSON.parse(ligne.slice(6)).d;
        if (d) recu += Buffer.from(d, "base64").toString("utf8");
      } catch {
        /* morceau coupé */
      }
    }
    if (recu.includes("HTTP-10")) break;
  }
  assert.ok(recu.includes("HTTP-10"), recu);
  assert.ok(!recu.includes(SECRET));

  const ferme = await poster(port, "fermer", { cookie });
  assert.equal(ferme.status, 200);
  assert.equal(terminal.etat().ouvert, false);
  const apres = await poster(port, "entree", { cookie, corps: { texte: "ls\r" } });
  assert.equal(apres.status, 409);
});
