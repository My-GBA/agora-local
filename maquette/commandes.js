/* Commandes (Ctrl ou Cmd + K) : aller vite à une page. */
(() => {
  const parId = (id) => document.getElementById(id);
  const boite = parId("commandes");
  const filtre = parId("filtre-commandes");
  const liste = parId("liste-commandes");
  const vide = parId("commandes-vide");
  const route = window.AgoraRoute;
  const normaliser = (texte) => texte.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const MOTS = {
    accueil: "écrire message chat", business: "espaces prospects veille tâches", cles: "api ia brancher", connexions: "canva notion services",
    tableau: "dépenses budget coût économie", memoire: "conversations passées", contenu: "idées publications calendrier",
    skills: "modes d'emploi", studio: "vidéo image carte graphique", sume: "vidéo image gpu blender créer", colab: "google python carte graphique", reglages: "consigne thème"
  };
  const actions = [
    { titre: "Nouvelle discussion", mots: "écrire message", lancer: () => { route.montrer("accueil"); parId("nouvelle-conversation").click(); parId("ask").focus(); } },
    ...Object.entries(route.PAGES).map(([page, { titre }]) => ({ titre, mots: MOTS[page] ?? "", lancer: () => route.aller(page) })),
    { titre: "Terminal", mots: "commande shell", lancer: () => { if (parId("terminal-panneau").hidden) parId("ouvrir-terminal").click(); } }
  ];

  function afficher() {
    const mots = normaliser(filtre.value).trim().split(/\s+/);
    const resultats = actions.filter(({ titre, mots: alias }) => {
      const texte = normaliser(`${titre} ${alias}`);
      return mots.every((mot) => texte.includes(mot));
    });
    liste.replaceChildren(...resultats.map(({ titre, lancer }) => {
      const ligne = document.createElement("li");
      const bouton = document.createElement("button");
      bouton.type = "button";
      bouton.textContent = titre;
      bouton.addEventListener("click", () => { boite.close(); lancer(); });
      ligne.append(bouton);
      return ligne;
    }));
    vide.hidden = resultats.length > 0;
  }

  function ouvrir() {
    if (boite.open) return;
    filtre.value = "";
    afficher();
    boite.showModal();
    filtre.focus();
  }

  parId("ouvrir-commandes").addEventListener("click", ouvrir);
  parId("fermer-commandes").addEventListener("click", () => boite.close());
  filtre.addEventListener("input", afficher);
  filtre.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || event.repeat) return;
    event.preventDefault();
    liste.querySelector("button")?.click();
  });
  document.addEventListener("keydown", (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k" || event.defaultPrevented) return;
    if (event.target.closest?.("#terminal-panneau")) return;
    event.preventDefault();
    ouvrir();
  });
})();
