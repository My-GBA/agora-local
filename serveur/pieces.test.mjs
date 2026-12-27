import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { creerPieces, nomNettoye, noteDesPieces, TAILLE_PIECE_MAX } from "./pieces.mjs";

async function dossier(t) {
  const d = await mkdtemp(join(tmpdir(), "agora-pieces-"));
  t.after(() => rm(d, { recursive: true, force: true }));
  return d;
}

test("pièces : le nom est nettoyé (accents, espaces, chemins)", () => {
  assert.equal(nomNettoye("Facture été 2026.PDF"), "facture-ete-2026.pdf");
  assert.equal(nomNettoye("../../etc/passwd.txt"), "etc-passwd.txt");
  assert.equal(nomNettoye(".png"), "fichier.png");
});

test("pièces : une image et un PDF sont rangés, un SVG ou un HTML est refusé", async (t) => {
  const pieces = creerPieces({ dossier: await dossier(t) });
  const image = await pieces.ranger("photo.png", Buffer.from("png"));
  assert.match(image.fichier, /^[0-9a-f]{16}-photo\.png$/);
  assert.equal(image.type, "image/png");
  assert.equal(image.url, `/api/pieces/${image.fichier}`);
  const pdf = await pieces.ranger("Contrat.pdf", Buffer.from("%PDF"));
  assert.equal(pdf.type, "application/pdf");
  assert.equal((await pieces.ranger("dessin.svg", Buffer.from("<svg/>"))).code, 415);
  assert.equal((await pieces.ranger("page.html", Buffer.from("<p>"))).code, 415);
  assert.equal((await pieces.ranger("vide.png", Buffer.alloc(0))).code, 400);
  assert.equal((await pieces.ranger("gros.png", Buffer.alloc(TAILLE_PIECE_MAX + 1))).code, 413);
});

test("pièces : une demande ne cite que des fichiers du dossier, jamais un chemin", async (t) => {
  const pieces = creerPieces({ dossier: await dossier(t) });
  const image = await pieces.ranger("photo.png", Buffer.from("png"));
  const ok = pieces.depuisNoms([image.fichier]);
  assert.equal(ok.liste.length, 1);
  assert.ok(pieces.depuisNoms(["../../.ssh/id_rsa"]).erreur);
  assert.ok(pieces.depuisNoms(["0123456789abcdef-absent.png"]).erreur);
  assert.ok(pieces.depuisNoms("photo.png").erreur);
  assert.ok(pieces.depuisNoms(new Array(9).fill(image.fichier)).erreur);
  const note = noteDesPieces(ok.liste);
  assert.match(note, /Fichiers joints par la personne/);
  assert.ok(note.includes(ok.liste[0].chemin));
  assert.equal(noteDesPieces([]), "");
});

test("pièces : relues sans cache, le PDF s'ouvre dans le navigateur, le reste en bac à sable", async (t) => {
  const pieces = creerPieces({ dossier: await dossier(t) });
  const pdf = await pieces.ranger("a.pdf", Buffer.from("%PDF"));
  const doc = await pieces.ranger("b.docx", Buffer.from("PK"));
  const lire = (url) => new Promise((resoudre) => {
    const entetes = {};
    const morceaux = [];
    const reponse = {
      writeHead: (code, h) => { entetes.code = code; Object.assign(entetes, h); },
      write: (m) => morceaux.push(m), on: () => reponse, once: () => reponse, emit: () => true,
      end: () => resoudre({ entetes })
    };
    pieces.servir(url, reponse, "HEAD");
  });
  const a = await lire(pdf.url);
  assert.equal(a.entetes.code, 200);
  assert.equal(a.entetes["cache-control"], "private, no-store");
  assert.match(a.entetes["content-disposition"], /^inline/);
  assert.equal(a.entetes["content-security-policy"], undefined);
  const b = await lire(doc.url);
  assert.match(b.entetes["content-disposition"], /^attachment/);
  assert.equal(b.entetes["content-security-policy"], "sandbox");
  const c = await lire("/api/pieces/..%2F..%2Fsecret.txt");
  assert.equal(c.entetes.code, 404);
});
