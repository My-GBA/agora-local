/* Client MCP d'Agora (transport HTTP) et connexion OAuth 2.1 avec PKCE.
   Aucune IA ne passe par ici : c'est Agora qui parle au service, avec le
   compte de la personne. Une adresse peut venir d'une personne ou d'un service
   inconnu : seules les adresses https publiques sont ouvertes, sans suivre de
   redirection, et l'adresse IP est contrôlée au moment même de la connexion. */
import { StringDecoder } from "node:string_decoder";
import { createHash, randomBytes } from "node:crypto";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";

const VERSION = "2025-06-18";
const REPONSE_MAX = 5 * 1024 * 1024;

export class ErreurMcp extends Error {
  constructor(message, { statut = 502, code = null, entetes = null } = {}) {
    super(message);
    this.statut = statut;
    this.code = code;
    this.entetes = entetes;
  }
}

/* Une liste par famille : mélangées, une règle IPv6 peut attraper tout l'IPv4. */
const interdites4 = new BlockList();
const interdites6 = new BlockList();
for (const [ip, taille] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]) interdites4.addSubnet(ip, taille, "ipv4");
/* IPv6 : seul 2000::/3 est public, moins les plages qui cachent une autre adresse. */
const publiques6 = new BlockList();
publiques6.addSubnet("2000::", 3, "ipv6");
for (const [ip, taille] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]]) interdites6.addSubnet(ip, taille, "ipv6");
export const adressePrivee = (ip) => {
  const famille = isIP(ip);
  return !famille || (famille === 6 ? !publiques6.check(ip, "ipv6") || interdites6.check(ip, "ipv6") : interdites4.check(ip, "ipv4"));
};

function lookupPublic(hote, options, suite) {
  dns.lookup(hote, { ...options, all: true }, (erreur, liste) => {
    if (erreur) return suite(erreur);
    if (!liste.length || liste.some((a) => adressePrivee(a.address))) return suite(new Error("adresse privée"));
    return options.all ? suite(null, liste) : suite(null, liste[0].address, liste[0].family);
  });
}

export function verifierAdresse(adresse, { local = false } = {}) {
  let url;
  try {
    url = new URL(String(adresse ?? "").trim());
  } catch {
    throw new ErreurMcp("Cette adresse n'est pas valide.", { statut: 400 });
  }
  if (local) return url;
  const hote = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:" || url.username || url.password) throw new ErreurMcp("L'adresse doit commencer par https://.", { statut: 400 });
  if (isIP(hote) ? adressePrivee(hote) : !hote.includes(".")) throw new ErreurMcp("Cette adresse n'est pas publique.", { statut: 400 });
  return url;
}

/* Lit un flux d'événements au fil de l'eau : chaque caractère n'est regardé
   qu'une fois, même si le service envoie tout en miettes. */
export function creerLecteurFlux(surMessage) {
  const decodeur = new StringDecoder("utf8");
  let ligne = [];
  let donnees = [];
  const finDeLigne = (texte) => {
    if (texte.startsWith("data:")) donnees.push(texte.slice(5).trimStart());
    else if (texte === "" && donnees.length) {
      const message = json(donnees.join("\n"));
      donnees = [];
      if (message) surMessage(message);
    }
  };
  return (morceau) => {
    const lignes = decodeur.write(morceau).split("\n");
    ligne.push(lignes[0]);
    for (const suivante of lignes.slice(1)) {
      finDeLigne(ligne.join("").replace(/\r$/, ""));
      ligne = [suivante];
    }
  };
}

/* Une requête. `fini` peut arrêter la lecture d'un flux dès que la réponse
   attendue est arrivée. Une redirection n'est jamais suivie. */
