/* Chargé en premier. Chaque demande à Agora porte le second jeton de la session :
   le cookie seul ne suffit pas (voir serveur/entree.mjs). Session finie : retour
   à la page du mot de passe. */
(() => {
  "use strict";
  const CLE = "agora.jeton";
  const lire = () => { try { return localStorage.getItem(CLE) ?? ""; } catch { return ""; } };
  const versConnexion = () => {
    try { localStorage.removeItem(CLE); } catch { /* stockage refusé */ }
    location.replace("/connexion");
  };
  const demander = window.fetch.bind(window);
  window.fetch = async (adresse, options = {}) => {
    if (typeof adresse !== "string" || !adresse.startsWith("/api/")) return demander(adresse, options);
    const entetes = new Headers(options.headers);
    entetes.set("x-agora-jeton", lire());
    const reponse = await demander(adresse, { ...options, headers: entetes });
    if (reponse.status !== 401 || location.pathname !== "/") return reponse;
    /* La page s'en va : la demande reste en attente au lieu d'afficher une erreur. */
    versConnexion();
    return new Promise(() => {});
  };
  if (location.pathname === "/" && !lire()) versConnexion();
})();
