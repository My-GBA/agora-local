/* Lance Agora sur cet ordinateur : mot de passe au premier lancement, puis la
   page s'ouvre dans le navigateur. Tout reste dans le dossier ~/.agora. */
import { spawn, spawnSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dire = (texte) => process.stdout.write(`${texte}\n`);
if (Number(process.versions.node.split(".")[0]) < 22) {
  dire("Agora a besoin de Node.js 22 ou plus récent. Télécharge-le sur https://nodejs.org puis recommence.");
  process.exit(1);
}
const { hacherMotDePasse, lireMasque } = await import("./serveur/mot-de-passe.mjs");
const { ecrirePrive } = await import("./serveur/disque.mjs");
const { ouvrirAdresse, preparer } = await import("./serveur/systeme.mjs");

const donnees = process.env.AGORA_DONNEES || join(homedir(), ".agora");
mkdirSync(donnees, { recursive: true, mode: 0o700 });
chmodSync(donnees, 0o700);
const ici = (nom) => join(donnees, nom);

/* ---------- Déjà ouverte ? ---------- */
const ouvrirPage = (adresse) => { if (!process.env.AGORA_SANS_PAGE) ouvrirAdresse(adresse); };
/* « ouverte.json » dit où est l'Agora déjà ouverte. Un autre programme pourrait
   avoir pris sa place : elle doit le prouver avec un secret écrit là, sinon on
   n'envoie jamais la personne taper son mot de passe ailleurs. */
const marque = ici("ouverte.json");
async function dejaOuverte() {
  try {
    const { adresse, secret } = JSON.parse(readFileSync(marque, "utf8"));
    const defi = randomBytes(16).toString("hex");
    const reponse = await fetch(`${adresse}/api/presence?defi=${defi}`, { signal: AbortSignal.timeout(2000), redirect: "error" });
    const { preuve } = await reponse.json();
    return preuve === createHmac("sha256", secret).update(defi).digest("hex") ? adresse : null;
  } catch {
    return null;
  }
}
const ouverte = await dejaOuverte();
if (ouverte) {
  dire(`Agora est déjà ouverte : ${ouverte}`);
  ouvrirPage(ouverte);
  process.exit(0);
}

/* ---------- Mot de passe ---------- */
const fichierHash = ici("mot-de-passe.hash");
if (!existsSync(fichierHash)) {
  if (!process.stdin.isTTY) {
    dire("Lance Agora depuis une fenêtre de Terminal la première fois, pour choisir ton mot de passe.");
    process.exit(1);
  }
  dire("Bienvenue dans Agora. Choisis un mot de passe (8 caractères au moins).");
  dire("Rien ne s'affiche quand tu tapes, c'est normal. Garde-le bien.");
  const saisir = (question) => lireMasque(question).catch(() => { dire("Arrêté. Relance Agora quand tu veux."); process.exit(1); });
  for (;;) {
    const premier = await saisir("Mot de passe : ");
    if (premier.length < 8) { dire("Trop court. Il faut 8 caractères au moins."); continue; }
    if (premier !== await saisir("Encore une fois : ")) { dire("Les deux ne sont pas pareils. Recommence."); continue; }
    ecrirePrive(fichierHash, hacherMotDePasse(premier));
    break;
  }
}

/* ---------- Port libre ---------- */
const libre = (port) => new Promise((resoudre) => {
  const essai = createServer().once("error", () => resoudre(false));
  essai.listen(port, "127.0.0.1", () => essai.close(() => resoudre(true)));
});
let port = 8790;
while (port < 8810 && !(await libre(port))) port += 1;

/* ---------- Quatre skills simples, la première fois seulement ---------- */
if (!existsSync(ici("skills"))) cpSync(fileURLToPath(new URL("./skills-depart", import.meta.url)), ici("skills"), { recursive: true });

/* ---------- Réglages : aucune clé d'un autre programme. Ceux de CONTRIBUTING.md passent. ---------- */
const REGLAGE = /^(CLAUDE_CONFIG_DIR|CODEX_HOME|AGORA_((GEMINI|DEEPSEEK|QWEN)_MODEL|PRIX|DELAI_SECONDES|HISTORIQUE_MAX|MEDIA_MAX_MO|STUDIO_[A-Z_]+))$/;
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([nom]) => REGLAGE.test(nom) || !/^(AGORA_|ANTHROPIC_|CLAUDE|OPENAI_|CODEX_)|_(API_KEY|TOKEN|SECRET)$/i.test(nom)));
const secret = randomBytes(32).toString("hex");
Object.assign(env, {
  AGORA_PORT: String(port),
  AGORA_PREUVE: secret,
  AGORA_CONFIG_DIR: donnees
});

const installee = (commande) => {
  try {
    return !spawnSync(...preparer(commande, ["--version"], env), { stdio: "ignore", env }).error;
  } catch {
    return false;
  }
};
const absents = [];
for (const [commande, nom] of [["claude", "Claude"], ["codex", "Codex"]]) {
  if (!installee(commande)) {
    absents.push(commande);
    dire(`${nom} n'est pas installé. Les autres IA marchent quand même (voir README.md).`);
  }
}

env.AGORA_ABSENTS = absents.join(",");

const adresse = `http://127.0.0.1:${port}`;
/* Le canal « ipc » relie les deux programmes : si l'un s'arrête, l'autre aussi. */
const serveur = spawn(process.execPath, [fileURLToPath(new URL("./serveur/serveur.mjs", import.meta.url))], { env, stdio: ["ignore", "ignore", "inherit", "ipc"] });
let demande = false;
serveur.on("exit", (code) => {
  rmSync(marque, { force: true });
  if (code === null && !demande) dire("Agora s'est arrêtée toute seule. Rouvre-la.");
  process.exit(code ?? (demande ? 0 : 1));
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => { demande = true; serveur.kill("SIGTERM"); });
serveur.once("message", () => {
  ecrirePrive(marque, JSON.stringify({ adresse, secret }));
  dire(`\nAgora est ouverte : ${adresse}`);
  dire("Laisse cette fenêtre ouverte. Pour arrêter Agora, ferme-la.");
  ouvrirPage(adresse);
});
