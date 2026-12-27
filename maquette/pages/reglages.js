/* Page Réglages : chat, sécurité et état d'Agora.
   L'IA par défaut reste dans le navigateur ; le reste vient de
   /api/reglages. Tout le texte est posé avec textContent, jamais avec
   innerHTML ; une valeur inconnue s'affiche « - ». */
(() => {
  const TITRE = "Réglages";
  const STYLE_ID = "reglages-styles";
  const CLE_IA = "agora.ia";
  const IA_PAR_DEFAUT = "claude";
  const IA = [
    { id: "claude", nom: "Claude" },
    { id: "codex", nom: "Codex" },
    { id: "deepseek", nom: "DeepSeek Flash" },
    { id: "deepseek-v4-pro", nom: "DeepSeek V4 Pro" },
    { id: "qwen", nom: "Qwen" },
    { id: "openrouter", nom: "OpenRouter" },
    { id: "gemini", nom: "Gemini" }
  ];
  const IDS_IA = IA.map(({ id }) => id);

  const STYLES = `
.reglages-liste { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-top: 20px; }
.reglages-carte { display: flex; flex-direction: column; gap: 12px; min-width: 0; background: var(--surface); border-radius: var(--radius-card); padding: 20px; }
.reglages-carte h2 { font-size: 14px; font-weight: 600; }
.reglages-carte h3 { font-size: 13px; font-weight: 600; color: var(--muted); margin-top: 4px; }
.reglages-large { grid-column: 1 / -1; }
.reglages-ligne { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 12px; min-height: 24px; }
.reglages-label { color: var(--muted); }
.reglages-valeur { overflow-wrap: anywhere; }
.reglages-note { color: var(--faint); font-size: 12px; }
.reglages-select { width: 100%; height: 44px; background: var(--raised); color: var(--text); border: 1px solid transparent; border-radius: 14px; padding: 0 14px; font: 500 14px "Inter", sans-serif; }
.reglages-select:focus-visible { border-color: var(--accent); }
.reglages-appareils { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.reglages-appareil { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; padding: 10px 14px; background: var(--creux); border-radius: 14px; }
.reglages-appareil.actuel { box-shadow: inset 0 0 0 1px var(--accent); }
.reglages-appareil-nom { font-weight: 500; }
.reglages-appareil-date { color: var(--faint); font-size: 12px; }
.reglages-appareil .pill { margin-left: auto; }
.reglages-vide { color: var(--muted); }
.reglages-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.reglages-actions .btn { min-height: 44px; }
.reglages-statut { min-height: 1.5em; color: var(--muted); }
.reglages-statut.erreur { color: var(--warning); }
.reglages-commandes { display: flex; flex-direction: column; gap: 8px; margin-top: 4px; }
.reglages-commande-titre { color: var(--muted); font-size: 13px; }
.reglages-commandes pre { margin: 0; max-width: 100%; padding: 10px 14px; background: var(--creux); border-radius: 12px; overflow-x: auto; }
.reglages-commandes code { font: 13px ui-monospace, "SFMono-Regular", Menlo, monospace; color: var(--text); }
@media (max-width: 1000px) {
  .reglages-liste { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .reglages-carte { padding: 16px; }
  .reglages-commandes pre { white-space: pre-wrap; overflow-wrap: anywhere; }
}
`;

  function lireIAStockee(stockage) {
    if (!stockage) return IA_PAR_DEFAUT;
    try {
      const choix = JSON.parse(stockage.getItem(CLE_IA) ?? "null");
      if (Array.isArray(choix)) {
        const valide = choix.find((id) => IDS_IA.includes(id));
        if (valide) return valide;
      }
    } catch {
      /* le navigateur peut refuser le stockage local */
    }
    return IA_PAR_DEFAUT;
  }

  function ecrireIAStockee(stockage, id) {
    if (!stockage || !IDS_IA.includes(id)) return false;
    try {
      stockage.setItem(CLE_IA, JSON.stringify([id]));
      return true;
    } catch {
      return false;
    }
  }

  function formaterDate(valeur) {
    if (!valeur) return "-";
    const date = new Date(valeur);
    if (Number.isNaN(date.getTime())) return "-";
    return new Intl.DateTimeFormat("fr-FR", {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(date);
  }

  function nomIA(id) {
    return IA.find((entree) => entree.id === id)?.nom ?? "-";
  }

  function stockageLocal(doc) {
    try {
      return doc.defaultView?.localStorage ?? null;
    } catch {
      return null;
    }
  }

  function noeud(doc, tag, classe = null, contenu = null) {
    const element = doc.createElement(tag);
    if (classe) element.className = classe;
    if (contenu !== null) element.textContent = String(contenu);
    return element;
  }

  function ligne(doc, etiquette, valeurInitiale = "Chargement…") {
    const element = noeud(doc, "div", "reglages-ligne");
    const label = noeud(doc, "span", "reglages-label", etiquette);
    const valeur = noeud(doc, "span", "reglages-valeur", valeurInitiale);
    element.append(label, valeur);
    return { element, valeur };
  }

  function injecterStyles(doc = document) {
    if (!doc?.head || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = STYLES;
    doc.head.append(style);
  }

  function dessinerAppareils(refs, securite) {
    const { doc } = refs;
    const appareils = Array.isArray(securite.appareils) ? securite.appareils : [];
    if (!appareils.length) {
      refs.appareils.replaceChildren(
        noeud(doc, "li", "reglages-vide", "Aucun appareil connecté.")
      );
      refs.bouton.disabled = true;
      refs.bouton.dataset.autres = "0";
      return;
    }
    const autres = appareils.filter((appareil) => appareil.actuel !== true).length;
    refs.appareils.replaceChildren(...appareils.map((appareil) => {
      const actuel = appareil.actuel === true;
      const item = noeud(doc, "li", actuel ? "reglages-appareil actuel" : "reglages-appareil");
      item.append(
        noeud(doc, "span", "reglages-appareil-nom", appareil.navigateur || "-"),
        noeud(doc, "span", "reglages-appareil-date", formaterDate(appareil.date))
      );
      if (actuel) item.append(noeud(doc, "span", "pill p-pos", "Cet appareil"));
      return item;
    }));
    refs.bouton.dataset.autres = String(autres);
    refs.bouton.disabled = autres === 0;
  }

  function dessiner(refs, donnees) {
    const { doc } = refs;
    const securite = donnees?.securite ?? {};
    dessinerAppareils(refs, securite);

    const agora = donnees?.agora ?? {};
    refs.versionValeur.textContent = agora.version || "-";
    refs.demarrageValeur.textContent = formaterDate(agora.demarrage);
  }

  async function charger(refs) {
    const { doc } = refs;
    refs.statut.classList.remove("erreur");
    try {
      const reponse = await fetch("/api/reglages", { headers: { accept: "application/json" } });
      if (!reponse.ok) throw new Error(String(reponse.status));
      const donnees = await reponse.json();
      dessiner(refs, donnees);
    } catch {
      refs.statut.textContent =
        "Les réglages n'ont pas pu être lus. Le choix de l'IA reste modifiable.";
      refs.statut.classList.add("erreur");
      refs.versionValeur.textContent = "-";
      refs.demarrageValeur.textContent = "-";
      refs.appareils.replaceChildren(
        noeud(doc, "li", "reglages-vide", "Les appareils n'ont pas pu être lus.")
      );
      refs.bouton.disabled = true;
      refs.bouton.dataset.autres = "0";
    }
  }

  function construireChat(doc, refs) {
    const carte = noeud(doc, "section", "reglages-carte reglages-large");
    carte.setAttribute("aria-labelledby", "reglages-h-chat");
    const titre = noeud(doc, "h2", null, "Chat");
    titre.id = "reglages-h-chat";
    const label = noeud(doc, "label", "reglages-label", "IA choisie par défaut à l'ouverture");
    label.htmlFor = "reglages-ia";
    const select = noeud(doc, "select", "reglages-select");
    select.id = "reglages-ia";
    select.setAttribute("aria-describedby", "reglages-ia-note");
    for (const entree of IA) {
      const option = doc.createElement("option");
      option.value = entree.id;
      option.textContent = entree.nom;
      select.append(option);
    }
    const note = noeud(
      doc,
      "p",
      "reglages-note",
      "Retenue dans ce navigateur. Elle sera cochée à la prochaine ouverture du chat."
    );
    note.id = "reglages-ia-note";
    refs.statutChat = noeud(doc, "p", "reglages-statut");
    refs.statutChat.setAttribute("role", "status");
    refs.statutChat.setAttribute("aria-live", "polite");
    refs.selectIA = select;
    carte.append(titre, label, select, note, refs.statutChat);
    return carte;
  }

  function construireSecurite(doc, refs) {
    const carte = noeud(doc, "section", "reglages-carte reglages-large");
    carte.setAttribute("aria-labelledby", "reglages-h-securite");
    const titre = noeud(doc, "h2", null, "Sécurité");
    titre.id = "reglages-h-securite";

    const sousTitre = noeud(doc, "h3", null, "Appareils connectés");
    const appareils = noeud(doc, "ul", "reglages-appareils");
    refs.appareils = appareils;
    refs.bouton = noeud(doc, "button", "btn btn-quiet", "Déconnecter les autres appareils");
    refs.bouton.type = "button";
    refs.bouton.disabled = true;
    refs.bouton.dataset.autres = "0";
    const actions = noeud(doc, "div", "reglages-actions");
    actions.append(refs.bouton);
    refs.statut = noeud(doc, "p", "reglages-statut");
    refs.statut.setAttribute("role", "status");
    refs.statut.setAttribute("aria-live", "polite");

    const commandes = noeud(doc, "div", "reglages-commandes");
    commandes.append(
      noeud(doc, "h3", null, "Changer le mot de passe"),
      noeud(
        doc,
        "p",
        "reglages-note",
        "Ferme Agora, efface le fichier « mot-de-passe.hash » dans le dossier caché « .agora », puis rouvre Agora. Garde ton ancien mot de passe : il rouvre tes clés une dernière fois."
      )
    );

    carte.append(
      titre,
      sousTitre,
      appareils,
      actions,
      refs.statut,
      commandes
    );
    return carte;
  }

  function construireAgora(doc, refs) {
    const carte = noeud(doc, "section", "reglages-carte reglages-large");
    carte.setAttribute("aria-labelledby", "reglages-h-agora");
    const titre = noeud(doc, "h2", null, "Agora");
    titre.id = "reglages-h-agora";
    const version = ligne(doc, "Version");
    const demarrage = ligne(doc, "Dernier démarrage");
    refs.versionValeur = version.valeur;
    refs.demarrageValeur = demarrage.valeur;
    const note = noeud(
      doc,
      "p",
      "reglages-note",
      "Les IA discutent avec toi. Elles ne modifient rien sur ton ordinateur."
    );
    carte.append(
      titre,
      version.element,
      demarrage.element,
      note
    );
    return carte;
  }

  function brancher(refs) {
    const { doc } = refs;
    const stockage = stockageLocal(doc);
    refs.selectIA.value = lireIAStockee(stockage);
    refs.selectIA.addEventListener("change", () => {
      const ecrit = ecrireIAStockee(stockage, refs.selectIA.value);
      refs.statutChat.textContent = ecrit
        ? `IA par défaut : ${nomIA(refs.selectIA.value)}.`
        : "Le navigateur n'a pas pu enregistrer ce choix.";
    });

    refs.bouton.addEventListener("click", () => {
      if (refs.bouton.disabled) return;
      const fenetre = doc.defaultView;
      if (fenetre && typeof fenetre.confirm === "function"
        && !fenetre.confirm("Déconnecter tous les autres appareils ? Ta session actuelle reste ouverte.")) {
        return;
      }
      deconnecterAutres(refs);
    });
  }

  async function deconnecterAutres(refs) {
    const autresAvant = Number(refs.bouton.dataset.autres ?? "0");
    refs.bouton.disabled = true;
    refs.bouton.textContent = "Déconnexion…";
    refs.statut.textContent = "";
    refs.statut.classList.remove("erreur");
    try {
      const reponse = await fetch("/api/reglages/deconnecter-autres", {
        method: "POST",
        headers: { accept: "application/json" }
      });
      const donnees = await reponse.json().catch(() => null);
      if (!reponse.ok) throw new Error(donnees?.erreur || "La déconnexion a échoué.");
      const nombre = Number.isInteger(donnees?.deconnectes) ? donnees.deconnectes : 0;
      refs.statut.textContent = nombre === 0
        ? "Aucun autre appareil n'était connecté."
        : nombre === 1
          ? "1 appareil déconnecté. Ta session reste ouverte."
          : `${nombre} appareils déconnectés. Ta session reste ouverte.`;
      await charger(refs);
    } catch (erreur) {
      refs.statut.textContent = erreur?.message || "La déconnexion a échoué. Réessaie plus tard.";
      refs.statut.classList.add("erreur");
      refs.bouton.disabled = autresAvant === 0;
    } finally {
      refs.bouton.textContent = "Déconnecter les autres appareils";
    }
  }

  function afficher(conteneur) {
    const doc = conteneur.ownerDocument ?? document;
    injecterStyles(doc);
    conteneur.replaceChildren();

    const titre = noeud(doc, "h1", null, TITRE);
    titre.id = "titre-page";
    titre.tabIndex = -1;
    const intro = noeud(
      doc,
      "p",
      "page-a-venir",
      "Ton IA par défaut, la sécurité de la session et l'état d'Agora."
    );
    const liste = noeud(doc, "div", "reglages-liste");
    const refs = { doc };

    liste.append(
      construireChat(doc, refs),
      construireSecurite(doc, refs),
      construireAgora(doc, refs)
    );
    conteneur.append(titre, intro, liste);
    brancher(refs);
    charger(refs);
    return titre;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      TITRE,
      CLE_IA,
      afficher,
      ecrireIAStockee,
      formaterDate,
      lireIAStockee,
      nomIA
    };
  }
  if (typeof window !== "undefined") (window.AgoraPages = window.AgoraPages || {}).reglages = afficher;
})();
