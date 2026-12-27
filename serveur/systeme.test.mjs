/* Trouver, lancer et arrêter un programme sur les trois systèmes. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { dossierEssai } from "../essai/agora-essai.mjs";
import { permissionsRefus } from "./ia/environnement.mjs";
import { lancerCommandeProcessus } from "./ia/processus.mjs";
import { arreterArbre, lireRaccourciNpm, preparer, WINDOWS } from "./systeme.mjs";

const NPM = (cible, noeud = "") => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & ${noeud}"%dp0%\\${cible}"   %*\r\n`;

test("raccourci npm : le vrai programme est lancé, jamais l'interprète de Windows", () => {
  const exe = lireRaccourciNpm(NPM("node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"), "racine");
  assert.deepEqual(exe, { commande: join("racine", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe"), avant: [] });
  const js = lireRaccourciNpm(NPM("node_modules\\@openai\\codex\\bin\\codex.js", '"%_prog%"  '), "racine");
  assert.deepEqual(js, { commande: process.execPath, avant: [join("racine", "node_modules", "@openai", "codex", "bin", "codex.js")] });
  assert.equal(lireRaccourciNpm("@echo off\r\necho bonjour %*", "racine"), null);
});

test("chercher une commande comme Windows : dossier trouvé, raccourci suivi, absence dite", () => {
  const dossier = dossierEssai(null, "chemins avec espace");
  const npm = join(dossier, "npm");
  mkdirSync(join(npm, "node_modules"), { recursive: true });
  writeFileSync(join(npm, "essai.cmd"), NPM("node_modules\\essai.js", '"%_prog%"  '));
  writeFileSync(join(npm, "node_modules", "essai.js"), "");
  writeFileSync(join(npm, "autre.cmd"), "@echo off\r\ndel %1");
  const env = { Path: "relatif", APPDATA: dossier };
  assert.deepEqual(preparer("essai", ["a & b"], env, true), [process.execPath, [join(npm, "node_modules", "essai.js"), "a & b"]]);
  for (const absent of ["autre", "rien"]) assert.throws(() => preparer(absent, [], env, true), { code: "ENOENT" });
  assert.deepEqual(preparer("essai", ["x"], {}, false), ["essai", ["x"]]);
});

test("Windows, pour de vrai : une commande posée par npm reçoit ses arguments intacts", { skip: !WINDOWS }, async () => {
  const dossier = dossierEssai(null, "vrai");
  mkdirSync(join(dossier, "npm"));
  writeFileSync(join(dossier, "npm", "essai.cmd"), NPM("essai.js", '"%_prog%"  '));
  writeFileSync(join(dossier, "npm", "essai.js"), "process.stdout.write(JSON.stringify(process.argv.slice(2)))");
  const args = ['{"a":"b c"}', "", "100%PATH%", "x & calc", "é"];
  const r = await lancerCommandeProcessus({ commande: "essai", arguments: args, entree: "", dossier, env: { ...process.env, APPDATA: dossier } });
  assert.deepEqual(JSON.parse(r.sortie), args);
  await assert.rejects(lancerCommandeProcessus({ commande: "programme-absent-agora", arguments: [], entree: "", dossier }), { code: "ENOENT" });
});

test("arrêter un programme arrête aussi ce qu'il a lancé", async () => {
  const fichier = join(dossierEssai(null, "arbre"), "enfant");
  const code = `const c=require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});require("fs").writeFileSync(${JSON.stringify(fichier)},String(c.pid));setInterval(()=>{},1000)`;
  const parent = spawn(process.execPath, ["-e", code], { stdio: "ignore", detached: !WINDOWS });
  let enfant = 0;
  for (let i = 0; i < 100 && !enfant; i += 1) {
    await new Promise((r) => setTimeout(r, 50));
    try { enfant = Number(readFileSync(fichier, "utf8")); } catch { /* pas encore */ }
  }
  assert.ok(enfant);
  arreterArbre(parent);
  for (let i = 0; i < 40; i += 1) {
    try { process.kill(enfant, 0); } catch { return; }
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail("l'enfant tourne encore");
});

test("le dossier des clés est refusé à Claude, dans l'écriture qu'il attend", () => {
  const refus = JSON.parse(permissionsRefus([WINDOWS ? "C:\\Users\\Zoé\\.agora" : "/home/zoe/.agora"])).permissions.deny;
  assert.ok(refus.includes(WINDOWS ? "Read(//c/Users/Zoé/.agora/**)" : "Read(//home/zoe/.agora/**)"), refus.join());
});