export function creerRequete({ local = false } = {}) {
  return function requete(adresse, { methode = "GET", entetes = {}, corps = null, signal = null, delai = 30_000, fini = null } = {}) {
    const url = verifierAdresse(adresse, { local });
    const arret = AbortSignal.any([AbortSignal.timeout(delai), ...(signal ? [signal] : [])]);
    return new Promise((resoudre, rejeter) => {
      const module = url.protocol === "http:" ? http : https;
      const r = module.request(url, {
        method: methode,
        headers: { "user-agent": "Agora", ...entetes, ...(corps === null ? {} : { "content-length": Buffer.byteLength(corps) }) },
        signal: arret,
        ...(local ? {} : { lookup: lookupPublic })
      }, (reponse) => {
        const morceaux = [];
        let taille = 0;
        let complet = false;
        const lireFlux = fini && /event-stream/.test(reponse.headers["content-type"] ?? "")
          ? creerLecteurFlux((message) => { complet ||= fini(message); })
          : null;
        const rendre = () => resoudre({ statut: reponse.statusCode, entetes: reponse.headers, texte: Buffer.concat(morceaux).toString("utf8") });
        reponse.on("data", (m) => {
          taille += m.length;
          if (taille > REPONSE_MAX) {
            r.destroy();
            return rejeter(new ErreurMcp("La réponse du service est trop longue."));
          }
          morceaux.push(m);
          lireFlux?.(m);
          if (complet) {
            rendre();
            r.destroy();
          }
        });
        reponse.on("end", rendre);
        reponse.on("error", echec);
      });
      function echec() {
        rejeter(new ErreurMcp(signal?.aborted ? "Arrêté." : arret.aborted ? "Le service n'a pas répondu à temps." : "Impossible de joindre ce service."));
      }
      r.on("error", echec);
      r.end(corps ?? undefined);
    });
  };
}

const json = (texte) => {
  try {
    return JSON.parse(texte);
  } catch {
    return null;
  }
};

function messagesDe(texte, type) {
  if (!/event-stream/.test(type ?? "")) {
    const valeur = json(texte);
    return Array.isArray(valeur) ? valeur : valeur ? [valeur] : [];
  }
  /* Seuls les événements complets (terminés par une ligne vide) sont lus. */
  return texte.split(/\r?\n\r?\n/).slice(0, -1).map((bloc) => json(
    bloc.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n")
  )).filter(Boolean);
}

/* Une conversation avec un service. `jeton()` rend l'accès du moment. */
export function creerClientMcp({ adresse, jeton, requete }) {
  let ouverte = null;
  let numero = 0;

  async function envoyer(message, { session = null, version = null, signal, delai } = {}) {
    const acces = await jeton();
    const attend = message.id ?? null;
    const r = await requete(adresse, {
      methode: "POST",
      corps: JSON.stringify(message),
      signal,
      delai,
      entetes: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(acces ? { authorization: `Bearer ${acces}` } : {}),
        ...(session ? { "mcp-session-id": session } : {}),
        ...(version ? { "mcp-protocol-version": version } : {})
      },
      fini: attend === null ? null : (recu) => recu.id === attend
    });
    if (r.statut < 200 || r.statut > 299) {
      throw new ErreurMcp(
        r.statut === 401 || r.statut === 403 ? "Le service refuse l'accès." : r.statut === 429 ? "Le service demande d'attendre un peu." : "Le service a renvoyé une erreur.",
        { code: r.statut, entetes: r.entetes }
      );
    }
    if (attend === null) return { r };
    /* « \n\n » : la fin d'un flux coupé sans ligne vide compte aussi. */
    const recu = messagesDe(`${r.texte}\n\n`, r.entetes["content-type"]).find((m) => m.id === attend);
    if (!recu) throw new ErreurMcp("Le service a donné une réponse illisible.");
    if (recu.error) throw new ErreurMcp(`Le service répond : ${String(recu.error.message ?? "erreur").slice(0, 300)}`, { code: "rpc" });
    return { r, resultat: recu.result ?? {} };
  }

  async function ouvrir(signal) {
    const { r, resultat } = await envoyer({
      jsonrpc: "2.0", id: numero += 1, method: "initialize",
      params: { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: "Agora", version: "1.0" } }
    }, { signal });
    const s = { session: r.entetes["mcp-session-id"] ?? null, version: String(resultat.protocolVersion ?? VERSION) };
    await envoyer({ jsonrpc: "2.0", method: "notifications/initialized" }, { ...s, signal });
    return s;
  }

  async function demander(method, params, { signal = null, delai = 30_000 } = {}) {
    for (let essai = 0; ; essai += 1) {
      const neuve = !ouverte;
      ouverte ??= await ouvrir(signal);
      try {
        return (await envoyer({ jsonrpc: "2.0", id: numero += 1, method, params }, { ...ouverte, signal, delai })).resultat;
      } catch (erreur) {
        /* Séance oubliée par le service : on en ouvre une autre, une fois. Il
           n'a rien exécuté, donc rien n'est fait deux fois. */
        if (erreur.code !== 404 || neuve || essai) throw erreur;
        ouverte = null;
      }
    }
  }

  return {
    async outils(signal) {
      const liste = [];
      let cursor;
      for (let page = 0; page < 20; page += 1) {
        const r = await demander("tools/list", cursor ? { cursor } : {}, { signal });
        for (const o of Array.isArray(r.tools) ? r.tools : []) if (typeof o?.name === "string") liste.push(o);
        cursor = r.nextCursor;
        if (!cursor) break;
      }
      return liste;
    },
    appeler: (name, args, signal) => demander("tools/call", { name, arguments: args }, { signal, delai: 180_000 }),
    fermer() {
      ouverte = null;
    }
  };
}

