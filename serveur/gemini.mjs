/* Google Gemini en direct (API Gemini, adresse REST officielle), avec la clé
   de la personne. Gemini n'a accès ni aux fichiers ni aux commandes du
   serveur : ses seules actions sont les services connectés, plus la recherche Google faite par Gemini lui-même.
   La clé part dans un en-tête, jamais dans l'adresse ni dans un journal. */

import { setTimeout as attendre } from "node:timers/promises";

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_MODELE_DEFAUT = "gemini-helium";
/* Clé gratuite : chaque modèle a sa propre limite. Quand elle est atteinte, on
   continue avec ces modèles, gratuits eux aussi (page des prix de Google, lue le
   24.12.2026). Jamais avec une clé facturée : le prix pourrait changer. */
export const GEMINI_SECOURS = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"];
const GEMINI_DELAI_DEFAUT = 300_000;
/* Sans aucun signe de Gemini pendant ce temps, on coupe. Le second essai a plus
   de temps : une question difficile peut demander une longue réflexion. */
const GEMINI_SILENCES = [45_000, 75_000];
const GEMINI_PAUSE = 2_000;
const GEMINI_SORTIE_MAX = 32_000;
const GEMINI_TOURS_MAX = 10;

const RECHERCHE = "chercher_google";
const SPEC_RECHERCHE = {
  name: RECHERCHE,
  description: "Cherche une information récente avec Google et rend un résumé avec ses sources. " +
    "À utiliser dès que la réponse dépend de l'actualité, d'un prix, d'une date ou d'un fait à vérifier.",
  parameters: {
    type: "object",
    properties: { question: { type: "string", description: "La question à chercher, sans donnée privée." } },
    required: ["question"]
  }
};

const entier = (valeur) => (Number.isInteger(valeur) && valeur >= 0 ? valeur : null);

function reglagesGemini(env = process.env) {
  const cle = String(env.GEMINI_API_KEY ?? "").trim();
  if (!cle) return { ok: false, erreur: "Gemini n'est pas branché (clé GEMINI_API_KEY manquante)." };
  return {
    ok: true,
    cle,
    modele: String(env.AGORA_GEMINI_MODEL ?? "").trim() || GEMINI_MODELE_DEFAUT,
    /* Clé sans facturation : la réponse ne coûte rien. Sinon le coût reste inconnu. */
    gratuit: String(env.AGORA_GEMINI_GRATUIT ?? "").trim() === "1"
  };
}

/* Messages au format d'Agora vers celui de Gemini : la consigne à part, et
   deux messages de suite du même côté réunis. */
export function versGemini(messages) {
  const consignes = [];
  const contents = [];
  for (const message of messages) {
    const text = String(message.content ?? "").trim();
    if (!text) continue;
    if (message.role === "system") {
      consignes.push(text);
      continue;
    }
    const role = message.role === "assistant" ? "model" : "user";
    if (contents.at(-1)?.role === role) contents.at(-1).parts.push({ text });
    else contents.push({ role, parts: [{ text }] });
  }
  while (contents[0]?.role === "model") contents.shift();
  return { consigne: consignes.join("\n\n"), contents };
}

export function outilsGemini(specs) {
  return specs.map(({ toolSpec }) => {
    const schema = toolSpec.inputSchema?.json ?? {};
    const vide = !Object.keys(schema.properties ?? {}).length;
    return { name: toolSpec.name, description: toolSpec.description, ...(vide ? {} : { parameters: schema }) };
  });
}

/* « plan and billing details » est écrit aussi pour une clé gratuite : ce n'est
   pas un manque de crédit. */
const SANS_CREDIT = /credits? (?:are|is|have been) (?:depleted|exhausted)|spend(?:ing)? cap|INVALID_PAYMENT/i;

/* Le lien à montrer sous la panne (paiement.mjs). */
function aideGemini(code, corps) {
  const detail = JSON.stringify(corps?.error ?? "");
  if (/API_KEY_INVALID|API key not valid|API key expired/i.test(detail) || code === 401 || code === 403) return { aide: { type: "cle", ia: "gemini" } };
  if (code === 402 || SANS_CREDIT.test(detail)) return { aide: { type: "credit", ia: "gemini" } };
  return code === 429 ? { aide: { type: "limite", ia: "gemini" } } : {};
}

