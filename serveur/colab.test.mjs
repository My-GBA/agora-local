/* Tests de Google Colab avec un faux outil : aucune machine, aucun coût. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import vraiTest from "node:test";
import { dossierEssai } from "../essai/agora-essai.mjs";
import { fileURLToPath } from "node:url";
import { creerColab, lireMachine, lireSolde } from "./colab.mjs";

/* L'outil de Google n'existe pas pour Windows. */
const WINDOWS = process.platform === "win32";
const test = (nom, faire) => vraiTest(nom, { skip: WINDOWS }, faire);

const FAUX = fileURLToPath(new URL("../essai/faux-colab.mjs", import.meta.url));
const PATH = `${dirname(process.execPath)}:/usr/bin:/bin`;
const medias = { enregistrerOctets: async (nom, octets) => (/\.(png|csv)$/.test(nom) ? { nom, taille: octets.length } : null) };
const neuf = () => {
  const dossier = dossierEssai(null, "colab");
  return { dossier, colab: creerColab({ env: { PATH, AGORA_COLAB_CLI: FAUX, OPENROUTER_API_KEY: "secret" }, dossier, medias }) };
};
const connecte = async () => {
  const x = neuf();
  await x.colab.connecter();
  await x.colab.valider("bon/code-1234567");
  return x;
};
const statut = (code) => (erreur) => erreur.statut === code;

test("sans l'outil installé, l'état le dit et rien ne casse", async () => {
  const colab = creerColab({ env: { PATH: "", AGORA_COLAB_CLI: "/absent" }, dossier: tmpdir() });
  assert.equal((await colab.etat()).installe, false);
  await assert.rejects(colab.connecter(), statut(503));
});

vraiTest("Windows : l'outil n'existe pas, on le dit et rien ne se télécharge", async () => {
  const chercher = () => assert.fail("aucun téléchargement");
  const colab = creerColab({ env: { PATH, AGORA_COLAB_CLI: FAUX }, dossier: dossierEssai(null, "colab"), windows: true, installationOptions: { chercher } });
  const etat = await colab.etat();
  assert.deepEqual([etat.installe, etat.sansWindows, etat.installation], [false, true, null]);
  assert.throws(() => colab.installer(), statut(409));
  await assert.rejects(colab.connecter(), statut(503));
});

