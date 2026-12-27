import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { creerSkills, nomSkill, noteSkill } from "./skills.mjs";

const statut = (code) => (erreur) => erreur.statut === code;

test("skills : vide au départ, puis ajouter, changer, demander, effacer", (t) => {
  const base = mkdtempSync(join(tmpdir(), "agora-skills-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const skills = creerSkills(join(base, "skills"));
  assert.deepEqual(skills.liste(), []);
  const s = skills.enregistrer({ titre: "Résumé d'été", description: "Court\nname: autre", texte: "Trois lignes." });
  assert.deepEqual(s, { nom: "resume-d-ete", titre: "Résumé d'été", description: "Court name: autre", texte: "Trois lignes." });
  if (process.platform !== "win32") assert.equal(statSync(join(base, "skills", s.nom, "SKILL.md")).mode & 0o777, 0o600);
  assert.throws(() => skills.enregistrer({ titre: "Résumé d'été", texte: "x" }), statut(409));
  assert.equal(skills.enregistrer({ nom: s.nom, titre: "Résumé", texte: "Deux lignes." }).texte, "Deux lignes.");
  assert.equal(skills.demande("/resume-d-ete voici le texte").texte, "Deux lignes.");
  assert.equal(skills.demande("parle de /resume-d-ete"), null);
  assert.equal(skills.demande("/inconnu bonjour"), null);
  assert.match(noteSkill(skills.lire(s.nom)), /Deux lignes\./);
  assert.equal(noteSkill(null), "");
  skills.effacer({ nom: s.nom });
  assert.deepEqual(skills.liste(), []);
});

test("skills : aucun chemin ne sort du dossier", (t) => {
  const base = mkdtempSync(join(tmpdir(), "agora-skills-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  mkdirSync(join(base, "ailleurs"));
  writeFileSync(join(base, "ailleurs", "SKILL.md"), "secret");
  const skills = creerSkills(join(base, "skills"));
  assert.equal(skills.lire("../ailleurs"), null);
  assert.throws(() => skills.effacer({ nom: "../ailleurs" }), statut(404));
  assert.throws(() => skills.enregistrer({ nom: "../ailleurs", titre: "x", texte: "y" }), statut(400));
  assert.throws(() => skills.enregistrer({ titre: "!!!", texte: "y" }), statut(400));
  assert.throws(() => skills.enregistrer({ titre: "Long", texte: "y".repeat(12_001) }), statut(413));
  assert.throws(() => creerSkills(null).enregistrer({ titre: "x", texte: "y" }), statut(500));
});

test("skills de départ : quatre, simples et lisibles", () => {
  const depart = creerSkills(fileURLToPath(new URL("../skills-depart", import.meta.url))).liste();
  assert.equal(depart.length, 4);
  for (const s of depart) assert.ok(s.titre && s.description && s.texte.length > 80 && s.nom === nomSkill(s.titre), s.nom);
});
