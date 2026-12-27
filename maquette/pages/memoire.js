/* Page Historique : les conversations gardées (/api/conversations).
   Aucun texte n'est posé avec innerHTML : tout passe par textContent.
   Le fil du chat vit sur l'accueil ; ouvrir une conversation y ramène. */
(() => {
  const TITRE = "Historique";
  const CLE_CONVERSATION = "agora.conversation";
  const STYLE_ID = "style-page-memoire";
  const DELAI_RECHERCHE = 250;

  const formateurDate = new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "short"
  });

  /* Une date absente ou illisible s'affiche « - », jamais une date inventée. */
  function dateCourte(valeur) {
    if (!valeur) return "-";
    const date = new Date(valeur);
    return Number.isNaN(date.getTime()) ? "-" : formateurDate.format(date);
  }

  const CSS = `
.memoire-intro { margin-top: 14px; color: var(--muted); }
.memoire-grille { align-items: start; }
.memoire-bloc { display: flex; flex-direction: column; gap: 14px; }
.memoire-tete { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.memoire-tete h2 { font-size: 16px; }
.memoire-tete h3 { font-size: 14px; font-weight: 600; }
.memoire-tete .btn { margin-left: auto; min-height: 44px; height: 44px; }
.memoire-recherche { display: flex; gap: 8px; }
.memoire-recherche input { flex: 1; min-width: 0; height: 44px; background: var(--raised); border: 1px solid transparent; border-radius: 999px; padding: 0 16px; color: var(--text); font: 14px "Inter", sans-serif; }
.memoire-recherche input:focus { outline: none; border-color: var(--control); }
.memoire-onglets { display: flex; flex-wrap: wrap; gap: 8px; }
.memoire-onglet { min-height: 44px; padding: 0 16px; border: 1px solid var(--control); border-radius: 999px; background: none; color: var(--muted); font: 600 13px "Inter", sans-serif; cursor: pointer; }
.memoire-onglet:hover { color: var(--text); border-color: var(--accent); }
.memoire-onglet[aria-pressed="true"] { background: var(--raised); color: var(--text); border-color: var(--accent); }
.memoire-etat { min-height: 20px; color: var(--faint); font-size: 13px; }
.memoire-etat:empty { display: none; }
.memoire-erreur { min-height: 20px; color: var(--warning); font-size: 13px; }
.memoire-liste { max-height: 58vh; overflow-y: auto; padding-right: 2px; }
.memoire-bloc .conv-ouvrir { min-height: 44px; }
.memoire-bloc .conv-actions button { min-height: 44px; padding: 0 14px; font-size: 13px; }
.memoire-bloc .conv-renommer input { height: 44px; }
.memoire-inactif { cursor: default; }
.memoire-sous-liste { display: flex; flex-direction: column; gap: 8px; }
.memoire-sous-liste h3 { font-size: 13px; font-weight: 600; color: var(--accent); }
.memoire-item { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 44px; padding: 10px 12px; border: 0; border-radius: 12px; background: var(--creux); color: inherit; font: inherit; text-align: left; cursor: pointer; }
.memoire-item:hover, .memoire-item:focus-visible { background: var(--survol); }
.memoire-nom { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.memoire-date { margin-left: auto; color: var(--faint); font-size: 12px; white-space: nowrap; }
.memoire-vide { padding: 14px; border-radius: 12px; background: var(--creux); color: var(--muted); font-size: 13px; }
@media (max-width: 640px) {
  .memoire-liste { max-height: none; }
  .memoire-date { display: none; }
  .memoire-tete .btn { margin-left: 0; }
}
`;

  /* Une seule feuille de style pour la page, posée à la première visite. */
  function poserStyle(doc) {
    if (!doc?.getElementById || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head ?? doc.documentElement).append(style);
  }

  function afficher(conteneur) {
    const doc = conteneur.ownerDocument ?? document;
    poserStyle(doc);
    conteneur.replaceChildren();

    const creer = (balise, classe = "", texte = "") => {
      const element = doc.createElement(balise);
      if (classe) element.className = classe;
      if (texte) element.textContent = texte;
      return element;
    };
    const bouton = (texte, classe = "") => {
      const element = creer("button", classe, texte);
      element.type = "button";
      return element;
    };

    const titre = creer("h1", "", TITRE);
    titre.id = "titre-page";
    titre.tabIndex = -1;
    const intro = creer(
      "p",
      "memoire-intro",
      "Tes conversations gardées sur cet ordinateur."
    );

    /* ---------- Conversations ---------- */
    const sectionConversations = creer("section", "panel s12 memoire-bloc");
    sectionConversations.setAttribute("aria-labelledby", "h-memoire-conversations");
    const teteConversations = creer("div", "memoire-tete");
    const h2Conversations = creer("h2", "", "Conversations");
    h2Conversations.id = "h-memoire-conversations";
    const chipNombre = creer("span", "chip", "");
    teteConversations.append(h2Conversations, chipNombre);

    const formulaireRecherche = creer("form", "memoire-recherche");
    formulaireRecherche.setAttribute("role", "search");
    const champRecherche = creer("input");
    champRecherche.type = "search";
    champRecherche.placeholder = "Chercher un titre ou un mot…";
    champRecherche.autocomplete = "off";
    champRecherche.setAttribute("aria-label", "Chercher dans les conversations");
    formulaireRecherche.append(champRecherche);

    const onglets = creer("div", "memoire-onglets");
    onglets.setAttribute("role", "group");
    onglets.setAttribute("aria-label", "Liste affichée");
    const ongletConversations = bouton("Conversations", "memoire-onglet");
    ongletConversations.dataset.vue = "conversations";
    ongletConversations.setAttribute("aria-pressed", "true");
    const ongletCorbeille = bouton("Corbeille", "memoire-onglet");
    ongletCorbeille.dataset.vue = "corbeille";
    ongletCorbeille.setAttribute("aria-pressed", "false");
    onglets.append(ongletConversations, ongletCorbeille);

    const etatConversations = creer("p", "memoire-etat", "Chargement des conversations…");
    etatConversations.setAttribute("role", "status");
    etatConversations.setAttribute("aria-live", "polite");
    const listeConversations = creer("div", "rows memoire-liste");

    sectionConversations.append(
      teteConversations,
      formulaireRecherche,
      onglets,
      etatConversations,
      listeConversations
    );

    const grille = creer("div", "grid memoire-grille");
    grille.append(sectionConversations);
    conteneur.append(titre, intro, grille);

    /* ---------- État de la visite ---------- */
    let vue = "conversations";
    let recherche = "";
    let generationListe = 0;
    let minuterieRecherche = null;
    let listeCourante = [];

    function prevenir(message) {
      if (window.AgoraUI?.toast) window.AgoraUI.toast(message);
      else etatConversations.textContent = message;
    }

    function texteResume(conversation) {
      const nombre = Number.isFinite(conversation.messages) ? conversation.messages : 0;
      const modeles = Array.isArray(conversation.modeles) && conversation.modeles.length
        ? conversation.modeles.join(", ")
        : "-";
      return `${nombre} message${nombre > 1 ? "s" : ""} · ${modeles} · ${dateCourte(conversation.modifiee)}`;
    }

    function envoiEnCours() {
      /* Le chat vit sur l'accueil : son bouton d'envoi est désactivé tant que
         la réponse n'est pas arrivée. On ne recharge donc pas au milieu. */
      const bouton = doc.getElementById("envoyer");
      return Boolean(bouton && bouton.disabled);
    }

    function ouvrirConversation(conversation) {
      if (envoiEnCours()) {
        prevenir("Attends la réponse en cours.");
        return;
      }
      try {
        localStorage.setItem(CLE_CONVERSATION, conversation.id);
      } catch {
        /* le navigateur peut refuser le stockage local */
      }
      /* Le fil du chat vit sur l'accueil : on retient la conversation puis on
         recharge l'accueil, où agora.js la rouvre au démarrage. */
      location.assign("/");
    }

    function afficherRenommage(ligne, conversation) {
      const formulaire = creer("form", "conv-renommer");
      const champ = creer("input");
      champ.type = "text";
      champ.maxLength = 120;
      champ.value = conversation.titre || "";
      champ.setAttribute("aria-label", "Nouveau titre");
      const enregistrer = bouton("Enregistrer");
      enregistrer.type = "submit";
      const annuler = bouton("Annuler");
      formulaire.append(champ, enregistrer, annuler);
      ligne.replaceChildren(formulaire);
      champ.focus();
      champ.select();
      annuler.addEventListener("click", () => { rendreConversations(); viser(conversation.id); });
      formulaire.addEventListener("submit", async (evenement) => {
        evenement.preventDefault();
        const nouveauTitre = champ.value.trim();
        if (!nouveauTitre) {
          prevenir("Le titre ne peut pas être vide.");
          champ.focus();
          return;
        }
        try {
          const reponse = await fetch(`/api/conversations/${encodeURIComponent(conversation.id)}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ titre: nouveauTitre })
          });
          const donnees = await reponse.json().catch(() => null);
          if (!reponse.ok) throw new Error(donnees?.erreur || "Le titre n'a pas pu être changé.");
          prevenir("Conversation renommée.");
          await chargerConversations();
          viser(conversation.id);
        } catch (erreur) {
          prevenir(erreur.message || "Le titre n'a pas pu être changé.");
        }
      });
    }

    async function mettreCorbeille(conversation) {
      try {
        const reponse = await fetch(`/api/conversations/${encodeURIComponent(conversation.id)}`, {
          method: "DELETE"
        });
        const donnees = await reponse.json().catch(() => null);
        if (!reponse.ok) {
          throw new Error(donnees?.erreur || "La conversation n'a pas pu être mise à la corbeille.");
        }
        prevenir("Conversation mise à la corbeille.");
        await chargerConversations();
        ongletConversations.focus();
      } catch (erreur) {
        prevenir(erreur.message || "La conversation n'a pas pu être mise à la corbeille.");
      }
    }

    async function restaurerConversation(conversation) {
      try {
        const reponse = await fetch(
          `/api/conversations/${encodeURIComponent(conversation.id)}/restaurer`,
          { method: "POST" }
        );
        const donnees = await reponse.json().catch(() => null);
        if (!reponse.ok) {
          throw new Error(donnees?.erreur || "La conversation n'a pas pu être restaurée.");
        }
        prevenir("Conversation restaurée.");
        await chargerConversations();
        ongletCorbeille.focus();
      } catch (erreur) {
        prevenir(erreur.message || "La conversation n'a pas pu être restaurée.");
      }
    }

    /* Après un changement, le clavier revient sur la même conversation. */
    function viser(id) {
      listeConversations.querySelector(`[data-conversation="${id}"]`)?.focus();
    }

    function ligneConversation(conversation) {
      const ligne = creer("div", "conv-row");
      const nom = conversation.titre || "Sans titre";
      if (vue === "conversations") {
        const ouvrir = bouton("", "conv-ouvrir");
        ouvrir.dataset.conversation = conversation.id;
        ouvrir.setAttribute("aria-label", `Ouvrir la conversation ${nom}`);
        ouvrir.append(
          creer("span", "conv-titre", nom),
          creer("span", "conv-meta", texteResume(conversation))
        );
        ouvrir.addEventListener("click", () => ouvrirConversation(conversation));
        ligne.append(ouvrir);
      } else {
        const info = creer("div", "conv-ouvrir memoire-inactif");
        info.append(
          creer("span", "conv-titre", nom),
          creer("span", "conv-meta", texteResume(conversation))
        );
        ligne.append(info);
      }

      const actions = creer("div", "conv-actions");
      if (vue === "conversations") {
        const renommer = bouton("Renommer");
        renommer.addEventListener("click", () => afficherRenommage(ligne, conversation));
        const corbeille = bouton("Corbeille");
        corbeille.setAttribute("aria-label", `Mettre la conversation ${nom} à la corbeille`);
        corbeille.addEventListener("click", () => mettreCorbeille(conversation));
        actions.append(renommer, corbeille);
      } else {
        const restaurer = bouton("Restaurer");
        restaurer.setAttribute("aria-label", `Restaurer la conversation ${nom}`);
        restaurer.addEventListener("click", () => restaurerConversation(conversation));
        actions.append(restaurer);
      }
      ligne.append(actions);
      return ligne;
    }

    function rendreConversations() {
      listeConversations.replaceChildren();
      const nombre = listeCourante.length;
      chipNombre.textContent = vue === "corbeille"
        ? `${nombre} à la corbeille`
        : `${nombre} conversation${nombre > 1 ? "s" : ""}`;
      etatConversations.textContent = nombre === 0
        ? (recherche
          ? "Aucun résultat."
          : vue === "corbeille"
            ? "La corbeille est vide."
            : "Aucune conversation pour le moment.")
        : "";
      for (const conversation of listeCourante) {
        listeConversations.append(ligneConversation(conversation));
      }
    }

    async function chargerConversations() {
      const generation = ++generationListe;
      etatConversations.textContent = vue === "corbeille"
        ? "Chargement de la corbeille…"
        : "Chargement des conversations…";
      const base = vue === "corbeille" ? "/api/conversations/corbeille" : "/api/conversations";
      const adresse = recherche ? `${base}?q=${encodeURIComponent(recherche)}` : base;
      try {
        const reponse = await fetch(adresse);
        if (!reponse.ok) throw new Error("Les conversations n'ont pas pu être chargées.");
        const donnees = await reponse.json().catch(() => null);
        if (generation !== generationListe) return;
        listeCourante = Array.isArray(donnees?.conversations) ? donnees.conversations : [];
        rendreConversations();
      } catch (erreur) {
        if (generation !== generationListe) return;
        listeCourante = [];
        listeConversations.replaceChildren();
        chipNombre.textContent = "";
        etatConversations.textContent = erreur.message || "Les conversations n'ont pas pu être chargées.";
      }
    }

    function choisirVue(nouvelleVue) {
      if (vue === nouvelleVue) return;
      vue = nouvelleVue;
      ongletConversations.setAttribute("aria-pressed", String(vue === "conversations"));
      ongletCorbeille.setAttribute("aria-pressed", String(vue === "corbeille"));
      chargerConversations();
    }

    ongletConversations.addEventListener("click", () => choisirVue("conversations"));
    ongletCorbeille.addEventListener("click", () => choisirVue("corbeille"));
    formulaireRecherche.addEventListener("submit", (evenement) => {
      evenement.preventDefault();
      clearTimeout(minuterieRecherche);
      recherche = champRecherche.value.trim();
      chargerConversations();
    });
    champRecherche.addEventListener("input", () => {
      clearTimeout(minuterieRecherche);
      minuterieRecherche = setTimeout(() => {
        recherche = champRecherche.value.trim();
        chargerConversations();
      }, DELAI_RECHERCHE);
    });

    chargerConversations();
    return titre;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { TITRE, afficher, dateCourte };
  }
  if (typeof window !== "undefined") (window.AgoraPages = window.AgoraPages || {}).memoire = afficher;
})();
