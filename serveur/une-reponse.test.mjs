import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { dossierEssai } from "../essai/agora-essai.mjs";
import { creerServeur } from "./serveur.mjs";
import { lancerCommandeProcessus } from "./ia/processus.mjs";
import { lireConfiguration } from "./configuration.mjs";
import { creerSuivi, phraseOutil } from "./suivi.mjs";

const resultat = (texte) => JSON.stringify({ type: "result", result: texte, is_error: false, usage: { input_tokens: 1, output_tokens: 2 } });
const OK = (texte) => ({ code: 0, sortie: resultat(texte), erreur: "" });
const PANNE = { code: 1, sortie: "", erreur: "panne" };
const codex = (texte) => ({
  code: 0,
  sortie: `${JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: texte } })}\n${JSON.stringify({ type: "turn.completed", usage: {} })}\n`,
  erreur: ""
});

async function demarrer(t, lancerCommande, plus = {}) {
  const base = dossierEssai(null, "une");
  const env = {
    AGORA_CONFIG_DIR: base, HOME: base, DEEPSEEK_API_KEY: "cle-test", ...plus
  };
  const serveur = creerServeur({ sansMotDePasse: true,
    env, configuration: lireConfiguration(env),
    lancerCommande, fetchImpl: async () => { throw new Error("pas de réseau"); }
  });
  await new Promise((pret) => serveur.listen(0, "127.0.0.1", pret));
  t.after(() => { serveur.closeAllConnections(); serveur.close(); });
  const url = `http://127.0.0.1:${serveur.address().port}`;
  return {
    demander: async (corps) => {
      const r = await fetch(`${url}/api/demande`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corps) });
      return { code: r.status, corps: await r.json() };
    },
    joindre: async (nom, texte) => {
      const r = await fetch(`${url}/api/pieces`, { method: "POST", headers: { "content-type": "text/plain", "x-nom": nom }, body: texte });
      return r.json();
    },
    lire: async (chemin) => (await fetch(`${url}${chemin}`)).json()
  };
}

test("mode une : une seule IA est appelée et une seule réponse est enregistrée", async (t) => {
  const appels = [];
  const s = await demarrer(t, async (o) => { appels.push(o.commande); return OK("Bonjour"); });
  const { code, corps } = await s.demander({ modeles: ["claude"], mode: "une", message: "Salut" });
  assert.equal(code, 200);
  assert.deepEqual(appels, ["claude"]);
  assert.equal(corps.reponses.length, 1);
  const conv = await s.lire(`/api/conversations/${corps.conversation}`);
  assert.equal(conv.messages.length, 2);
  assert.equal(conv.messages[1].relais, undefined);
});

test("mode une : Claude en panne, Codex prend le relais et la réponse le dit", async (t) => {
  const appels = [];
  const s = await demarrer(t, async (o) => {
    appels.push(o.commande);
    return o.commande === "claude" ? PANNE : codex("Me voilà");
  });
  const { code, corps } = await s.demander({ modeles: ["claude"], mode: "une", message: "Salut" });
  assert.equal(code, 200);
  assert.deepEqual(appels, ["claude", "codex"]);
  const conv = await s.lire(`/api/conversations/${corps.conversation}`);
  assert.equal(conv.messages.length, 2);
  assert.equal(conv.messages[1].modele, "Codex");
  assert.deepEqual(conv.messages[1].relais.map((r) => r.modele), ["Claude"]);
});

test("mode une : tout en panne, une seule erreur est montrée", async (t) => {
  const s = await demarrer(t, async () => PANNE);
  const { code, corps } = await s.demander({ modeles: ["claude"], mode: "une", message: "Salut" });
  assert.equal(code, 502);
  const conv = await s.lire(`/api/conversations/${corps.conversation}`);
  assert.equal(conv.messages.length, 2);
  assert.equal(conv.messages[1].modele, "Claude");
});

