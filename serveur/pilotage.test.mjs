import { strict as assert } from "node:assert";
import { once } from "node:events";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { creerServeur } from "./serveur.mjs";
import { creerPilotage } from "./pilotage.mjs";

async function baseTemporaire(t) {
  const base = await mkdtemp(join(tmpdir(), "agora-pilotage-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  return base;
}

test("les espaces et le mode économie survivent à la réouverture", async (t) => {
  const base = await baseTemporaire(t);
  const fichier = join(base, "pilotage.json");
  const pilotage = creerPilotage(fichier, true);
  const { espaces: [espace] } = pilotage.modifier("espace", { nom: " Atelier ", objectif: "Prospecter" });
  const { espaces: [courant] } = pilotage.modifier("entree", { espace: espace.id, type: "tache", titre: "Préparer un devis" });
  const [entree] = courant.entrees;
  pilotage.modifier("terminer", { espace: espace.id, id: entree.id, terminee: true });
  assert.throws(() => pilotage.modifier("entree", { espace: espace.id, type: "veille", titre: "Lien", url: "javascript:void(0)" }), { statut: 400 });
  assert.equal(creerPilotage(fichier).economie(), true);
  assert.equal(creerPilotage(fichier).espace(espace.id).entrees[0].terminee, true);
  if (process.platform !== "win32") assert.equal((await stat(fichier)).mode & 0o777, 0o600);
});

test("l’activité d’une IA reste visible tant qu’une demande se poursuit", async (t) => {
  const base = await baseTemporaire(t);
  const pilotage = creerPilotage(join(base, "pilotage.json"));
  const { promise, resolve } = Promise.withResolvers();
  const premier = pilotage.suivre("claude", () => promise);
  await assert.rejects(pilotage.suivre("claude", async () => { throw new Error("Interrompu"); }));
  assert.deepEqual(pilotage.agents(), ["claude"]);
  resolve();
  await premier;
  assert.deepEqual(pilotage.agents(), []);
});

test("l’API du pilote bloque les frais accessoires et filtre les discussions business", async (t) => {
  const base = await baseTemporaire(t);
  const appels = [];
  const env = {
    AGORA_CONFIG_DIR: base,
    AGORA_MODE_ECONOMIE: "1",
    DEEPSEEK_API_KEY: "cle-test"
  };
  const serveur = creerServeur({ sansMotDePasse: true,
    env,
    fetchImpl: async (url) => {
      appels.push(url);
      throw new Error("Aucun appel extérieur attendu");
    },
    lancerCommande: async () => ({
      code: 0,
      sortie: JSON.stringify({ result: "Réponse locale", usage: { input_tokens: 2, output_tokens: 2 } }),
      erreur: ""
    })
  });
  serveur.listen(0, "127.0.0.1");
  await once(serveur, "listening");
  t.after(() => new Promise((resolve) => serveur.close(resolve)));
  const url = `http://127.0.0.1:${serveur.address().port}`;
  function envoyer(chemin, donnees, origine) {
    return fetch(url + chemin, {
      method: "POST",
      headers: { "content-type": "application/json", ...(origine ? { origin: origine } : {}) },
      body: JSON.stringify(donnees)
    });
  }

  assert.equal((await envoyer("/api/pilotage/economie", { active: false }, "https://ailleurs.example")).status, 403);
  const cree = await envoyer("/api/pilotage/espace", { nom: "Atelier" });
  assert.equal(cree.status, 200);
  const { espaces: [{ id }] } = await cree.json();
  assert.equal((await envoyer("/api/conversations", { espace: "introuvable" })).status, 404);
  const workspace = await envoyer("/api/conversations", { espace: id, titre: "Plan d’action" });
  assert.equal(workspace.status, 201);
  const { id: conversation } = await workspace.json();
  assert.equal((await envoyer("/api/conversations", { titre: "Autre sujet" })).status, 201);
  const filtre = await fetch(url + "/api/conversations?espace=" + id);
  const { conversations } = await filtre.json();
  assert.deepEqual(conversations.map((c) => c.id), [conversation]);
  assert.equal(conversations[0].espace, id);

  const etat = await fetch(url + "/api/pilotage").then((r) => r.json());
  assert.equal(etat.economie, true);
  assert.deepEqual(etat.espaces, [{ id, nom: "Atelier" }]);
  assert.equal((await envoyer("/api/demande", { modeles: ["deepseek"], message: "Bonjour" })).status, 403);
  assert.equal((await envoyer("/api/demande", {
    modeles: ["claude"], niveau: "auto", message: "Bonjour", conversation
  })).status, 200);
  assert.deepEqual(appels, []);

  // Un fichier illisible ne réactive pas les dépenses.
  await writeFile(join(base, "pilotage.json"), "{");
  assert.equal((await envoyer("/api/demande", { modeles: ["deepseek"], message: "Bonjour" })).status, 403);
  assert.equal((await envoyer("/api/demande", {
    modeles: ["claude"], niveau: "auto", message: "Bonjour", conversation
  })).status, 200);
  assert.deepEqual(appels, []);
});