/* ---------- OAuth ---------- */

const bienConnu = (base, nom, avant = true) => {
  const u = new URL(base);
  const chemin = u.pathname.replace(/\/$/, "");
  return `${u.origin}${avant ? `/.well-known/${nom}${chemin}` : `${chemin}/.well-known/${nom}`}`;
};

/* Le site d'une adresse : « mcp.exemple.com » et « api.exemple.com » vont ensemble. */
export function site(adresse) {
  const { hostname, host } = new URL(adresse);
  if (isIP(hostname.replace(/^\[|\]$/g, "")) || !hostname.includes(".")) return host;
  const parties = hostname.split(".");
  return parties.slice(parties.length > 2 && parties.at(-2).length <= 3 ? -3 : -2).join(".");
}

/* Demande au service comment on s'y connecte. `null` : aucun compte demandé. */
export async function decouvrir(adresse, requete, { force = false } = {}) {
  const lire = async (u) => {
    try {
      const r = await requete(u, { entetes: { accept: "application/json" }, delai: 15_000 });
      return r.statut === 200 ? json(r.texte) : null;
    } catch {
      return null;
    }
  };
  let entete = "";
  try {
    await creerClientMcp({ adresse, jeton: async () => null, requete }).outils();
    if (!force) return null;
  } catch (erreur) {
    if (erreur.code !== 401 && erreur.code !== 403 && !force) throw erreur;
    entete = String(erreur.entetes?.["www-authenticate"] ?? "");
  }
  const url = new URL(adresse);
  let ressource = null;
  for (const u of [/resource_metadata="([^"]+)"/.exec(entete)?.[1], bienConnu(adresse, "oauth-protected-resource"), `${url.origin}/.well-known/oauth-protected-resource`]) {
    if (u) ressource = await lire(u);
    if (ressource) break;
  }
  if (ressource?.resource && new URL(ressource.resource).origin !== url.origin) throw new ErreurMcp("Ce service donne une adresse de connexion incohérente. Connexion refusée par sécurité.");
  const autorite = ressource?.authorization_servers?.[0] ?? url.origin;
  verifierAdresse(autorite, { local: url.protocol === "http:" });
  let meta = null;
  for (const u of [bienConnu(autorite, "oauth-authorization-server"), bienConnu(autorite, "openid-configuration"), bienConnu(autorite, "openid-configuration", false)]) {
    meta = await lire(u);
    if (meta?.authorization_endpoint && meta?.token_endpoint) break;
    meta = null;
  }
  if (!meta) throw new ErreurMcp("Ce service n'explique pas comment se connecter. Essaie avec une clé.", { statut: 422 });
  if (Array.isArray(meta.code_challenge_methods_supported) && !meta.code_challenge_methods_supported.includes("S256")) {
    throw new ErreurMcp("La connexion de ce service n'est pas assez sûre.", { statut: 422 });
  }
  /* Un service piégé peut montrer la page de connexion d'un autre et garder
     l'accès pour lui. Il doit donc dire qui il est, et ne pas mentir. */
  const sansBarre = (adresse) => String(adresse ?? "").replace(/\/$/, "");
  if (sansBarre(meta.issuer) !== sansBarre(autorite)) {
    throw new ErreurMcp("Ce service ne prouve pas qui il est. Connexion refusée par sécurité.", { statut: 422 });
  }
  for (const cle of ["authorization_endpoint", "token_endpoint"]) verifierAdresse(meta[cle], { local: url.protocol === "http:" });
  const portee = /scope="([^"]*)"/.exec(entete)?.[1] ?? (Array.isArray(ressource?.scopes_supported) ? ressource.scopes_supported.join(" ") : "");
  return {
    emetteur: meta.issuer,
    memeSite: site(meta.authorization_endpoint) === site(meta.token_endpoint),
    autorisation: meta.authorization_endpoint,
    jetons: meta.token_endpoint,
    inscription: meta.registration_endpoint ?? null,
    revocation: meta.revocation_endpoint ?? null,
    methodes: meta.token_endpoint_auth_methods_supported ?? null,
    ressource: ressource?.resource ?? adresse,
    portee
  };
}