test("mode une : un délai dépassé ne relance pas le travail ailleurs", async (t) => {
  let appels = 0;
  const s = await demarrer(t, async () => { appels += 1; throw Object.assign(new Error("délai"), { code: "DELAI" }); });
  const { code } = await s.demander({ modeles: ["claude"], mode: "une", message: "Salut" });
  assert.equal(code, 504);
  assert.equal(appels, 1);
});

test("mode ensemble : demande simple, le chef répond seul", async (t) => {
  const appels = [];
  const s = await demarrer(t, async (o) => {
    appels.push(o.commande);
    return OK(o.entree.includes("JSON valide") ? '{"taches":[]}' : "Réponse du chef");
  });
  const { corps } = await s.demander({ modeles: ["claude", "codex"], mode: "ensemble", message: "Quelle heure ?" });
  assert.equal(corps.reponse, "Réponse du chef");
  assert.deepEqual(appels, ["claude", "claude"]);
});

test("mode ensemble : chef en panne, une autre IA répond", async (t) => {
  const s = await demarrer(t, async (o) => (o.commande === "claude" ? PANNE : codex("Je remplace")));
  const { code, corps } = await s.demander({ modeles: ["claude", "codex"], mode: "ensemble", message: "Un travail" });
  assert.equal(code, 200);
  assert.equal(corps.reponse, "Je remplace");
  const conv = await s.lire(`/api/conversations/${corps.conversation}`);
  assert.equal(conv.messages.filter((m) => m.role === "ia" && !m.delegue).length, 1);
});

test("suivi : étapes et texte visibles pendant le travail, puis effacés", async (t) => {
  let finir;
  let pret;
  const lance = new Promise((r) => { pret = r; });
  const s = await demarrer(t, (o) => new Promise((resoudre) => {
    assert.ok(o.arguments.includes("stream-json"));
    o.surLigne(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "/a/b/notes.md" } }] } }));
    o.surLigne(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Bon" } } }));
    finir = () => resoudre(OK("Bonjour"));
    pret();
  }));
  const id = (await s.demander({ modeles: ["claude"], mode: "une", message: "" })).corps.conversation;
  assert.equal(id, undefined);
  const envoi = s.demander({ modeles: ["claude"], mode: "une", message: "Lis" });
  await lance;
  const [conv] = (await s.lire("/api/conversations")).conversations ?? await s.lire("/api/conversations");
  const etat = await s.lire(`/api/suivi?conversation=${conv.id}`);
  assert.equal(etat.actif, true);
  assert.equal(etat.texte, "Bon");
  assert.deepEqual(etat.etapes, ["Lit notes.md"]);
  finir();
  const { corps } = await envoi;
  assert.equal((await s.lire(`/api/suivi?conversation=${corps.conversation}`)).actif, false);
  const finie = await s.lire(`/api/conversations/${corps.conversation}`);
  assert.deepEqual(finie.messages[1].etapes, ["Lit notes.md"]);
});

test("suivi : les clés connues sont masquées et un sous-agent ne se mélange pas", () => {
  const suivis = creerSuivi((texte) => texte.replaceAll("secret", "[masqué]"));
  const s = suivis.ouvrir("x");
  s.ligne({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "le secret" } } });
  s.ligne({ type: "stream_event", parent_tool_use_id: "t", event: { type: "content_block_delta", delta: { type: "text_delta", text: "autre" } } });
  assert.equal(suivis.lire("x").texte, "le [masqué]");
  assert.equal(phraseOutil("WebFetch", { url: "https://www.exemple.ch/a?cle=1" }), "Lit la page exemple.ch");
});

test("lancer avec suivi : seules les lignes gardées comptent dans la limite de 2 Mo", async () => {
  const script = 'const g="é".repeat(600000);for(let i=0;i<5;i++)console.log(JSON.stringify({type:"user",g}));process.stdout.write(JSON.stringify({type:"result",result:"fin é"}))';
  let vues = 0;
  const r = await lancerCommandeProcessus({
    commande: process.execPath, arguments: ["-e", script], entree: "", dossier: tmpdir(), env: process.env,
    surLigne: (l) => { vues += 1; return JSON.parse(l).type === "result"; }
  });
  assert.equal(vues, 6);
  assert.equal(JSON.parse(r.sortie).result, "fin é");
});

