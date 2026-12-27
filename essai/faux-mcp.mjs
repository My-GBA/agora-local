/* Faux service MCP avec sa connexion OAuth, pour les tests et l'essai. */
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

export async function lancerFauxMcp({ inscription = true, dureeAcces = 3600, titreCreer = "Créer un design", outils: outilsFournis = null, repondre = null } = {}) {
  const journal = { appels: [], revoques: [], renouvelles: 0, inscrits: 0, autorisations: [] };
  const codes = new Map();
  const acces = new Set();
  const renouvellements = new Set();
  const reglage = { inscription, dureeAcces, coupe: false };
  const outils = outilsFournis ?? [
    { name: "chercher_designs", title: "Chercher un design", description: "Cherche dans tes designs.", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { query: { type: "string" } } } },
    { name: "creer_design", title: titreCreer, description: "Crée un nouveau design.", inputSchema: { type: "object", properties: { titre: { type: "string" } }, required: ["titre"] } },
    { name: "effacer_design", title: "Effacer un design", description: "Efface un design.", annotations: { destructiveHint: true }, inputSchema: { type: "object", properties: { id: { type: "string" } } } }
  ];
  const lire = async (r) => { let t = ""; for await (const m of r) t += m; return t; };
  const serveur = createServer(async (requete, reponse) => {
    const base = `http://127.0.0.1:${serveur.address().port}`;
    const url = new URL(requete.url, base);
    const json = (code, corps, entetes = {}) => { reponse.writeHead(code, { "content-type": "application/json", ...entetes }); reponse.end(JSON.stringify(corps)); };
    if (url.pathname === "/.well-known/oauth-protected-resource/mcp") return json(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["lire", "ecrire"] });
    if (url.pathname === "/.well-known/oauth-authorization-server") return json(200, {
      issuer: base, authorization_endpoint: `${base}/autoriser`, token_endpoint: `${base}/jetons`, revocation_endpoint: `${base}/revoquer`,
      ...(reglage.inscription ? { registration_endpoint: `${base}/inscrire` } : {}), code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none", "client_secret_basic"]
    });
    if (url.pathname === "/inscrire") { journal.inscrits += 1; await lire(requete); return json(201, { client_id: "client-essai", token_endpoint_auth_method: "none" }); }
    if (url.pathname === "/autoriser") {
      const code = randomBytes(8).toString("hex");
      codes.set(code, Object.fromEntries(url.searchParams));
      journal.autorisations.push(Object.fromEntries(url.searchParams));
      const retour = new URL(url.searchParams.get("redirect_uri"));
      retour.searchParams.set("code", code);
      retour.searchParams.set("state", url.searchParams.get("state"));
      retour.searchParams.set("iss", base);
      reponse.writeHead(302, { location: retour.href });
      return reponse.end();
    }
    if (url.pathname === "/jetons") {
      const p = new URLSearchParams(await lire(requete));
      if (p.get("grant_type") === "authorization_code") {
        const d = codes.get(p.get("code"));
        codes.delete(p.get("code"));
        if (!d || d.redirect_uri !== p.get("redirect_uri") || createHash("sha256").update(p.get("code_verifier") ?? "").digest("base64url") !== d.code_challenge) return json(400, { error: "invalid_grant" });
      } else {
        if (!renouvellements.delete(p.get("refresh_token"))) return json(400, { error: "invalid_grant" });
        journal.renouvelles += 1;
      }
      const a = `acces-${randomBytes(8).toString("hex")}`;
      const r = `suite-${randomBytes(8).toString("hex")}`;
      acces.add(a);
      renouvellements.add(r);
      return json(200, { access_token: a, refresh_token: r, expires_in: reglage.dureeAcces, token_type: "Bearer" });
    }
    if (url.pathname === "/revoquer") { journal.revoques.push(new URLSearchParams(await lire(requete)).get("token")); return json(200, {}); }
    if (url.pathname !== "/mcp") return json(404, {});
    const m = JSON.parse(await lire(requete));
    if (!acces.has(String(requete.headers.authorization ?? "").replace("Bearer ", ""))) return json(401, {}, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
    const rendre = (result) => json(200, { jsonrpc: "2.0", id: m.id, result });
    if (m.method === "initialize") return rendre({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "faux", version: "1" } });
    if (m.id === undefined) { reponse.writeHead(202); return reponse.end(); }
    if (m.method === "tools/list") return rendre({ tools: outils });
    journal.appels.push(m.params);
    /* Un flux qui reste ouvert après la réponse, comme certains services. */
    reponse.writeHead(200, { "content-type": "text/event-stream" });
    reponse.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: repondre ? JSON.stringify(repondre(m.params.name, m.params.arguments ?? {})) : `Fait : ${m.params.name}` }] } })}\n\n`);
  });
  await new Promise((fin) => serveur.listen(0, "127.0.0.1", fin));
  return {
    adresse: `http://127.0.0.1:${serveur.address().port}/mcp`, journal, reglage,
    oublierAcces: () => acces.clear(),
    oublierTout: () => { acces.clear(); renouvellements.clear(); },
    fermer: () => { serveur.closeAllConnections(); return new Promise((fin) => serveur.close(fin)); }
  };
}