export async function inscrire(auth, retour, requete) {
  if (!auth.inscription) return null;
  const sansSecret = !auth.methodes || auth.methodes.includes("none");
  const r = await requete(auth.inscription, {
    methode: "POST",
    entetes: { "content-type": "application/json", accept: "application/json" },
    corps: JSON.stringify({
      client_name: "Agora",
      redirect_uris: [retour],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: sansSecret ? "none" : auth.methodes.includes("client_secret_post") ? "client_secret_post" : "client_secret_basic"
    })
  });
  const d = json(r.texte);
  if (r.statut > 299 || typeof d?.client_id !== "string") return null;
  return { id: d.client_id, secret: d.client_secret ?? null, methode: d.token_endpoint_auth_method ?? null, retour };
}

export function preparerAutorisation(auth, client, retour) {
  const etat = randomBytes(24).toString("base64url");
  const verificateur = randomBytes(48).toString("base64url");
  const u = new URL(auth.autorisation);
  for (const [cle, valeur] of Object.entries({
    response_type: "code", client_id: client.id, redirect_uri: retour, state: etat,
    code_challenge: createHash("sha256").update(verificateur).digest("base64url"), code_challenge_method: "S256",
    resource: auth.ressource, ...(auth.portee ? { scope: auth.portee } : {})
  })) u.searchParams.set(cle, valeur);
  return { etat, verificateur, adresse: u.href };
}

export async function demanderJetons(auth, client, champs, requete) {
  const corps = new URLSearchParams({ ...champs, resource: auth.ressource });
  const entetes = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  const basique = client.methode ? client.methode === "client_secret_basic" : !auth.methodes || auth.methodes.includes("client_secret_basic");
  if (client.secret && basique) {
    entetes.authorization = `Basic ${Buffer.from(`${encodeURIComponent(client.id)}:${encodeURIComponent(client.secret)}`).toString("base64")}`;
  } else {
    corps.set("client_id", client.id);
    if (client.secret) corps.set("client_secret", client.secret);
  }
  const r = await requete(auth.jetons, { methode: "POST", entetes, corps: corps.toString() });
  const d = json(r.texte);
  if (r.statut !== 200 || typeof d?.access_token !== "string") {
    throw new ErreurMcp("Le service a refusé la connexion.", { code: [400, 401, 403].includes(r.statut) ? "refus" : r.statut });
  }
  return {
    acces: d.access_token,
    ...(d.refresh_token ? { renouvellement: d.refresh_token } : {}),
    expire: Number.isFinite(Number(d.expires_in)) && d.expires_in ? Date.now() + Number(d.expires_in) * 1000 : null
  };
}