/* Une fausse archive uv : aucun téléchargement. */
function fausseInstallation(script) {
  const dossier = join(dossierEssai(null, "colab pose"), "avec espace");
  const source = dossierEssai(null, "colab-uv");
  mkdirSync(join(source, "uv-essai"));
  writeFileSync(join(source, "uv-essai", "uv"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  const octets = execFileSync("/usr/bin/tar", ["-czf", "-", "-C", source, "uv-essai"]);
  const appels = [];
  const options = { plateforme: "essai", empreintes: { essai: ["essai", createHash("sha256").update(octets).digest("hex")] }, chercher: async (url) => { appels.push(url); return new Response(octets); } };
  const ouvrir = (plus = {}) => creerColab({ env: { PATH: "/usr/bin:/bin", HOME: source, OPENROUTER_API_KEY: "secret" }, dossier, installationOptions: { ...options, ...plus } });
  return { dossier, source, appels, ouvrir };
}
const finie = async (colab) => {
  for (let i = 0; i < 200; i += 1) {
    const etat = await colab.etat();
    if (!etat.installation) return etat;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("installation sans fin");
};

test("installation : une seule à la fois, dans le dossier d'Agora, sans clé, version fixe", async () => {
  const { dossier, appels, ouvrir } = fausseInstallation('env > "$HOME/env.txt"; echo "$@" >> "$HOME/appels.txt"; sleep 0.4; mkdir -p "$UV_TOOL_BIN_DIR" "$UV_CACHE_DIR"; ln -s /usr/bin/true "$UV_TOOL_BIN_DIR/colab"');
  const colab = ouvrir();
  colab.installer();
  colab.installer();
  assert.equal(typeof (await colab.etat()).installation.pourcent, "number");
  const etat = await finie(colab);
  colab.installer();
  assert.equal(etat.installe, true);
  assert.equal(etat.souciInstallation, "");
  assert.equal(appels.length, 1);
  assert.match(readFileSync(join(dossier, "appels.txt"), "utf8"), /^tool install .*google-colab-cli==0\.8\.1 --with keyrings\.alt\n$/);
  const vu = readFileSync(join(dossier, "env.txt"), "utf8");
  assert.doesNotMatch(vu, /secret/);
  for (const nom of ["UV_TOOL_BIN_DIR", "UV_TOOL_DIR", "UV_CACHE_DIR", "UV_PYTHON_INSTALL_DIR", "HOME"]) assert.ok(vu.includes(`${nom}=${dossier}`), nom);
  assert.equal(existsSync(join(dossier, "cache")), false, "rien d'inutile ne reste");
});

test("installation : un échec se dit, même plus tard, et on peut recommencer", async () => {
  const { dossier, ouvrir } = fausseInstallation('mkdir -p "$UV_CACHE_DIR"; [ -f "$HOME/pret" ] || exit 1; mkdir -p "$UV_TOOL_BIN_DIR"; ln -s /usr/bin/true "$UV_TOOL_BIN_DIR/colab"');
  const colab = ouvrir();
  colab.installer();
  assert.match((await finie(colab)).souciInstallation, /Réessaie/);
  assert.match((await colab.etat()).souciInstallation, /Réessaie/);
  assert.equal(existsSync(join(dossier, "cache")), true, "le téléchargement est gardé");
  writeFileSync(join(dossier, "pret"), "");
  colab.installer();
  assert.equal((await finie(colab)).installe, true);

  const faux = ouvrir({ chercher: async () => new Response("autre chose") });
  rmSync(join(dossier, "bin"), { recursive: true });
  faux.installer();
  assert.match((await finie(faux)).souciInstallation, /pas le bon/);
  const coupe = ouvrir({ chercher: async () => { throw new Error("réseau"); } });
  coupe.installer();
  assert.match((await finie(coupe)).souciInstallation, /connexion internet/);
});

test("installation : fermer Agora arrête aussi ce que l'installeur a lancé", async () => {
  const { dossier, ouvrir } = fausseInstallation('sleep 60 & echo $! > "$HOME/enfant"; wait');
  const colab = ouvrir();
  colab.installer();
  const fichier = join(dossier, "enfant");
  for (let i = 0; i < 100 && !(existsSync(fichier) && readFileSync(fichier, "utf8").trim()); i += 1) await new Promise((r) => setTimeout(r, 50));
  const enfant = Number(readFileSync(fichier, "utf8"));
  assert.ok(enfant > 1);
  colab.fermer();
  await new Promise((r) => setTimeout(r, 300));
  assert.throws(() => process.kill(enfant, 0));
});

test("connexion : adresse Google, mauvais code refusé, bon code accepté, compte séparé", async () => {
  const { colab, dossier } = neuf();
  assert.equal((await colab.etat()).connecte, false);
  assert.match((await colab.connecter()).adresse, /^https:\/\/accounts\.google\.com\//);
  await assert.rejects(colab.valider("mauvais-code-123"), statut(400));
  await assert.rejects(colab.valider("bon-code-1234567"), statut(409));
  await colab.connecter();
  await colab.valider("bon/code-1234567");
  const etat = await colab.etat();
  assert.equal(etat.connecte, true);
  assert.equal(etat.compte.solde, 92.4);
  assert.equal(statSync(dossier).mode & 0o777, 0o700);
  assert.equal((await neuf().colab.etat()).connecte, false, "une autre personne n'hérite pas du compte");
});

test("location : jamais sans confirmation ni sans solde, une seule machine", async () => {
  const { colab, dossier } = await connecte();
  await assert.rejects(colab.louer("T4"), statut(400));
  await assert.rejects(colab.louer("RTX", true), statut(400));
  await assert.rejects(colab.lancer("print(1)"), statut(409));
  writeFileSync(join(dossier, "pauvre"), "1");
  await assert.rejects(colab.louer("T4", true), statut(402));
  const { colab: autre } = await connecte();
  await assert.rejects(autre.louer("H100", true), /pas droit/);
  await autre.louer("T4", true);
  assert.equal((await autre.etat()).machine.carte, "T4");
  await assert.rejects(autre.louer("T4", true), statut(409));
  await assert.rejects(autre.deconnecter(), statut(409));
});

/* Lance un code et attend sa fin, comme la page. */
async function travailler(colab, code) {
  await colab.lancer(code);
  for (;;) {
    const travail = (await colab.etat()).travaux[0];
    if (travail.statut !== "en-cours") return travail;
    await new Promise((r) => setTimeout(r, 30));
  }
}

test("travail : sortie, image, erreur, interruption, fichier, arrêt vérifié", async () => {
  const { colab, dossier } = await connecte();
  await colab.louer("T4", true);
  let travail = await travailler(colab, "image()");
  assert.equal(travail.statut, "fini");
  assert.match(travail.sortie, /Tesla T4/);
  assert.equal(travail.medias.length, 1);
  travail = await travailler(colab, "raise ValueError");
  assert.equal(travail.statut, "erreur");
  const long = travailler(colab, "long()");
  await new Promise((r) => setTimeout(r, 400));
  await assert.rejects(colab.lancer("print(2)"), statut(409));
  await colab.interrompre();
  assert.equal((await long).statut, "interrompu");
  assert.equal((await colab.recuperer("resultat.csv")).nom, "resultat.csv");
  await assert.rejects(colab.recuperer("absent.csv"), statut(404));
  await assert.rejects(colab.recuperer("--session"), statut(400));
  assert.match(await colab.adresse(), /^https:\/\/colab\.research\.google\.com\//);
  writeFileSync(join(dossier, "coince"), "1");
  await assert.rejects(colab.arreter(), /pas arrêtée/);
});

test("Google ne répond pas : ni location, ni déconnexion, et l'écran le sait", async () => {
  const { colab, dossier } = await connecte();
  await colab.louer("T4", true);
  writeFileSync(join(dossier, "panne"), "1");
  const etat = await colab.etat({ force: true });
  assert.equal(etat.machine, null);
  assert.equal(etat.inconnu, true);
  await assert.rejects(colab.louer("A100", true), statut(503));
  await assert.rejects(colab.deconnecter(), statut(503));
  rmSync(join(dossier, "panne"));
  assert.equal((await colab.etat({ force: true })).machine.carte, "T4");
  writeFileSync(join(dossier, "panne"), "1");
  await assert.rejects(colab.arreter(), /pas arrêtée/, "arrêt non vérifié : on ne dit pas « arrêtée »");
});

test("arrêter pendant un travail libère la machine suivante", async () => {
  const { colab } = await connecte();
  await colab.louer("T4", true);
  await colab.lancer("long()");
  await new Promise((r) => setTimeout(r, 300));
  await colab.arreter();
  assert.equal((await colab.etat()).travaux[0].statut, "interrompu");
  await colab.louer("L4", true);
  assert.equal((await travailler(colab, "print(1)")).statut, "fini");
});

test("lecture des réponses de l'outil", () => {
  assert.deepEqual(lireSolde("Current balance: 5.10 compute units\nUsage rate: 1.96/hr\nActive assignments: 1"), { solde: 5.1, parHeure: 1.96, machines: 1 });
  assert.equal(lireSolde("erreur"), null);
  assert.equal(lireMachine("[autre] x | Hardware: T4"), null);
});