export function phraseErreurGemini(code, corps) {
  const statut = String(corps?.error?.status ?? "");
  const detail = JSON.stringify(corps?.error ?? "");
  if (/API_KEY_INVALID|API key not valid|API key expired/i.test(detail) || code === 401 || code === 403) {
    return "Google refuse la clé Gemini. Vérifie-la ou crées-en une nouvelle.";
  }
  if (code === 402 || SANS_CREDIT.test(detail)) return "Il n'y a plus de crédit sur ton compte Gemini.";
  if (code === 429 && /PerDay/i.test(detail)) return "La limite de Gemini pour aujourd'hui est atteinte. Elle revient demain.";
  if (code === 429) return "La limite de Gemini est atteinte. Réessaie un peu plus tard.";
  if (code === 404 || statut === "NOT_FOUND") return "Google ne trouve plus ce modèle Gemini. Mets Agora à jour.";
  if (code >= 500) return "Gemini est surchargé en ce moment. Réessaie dans un instant.";
  return "Gemini a renvoyé une erreur. Réessaie plus tard.";
}

/* Lit le flux de Gemini : chaque ligne « data: » est un morceau de réponse.
   Les morceaux sont gardés tels quels (signatures de réflexion comprises),
   car Gemini les redemande au tour suivant. */
async function lireFlux(reponse, surTexte, surMorceau) {
  const parts = [];
  let usage = null;
  let fin = null;
  let blocage = null;
  let grounding = null;
  let panne = null;
  let tampon = "";
  const traiter = (ligne) => {
    if (!ligne.startsWith("data:")) return;
    let morceau;
    try {
      morceau = JSON.parse(ligne.slice(5));
    } catch {
      return;
    }
    if (morceau.error) panne = morceau.error;
    if (morceau.usageMetadata) usage = morceau.usageMetadata;
    if (morceau.promptFeedback?.blockReason) blocage = morceau.promptFeedback.blockReason;
    const candidat = morceau.candidates?.[0];
    if (candidat?.finishReason) fin = candidat.finishReason;
    if (candidat?.groundingMetadata) grounding = candidat.groundingMetadata;
    for (const part of candidat?.content?.parts ?? []) {
      parts.push(part);
      if (typeof part.text === "string" && !part.thought) surTexte?.(part.text);
    }
  };
  const decodeur = new TextDecoder();
  for await (const octets of reponse.body) {
    surMorceau();
    tampon += decodeur.decode(octets, { stream: true });
    const lignes = tampon.split(/\r?\n/);
    tampon = lignes.pop();
    lignes.forEach(traiter);
  }
  traiter(tampon + decodeur.decode());
  /* Google peut annoncer une panne au milieu d'une réponse déjà commencée. */
  if (panne) {
    const code = Number(panne.code) || (panne.status === "RESOURCE_EXHAUSTED" ? 429 : 500);
    return { erreur: { ok: false, code: 502, erreur: phraseErreurGemini(code, { error: panne }), ...aideGemini(code, { error: panne }) }, passager: code >= 500, limite: code === 429, refus: code >= 400 && code < 500, coupe: true };
  }
  return { parts, usage, fin, blocage, grounding };
}

async function appel({ reglages, corps, fetchImpl, signal, silence, surTexte }) {
  let reponse;
  const coupure = new AbortController();
  let minuteur;
  const vivant = () => {
    clearTimeout(minuteur);
    minuteur = setTimeout(() => coupure.abort(new DOMException("silence", "TimeoutError")), silence);
  };
  vivant();
  try {
    reponse = await fetchImpl(
      `${GEMINI_BASE}/models/${encodeURIComponent(reglages.modele)}:streamGenerateContent?alt=sse`,
      {
        redirect: "error",
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": reglages.cle },
        body: JSON.stringify(corps),
        signal: AbortSignal.any([signal, coupure.signal])
      }
    );
    if (!reponse.ok) {
      const donnees = await reponse.json().catch(() => null);
      const detail = Array.isArray(donnees) ? donnees[0] : donnees;
      return {
        erreur: { ok: false, code: 502, erreur: phraseErreurGemini(reponse.status, detail), ...aideGemini(reponse.status, detail) },
        passager: reponse.status >= 500,
        limite: reponse.status === 429,
        refus: reponse.status >= 400 && reponse.status < 500
      };
    }
    return await lireFlux(reponse, surTexte, vivant);
  } catch (cause) {
    /* Le temps total est dépassé : Gemini travaillait, on ne recommence pas. */
    const tropLong = signal?.reason?.name === "TimeoutError";
    const delai = tropLong || cause?.name === "TimeoutError" || coupure.signal.aborted;
    return {
      passager: !tropLong,
      coupe: delai || Boolean(reponse),
      erreur: {
        ok: false,
        code: 502,
        erreur: delai ? "Gemini n'a pas répondu à temps. Réessaie." : "Impossible de joindre Gemini. Réessaie plus tard."
      }
    };
  } finally {
    clearTimeout(minuteur);
  }
}

