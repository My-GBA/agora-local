/* Tableau de bord : les dépenses du jour, les tâches et les publications à venir.
   Un montant inconnu s'affiche « - », jamais zéro. */
(() => {
  const formatUsd = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "USD", maximumFractionDigits: 4 });

  function creer(tag, texte, classe) {
    const element = document.createElement(tag);
    if (texte !== undefined) element.textContent = texte;
    if (classe) element.className = classe;
    return element;
  }

  async function lire(url, options) {
    const reponse = await fetch(url, { signal: AbortSignal.timeout(12_000), ...options });
    const donnees = await reponse.json();
    if (!reponse.ok) throw new Error(donnees.erreur || "Agora ne répond pas.");
    return donnees;
  }

  const post = (action, donnees) => lire(`/api/pilotage/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(donnees)
  });

  function montant(ligne) {
    if (!Number.isFinite(ligne?.estimation) || (ligne.partiel && !(ligne.estimation > 0))) return "-";
    return `${ligne.partiel ? "Au moins " : ""}${formatUsd.format(ligne.estimation)}`;
  }

  window.AgoraPilotage = { lire, post };
  window.AgoraPages = window.AgoraPages || {};
  window.AgoraPages.tableau = (zone) => {
    const page = creer("div", undefined, "v3-page");
    const titre = creer("h1", "Tableau de bord", "v3-titre");
    titre.tabIndex = -1;
    const panneau = creer("section", undefined, "v3-panneau v3-c6");
    const total = creer("p", "Chargement…");
    total.setAttribute("role", "status");
    const lignes = creer("dl", undefined, "pilotage-depenses");
    const choix = creer("label", undefined, "pilotage-interrupteur");
    const economie = creer("input");
    economie.type = "checkbox";
    economie.disabled = true;
    choix.append(economie, " Mode économie");
    const statut = creer("p", "", "pilotage-note");
    statut.setAttribute("role", "status");
    panneau.append(creer("h2", "Dépenses du jour"), total, lignes, choix,
      creer("p", "Le mode économie bloque les IA payées à l'usage. Claude et Codex restent ouverts s'ils passent par ton abonnement.", "pilotage-note"), statut,
      creer("p", "C'est une estimation, d'après les prix publics. Le vrai montant est sur le compte de chaque IA.", "pilotage-note"));
    const cote = creer("section", undefined, "v3-panneau v3-c6");
    const aFaire = creer("div");
    const publications = creer("div");
    cote.append(creer("h2", "À faire"), aFaire, creer("h2", "Prochaines publications"), publications);
    const grille = creer("div", undefined, "v3-grille");
    grille.append(panneau, cote);
    page.append(titre, creer("p", "Ta journée en un coup d'œil.", "v3-sous"), grille);
    zone.replaceChildren(page);

    lire("/api/pilotage").then((donnees) => {
      const d = donnees.depenses;
      const somme = d?.disponible ? montant({ estimation: d.total, partiel: d.partiel }) : "-";
      total.textContent = somme === "-" ? "Total inconnu pour l'instant." : `Total : ${somme}`;
      lignes.replaceChildren(...Object.entries(AI).map(([id, ia]) => {
        const modele = d?.modeles?.find((m) => m.cle === id);
        const abonnement = modele && (id === "claude" || id === "codex") && modele.abonnement !== false;
        const ligne = creer("div");
        ligne.append(creer("dt", ia.name), creer("dd", abonnement ? "Abonnement" : montant(modele)));
        return ligne;
      }));
      economie.checked = donnees.economie === true;
      economie.disabled = false;
    }).catch((erreur) => { total.textContent = erreur.message; });

    function remplir(bloc, lignes, vide, adresse, texteLien) {
      const lien = creer("a", texteLien, "lien-inline");
      lien.href = adresse;
      const liste = creer("ul", undefined, "cx-liste");
      liste.append(...lignes.map((texte) => creer("li", texte)));
      bloc.replaceChildren(lignes.length ? liste : creer("p", vide, "pilotage-note"), lien);
    }
    lire("/api/espaces").then(({ espaces }) => {
      const taches = espaces.flatMap((e) => e.entrees.filter((x) => x.type === "tache" && !x.terminee).map((x) => `${x.titre ?? x.texte} (${e.nom})`));
      remplir(aFaire, taches.slice(0, 6), "Aucune tâche.", "#/business", "Voir mes business");
    }).catch((erreur) => { aFaire.textContent = erreur.message; });
    lire("/api/carnets/contenu").then((carnet) => {
      const { calendrier } = carnet.carnet ?? carnet;
      const prochaines = calendrier.filter((p) => p.statut !== "publie" && Date.parse(p.quand) >= Date.now() - 864e5);
      remplir(publications, prochaines.slice(0, 5).map((p) => `${new Date(p.quand).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })} : ${p.titre}`), "Rien de prévu.", "#/contenu", "Voir le contenu");
    }).catch((erreur) => { publications.textContent = erreur.message; });

    economie.addEventListener("change", async () => {
      const active = economie.checked;
      economie.disabled = true;
      try {
        economie.checked = (await post("economie", { active })).economie;
        statut.textContent = economie.checked ? "Mode économie activé." : "Mode économie désactivé.";
      } catch (erreur) {
        economie.checked = !active;
        statut.textContent = erreur.message;
      } finally {
        economie.disabled = false;
      }
    });
    return titre;
  };
})();
