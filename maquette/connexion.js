/* Envoie le mot de passe, garde le second jeton de la session et ouvre Agora. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const champ = $("mot-de-passe");
  const bouton = $("valider");
  const voir = $("voir");
  const erreur = $("erreur");

  function dire(texte) {
    erreur.textContent = texte;
    erreur.hidden = !texte;
  }

  voir.addEventListener("click", () => {
    const visible = champ.type === "password";
    champ.type = visible ? "text" : "password";
    voir.textContent = visible ? "Masquer" : "Afficher";
    voir.setAttribute("aria-pressed", String(visible));
    champ.focus();
  });

  $("connexion").addEventListener("submit", async (evenement) => {
    evenement.preventDefault();
    if (bouton.disabled) return;
    dire("");
    bouton.disabled = true;
    bouton.textContent = "Connexion…";
    try {
      const reponse = await fetch("/api/connexion", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ motDePasse: champ.value })
      });
      const donnees = await reponse.json().catch(() => null);
      if (reponse.ok) {
        localStorage.setItem("agora.jeton", donnees.jeton);
        location.replace("/");
        return;
      }
      dire(donnees?.erreur || "La connexion a échoué. Réessaie.");
    } catch (cause) {
      dire(cause instanceof TypeError
        ? "Agora ne répond pas. Vérifie que sa fenêtre est ouverte."
        : "Ton navigateur refuse d'enregistrer la session. Autorise les données de ce site.");
    }
    bouton.disabled = false;
    bouton.textContent = "Se connecter";
    champ.select();
  });
})();
