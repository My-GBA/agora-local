/* Le service renvoie ici la personne avec un code à usage unique. On l'enlève
   tout de suite de l'adresse, puis Agora l'échange, derrière la session. */
(async () => {
  const p = new URLSearchParams(location.search);
  history.replaceState(null, "", location.pathname);
  let resultat;
  try {
    const r = await fetch("/api/connexions/retour", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: p.get("code"), state: p.get("state"), iss: p.get("iss"), error: p.get("error") })
    });
    const d = await r.json().catch(() => null);
    if (r.status === 401) {
      document.getElementById("etat").textContent = "Ouvre d'abord ta session Agora, puis recommence.";
      return;
    }
    resultat = r.ok ? { texte: `${d.nom} est connecté.`, souci: false } : { texte: d?.erreur || "La connexion a échoué.", souci: true };
  } catch {
    resultat = { texte: "Agora ne répond pas. Recommence.", souci: true };
  }
  try { sessionStorage.setItem("agora-connexion", JSON.stringify(resultat)); } catch { /* sans message */ }
  let page = "connexions";
  try {
    if (sessionStorage.getItem("agora-connexion-page") === "sume") page = "sume";
    sessionStorage.removeItem("agora-connexion-page");
  } catch { /* la page habituelle */ }
  location.replace(`/#/${page}`);
})();