test("fichier joint : Claude lit une copie dans son dossier, sans autre outil", async (t) => {
  const vus = [];
  const s = await demarrer(t, async (o) => {
    if (o.commande === "claude") {
      const chemin = /: ((?:\/|[A-Z]:\\).*\.txt)/.exec(o.entree)?.[1] ?? null;
      vus.push({ outils: o.arguments[o.arguments.indexOf("--tools") + 1], dossier: o.dossier, chemin, texte: chemin && readFileSync(chemin, "utf8") });
    }
    return OK("Lu");
  });
  const piece = await s.joindre("note.txt", "le mot est papillon");
  const { code, corps } = await s.demander({ modeles: ["claude"], mode: "une", message: "Lis", niveau: "leger", pieces: [piece.fichier] });
  assert.equal(code, 200);
  assert.equal(vus.at(-1).outils, "Read");
  assert.ok(vus.at(-1).chemin.startsWith(vus.at(-1).dossier));
  assert.doesNotMatch(vus.at(-1).dossier, /~\d/, "chemin complet, jamais abrégé");
  assert.equal(vus.at(-1).texte, "le mot est papillon");
  /* Message suivant de la même discussion : le fichier est toujours là. */
  await s.demander({ modeles: ["claude"], mode: "une", message: "Et encore ?", niveau: "leger", conversation: corps.conversation });
  assert.equal(vus.at(-1).outils, "Read");
  assert.equal(vus.at(-1).texte, "le mot est papillon");
  /* Autre discussion : rien. */
  await s.demander({ modeles: ["claude"], mode: "une", message: "Salut", niveau: "leger" });
  assert.equal(vus.at(-1).outils, "");
});

test("fichier joint : une IA sans programme reçoit le nom, jamais le chemin", async () => {
  const { sansCheminsDesPieces, noteDesPieces } = await import("./pieces.mjs");
  const liste = [{ nom: "note.txt", type: "text/plain", chemin: "/Users/exemple/.agora/pieces/ab-note.txt" }];
  const texte = sansCheminsDesPieces("Lis" + noteDesPieces(liste), liste);
  assert.ok(!texte.includes("/Users/"));
  assert.ok(texte.includes("note.txt") && texte.includes("Tu ne peux pas ouvrir"));
  assert.equal(sansCheminsDesPieces("Lis", []), "Lis");
});

test("Codex : aucune commande, le texte et l'image joints lui sont donnés, pas de chemin", async (t) => {
  const vus = [];
  const s = await demarrer(t, async (o) => {
    vus.push({ ...o, image: o.arguments.filter((a) => a.startsWith("--image=")).map((a) => readFileSync(a.slice(8))) });
    return codex("Lu");
  });
  const note = await s.joindre("note.txt", "bonjour");
  const { code } = await s.demander({ modeles: ["codex"], mode: "une", message: "Lis", niveau: "leger", pieces: [note.fichier] });
  assert.equal(code, 200);
  const vu = vus.at(-1);
  assert.ok(vu.arguments.some((a) => /agora-une-[^"]*"="deny"/.test(a)), "le dossier d'Agora reste fermé");
  for (const outil of ["shell_tool", "unified_exec", "code_mode_host", "view_image"]) assert.equal(vu.arguments[vu.arguments.indexOf(outil) - 1], "--disable");
  assert.ok(!vu.arguments.includes("--sandbox"));
  assert.match(vu.entree, /<fichier nom="note\.txt">\nbonjour\n<\/fichier>/);
  assert.doesNotMatch(vu.entree, /\/pieces\//);
  assert.deepEqual(vu.image, []);
});
