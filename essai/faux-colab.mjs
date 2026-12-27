#!/usr/bin/env node
/* Faux outil Colab : mêmes messages que google-colab-cli 0.8.1, aucun réseau,
   aucune machine, aucun coût. Sert aux tests et au serveur d'essai. */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const [commande, ...args] = process.argv.slice(2);
const f = (nom) => join(process.env.HOME, nom);
const option = (nom) => (args.includes(nom) ? args[args.indexOf(nom) + 1] : null);
const dire = (t) => process.stdout.write(`${t}\n`);
const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
const entree = async () => { let t = ""; for await (const m of process.stdin) t += m; return t; };
if (Object.keys(process.env).some((k) => /API_KEY|SECRET/.test(k))) { dire("fuite de clé"); process.exit(9); }
const sortir = (texte, code = 1) => { process.stderr.write(`${texte}\n`); process.exit(code); };

if (!existsSync(f("jeton")) && commande !== "logout") {
  process.stderr.write("\nTo authorize colab-cli, visit this URL in any browser:\n\n  https://accounts.google.com/o/oauth2/auth?essai=1\n\n");
  process.stdout.write("Enter the authorization code: ");
  const code = (await entree()).trim();
  if (!code) sortir("[colab] Warning: failed to fetch compute-unit info: EOF when reading a line");
  if (!code.startsWith("bon")) sortir("[colab] Warning: failed to fetch compute-unit info: invalid_grant");
  writeFileSync(f("jeton"), "essai");
}
const machine = existsSync(f("machine")) ? readFileSync(f("machine"), "utf8") : null;
if (commande === "usage") {
  dire(`Current balance: ${existsSync(f("pauvre")) ? "0.00" : "92.40"} compute units\nUsage rate: ${machine ? "1.76" : "0.00"}/hr\nActive assignments: ${machine ? 1 : 0}`);
} else if (commande === "sessions") {
  if (existsSync(f("panne"))) sortir("[colab] Backend returned HTTP 503");
  dire(machine ? `[agora] gpu-essai | Hardware: ${machine} | Shape: Standard | Variant: GPU` : "[colab] No active sessions found on server.");
} else if (commande === "new") {
  await attendre(400);
  if (option("--gpu") === "H100") sortir("[colab] Backend rejected accelerator 'H100'. You may not have quota");
  writeFileSync(f("machine"), option("--gpu") ?? "CPU");
  dire("[colab] Creating session 'agora'...\n[colab] Session READY.");
} else if (commande === "exec") {
  const code = await entree();
  if (/raise/.test(code)) sortir("ValueError: essai");
  dire("Début du travail");
  for (let i = 0; i < (/long/.test(code) ? 200 : 4); i += 1) {
    if (existsSync(f("interrompre"))) { rmSync(f("interrompre")); sortir("KeyboardInterrupt"); }
    await attendre(100);
  }
  dire(`Tesla ${machine}, 15360 MiB\nTerminé.`);
  if (/image/.test(code)) writeFileSync(option("--output-image"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
} else if (commande === "restart-kernel") writeFileSync(f("interrompre"), "1");
else if (commande === "url") dire("https://colab.research.google.com/notebooks/empty.ipynb?dbu=essai");
else if (commande === "download") {
  const [distant, local] = args.slice(-2);
  if (!/^resultat/.test(distant)) sortir("[colab] Error: 404");
  writeFileSync(local, "a;b\n1;2\n");
} else if (commande === "stop") { if (!existsSync(f("coince"))) rmSync(f("machine"), { force: true }); dire("[colab] Session terminated."); }
else if (commande === "logout") rmSync(f("jeton"), { force: true });
else if (commande === "ls") dire(`ls ${args.join(" ")}`);