const texteDe = (parts) => parts
  .filter((part) => typeof part.text === "string" && !part.thought)
  .map((part) => part.text)
  .join("");

/* `actions` : { specs, executer }. `suivi` : l'affichage en direct. */
export async function appelerGemini({
  messages,
  env = process.env,
  fetchImpl = fetch,
  delai = null,
  silences = GEMINI_SILENCES,
  pause = GEMINI_PAUSE,
  signal = null,
  actions = null,
  confirmer = null,
  suivi = null
}) {
  const reglages = reglagesGemini(env);
  if (!reglages.ok) return { ok: false, code: 500, erreur: reglages.erreur };
  const { consigne, contents } = versGemini(messages);
  if (!contents.length) return { ok: false, code: 400, erreur: "Écris une demande avant d'envoyer." };

  /* Le délai compte par essai : attendre un accord ne prend pas le temps de Gemini. */
  const minuter = () => {
    const limiteTemps = AbortSignal.timeout(delai ?? GEMINI_DELAI_DEFAUT);
    return signal ? AbortSignal.any([signal, limiteTemps]) : limiteTemps;
  };
  const abandon = { ok: false, abandonne: true, code: 499, erreur: "Arrêté par toi" };
  const base = {
    ...(consigne ? { systemInstruction: { parts: [{ text: consigne }] } } : {}),
    generationConfig: { maxOutputTokens: GEMINI_SORTIE_MAX }
  };
  const jetons = { entree: 0, sortie: 0 };
  let cache = 0;
  let usageConnu = true;
  /* Vrai dès que Google a commencé à répondre : une panne ensuite n'est plus gratuite. */
  let entame = false;
  const compter = (usage) => {
    entame = true;
    if (entier(usage?.promptTokenCount) === null) usageConnu = false;
    jetons.entree += entier(usage?.promptTokenCount) ?? 0;
    jetons.sortie += (entier(usage?.candidatesTokenCount) ?? 0) + (entier(usage?.thoughtsTokenCount) ?? 0);
    cache += entier(usage?.cachedContentTokenCount) ?? 0;
  };

  /* Une seule relance par réponse, et seulement pour une panne passagère. Elle
     refait la question à Gemini, jamais une action déjà faite. */
  let relance = false;
  /* Le modèle utilisé est le premier ; il ne change plus une fois passé au suivant. */
  let limiteVue = null;
  const modeles = [reglages.modele, ...(reglages.gratuit ? GEMINI_SECOURS.filter((m) => m !== reglages.modele) : [])];
  const demander = async (corps, surTexte) => {
    for (;;) {
      const r = await appel({
        reglages: { ...reglages, modele: modeles[0] }, corps, fetchImpl, signal: minuter(), silence: silences[relance ? 1 : 0], surTexte
      });
      if (r.coupe) entame = true;
      if (r.limite) limiteVue ??= r.erreur;
      /* Un modèle de secours refusé (retiré par Google, par exemple) : on essaie
         le suivant. À la fin, la vraie cause reste la limite. */
      const refuse = limiteVue && r.refus;
      const changer = refuse && modeles.length > 1;
      if (signal?.aborted || !(changer || (r.passager && !relance))) return refuse ? { ...r, erreur: limiteVue } : r;
      if (r.coupe) usageConnu = false;
      suivi?.debutTexte?.();
      if (changer) {
        modeles.shift();
        suivi?.etape?.("Limite de Gemini atteinte, je passe à un autre modèle Gemini");
      } else {
        relance = true;
        suivi?.etape?.("Gemini ne répond pas, je le relance");
        await attendre(pause, null, { signal: signal ?? undefined }).catch(() => {});
        if (signal?.aborted) return r;
      }
    }
  };

  const faites = [];
  const medias = [];
  /* Même en panne ou à l'arrêt, on garde la trace de ce qui a été fait. */
  const avecTraces = (r) => ({ ...r, ...(entame ? { entame } : {}), ...(faites.length ? { actions: faites } : {}), ...(medias.length ? { medias } : {}) });
  const etat = { faites: 0, expose: false };

  /* Google ne donne pas sa recherche aux clés gratuites : elle n'est proposée
     qu'avec une clé facturée (page des prix de Gemini, relevé le 24.12.2026).
     La recherche Google passe par un appel à part : son résultat vient du web,
     donc il ferme les actions qui ouvrent une adresse ou lisent les dossiers. */
  const chercher = async (question) => {
    const debut = Date.now();
    const demande = String(question ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
    const trace = (ok) => ({ nom: RECHERCHE, titre: "A cherché avec Google", detail: demande, ok, dureeMs: Date.now() - debut });
    if (!demande) return { ok: false, texte: "Question vide.", trace: trace(false) };
    if (etat.expose) {
      return { ok: false, texte: "Action bloquée par sécurité après la lecture d'un contenu extérieur. La personne peut le redemander.", trace: trace(false) };
    }
    etat.faites += 1;
    etat.expose = true;
    const r = await demander({ contents: [{ role: "user", parts: [{ text: demande }] }], tools: [{ google_search: {} }] });
    if (r.erreur) return { ok: false, texte: r.erreur.erreur, trace: trace(false) };
    compter(r.usage);
    const sources = (r.grounding?.groundingChunks ?? [])
      .map((c) => c.web)
      .filter((web) => web?.uri)
      .slice(0, 8)
      .map((web) => `- ${web.title ?? "source"} : ${web.uri}`);
    const texte = texteDe(r.parts).trim();
    return {
      ok: Boolean(texte),
      texte: `${texte.slice(0, 12_000) || "Aucun résultat."}${sources.length ? `\n\nSources :\n${sources.join("\n")}` : ""}`,
      trace: trace(Boolean(texte))
    };
  };

  const outils = actions
    ? [{ functionDeclarations: [...outilsGemini(actions.specs), ...(reglages.gratuit ? [] : [SPEC_RECHERCHE])] }]
    : null;
  let dernier = null;
  let limite = false;

  for (let tour = 0; tour < (outils ? GEMINI_TOURS_MAX : 1); tour += 1) {
    suivi?.debutTexte?.();
    dernier = await demander({ ...base, contents, ...(outils ? { tools: outils } : {}) }, suivi?.texte);
    if (signal?.aborted) return avecTraces(abandon);
    if (dernier.erreur) return avecTraces(dernier.erreur);
    compter(dernier.usage);

    const demandes = dernier.parts.filter((part) => part.functionCall?.name);
    if (!outils || !demandes.length) break;
    /* Dernier tour : on ne lance plus rien, Gemini ne verrait pas le résultat. */
    if (tour === GEMINI_TOURS_MAX - 1) {
      limite = true;
      break;
    }
    contents.push({ role: "model", parts: dernier.parts });
    const reponses = [];
    for (const { functionCall } of demandes) {
      if (signal?.aborted) return avecTraces(abandon);
      suivi?.action?.(functionCall.name, functionCall.args ?? {});
      const fait = functionCall.name === RECHERCHE
        ? await chercher(functionCall.args?.question)
        : await actions.executer(functionCall.name, functionCall.args ?? {}, { signal, etat, confirmer });
      faites.push(fait.trace);
      if (Array.isArray(fait.medias)) medias.push(...fait.medias);
      reponses.push({
        functionResponse: {
          name: functionCall.name,
          ...(functionCall.id ? { id: functionCall.id } : {}),
          response: { [fait.ok ? "result" : "error"]: String(fait.texte ?? "").trim() || "(rien)" }
        }
      });
    }
    if (signal?.aborted) return avecTraces(abandon);
    contents.push({ role: "user", parts: reponses });
  }

  let texte = texteDe(dernier.parts).trim().replace(/^\[[^\]\n]{1,40}\]\s*/, "");
  if (limite) {
    texte = `${texte ? `${texte}\n\n` : ""}(J'ai fait ${faites.length} action(s) et je n'ai pas fini : dis-moi « continue » pour la suite.)`;
  }
  if (!texte) {
    return avecTraces({
      ok: false,
      code: 502,
      erreur: dernier.blocage || /SAFETY|PROHIBITED|BLOCK|RECITATION/.test(String(dernier.fin))
        ? "Gemini a refusé de répondre à cette demande."
        : "La réponse de Gemini ne contient pas de texte."
    });
  }
  if (cache) jetons.cacheLecture = cache;
  return {
    ok: true,
    texte: dernier.fin === "MAX_TOKENS" ? `${texte}\n\n(Réponse coupée : elle était trop longue.)` : texte,
    modele: "Gemini",
    modeleTechnique: modeles[0],
    coutAbonnement: false,
    jetons: usageConnu ? jetons : { entree: null, sortie: null },
    coutUsd: reglages.gratuit ? 0 : null,
    ...(faites.length ? { actions: faites } : {}),
    ...(medias.length ? { medias } : {})
  };
}
