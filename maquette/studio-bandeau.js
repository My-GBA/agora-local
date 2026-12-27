/* Bandeau rouge d'inactivité de la machine Studio, affiché sur toutes les
   pages d'Agora. Il lit /api/studio/etat de temps en temps : jamais d'arrêt
   automatique, seulement une alerte. Tout le texte passe par textContent. */
(() => {
  if (typeof document === "undefined") return;

  function bandeau(doc) {
    let element = doc.getElementById("studio-bandeau");
    if (element) return element;
    element = doc.createElement("div");
    element.id = "studio-bandeau";
    element.className = "studio-bandeau";
    element.hidden = true;
    element.setAttribute("role", "alert");
    const texte = doc.createElement("span");
    texte.className = "studio-bandeau-texte";
    const bouton = doc.createElement("a");
    bouton.className = "btn";
    bouton.href = "#/studio";
    bouton.textContent = "Ouvrir le Studio";
    element.append(texte, bouton);
    doc.body.prepend(element);
    return element;
  }

  async function verifier() {
    if (document.hidden) return;
    let donnees;
    try {
      const reponse = await fetch("/api/studio/etat", { headers: { accept: "application/json" } });
      if (!reponse.ok) return;
      donnees = await reponse.json();
    } catch {
      return;
    }
    const element = bandeau(document);
    const alerte = donnees?.alerteInactivite;
    if (!alerte) {
      element.hidden = true;
      return;
    }
    const texte = element.querySelector(".studio-bandeau-texte");
    const minutes = Number.isFinite(alerte.depuisMinutes) ? alerte.depuisMinutes : null;
    const cout = Number.isFinite(alerte.coutEnCours) ? alerte.coutEnCours : null;
    const morceaux = [];
    if (minutes !== null) morceaux.push(`La machine Studio tourne depuis ${minutes} min sans rien faire.`);
    else morceaux.push("La machine Studio tourne sans rien faire.");
    if (cout !== null) morceaux.push(`Coût jusqu'ici : environ ${cout.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $.`);
    morceaux.push("Rien ne sera arrêté sans toi.");
    texte.textContent = morceaux.join(" ");
    element.hidden = false;
  }

  verifier();
  setInterval(verifier, 60_000);
})();
