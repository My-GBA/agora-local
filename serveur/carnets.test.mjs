import { strict as assert } from "node:assert";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { creerCarnets, ErreurCarnet } from "./carnets.mjs";

async function baseTemporaire(t) {
  const base = await mkdtemp(join(tmpdir(), "agora-carnets-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}

function estErreur(statut, message) {
  return (erreur) => {
    assert.ok(erreur instanceof ErreurCarnet);
    assert.equal(erreur.statut, statut);
    if (message) assert.equal(erreur.message, message);
    return true;
  };
}

test("un carnet inconnu donne une erreur 404", async (t) => {
  const carnets = creerCarnets(await baseTemporaire(t));
  const attendu = estErreur(404, "Carnet introuvable.");
  assert.throws(() => carnets.lire("autre"), attendu);
  assert.throws(() => carnets.modifier("autre", "creer", {}), attendu);
});

test("une idée passe au calendrier puis quitte les idées", async (t) => {
  const carnets = creerCarnets(await baseTemporaire(t));
  const { idees: [idee] } = carnets.modifier("contenu", "idee", {
    titre: " Lancement ",
    marque: " Agora ",
    note: "À préparer"
  });
  const quand = "2026-06-01T08:30:00.000Z";
  const etat = carnets.modifier("contenu", "idee-vers-calendrier", { id: idee.id, quand });

  assert.deepEqual(etat.idees, []);
  assert.equal(etat.calendrier.length, 1);
  const [publication] = etat.calendrier;
  assert.equal(publication.titre, "Lancement");
  assert.equal(publication.marque, "Agora");
  assert.equal(publication.quand, quand);
  assert.equal(publication.statut, "a-faire");
});

test("le calendrier est trié par date de publication", async (t) => {
  const carnets = creerCarnets(await baseTemporaire(t));
  carnets.modifier("contenu", "planifier", {
    quand: "2026-07-01T09:00:00.000Z",
    titre: "Été"
  });
  carnets.modifier("contenu", "planifier", {
    quand: "2026-01-01T09:00:00.000Z",
    titre: "Hiver"
  });
  const { calendrier } = carnets.modifier("contenu", "planifier", {
    quand: "2026-03-01T09:00:00.000Z",
    titre: "Printemps"
  });

  assert.deepEqual(calendrier.map((publication) => publication.titre), ["Hiver", "Printemps", "Été"]);
  assert.ok(calendrier.every((publication) => publication.statut === "a-faire"));
  assert.throws(
    () => carnets.modifier("contenu", "planifier", { quand: "bientôt", titre: "Invalide" }),
    estErreur(400)
  );
});

test("un statut de publication invalide est refusé", async (t) => {
  const carnets = creerCarnets(await baseTemporaire(t));
  const { calendrier: [publication] } = carnets.modifier("contenu", "planifier", {
    quand: "2026-05-01T09:00:00.000Z",
    titre: "Annonce"
  });
  assert.throws(
    () => carnets.modifier("contenu", "statut", { id: publication.id, statut: "archive" }),
    estErreur(400)
  );
  assert.throws(
    () => carnets.modifier("contenu", "planifier", {
      quand: "2026-06-01T09:00:00.000Z",
      titre: "Autre",
      statut: "brouillon"
    }),
    estErreur(400)
  );
  assert.equal(carnets.lire("contenu").calendrier[0].statut, "a-faire");
  const { calendrier: [modifiee] } = carnets.modifier("contenu", "statut", {
    id: publication.id,
    statut: "programme"
  });
  assert.equal(modifiee.statut, "programme");
});

test("un élément de contenu introuvable donne une erreur 404", async (t) => {
  const carnets = creerCarnets(await baseTemporaire(t));
  const attendu = estErreur(404, "Élément introuvable.");
  assert.throws(() => carnets.modifier("contenu", "retirer-idee", { id: "absent" }), attendu);
  assert.throws(() => carnets.modifier("contenu", "statut", { id: "absent", statut: "publie" }), attendu);
  assert.throws(() => carnets.modifier("contenu", "retirer", { id: "absent" }), attendu);
  assert.throws(
    () => carnets.modifier("contenu", "idee-vers-calendrier", {
      id: "absent",
      quand: "2026-05-01T09:00:00.000Z"
    }),
    attendu
  );
});

test("les idées persistent après réouverture, et les enquêtes n'existent pas", async (t) => {
  const base = await baseTemporaire(t);
  creerCarnets(base).modifier("contenu", "idee", { titre: "Sujet", marque: "Boutique" });
  assert.deepEqual(creerCarnets(base).lire("contenu").idees.map((idee) => idee.titre), ["Sujet"]);
  assert.throws(() => creerCarnets(base).lire("enquetes"), estErreur(404));
});

test("carnet : champs vides, action inconnue, fichier illisible gardé, droits 600", async (t) => {
  const base = await baseTemporaire(t);
  const carnets = creerCarnets(base);
  assert.throws(() => carnets.modifier("contenu", "idee", { titre: " " }), estErreur(400));
  assert.throws(() => carnets.modifier("contenu", "inconnue", {}), estErreur(404));
  carnets.modifier("contenu", "idee", { titre: "Sujet" });
  const fichier = join(base, "contenu.json");
  if (process.platform !== "win32") assert.equal((await stat(fichier)).mode & 0o777, 0o600);
  await writeFile(fichier, "{abîmé");
  /* Agora repart d'une page vide, et l'ancien fichier est mis de côté. */
  assert.deepEqual(carnets.lire("contenu").idees, []);
  const cote = (await readdir(base)).find((nom) => nom.startsWith("contenu.json.abime-"));
  assert.equal(await readFile(join(base, cote), "utf8"), "{abîmé");
});
