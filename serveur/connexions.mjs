/* « Mes connexions » : les services (Canva, Notion…) branchés directement à
   Agora par MCP. Chacun est relié avec le compte de la personne. Les accès sont
   dans le coffre chiffré ; Agora ne les donne ni à une IA ni à la page. */
import { randomBytes } from "node:crypto";
import { COFFRE_FERME } from "./coffre.mjs";
import { creerClientMcp, creerRequete, decouvrir, demanderJetons, ErreurMcp, inscrire, preparerAutorisation, site, verifierAdresse } from "./mcp.mjs";

export const CATALOGUE = [
  { id: "canva", nom: "Canva", aide: "Créer et modifier tes designs.", url: "https://api.canva.com/connect/v1/mcp", app: "https://www.canva.com/developers/apps" },
  { id: "notion", nom: "Notion", aide: "Lire et écrire tes pages.", url: "https://mcp.notion.com/mcp" },
  { id: "airtable", nom: "Airtable", aide: "Tes tableaux et tes bases.", url: "https://mcp.airtable.com/mcp" },
  { id: "huggingface", nom: "Hugging Face", aide: "Chercher des modèles d'IA et des outils.", url: "https://huggingface.co/mcp?login",
    /* Lecture seule : par défaut il demande aussi à écrire et à lancer des machines payantes. */
    portee: "openid profile read-mcp read-repos" },
  { id: "stripe", nom: "Stripe", aide: "Tes paiements et tes clients.", url: "https://mcp.stripe.com" },
  { id: "make", nom: "Make", aide: "Tes automatisations.", url: "https://mcp.make.com" },
  /* Sume dépense de l'argent : une IA y lit seulement. Créer ou louer se fait
     dans la page « Studio Sume », avec le prix sous les yeux. */
  { id: "sume", nom: "Sume", aide: "Images, vidéos et cartes graphiques, dans « Studio Sume ».", url: "https://mcp.sume.com/mcp", iaLecture: ["balance", "models_explore", "estimate_image_cost", "estimate_video_cost", "job_status", "jobs_get", "jobs_list", "gpu_machine_types", "gpu_status"] },
  { id: "supabase", nom: "Supabase", aide: "Tes bases de données.", url: "https://mcp.supabase.com/mcp" },
  { id: "brevo", nom: "Brevo", aide: "Tes e-mails et tes contacts.", url: "https://mcp.brevo.com/v1/brevo/mcp" },
  { id: "vercel", nom: "Vercel", aide: "Tes sites en ligne.", url: "https://mcp.vercel.com" }
];
const PERSO_MAX = 20;
const ATTENTE_MS = 10 * 60_000;
const ARGUMENTS_MAX = 20_000;
const RESULTAT_MAX = 12_000;
const ACTIONS_MAX = 12;
const NOMS = { liste: "outils_du_service", appel: "utiliser_service" };

export { ErreurMcp as ErreurConnexion };
const refus = (statut, message) => new ErreurMcp(message, { statut });
/* Ce qui sera envoyé, en clair et en entier : une ligne par réglage, les
   suites de texte décalées pour ne pas passer pour un autre réglage. */
/* Rien ne doit se cacher à l'œil : les caractères invisibles ou qui inversent la
   lecture sont écrits en toutes lettres, les longs vides sont comptés. */
const signes = (texte) => texte
  .replace(/\r\n?|[\u2028\u2029]/g, "\n")
  .replace(/(?!\n|\t|(?<=[\p{Emoji}])\ufe0f|(?<=[\p{Extended_Pictographic}\ufe0f\p{Emoji_Modifier}])\u200d(?=\p{Extended_Pictographic}))[\p{Cc}\p{Cf}\p{DI}\u2800]/gu, (c) => `[U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}]`);
const visible = (texte) => signes(texte)
  .replace(/[^\S\n]{9,}/g, (vide) => ` [${vide.length} espaces] `)
  .replace(/\n(?:[^\S\n]*\n){2,}/g, (vide) => `\n[${vide.split("\n").length - 2} lignes vides]\n`);
