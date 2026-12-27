/* « Mes clés » : la personne pose elle-même les clés de ses IA. Elles sont dans
   le coffre chiffré, et marchent dès qu'elle est entrée dans Agora.
   Une clé enregistrée n'est jamais renvoyée à la page. */
import { ErreurMcp } from "./mcp.mjs";
import { creerListeOpenRouter, OPENROUTER_GRATUIT } from "./openrouter.mjs";

const refus = (statut, message) => new ErreurMcp(message, { statut });
const bearer = (cle) => ({ authorization: `Bearer ${cle}` });

const SANS_CREDIT = "La clé est bonne, mais ce compte n'a plus de crédit.";
/* Chaque essai lit une page gratuite du fournisseur : aucune IA n'est appelée. */
const SERVICES = [
  /* Sans clé, ces deux-là passent par l'abonnement connecté sur la machine. Leur
     variable porte un nom à Agora : une clé posée là pour un autre programme
     n'est jamais utilisée. */
  { id: "claude", nom: "Claude", aide: "L'IA d'Anthropic.", abonnement: true, variable: "AGORA_CLAUDE_API_KEY", lien: "https://platform.claude.com/settings/keys",
    essai: (cle) => ["https://api.anthropic.com/v1/models?limit=1", { "x-api-key": cle, "anthropic-version": "2023-06-01" }] },
  { id: "openai", nom: "OpenAI", aide: "Pour Codex, l'IA de ChatGPT.", abonnement: true, variable: "AGORA_OPENAI_API_KEY", lien: "https://platform.openai.com/api-keys",
    essai: (cle) => ["https://api.openai.com/v1/models", bearer(cle)] },
  { id: "deepseek", nom: "DeepSeek", aide: "Rapide et pas cher.", variable: "DEEPSEEK_API_KEY", lien: "https://platform.deepseek.com/api_keys",
    essai: (cle) => ["https://api.deepseek.com/user/balance", bearer(cle)],
    note: (d) => (d?.is_available === false ? SANS_CREDIT : "") },
  { id: "qwen", nom: "Qwen", aide: "L'IA d'Alibaba Cloud.", variable: "QWEN_API_KEY", lien: "https://modelstudio.console.alibabacloud.com/",
    essai: (cle, adresse) => [`${adresse}/models`, bearer(cle)] },
  { id: "openrouter", nom: "OpenRouter", aide: "Une seule clé pour beaucoup de modèles.", variable: "OPENROUTER_API_KEY", lien: "https://openrouter.ai/settings/keys",
    essai: (cle) => ["https://openrouter.ai/api/v1/key", bearer(cle)] },
  { id: "gemini", nom: "Gemini", aide: "L'IA de Google.", variable: "GEMINI_API_KEY", lien: "https://aistudio.google.com/apikey",
    essai: (cle) => ["https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { "x-goog-api-key": cle }] },
  { id: "runpod", nom: "RunPod", aide: "Pour louer une carte graphique dans « Studio RunPod ».", service: true, variable: "RUNPOD_API_KEY", lien: "https://console.runpod.io/user/settings",
    essai: (cle) => ["https://api.runpod.io/v2/pods", bearer(cle)] }
];
const REPONSE_MAX = 100_000;

/* L'espace Alibaba Cloud de la personne : la clé ne part jamais ailleurs. */
function adresseQwen(brut) {
  let url = null;
  try {
    url = new URL(String(brut ?? "").trim());
  } catch { /* refusée plus bas */ }
  if (url?.protocol !== "https:" || !url.hostname.endsWith(".maas.aliyuncs.com") || url.port || url.username) {
    throw refus(400, "Colle l'adresse de ton espace Alibaba Cloud. Elle finit par .maas.aliyuncs.com.");
  }
  return `https://${url.hostname}/compatible-mode/v1`;
}

export function creerCles({ coffre, env, fetchImpl = globalThis.fetch, delaiMs = 12_000 }) {
  const listerOpenRouter = creerListeOpenRouter({ fetchImpl, delaiMs });
  /* { deepseek: "…" | null (enlevée), qwenAdresse, geminiGratuit, openrouterModele, openrouterPrix: { modèle: prix } } */
  let gardees = {};

  function appliquer() {
    for (const s of SERVICES) {
      if (!Object.hasOwn(gardees, s.id)) continue;
      if (gardees[s.id]) env[s.variable] = gardees[s.id];
      else delete env[s.variable];
    }
    if (gardees.qwen && gardees.qwenAdresse) env.AGORA_QWEN_BASE = gardees.qwenAdresse;
    if (gardees.gemini) env.AGORA_GEMINI_GRATUIT = gardees.geminiGratuit ? "1" : "";
    if (gardees.openrouterModele) env.AGORA_OPENROUTER_MODEL = gardees.openrouterModele;
    if (gardees.openrouterPrix) env.AGORA_OPENROUTER_PRIX = JSON.stringify(gardees.openrouterPrix);
  }

  /* À appeler dès que le coffre s'ouvre. */
  function charger() {
    gardees = coffre.lire("cles");
    appliquer();
  }

  /* Une vérification lente ne doit pas annuler ce qui a été fait après elle. */
  const tours = {};
  const nouveauTour = (id) => (tours[id] = (tours[id] ?? 0) + 1);
  let anciennes = 0;

  function garder(changes) {
    const nouvelles = { ...gardees, ...changes };
    try {
      coffre.ecrire("cles", nouvelles);
    } catch (erreur) {
      if (erreur.statut) throw erreur;
      throw refus(500, "Agora n'a pas pu enregistrer. Rien n'a été changé.");
    }
    gardees = nouvelles;
    /* L'ancienne clé reste masquée dans les réponses, jusqu'à l'arrêt : une IA
       déjà lancée peut encore l'avoir. */
    for (const s of SERVICES) {
      if (Object.hasOwn(changes, s.id) && env[s.variable] && env[s.variable] !== changes[s.id]) env[`AGORA_ANCIENNE_${anciennes += 1}_SECRET`] = env[s.variable];
    }
    appliquer();
  }

  const cleActuelle = (s) => String(env[s.variable] ?? "").trim();

  const rendu = (s, note) => ({ ok: true, note, ...(note === SANS_CREDIT ? { aide: { type: "credit", ia: s.id } } : {}) });

  async function essayer(s, cle, adresse) {
    const [url, headers] = s.essai(cle, adresse);
    let reponse;
    let texte = "";
    try {
      reponse = await fetchImpl(url, { headers, redirect: "error", signal: AbortSignal.timeout(delaiMs) });
      texte = (await reponse.text()).slice(0, REPONSE_MAX);
    } catch {
      throw refus(502, `${s.nom} ne répond pas. Réessaie dans un moment.`);
    }
    if ([401, 403].includes(reponse.status) || (reponse.status === 400 && /api key not valid|API_KEY_INVALID/i.test(texte))) {
      throw refus(400, `${s.nom} refuse cette clé.`);
    }
    if (!reponse.ok) throw refus(502, `${s.nom} n'a pas pu vérifier la clé (erreur ${reponse.status}). Réessaie dans un moment.`);
    let donnees = null;
    try {
      donnees = JSON.parse(texte);
    } catch { /* la clé est acceptée, c'est ce qui compte */ }
    return s.note?.(donnees) ?? "";
  }

  const modeleOpenRouter = () => String(env.AGORA_OPENROUTER_MODEL ?? "").trim() || OPENROUTER_GRATUIT;

  return {
    charger,
    async modelesOpenRouter() {
      const modeles = await listerOpenRouter() ?? [];
      const choisi = modeleOpenRouter();
      /* Un prix qui a changé chez OpenRouter change aussi dans les dépenses. */
      const prix = modeles.find((m) => m.id === choisi)?.prix;
      if (!coffre.ferme() && gardees.openrouterModele === choisi && prix && JSON.stringify(prix) !== JSON.stringify(gardees.openrouterPrix?.[choisi])) {
        garder({ openrouterPrix: { ...gardees.openrouterPrix, [choisi]: prix } });
      }
      return { choisi, modeles };
    },
    /* Le prix du modèle choisi est gardé : les dépenses restent justes après. */
    async choisirOpenRouter(id) {
      const liste = await listerOpenRouter();
      if (!liste) throw refus(502, "La liste d'OpenRouter ne répond pas. Réessaie dans un moment.");
      const m = liste.find((x) => x.id === id);
      if (!m) throw refus(400, "OpenRouter ne propose plus ce modèle. Choisis-en un autre.");
      garder({ openrouterModele: m.id, openrouterPrix: { ...gardees.openrouterPrix, [m.id]: m.prix } });
      return { ok: true, choisi: m.id };
    },
    etat: () => SERVICES.map((s) => ({
      id: s.id, nom: s.nom, aide: s.aide, lien: s.lien, branchee: Boolean(cleActuelle(s)), ...(s.abonnement ? { abonnement: true } : {}), ...(s.service ? { service: true } : {}),
      ...(s.id === "qwen" ? { adresse: String(env.AGORA_QWEN_BASE ?? "") } : {}),
      ...(s.id === "gemini" ? { gratuite: String(env.AGORA_GEMINI_GRATUIT ?? "").trim() === "1" } : {})
    })),
    async agir(action, donnees) {
      const s = SERVICES.find((x) => x.id === donnees.id);
      if (!s) throw refus(404, "Cette IA n'existe pas.");
      if (action === "enlever") {
        nouveauTour(s.id);
        garder({ [s.id]: null });
        return { ok: true };
      }
      if (action === "tester") {
        if (!cleActuelle(s)) throw refus(400, `Il n'y a pas de clé pour ${s.nom}.`);
        return rendu(s, await essayer(s, cleActuelle(s), s.id === "qwen" ? adresseQwen(env.AGORA_QWEN_BASE) : null));
      }
      if (action !== "enregistrer") throw refus(404, "Action inconnue.");
      const cle = typeof donnees.cle === "string" ? donnees.cle.trim() : "";
      if (!cle) throw refus(400, "Colle d'abord ta clé.");
      if (!/^[\x21-\x7e]{12,500}$/.test(cle)) throw refus(400, "Ceci ne ressemble pas à une clé. Copie-la encore, en entier.");
      const adresse = s.id === "qwen" ? adresseQwen(donnees.adresse) : null;
      const tour = nouveauTour(s.id);
      const note = await essayer(s, cle, adresse);
      if (tours[s.id] !== tour) throw refus(409, "Cette clé vient d'être changée ailleurs. Recommence.");
      garder({ [s.id]: cle, ...(adresse ? { qwenAdresse: adresse } : {}), ...(s.id === "gemini" ? { geminiGratuit: donnees.gratuite === true } : {}) });
      return rendu(s, note);
    }
  };
}
