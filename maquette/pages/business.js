(() => {
  const { lire, post } = window.AgoraPilotage;
  const TYPES = { tache: "Tâches", prospect: "Prospects", veille: "Veille" };
  let espaceChoisi = null;

  function creer(tag, texte, classe) {
    const element = document.createElement(tag);
    if (texte !== undefined) element.textContent = texte;
    if (classe) element.className = classe;
    return element;
  }

  window.AgoraPages.business = (page) => {
    const zone = creer("div", undefined, "business");
    zone.innerHTML = `
      <div class="business-entete">
        <h1 tabindex="-1">Mes business</h1>
      </div>
      <div class="business-grille">
        <aside class="pilotage-carte" aria-label="Choisir un espace business">
          <label for="business-espace">Tes espaces</label>
          <select id="business-espace" disabled></select>
          <details id="business-creation">
            <summary>Créer un espace</summary>
            <form id="business-creer" class="business-form">
              <label>Nom <input name="nom" maxlength="80" required></label>
              <label>Objectif <textarea name="objectif" maxlength="400" rows="2"></textarea></label>
              <button type="submit" class="btn btn-primary">Créer l’espace</button>
            </form>
          </details>
        </aside>
        <div class="business-contenu">
          <p id="business-statut" role="status">Chargement…</p>
          <section class="pilotage-carte" id="business-courant" hidden>
            <h2 id="business-nom"></h2>
            <p id="business-objectif" class="pilotage-note"></p>
            <section class="business-section" aria-labelledby="business-conversations">
              <div class="pilotage-entete">
                <h3 id="business-conversations">Discussions</h3>
                <button class="btn btn-quiet" id="business-discuter" type="button">Nouvelle discussion</button>
              </div>
              <ul id="business-fil" class="business-liste"></ul>
            </section>
            <div id="business-entrees"></div>
            <details id="business-ajout">
              <summary>Ajouter une tâche, un prospect ou un lien</summary>
              <form id="business-ajouter" class="business-form">
                <div><label for="business-type">Type</label><select id="business-type" name="type">
                  <option value="tache">Tâche</option><option value="prospect">Prospect</option><option value="veille">Veille</option>
                </select></div>
                <label>Titre <input name="titre" maxlength="160" required></label>
                <label>Note <textarea name="note" maxlength="1200" rows="3"></textarea></label>
                <label>Lien <input name="url" type="url" maxlength="2048" placeholder="https://"></label>
                <button type="submit" class="btn btn-primary">Ajouter</button>
              </form>
            </details>
          </section>
        </div>
      </div>`;
    page.replaceChildren(zone);
    const $ = (id) => zone.querySelector(`#${id}`);
    const statut = $("business-statut");
    const choix = $("business-espace");
    const contenu = $("business-courant");
    let espaces = [];

    function formaterEntree(entree, id) {
      const ligne = creer("li");
      const texte = creer("div");
      if (entree.url) {
        const lien = creer("a", entree.titre);
        lien.href = entree.url;
        lien.target = "_blank";
        lien.rel = "noopener noreferrer";
        texte.append(lien);
      } else texte.append(creer("strong", entree.titre));
      if (entree.note) texte.append(creer("p", entree.note, "pilotage-note"));
      ligne.append(texte);
      if (entree.type !== "veille") {
        const coche = creer("input");
        coche.type = "checkbox";
        coche.checked = entree.terminee;
        const libelle = entree.type === "prospect" ? "Contacté" : "Terminée";
        coche.setAttribute("aria-label", `${libelle} : ${entree.titre}`);
        const label = creer("label", undefined, "pilotage-interrupteur");
        label.append(coche, document.createTextNode(libelle));
        ligne.append(label);
        coche.addEventListener("change", async () => {
          coche.disabled = true;
          try {
            const etat = await post("terminer", { espace: id, id: entree.id, terminee: coche.checked });
            espaces = etat.espaces;
            statut.textContent = "État enregistré.";
          } catch (erreur) {
            coche.checked = !coche.checked;
            statut.textContent = erreur.message;
          } finally {
            coche.disabled = false;
          }
        });
      }
      return ligne;
    }

    async function discussions(espace) {
      const liste = $("business-fil");
      liste.replaceChildren(creer("li", "Chargement…", "pilotage-note"));
      try {
        const { conversations } = await lire(`/api/conversations?espace=${encodeURIComponent(espace.id)}`);
        if (espaceChoisi !== espace.id || !zone.isConnected) return;
        liste.replaceChildren(...conversations.map(({ id, titre }) => {
          const ligne = creer("li");
          const bouton = creer("button", titre, "btn btn-quiet");
          bouton.type = "button";
          bouton.addEventListener("click", () => window.AgoraUI.ouvrirConversation(id));
          ligne.append(bouton);
          return ligne;
        }));
        if (!conversations.length) liste.append(creer("li", "Aucune discussion dans cet espace.", "pilotage-note"));
      } catch (erreur) {
        if (espaceChoisi === espace.id) liste.replaceChildren(creer("li", erreur.message, "pilotage-note"));
      }
    }

    function afficher(donnees, { mettreAJourDiscussions = true } = {}) {
      espaces = donnees;
      if (!espaces.some(({ id }) => id === espaceChoisi)) espaceChoisi = espaces[0]?.id ?? null;
      choix.replaceChildren(...espaces.map(({ id, nom }) => new Option(nom, id)));
      choix.disabled = !espaces.length;
      $("business-creation").open ||= !espaces.length;
      statut.textContent = espaces.length ? "" : "Crée un espace pour commencer.";
      const espace = espaces.find(({ id }) => id === espaceChoisi);
      contenu.hidden = !espace;
      if (!espace) return;
      choix.value = espace.id;
      $("business-nom").textContent = espace.nom;
      $("business-objectif").textContent = espace.objectif;
      $("business-entrees").replaceChildren(...Object.entries(TYPES).map(([type, nom]) => {
        const section = creer("section", undefined, "business-section");
        const liste = creer("ul", undefined, "business-liste");
        const elements = espace.entrees.filter((entree) => entree.type === type);
        liste.append(...elements.map((entree) => formaterEntree(entree, espace.id)));
        if (!elements.length) liste.append(creer("li", "Aucune entrée.", "pilotage-note"));
        section.append(creer("h3", nom), liste);
        return section;
      }));
      if (mettreAJourDiscussions) discussions(espace);
    }

    function brancherFormulaire(id, action, extra, apres) {
      const formulaire = $(id);
      formulaire.addEventListener("submit", async (event) => {
        event.preventDefault();
        const bouton = formulaire.querySelector("[type=submit]");
        if (bouton.disabled) return;
        bouton.disabled = true;
        try {
          const donnees = Object.fromEntries(new FormData(formulaire));
          const etat = await post(action, { ...donnees, ...extra() });
          formulaire.reset();
          apres(etat);
        } catch (erreur) {
          statut.textContent = erreur.message;
        } finally {
          bouton.disabled = false;
        }
      });
    }

    choix.addEventListener("change", () => {
      espaceChoisi = choix.value;
      $("business-ajouter").reset();
      $("business-ajout").open = false;
      afficher(espaces);
    });
    brancherFormulaire("business-creer", "espace", () => ({}), ({ espaces }) => {
      espaceChoisi = espaces.at(-1).id;
      $("business-creation").open = false;
      afficher(espaces);
      statut.textContent = "Espace créé.";
    });
    brancherFormulaire("business-ajouter", "entree", () => ({ espace: espaceChoisi }), ({ espaces }) => {
      afficher(espaces, { mettreAJourDiscussions: false });
      statut.textContent = "Entrée ajoutée.";
    });
    const discuter = $("business-discuter");
    discuter.addEventListener("click", async () => {
      discuter.disabled = true;
      try {
        const conversation = await lire("/api/conversations", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ espace: espaceChoisi, titre: `Discussion · ${espaces.find(({ id }) => id === espaceChoisi).nom}` })
        });
        if (zone.isConnected) await window.AgoraUI.ouvrirConversation(conversation.id);
      } catch (erreur) {
        statut.textContent = erreur.message;
      } finally {
        discuter.disabled = false;
      }
    });
    $("business-creer").querySelector("button").disabled = true;
    lire("/api/espaces").then(({ espaces }) => afficher(espaces)).catch((erreur) => {
      statut.textContent = erreur.message;
    }).finally(() => { $("business-creer").querySelector("button").disabled = false; });
    return zone.querySelector("h1");
  };
})();