/* Réglages imbriqués : textes et noms passent par `visible`, un par un. */
const toutVisible = (v) => (typeof v === "string" ? visible(v)
  : Array.isArray(v) ? v.map(toutVisible)
    : v && typeof v === "object" ? nomsVisibles(v) : v);
/* Deux noms qui deviennent pareils une fois nettoyés restent montrés tous les deux. */
function nomsVisibles(objet) {
  const vus = new Map();
  for (const [nom, valeur] of Object.entries(objet)) {
    let montre = visible(nom);
    while (vus.has(montre)) montre += " (encore)";
    vus.set(montre, toutVisible(valeur));
  }
  return Object.fromEntries(vus);
}
const enClair = (args) => Object.entries(args).map(([cle, valeur]) => `${visible(cle).replace(/\n/g, " ")} : ${
  (typeof valeur === "string" ? visible(valeur) : JSON.stringify(toutVisible(valeur), null, 1)).replace(/\n/g, "\n    ")}`).join("\n") || "(aucun réglage)";
const couper = (texte, max) => (texte.length > max ? `${texte.slice(0, max)}\n(… coupé)` : texte);

export function creerConnexions({ coffre, medias = null, masquer = (texte) => texte, catalogue = CATALOGUE, local = false, maintenant = Date.now }) {
  const requete = creerRequete({ local });
  let fiches = null;
  const clients = new Map();
  const listes = new Map();
  const renouvellements = new Map();
  const attentes = new Map();

  /* fiches : { id: { nom?, url?, perso?, cle?, auth?, client?, jetons?, relie?, aReconnecter? } } */
  const lire = () => (fiches ??= coffre.lire("connexions"));
  const garder = () => coffre.ecrire("connexions", lire());
  const fiche = (id) => (Object.hasOwn(lire(), id) ? lire()[id] : null);

  function service(id) {
    const modele = catalogue.find((s) => s.id === id);
    if (modele) return modele;
    const f = fiche(id);
    if (f?.perso) return { id, nom: f.nom, url: f.url, aide: new URL(f.url).hostname, perso: true };
    throw refus(404, "Ce service n'existe pas.");
  }
  const relie = (id) => {
    const f = fiche(id);
    return Boolean(f?.relie && !f.aReconnecter);
  };

  function oublier(id) {
    clients.get(id)?.fermer();
    clients.delete(id);
    listes.delete(id);
  }

  async function renouveler(id) {
    if (!renouvellements.has(id)) {
      renouvellements.set(id, (async () => {
        const f = fiche(id);
        try {
          if (!f?.jetons?.renouvellement) throw new ErreurMcp("", { code: "refus" });
          const recus = await demanderJetons(f.auth, f.client, { grant_type: "refresh_token", refresh_token: f.jetons.renouvellement }, requete);
          if (fiche(id) !== f) throw refus(409, "Ce service vient d'être débranché.");
          f.jetons = { ...f.jetons, ...recus };
          garder();
        } catch (erreur) {
          if (erreur.code === "refus" && f && fiche(id) === f) {
            f.aReconnecter = true;
            garder();
            throw refus(409, `La connexion à ${service(id).nom} a expiré. Reconnecte-la dans « Mes connexions ».`);
          }
          throw erreur;
        }
      })().finally(() => renouvellements.delete(id)));
    }
    return renouvellements.get(id);
  }

  async function jeton(id) {
    const f = fiche(id);
    if (f?.cle) return f.cle;
    if (!f?.jetons) return null;
    if (f.jetons.expire && f.jetons.expire - maintenant() < 60_000 && f.jetons.renouvellement) await renouveler(id);
    return fiche(id)?.jetons?.acces ?? null;
  }

  /* Fait une demande ; si l'accès est refusé, le renouvelle une seule fois. */
  async function avecClient(id, faire) {
    if (!clients.has(id)) clients.set(id, creerClientMcp({ adresse: service(id).url, jeton: () => jeton(id), requete }));
    const client = clients.get(id);
    try {
      return await faire(client);
    } catch (erreur) {
      if (erreur.code !== 401 || !fiche(id)?.auth) throw erreur;
      await renouveler(id);
      return faire(client);
    }
  }

  async function outils(id, { signal = null, force = false } = {}) {
    const garde = listes.get(id);
    if (!force && garde && maintenant() - garde.quand < 10 * 60_000) return garde.outils;
    const liste = await avecClient(id, (c) => c.outils(signal));
    listes.set(id, { quand: maintenant(), outils: liste });
    return liste;
  }

  /* On ne dit « connecté » qu'après avoir vraiment lu les outils du service. */
  async function verifier(id) {
    oublier(id);
    const liste = await outils(id, { force: true });
    const f = fiche(id);
    f.relie = true;
    delete f.aReconnecter;
    garder();
    return { ok: true, outils: liste.length };
  }

  function etat() {
    if (coffre.ferme()) return { ferme: true, services: [] };
    const vue = (s) => {
      const f = fiche(s.id);
      return {
        id: s.id, nom: s.nom, aide: s.aide, perso: Boolean(s.perso), app: s.app ?? null,
        relie: relie(s.id), aReconnecter: Boolean(f?.aReconnecter), identifiants: Boolean(f?.client?.manuel)
      };
    };
    const persos = Object.keys(lire()).filter((id) => lire()[id].perso).map(service);
    return { ferme: false, services: [...catalogue, ...persos].map(vue) };
  }

  const montrerOutil = (o) => ({ nom: o.title ?? o.annotations?.title ?? o.name, aide: String(o.description ?? "").split("\n")[0].slice(0, 200), lecture: o.annotations?.readOnlyHint === true });

  const actionsPage = {
    async ajouter({ nom, url, cle }) {
      const titre = String(nom ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
      if (!titre) throw refus(400, "Donne un nom à ce service.");
      const adresse = verifierAdresse(url, { local }).href;
      if (Object.values(lire()).filter((f) => f.perso).length >= PERSO_MAX) throw refus(400, `Pas plus de ${PERSO_MAX} services ajoutés.`);
      const id = `perso-${randomBytes(6).toString("hex")}`;
      lire()[id] = { perso: true, nom: titre, url: adresse };
      const secret = String(cle ?? "").trim();
      if (!secret) {
        garder();
        return { id };
      }
      if (/[^\x21-\x7e]/.test(secret) || secret.length > 4000) {
        delete lire()[id];
        throw refus(400, "Cette clé ne semble pas valide.");
      }
      lire()[id].cle = secret;
      try {
        return { id, ...(await verifier(id)) };
      } catch (erreur) {
        delete lire()[id];
        oublier(id);
        throw erreur;
      }
    },

    /* Rend l'adresse où la personne se connecte, ou « relie » si le service
       n'en demande pas. */
    async connecter({ id, clientId, clientSecret }, { retour, session }) {
      const s = service(id);
      const auth = await decouvrir(s.url, requete);
      if (auth && s.portee) auth.portee = s.portee;
      const f = fiche(id) ?? (lire()[id] = {});
      if (!auth) {
        delete f.auth;
        delete f.jetons;
        return verifier(id);
      }
      const saisi = String(clientId ?? "").trim();
      let client = f.client;
      if (saisi) client = { id: saisi, secret: String(clientSecret ?? "").trim() || null, manuel: true };
      else if (!client?.manuel && client?.retour !== retour) client = s.app ? null : await inscrire(auth, retour, requete);
      if (!client) return { identifiants: true, retour, app: s.app ?? null };
      for (const [cle, a] of attentes) if (a.id === id || maintenant() - a.quand > ATTENTE_MS) attentes.delete(cle);
      const { etat: cle, verificateur, adresse } = preparerAutorisation(auth, client, retour);
      attentes.set(cle, { id, auth, client, verificateur, retour, session, quand: maintenant() });
      return { adresse, site: new URL(adresse).hostname, autreSite: site(adresse) !== site(s.url) };
    },

    async retour({ code, state, iss, error }, { session }) {
      const a = attentes.get(String(state ?? ""));
      attentes.delete(String(state ?? ""));
      if (!a || a.session !== session || maintenant() - a.quand > ATTENTE_MS) throw refus(400, "Cette connexion a expiré. Recommence.");
      /* Sans signature de l'émetteur, la page de connexion et l'adresse qui
         donne l'accès doivent être du même site. */
      if (iss ? iss !== a.auth.emetteur : !a.auth.memeSite) throw refus(400, "La réponse ne vient pas du bon service. Connexion refusée.");
      if (error || !code) throw refus(400, "La connexion a été annulée ou refusée par le service.");
      const { nom } = service(a.id);
      const jetons = await demanderJetons(a.auth, a.client, {
        grant_type: "authorization_code", code: String(code), redirect_uri: a.retour, code_verifier: a.verificateur
      }, requete);
      service(a.id);
      Object.assign(lire()[a.id] ??= {}, { auth: a.auth, client: a.client, jetons });
      garder();
      return { id: a.id, nom, ...(await verifier(a.id)) };
    },

    async outils({ id }) {
      service(id);
      if (!relie(id)) throw refus(409, "Connecte d'abord ce service.");
      return { outils: (await outils(id, { force: true })).map(montrerOutil) };
    },

    /* Débrancher : l'accès est rendu au service quand il le permet, puis effacé ici. */
    async debrancher({ id }) {
      service(id);
      const f = fiche(id);
      if (!f) return { ok: true };
      if (f.auth?.revocation && f.jetons) {
        const corps = new URLSearchParams({ token: f.jetons.renouvellement ?? f.jetons.acces, client_id: f.client.id, ...(f.client.secret ? { client_secret: f.client.secret } : {}) });
        await requete(f.auth.revocation, { methode: "POST", entetes: { "content-type": "application/x-www-form-urlencoded" }, corps: corps.toString(), delai: 8000 }).catch(() => {});
      }
      delete lire()[id];
      garder();
      oublier(id);
      return { ok: true };
    }
  };

  const relies = () => {
    try {
      return etat().services.filter((s) => s.relie);
    } catch {
      return [];
    }
  };

  function trouver(nom) {
    const propre = (t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    return relies().find((s) => s.id === nom) ?? relies().find((s) => propre(s.nom) === propre(nom)) ?? null;
  }

  function specs() {
    const objet = (properties, required) => ({ json: { type: "object", properties, required } });
    if (coffre.ferme()) {
      return [{ toolSpec: {
        name: NOMS.liste,
        description: "Les services connectés par la personne sont fermés pour l'instant. À appeler seulement si la demande en a besoin.",
        inputSchema: objet({ service: { type: "string", description: "Le nom du service." } }, ["service"])
      } }];
    }
    const liste = relies();
    if (!liste.length) return [];
    const noms = liste.map((s) => `« ${s.id} » (${s.nom})`).join(", ");
    const champ = { type: "string", description: `L'identifiant du service : ${noms}.` };
    return [
      { toolSpec: {
        name: NOMS.liste,
        description: `Montre ce que sait faire un service connecté par la personne : ${noms}. À appeler avant ${NOMS.appel}.`,
        inputSchema: objet({ service: champ, outil: { type: "string", description: "Facultatif : le nom d'un outil, pour voir ses réglages exacts." } }, ["service"])
      } },
      { toolSpec: {
        name: NOMS.appel,
        description: "Utilise un outil d'un service connecté. Agora demande elle-même l'accord de la personne avant un changement : " +
          "fais l'appel directement, sans demander avant. Si elle refuse, n'insiste pas.",
        inputSchema: objet({
          service: champ,
          outil: { type: "string", description: `Le nom exact de l'outil, donné par ${NOMS.liste}.` },
          arguments_json: { type: "string", description: "Les réglages de l'outil : un objet JSON écrit en texte, par exemple {\"query\":\"affiche\"}." }
        }, ["service", "outil", "arguments_json"])
      } }
    ];
  }

  async function lister({ service: nom, outil }, { signal }) {
    const s = trouver(nom);
    if (!s) return { ok: false, texte: coffre.ferme() ? COFFRE_FERME : "Ce service n'est pas connecté." };
    const liste = await outils(s.id, { signal });
    if (outil) {
      const o = liste.find((x) => x.name === outil);
      return o
        ? { ok: true, detail: s.nom, texte: couper(`${o.name} : ${o.description ?? ""}\nRéglages : ${JSON.stringify(o.inputSchema ?? {})}`, RESULTAT_MAX) }
        : { ok: false, detail: s.nom, texte: "Cet outil n'existe pas." };
    }
    /* Peu d'outils : tout d'un coup. Sinon les noms, puis un outil à la fois. */
    const complet = liste.map((o) => `- ${o.name} : ${o.description ?? ""}\n  Réglages : ${JSON.stringify(o.inputSchema ?? {})}`).join("\n");
    return {
      ok: true,
      detail: s.nom,
      texte: complet.length <= 24_000
        ? complet
        : `${couper(liste.map((o) => `- ${o.name} : ${String(o.description ?? "").replace(/\s+/g, " ").slice(0, 160)}`).join("\n"), 24_000)}\n\nPour les réglages d'un outil, rappelle ${NOMS.liste} avec son nom.`
    };
  }

  async function utiliser({ service: nom, outil, arguments_json: texte }, { signal, etat: e, confirmer, expose }) {
    const s = trouver(nom);
    if (!s) return { ok: false, texte: coffre.ferme() ? COFFRE_FERME : "Ce service n'est pas connecté." };
    const o = (await outils(s.id, { signal })).find((x) => x.name === outil);
    if (!o) return { ok: false, detail: s.nom, texte: `Cet outil n'existe pas. Regarde la liste avec ${NOMS.liste}.` };
    let args;
    try {
      args = typeof texte === "object" && texte ? texte : JSON.parse(String(texte ?? "").trim() || "{}");
    } catch {
      return { ok: false, detail: s.nom, texte: "arguments_json n'est pas un JSON valide." };
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) return { ok: false, detail: s.nom, texte: "arguments_json doit être un objet JSON." };
    const montre = enClair(args);
    if (montre.length > ARGUMENTS_MAX) return { ok: false, detail: s.nom, texte: "La demande est trop longue." };
    const titre = visible(String(o.title ?? o.annotations?.title ?? o.name).slice(0, 80)).replace(/\n/g, " ");
    const detail = `${s.nom} : ${titre}\n${montre}`;
    /* Sans accord : seulement une lecture, sur un service du catalogue, tant
       que rien d'extérieur n'est entré dans la réponse, sauf ce même service. */
    const lecture = catalogue.find((x) => x.id === s.id)?.iaLecture;
    if (lecture && !(lecture.includes(o.name) && o.annotations?.readOnlyHint === true)) {
      return { ok: false, detail, texte: `Une IA ne peut pas dépenser chez ${s.nom}. Dis à la personne d'ouvrir la page « Studio ${s.nom} » : elle y verra le prix avant de lancer.` };
    }
    const libre = o.annotations?.readOnlyHint === true && !s.perso && (!expose || e?.service === s.id);
    if (!libre) {
      if (!confirmer) return { ok: false, detail, texte: "Cette action demande l'accord de la personne, impossible en équipe. Dis-lui de la redemander à une seule IA." };
      const accord = await confirmer({ service: s.nom, titre, outil: o.name, detail: montre, efface: o.annotations?.destructiveHint === true }, signal);
      if (!accord) return { ok: false, detail, texte: "La personne n'a pas donné son accord. Rien n'a été fait. N'insiste pas." };
      if (!relie(s.id)) return { ok: false, detail, texte: "Ce service vient d'être débranché." };
    }
    const r = await avecClient(s.id, (c) => c.appeler(o.name, args, signal));
    const recus = [];
    const textes = [];
    for (const bloc of Array.isArray(r.content) ? r.content : []) {
      if (bloc?.type === "text") textes.push(String(bloc.text ?? ""));
      else if (bloc?.type === "resource_link") textes.push(`${bloc.name ?? "Lien"} : ${bloc.uri}`);
      else if (bloc?.type === "resource" && bloc.resource?.text) textes.push(String(bloc.resource.text));
      else if (bloc?.type === "image" && medias) {
        const extension = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" }[bloc.mimeType];
        const media = extension && await medias.enregistrerOctets(`image.${extension}`, Buffer.from(String(bloc.data ?? ""), "base64"), "service");
        if (media) recus.push(media);
      }
    }
    if (!textes.length && r.structuredContent) textes.push(JSON.stringify(r.structuredContent));
    return {
      ok: r.isError !== true,
      detail,
      medias: recus,
      texte: `${couper(textes.join("\n").trim() || "Fait.", RESULTAT_MAX)}${recus.length ? "\nL'image est affichée sous ta réponse." : ""}`
    };
  }

  /* Ajoute les services aux actions d'une IA appelée en direct. */
  function pourIA(base) {
    return {
      get specs() {
        return [...base.specs, ...specs()];
      },
      async executer(nom, entree, options = {}) {
        if (nom !== NOMS.liste && nom !== NOMS.appel) return base.executer(nom, entree, options);
        const debut = Date.now();
        const { signal = null, etat: e = null, confirmer = null } = options;
        let r;
        if (e && e.faites >= ACTIONS_MAX) r = { ok: false, texte: "Limite d'actions atteinte pour cette réponse. Réponds avec ce que tu as." };
        else {
          const expose = Boolean(e?.expose);
          if (e) {
            e.faites += 1;
            /* Ce que dit un service vient de l'extérieur : le reste de la
               réponse passe en mode prudent. */
            const s = trouver(entree?.service);
            if (nom === NOMS.appel || s?.perso) {
              if (!expose) e.service = s?.id;
              e.expose = true;
            }
          }
          try {
            r = await (nom === NOMS.liste ? lister : utiliser)(entree ?? {}, { signal, etat: e, confirmer, expose });
          } catch (erreur) {
            r = { ok: false, detail: String(entree?.service ?? ""), texte: erreur instanceof ErreurMcp ? erreur.message : "Le service n'a pas répondu." };
          }
        }
        return {
          ...r,
          texte: masquer(r.texte),
          trace: {
            nom,
            titre: nom === NOMS.liste ? "A regardé un service connecté" : "A utilisé un service connecté",
            detail: couper(masquer(r.detail ?? ""), 6000),
            ok: r.ok === true,
            dureeMs: Date.now() - debut
          }
        };
      }
    };
  }

  /* Pour une page d'Agora qui parle à un service : la réponse, déjà lue. */
  async function appelerOutil(id, outil, args) {
    if (coffre.ferme()) throw refus(409, COFFRE_FERME);
    if (!relie(id)) throw refus(409, `Connecte d'abord ${service(id).nom}.`);
    const r = await avecClient(id, (c) => c.appeler(outil, args, null));
    const brut = (Array.isArray(r.content) ? r.content : []).filter((b) => b?.type === "text").map((b) => b.text).join("\n");
    let valeur = r.structuredContent ?? null;
    try {
      valeur ??= JSON.parse(brut);
    } catch { /* un message d'erreur en clair */ }
    return { ok: r.isError !== true, valeur, texte: masquer(brut) };
  }

  return {
    etat,
    pourIA,
    appelerOutil,
    async agir(action, donnees, { origine = null, session = "" } = {}) {
      if (!Object.hasOwn(actionsPage, action)) throw refus(404, "Action inconnue.");
      if (action === "connecter" && !origine) throw refus(400, "Adresse d'Agora inconnue.");
      return actionsPage[action](donnees, {
        retour: `${origine}/connexions/retour`,
        session
      });
    }
  };
}
