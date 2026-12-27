/* Serveur d'essai : fausses IA, fausses conversations, aucun appel payant.
   Lancer : node essai/demo.mjs [port], puis entrer avec le mot de passe « essai ».
   Tout vit dans un dossier temporaire, effacé à la fin. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { lireConfiguration } from "../serveur/configuration.mjs";
import { CATALOGUE } from "../serveur/connexions.mjs";
import { ecrirePrive } from "../serveur/disque.mjs";
import { hacherMotDePasse } from "../serveur/mot-de-passe.mjs";
import { creerServeur } from "../serveur/serveur.mjs";
import { lancerFauxMcp } from "./faux-mcp.mjs";
import { creerFauxSume } from "./faux-sume.mjs";

const port = Number(process.argv[2] ?? 8790);
const base = mkdtempSync(join(tmpdir(), "agora-demo-"));
process.on("exit", () => rmSync(base, { recursive: true, force: true }));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(0));
const conversations = join(base, "conversations");
mkdirSync(conversations);
ecrirePrive(join(base, "mot-de-passe.hash"), hacherMotDePasse("essai"));
const env = {
  PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: base, AGORA_CONFIG_DIR: base, AGORA_PORT: String(port),
  DEEPSEEK_API_KEY: "essai", OPENROUTER_API_KEY: "essai", GEMINI_API_KEY: "essai", AGORA_GEMINI_GRATUIT: "1",
  AGORA_COLAB_CLI: fileURLToPath(new URL("./faux-colab.mjs", import.meta.url))
};
const REPONSE = `Voici un plan simple pour ta semaine.

## Les trois priorités

1. **Relancer les devis** en attente, avec un message court.
2. Préparer *deux* publications :
   - une photo du produit ;
   - une courte vidéo.
3. Vérifier les chiffres vendredi.

| Jour | Travail | Temps |
| --- | --- | --- |
| Lundi | Relances | 30 min |
| Mercredi | Publications | 1 h |
| Vendredi | Chiffres | 20 min |

> Commence par les relances : c'est ce qui rapporte le plus vite.

Le détail est dans \`plan-semaine.md\`, et la méthode vient de [cette page](https://example.com/methode).

\`\`\`bash
cat plan-semaine.md
\`\`\`

Tu veux que je prépare les messages de relance ?`;

const quand = (heures) => new Date(Date.now() - heures * 3600e3).toISOString();
const ia = (modele, texte, plus = {}) => ({ role: "ia", modele, texte, quand: quand(2), jetons: { entree: 1200, sortie: 340 }, dureeMs: 12400, coutUsd: null, coutAbonnement: true, ...plus });
const moi = (texte) => ({ role: "personne", modele: null, texte, quand: quand(2), jetons: null });
const fiches = [
  ["Plan de la semaine", [moi("Fais-moi un plan simple pour ma semaine."), ia("Claude", REPONSE, { choix: { libelle: "Sonnet · auto", niveau: "normal" }, etapes: ["Lit todo.md", "Cherche sur le web « relance devis »", "Écrit plan-semaine.md"] })]],
  ["Idées de noms pour la boutique", [moi("Trouve trois noms pour une boutique de thé."), ia("Claude", "Trois idées : **Feuille Douce**, **L'Heure Verte** et **Maison Théa**."), ia("DeepSeek Flash", "Tea Time, Infusion, Le Thé Vert.", { coutAbonnement: false, coutUsd: 0.0012 }), ia("Codex", "Théière & Co, Vert Tendre, Némo.")]],
  ["Relire la page d'accueil", [moi("Relis ma page d'accueil."), ia("Codex", "Elle est claire. Je raccourcirais le premier paragraphe.", { relais: [{ modele: "Claude", erreur: "L'outil n'a pas pu répondre." }] })]],
  ["Comparer deux hébergeurs", [moi("Compare les deux offres."), ia("Claude", "La première suffit pour ton besoin.", { sousReponses: [{ modele: "Codex", tache: "Comparer les limites techniques", reponse: "Limites proches, la seconde a plus de mémoire.", dureeMs: 9000, coutAbonnement: true }, { modele: "DeepSeek Flash", tache: "Comparer les prix", reponse: "La première coûte moins cher.", dureeMs: 4000, coutUsd: 0.0004, coutAbonnement: false }] })]],
  ["Question sans réponse", [moi("Es-tu là ?"), { role: "ia", modele: "Claude", texte: "", erreur: "L'outil n'a pas pu répondre. Réessaie plus tard.", quand: quand(3), jetons: null }]],
  ["Préparer le rendez-vous de jeudi avec le fournisseur de cartons", [moi("Prépare mes questions."), ia("Claude", "Délais, prix par quantité, échantillons.")]],
  ["Texte pour la vitrine", [moi("Un texte court."), ia("Claude", "Ouvert tout l'été.")]]
];
fiches.forEach(([titre, messages], i) => {
  const id = String(i + 1).padStart(32, "0");
  writeFileSync(join(conversations, `${id}.json`), JSON.stringify({ id, titre, creee: quand(i + 3), modifiee: quand(i + 1), messages }));
});

const attendre = (ms) => new Promise((fin) => setTimeout(fin, ms));
async function lancerCommande({ commande, entree, surLigne, signal, env: envIA }) {
  const demande = entree.slice(-600);
  const avecCle = Boolean(envIA?.ANTHROPIC_API_KEY || envIA?.CODEX_API_KEY);
  const fournisseur = Boolean(envIA?.ANTHROPIC_BASE_URL) || avecCle;
  if (/sans crédit/i.test(demande) && fournisseur) return { code: 1, sortie: JSON.stringify({ type: "result", is_error: true, result: "API Error: 402 Insufficient Balance" }), erreur: "" };
  if (/clé refusée/i.test(demande) && fournisseur) return { code: 1, sortie: JSON.stringify({ type: "result", is_error: true, result: "API Error: 401 authentication_error" }), erreur: "" };
  if (/tout est vide/i.test(demande)) return { code: 1, sortie: "", erreur: fournisseur ? "API Error: 402 Insufficient credits" : "You've hit your limit · resets 7pm" };
  if (/panne/i.test(demande) && commande === "claude") return { code: 1, sortie: "", erreur: "panne" };
  if (commande === "codex") {
    await attendre(1500);
    return { code: 0, sortie: `${JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Codex répond à la place." } })}\n${JSON.stringify({ type: "turn.completed", usage: {} })}\n`, erreur: "" };
  }
  if (entree.includes("JSON valide")) return { code: 0, sortie: JSON.stringify({ result: '{"taches":[{"ia":"codex","consigne":"Relire le plan"}]}' }), erreur: "" };
  const envoyer = (e) => surLigne?.(JSON.stringify(e));
  for (const [name, input] of [["Read", { file_path: "/x/todo.md" }], ["WebSearch", { query: "relance devis" }]]) {
    envoyer({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
    for (let i = 0; i < 12 && !signal.aborted; i += 1) await attendre(150);
  }
  for (let i = 0; i < REPONSE.length && !signal.aborted; i += 14) {
    envoyer({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: REPONSE.slice(i, i + 14) } } });
    await attendre(60);
  }
  if (signal.aborted) throw Object.assign(new Error("arrêt"), { code: "ABANDON" });
  return { code: 0, sortie: JSON.stringify({ type: "result", result: REPONSE, usage: { input_tokens: 900, output_tokens: 300 }, total_cost_usd: 0.0123 }), erreur: "" };
}

/* Tous les services de l'essai sont faux : ils mènent au même faux service. */
const faux = await lancerFauxMcp();
const sume = creerFauxSume();
const fauxSume = await lancerFauxMcp(sume);
const fauxCanva = await lancerFauxMcp({ inscription: false });
/* Le mot de passe de l'essai est public : pas de vrai terminal ici. */
const sansTerminal = {
  etat: () => ({ ouvert: false }),
  ouvrir: () => ({ ok: false, erreur: "Le terminal est coupé dans la démonstration." }),
  flux: (requete, reponse) => reponse.writeHead(204).end(),
  ecrire: () => ({ ok: false, erreur: "Le terminal est coupé dans la démonstration." }),
  taille: () => ({ ok: true }),
  fermer: () => false
};
const serveur = creerServeur({
  connexionsOptions: { local: true, catalogue: CATALOGUE.map((s) => ({ ...s, portee: undefined, url: s.id === "canva" ? fauxCanva.adresse : s.id === "sume" ? fauxSume.adresse : faux.adresse })) },
  env, configuration: lireConfiguration(env), lancerCommande, terminal: sansTerminal,
  fetchImpl: async (adresse, options) => {
    const deSume = await sume.reseau(adresse, options);
    if (deSume) return deSume;
    if (String(adresse).endsWith("openrouter.ai/api/v1/models")) return fetch(adresse, options);
    /* « Mes clés » : une clé qui contient « fausse » est refusée. */
    if (!options?.body) return new Response("{}", { status: /fausse/.test(JSON.stringify(options?.headers)) ? 401 : 200 });
    if (!String(adresse).includes("generativelanguage")) throw new Error("pas de réseau en essai");
    /* « design » dans la demande : le faux Gemini crée un design dans Notion. */
    const { contents, tools } = JSON.parse(options.body);
    const flux = (parts) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts } }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 30 } })}\n\n`);
    const dernier = contents.at(-1).parts;
    if (dernier[0].functionResponse) return flux([{ text: dernier[0].functionResponse.response.result ? "C'est fait : ton design est créé." : "D'accord, je n'ai rien fait." }]);
    if (/design/i.test(dernier.at(-1).text ?? "") && JSON.stringify(tools).includes("utiliser_service")) {
      return flux([{ functionCall: { name: "utiliser_service", args: { service: "notion", outil: "creer_design", arguments_json: '{"titre":"Affiche de Noël"}' } } }]);
    }
    const morceaux = REPONSE.match(/[\s\S]{1,40}/g);
    return new Response(new ReadableStream({
      async pull(flux) {
        const text = morceaux.shift();
        if (!text) return flux.close();
        await attendre(80);
        flux.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 300 } })}\n\n`));
      }
    }));
  }
});
serveur.on("error", () => {
  console.error(`Le port ${port} est déjà pris. Essaie : node essai/demo.mjs 8820`);
  process.exit(1);
});
serveur.listen(port, "127.0.0.1", () => console.log(`Essai prêt : http://127.0.0.1:${port}`));
