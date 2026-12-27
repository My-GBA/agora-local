/* Page « Mes skills » : des modes d'emploi que les IA suivent quand un message
   commence par /nom. Quatre simples au départ, la personne en fait ce qu'elle veut. */
(() => {
  const { lire } = window.AgoraPilotage;
  const post = (action, donnees) => lire(`/api/skills/${action}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(donnees)
  });
  const creer = (balise, classe, texte) => {
    const element = document.createElement(balise);
    if (classe) element.className = classe;
    if (texte !== undefined) element.textContent = texte;
    return element;
  };
  const bouton = (texte, action, classe = "btn btn-quiet") => {
    const b = creer("button", classe, texte);
    b.type = "button";
    b.addEventListener("click", action);
    return b;
  };

  window.AgoraPages.skills = (zone) => {
    const page = creer("div", "v3-page");
    const titre = creer("h1", "v3-titre", "Mes skills");
    titre.tabIndex = -1;
    const statut = creer("p", "cx-message");
    statut.setAttribute("role", "status");
    const panneau = creer("section", "v3-panneau v3-c12");
    const edition = creer("section", "v3-panneau v3-c12");
    edition.hidden = true;
    const grille = creer("div", "v3-grille");
    grille.append(edition, panneau);
    page.append(titre, creer("p", "v3-sous", "Un skill est un mode d'emploi pour tes IA. Clique sur « Utiliser », puis écris ta demande."), statut, grille);
    zone.replaceChildren(page);

    const dire = (texte) => { statut.textContent = texte; };

    function utiliser(skill) {
      window.AgoraRoute.aller("accueil");
      const champ = document.getElementById("ask");
      champ.value = `/${skill.nom} ${champ.value.replace(/^\s*\/[a-z0-9-]+(\s+|$)/, "")}`;
      champ.dispatchEvent(new Event("input", { bubbles: true }));
      setTimeout(() => { champ.focus(); champ.setSelectionRange(champ.value.length, champ.value.length); });
    }

    function editer(skill = null) {
      const f = creer("form", "v3-form");
      const champ = (nom, texte, element, valeur) => {
        const label = creer("label", "", texte);
        element.name = nom;
        element.value = valeur ?? "";
        label.append(element);
        f.append(label);
        return element;
      };
      const nom = champ("titre", "Nom", creer("input"), skill?.titre);
      nom.maxLength = 80;
      nom.required = true;
      const aide = champ("description", "À quoi il sert", creer("input"), skill?.description);
      aide.maxLength = 300;
      const texte = champ("texte", "Mode d'emploi", creer("textarea"), skill?.texte);
      texte.rows = 10;
      texte.maxLength = 12000;
      texte.required = true;
      const envoyer = creer("button", "btn btn-primary", "Enregistrer");
      const actions = creer("div", "note-actions");
      actions.append(envoyer, bouton("Annuler", () => { edition.hidden = true; }));
      f.append(actions);
      f.addEventListener("submit", async (evenement) => {
        evenement.preventDefault();
        envoyer.disabled = true;
        try {
          dessiner((await post("enregistrer", { ...(skill ? { nom: skill.nom } : {}), titre: nom.value, description: aide.value, texte: texte.value })).skills);
          edition.hidden = true;
          dire("Skill enregistré.");
          titre.focus();
        } catch (erreur) {
          dire(erreur.message);
        } finally {
          envoyer.disabled = false;
        }
      });
      edition.replaceChildren(creer("h2", "", skill ? "Changer ce skill" : "Nouveau skill"), f);
      edition.hidden = false;
      dire("");
      nom.focus();
    }

    async function effacer(skill, b) {
      if (b.dataset.sur !== "oui") {
        b.dataset.sur = "oui";
        b.textContent = "Oui, effacer";
        return;
      }
      try {
        dessiner((await post("effacer", { nom: skill.nom })).skills);
        dire("Skill effacé.");
        titre.focus();
      } catch (erreur) {
        dire(erreur.message);
      }
    }

    function dessiner(skills) {
      const liste = creer("ul", "cx-liste");
      for (const skill of skills) {
        const ligne = creer("li", "cx-service");
        const texte = creer("div", "cx-texte");
        texte.append(creer("h3", "", skill.titre), creer("p", "", skill.description || `/${skill.nom}`));
        const actions = creer("div", "cx-actions");
        const oter = bouton("Effacer", () => effacer(skill, oter));
        actions.append(bouton("Utiliser", () => utiliser(skill)), bouton("Changer", () => editer(skill)), oter);
        for (const b of actions.children) b.setAttribute("aria-description", skill.titre);
        ligne.append(texte, actions);
        liste.append(ligne);
      }
      const bas = creer("div", "note-actions");
      bas.append(bouton("Ajouter un skill", () => editer(), "btn btn-primary"));
      panneau.replaceChildren(creer("h2", "", "Tes skills"), skills.length ? liste : creer("p", "", "Aucun skill pour l'instant."), bas);
    }

    lire("/api/skills").then(({ skills }) => dessiner(skills)).catch((erreur) => dire(erreur.message));
    return titre;
  };
})();
