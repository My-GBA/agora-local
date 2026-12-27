(() => {
  "use strict";

  /* Les noms viennent de « Mes business » : la liste est vide au départ. */
  let MARQUES = [];

  const RESEAUX = ["Instagram", "TikTok", "YouTube", "Facebook", "Pinterest", "LinkedIn"];

  const STATUTS = [
    { valeur: "a-faire", libelle: "À faire" },
    { valeur: "a-valider", libelle: "À valider" },
    { valeur: "programme", libelle: "Programmé" },
    { valeur: "publie", libelle: "Publié" }
  ];

  const AUTRE_MARQUE = "__autre__";
  const JOURS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
  const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

  let sessionActive = null;
  let compteurId = 0;
  let envoiEnCours = false;

  const brouillonIdee = { titre: "", marque: "", autreMarque: "", note: "" };
  const brouillonCalendrier = { quand: "", titre: "", marque: "", autreMarque: "", reseau: "" };
  const brouillonsPlanification = new Map();
  const detailsOuverts = { idee: false, calendrier: false, passe: false };
  const planificationsOuvertes = new Set();

  function creer(balise, classe, texte) {
    const element = document.createElement(balise);
    if (classe) element.className = classe;
    if (texte !== undefined) element.textContent = texte;
    return element;
  }

  function bouton(texte, classe) {
    const element = creer("button", classe || "btn btn-quiet", texte);
    element.type = "button";
    return element;
  }

  function nouvelId(prefixe) {
    compteurId += 1;
    return `contenu-${prefixe}-${compteurId}`;
  }

  function chaine(valeur) {
    return typeof valeur === "string" ? valeur : "";
  }

  function ajouterOption(select, valeur, texte) {
    const option = creer("option", "", texte);
    option.value = valeur;
    select.append(option);
  }

  function etiquetteChamp(texte, controle, id) {
    const label = creer("label");
    if (id) label.htmlFor = id;
    label.append(creer("span", "", texte), controle);
    return label;
  }

  function deuxChiffres(nombre) {
    return String(nombre).padStart(2, "0");
  }

  function formaterDate(valeur) {
    const date = new Date(valeur);
    if (Number.isNaN(date.getTime())) return "-";
    return `${JOURS[date.getDay()]} ${date.getDate()} ${MOIS[date.getMonth()]} · ${deuxChiffres(date.getHours())} h ${deuxChiffres(date.getMinutes())}`;
  }

  function dateLocaleVersISO(valeur) {
    if (!valeur) return null;
    const date = new Date(valeur);
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString();
  }

  function extraireEtat(data) {
    if (!data || !Array.isArray(data.idees) || !Array.isArray(data.calendrier)) {
      throw new Error("Réponse incomplète d'Agora.");
    }
    return {
      idees: data.idees,
      calendrier: data.calendrier
    };
  }

  async function requete(url, options) {
    let reponse;
    try {
      const optionsFinales = Object.assign({}, options);
      if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
        optionsFinales.signal = AbortSignal.timeout(12000);
      }
      reponse = await fetch(url, optionsFinales);
    } catch (erreur) {
      if (erreur && (erreur.name === "TimeoutError" || erreur.name === "AbortError")) {
        throw new Error("Agora met trop de temps à répondre. Réessaie.");
      }
      throw new Error("Connexion impossible. Réessaie.");
    }

    let data = null;
    let jsonLisible = true;
    try {
      data = await reponse.json();
    } catch (erreur) {
      jsonLisible = false;
    }

    if (!reponse.ok) {
      if (data && typeof data.erreur === "string") throw new Error(data.erreur);
      throw new Error("La demande a échoué.");
    }
    if (!jsonLisible) throw new Error("Réponse illisible d'Agora.");
    if (data && typeof data.erreur === "string") throw new Error(data.erreur);
    return data;
  }

  async function obtenirEtat() {
    const data = await requete("/api/carnets/contenu", {});
    return extraireEtat(data);
  }

  async function posterAction(action, donnees) {
    const data = await requete(`/api/carnets/contenu/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(donnees)
    });
    return extraireEtat(data);
  }

  function estVisible(session) {
    return sessionActive === session && session.visible && session.zone.isConnected;
  }

  function effacerErreur(session) {
    session.alerte.textContent = "";
    session.alerte.hidden = true;
  }

  function afficherErreur(session, message) {
    session.alerte.textContent = message || "Une erreur est survenue.";
    session.alerte.hidden = false;
  }

  function suivreChamp(controle, surValeur) {
    const mettreAJour = () => surValeur(controle.value);
    controle.addEventListener("input", mettreAJour);
    controle.addEventListener("change", mettreAJour);
  }

  function lierBrouillon(controle, brouillon, cle) {
    suivreChamp(controle, (valeur) => {
      brouillon[cle] = valeur;
    });
  }

  function viderBrouillon(brouillon) {
    Object.keys(brouillon).forEach((cle) => {
      brouillon[cle] = "";
    });
  }

  function suivreDetails(details, cle) {
    details.open = detailsOuverts[cle] === true;
    details.addEventListener("toggle", () => {
      if (details.isConnected) detailsOuverts[cle] = details.open;
    });
    return details;
  }

  function clePlanification(id) {
    return String(id);
  }

  function allerDemander(texte) {
    if (!window.AgoraRoute || typeof window.AgoraRoute.aller !== "function") return;
    window.AgoraRoute.aller("accueil");

    const remplir = () => {
      const ask = document.getElementById("ask");
      if (!ask) return false;
      ask.value = texte;
      ask.dispatchEvent(new Event("input", { bubbles: true }));
      ask.focus();
      return true;
    };

    if (remplir()) return;
    requestAnimationFrame(() => {
      if (!remplir()) setTimeout(remplir, 0);
    });
  }

  function texteScript(idee) {
    const marque = chaine(idee.marque).trim() || "mon activité";
    const titre = chaine(idee.titre).trim() || "-";
    const note = chaine(idee.note).trim();
    return `Écris le script d'une vidéo verticale de 30 à 45 secondes pour ${marque} sur l'idée « ${titre} ».${note ? ` ${note}` : ""}\nDonne : l'accroche des 3 premières secondes, le texte à dire, le texte à l'écran plan par plan, et l'appel à l'action. Ton simple et direct.`;
  }

  const texteTrouverIdees = () => `Propose 5 idées de vidéos courtes pour cette semaine${MARQUES.length ? `, pour mes business : ${MARQUES.join(", ")}` : ". Demande-moi d'abord mon activité"}. Pour chaque idée : le titre et l'accroche. N'invente pas de chiffres.`;

  function creerChampMarque(brouillon) {
    const select = creer("select");
    const selectId = nouvelId("marque");
    select.id = selectId;

    ajouterOption(select, "", "Choisir un business");
    MARQUES.forEach((marque) => ajouterOption(select, marque, marque));
    ajouterOption(select, AUTRE_MARQUE, "Autre");

    const initiale = chaine(brouillon.marque);
    const autreInitial = initiale === AUTRE_MARQUE;
    if (autreInitial) {
      select.value = AUTRE_MARQUE;
    } else {
      select.value = MARQUES.includes(initiale) ? initiale : "";
    }

    const autreInput = creer("input");
    autreInput.type = "text";
    autreInput.maxLength = 60;
    autreInput.id = nouvelId("autre-marque");
    autreInput.value = chaine(brouillon.autreMarque);
    autreInput.disabled = !autreInitial;

    const autreLabel = etiquetteChamp("Nom", autreInput, autreInput.id);
    autreLabel.hidden = !autreInitial;

    const changerMarque = () => {
      brouillon.marque = select.value;
      const autre = select.value === AUTRE_MARQUE;
      autreLabel.hidden = !autre;
      autreInput.disabled = !autre;
    };

    select.addEventListener("input", changerMarque);
    select.addEventListener("change", changerMarque);
    lierBrouillon(autreInput, brouillon, "autreMarque");

    return {
      label: etiquetteChamp("Business", select, selectId),
      autreLabel,
      valeur() {
        return select.value === AUTRE_MARQUE ? autreInput.value.trim() : select.value;
      }
    };
  }

  function creerChampReseau(brouillon) {
    const select = creer("select");
    const id = nouvelId("reseau");
    select.id = id;
    ajouterOption(select, "", "Choisir un réseau");
    RESEAUX.forEach((reseau) => ajouterOption(select, reseau, reseau));

    const initiale = chaine(brouillon.reseau);
    select.value = RESEAUX.includes(initiale) ? initiale : "";
    lierBrouillon(select, brouillon, "reseau");

    return {
      label: etiquetteChamp("Réseau", select, id),
      valeur() {
        return select.value;
      }
    };
  }

  async function executer(session, action, donnees, controle, apresSucces) {
    if (envoiEnCours) return false;
    envoiEnCours = true;
    if (controle) controle.disabled = true;
    session.grille.setAttribute("aria-busy", "true");
    if (estVisible(session)) effacerErreur(session);

    let etat;
    try {
      etat = await posterAction(action, donnees);
    } catch (erreur) {
      envoiEnCours = false;
      session.grille.setAttribute("aria-busy", "false");
      if (controle && controle.isConnected) controle.disabled = false;
      if (estVisible(session)) {
        afficherErreur(session, erreur && erreur.message ? erreur.message : "Une erreur est survenue.");
      }
      return false;
    }

    session.etat = etat;
    session.charge = true;
    envoiEnCours = false;
    session.grille.setAttribute("aria-busy", "false");
    if (typeof apresSucces === "function") apresSucces();
    if (estVisible(session)) dessiner(session);
    return true;
  }

  function creerFormulairePlanification(session, idee, cle) {
    const form = creer("form", "v3-form");
    form.id = nouvelId("planifier");
    form.hidden = !planificationsOuvertes.has(cle);

    const dateInput = creer("input");
    dateInput.type = "datetime-local";
    dateInput.required = true;
    dateInput.id = nouvelId("date-planification");
    dateInput.value = chaine(brouillonsPlanification.get(cle));
    suivreChamp(dateInput, (valeur) => {
      brouillonsPlanification.set(cle, valeur);
    });
    form.append(etiquetteChamp("Date et heure", dateInput, dateInput.id));

    const envoyer = creer("button", "btn btn-primary", "Mettre au calendrier");
    envoyer.type = "submit";
    form.append(envoyer);

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (envoiEnCours) return;
      const quand = dateLocaleVersISO(dateInput.value);
      if (!quand) {
        afficherErreur(session, "Choisis une date et une heure valides.");
        dateInput.focus();
        return;
      }
      executer(session, "idee-vers-calendrier", { id: idee.id, quand }, envoyer, () => {
        brouillonsPlanification.delete(cle);
      });
    });

    return form;
  }

  function creerLigneIdee(session, ideeBrute) {
    const idee = ideeBrute && typeof ideeBrute === "object" ? ideeBrute : {};
    const conteneur = creer("div");
    const ligne = creer("div", "v3-ligne");
    const texte = creer("div");
    const titre = chaine(idee.titre).trim() || "-";
    const marque = chaine(idee.marque).trim();
    const note = chaine(idee.note).replace(/\s+/g, " ").trim();
    const extrait = note.length > 90 ? `${note.slice(0, 90).trimEnd()}…` : note;
    const details = [];

    if (marque) details.push(marque);
    if (extrait) details.push(extrait);

    texte.append(
      creer("strong", "", titre),
      creer("small", "", details.length ? details.join(" · ") : "-")
    );

    const actions = creer("div", "cx-actions");
    const script = bouton("Script");
    const planifier = bouton("Planifier");
    const retirer = bouton("Retirer");

    script.addEventListener("click", () => allerDemander(texteScript(idee)));

    const cle = clePlanification(idee.id);
    const form = creerFormulairePlanification(session, idee, cle);
    planifier.setAttribute("aria-controls", form.id);
    planifier.setAttribute("aria-expanded", String(!form.hidden));
    planifier.addEventListener("click", () => {
      const ouverture = form.hidden;
      form.hidden = !ouverture;
      planifier.setAttribute("aria-expanded", String(ouverture));
      if (ouverture) {
        planificationsOuvertes.add(cle);
        const champ = form.querySelector("input");
        if (champ) champ.focus();
      } else {
        planificationsOuvertes.delete(cle);
      }
    });

    retirer.addEventListener("click", () => {
      if (!confirm("Retirer cette idée ?")) return;
      executer(session, "retirer-idee", { id: idee.id }, retirer);
    });

    actions.append(script, planifier, retirer);
    ligne.append(texte, actions);
    conteneur.append(ligne, form);
    return conteneur;
  }

  function creerFormulaireIdee(session) {
    const details = creer("details");
    details.append(creer("summary", "", "Nouvelle idée"));

    const form = creer("form", "v3-form");
    const titreInput = creer("input");
    titreInput.type = "text";
    titreInput.required = true;
    titreInput.maxLength = 200;
    titreInput.id = nouvelId("titre-idee");
    titreInput.value = chaine(brouillonIdee.titre);
    lierBrouillon(titreInput, brouillonIdee, "titre");

    const marque = creerChampMarque(brouillonIdee);

    const noteInput = creer("textarea");
    noteInput.maxLength = 2000;
    noteInput.rows = 4;
    noteInput.id = nouvelId("note-idee");
    noteInput.value = chaine(brouillonIdee.note);
    lierBrouillon(noteInput, brouillonIdee, "note");

    const envoyer = creer("button", "btn btn-primary", "Ajouter");
    envoyer.type = "submit";

    form.append(
      etiquetteChamp("Titre", titreInput, titreInput.id),
      marque.label,
      marque.autreLabel,
      etiquetteChamp("Note", noteInput, noteInput.id),
      envoyer
    );

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (envoiEnCours) return;
      const titre = titreInput.value.trim();
      if (!titre) {
        afficherErreur(session, "Le titre est obligatoire.");
        titreInput.focus();
        return;
      }
      executer(session, "idee", {
        titre,
        marque: marque.valeur(),
        note: noteInput.value.trim()
      }, envoyer, () => {
        viderBrouillon(brouillonIdee);
      });
    });

    details.append(form);
    suivreDetails(details, "idee");
    return details;
  }

  function creerPanneauIdees(session) {
    const panneau = creer("section", "v3-panneau v3-c6");
    const titre = creer("h2");
    titre.append(
      document.createTextNode("Idées"),
      creer("span", "", String(session.etat.idees.length))
    );
    panneau.append(titre);

    if (session.etat.idees.length === 0) {
      panneau.append(creer(
        "p",
        "v3-vide",
        session.etat.calendrier.length === 0
          ? "Ajoute une idée ou demande-en à Agora."
          : "Aucune idée pour l’instant."
      ));
    } else {
      session.etat.idees.forEach((idee) => {
        panneau.append(creerLigneIdee(session, idee));
      });
    }

    const trouver = bouton("Trouver des idées", "btn btn-primary");
    trouver.addEventListener("click", () => allerDemander(texteTrouverIdees()));
    panneau.append(trouver, creerFormulaireIdee(session));
    return panneau;
  }

  function creerLignePublication(session, publicationBrute) {
    const publication = publicationBrute && typeof publicationBrute === "object" ? publicationBrute : {};
    const ligne = creer("div", "v3-ligne");
    const texte = creer("div");
    const titre = chaine(publication.titre).trim() || "-";
    const marque = chaine(publication.marque).trim();
    const reseau = chaine(publication.reseau).trim();
    const meta = [marque, reseau].filter(Boolean).join(" · ") || "-";

    texte.append(
      creer("div", "", formaterDate(publication.quand)),
      creer("strong", "", titre),
      creer("small", "", meta)
    );

    const statut = chaine(publication.statut) || "a-faire";
    const actions = creer("div", "cx-actions");
    const select = creer("select");

    STATUTS.forEach((element) => ajouterOption(select, element.valeur, element.libelle));
    if (!STATUTS.some((element) => element.valeur === statut)) {
      ajouterOption(select, statut, "-");
    }
    select.value = statut;
    select.setAttribute("aria-label", `Statut de « ${titre} »`);

    let valeurPrecedente = select.value;
    select.addEventListener("change", async () => {
      const ancienneValeur = valeurPrecedente;
      const nouvelleValeur = select.value;
      const reussi = await executer(
        session,
        "statut",
        { id: publication.id, statut: nouvelleValeur },
        select
      );
      if (reussi) {
        valeurPrecedente = nouvelleValeur;
      } else if (select.isConnected) {
        select.value = ancienneValeur;
      }
    });

    const retirer = bouton("Retirer");
    retirer.addEventListener("click", () => {
      if (!confirm("Retirer cette publication du calendrier ?")) return;
      executer(session, "retirer", { id: publication.id }, retirer);
    });

    actions.append(select, retirer);
    ligne.append(texte, actions);
    return ligne;
  }

  function ajouterGroupeCalendrier(panneau, session, titre, publications, dansDetails) {
    /* Un groupe vide ne s'affiche pas. */
    if (!publications.length) return;
    if (dansDetails) {
      const details = suivreDetails(creer("details"), "passe");
      const summary = creer("summary", "", `${titre} (${publications.length})`);
      details.append(summary);
      publications.forEach((publication) => {
        details.append(creerLignePublication(session, publication));
      });
      panneau.append(details);
      return;
    }

    panneau.append(creer("h3", "", titre));
    publications.forEach((publication) => {
      panneau.append(creerLignePublication(session, publication));
    });
  }

  function creerFormulaireCalendrier(session) {
    const details = creer("details");
    details.append(creer("summary", "", "Ajouter au calendrier"));

    const form = creer("form", "v3-form");
    const dateInput = creer("input");
    dateInput.type = "datetime-local";
    dateInput.required = true;
    dateInput.id = nouvelId("date-publication");
    dateInput.value = chaine(brouillonCalendrier.quand);
    lierBrouillon(dateInput, brouillonCalendrier, "quand");

    const titreInput = creer("input");
    titreInput.type = "text";
    titreInput.required = true;
    titreInput.maxLength = 200;
    titreInput.id = nouvelId("titre-publication");
    titreInput.value = chaine(brouillonCalendrier.titre);
    lierBrouillon(titreInput, brouillonCalendrier, "titre");

    const marque = creerChampMarque(brouillonCalendrier);
    const reseau = creerChampReseau(brouillonCalendrier);

    const envoyer = creer("button", "btn btn-primary", "Ajouter");
    envoyer.type = "submit";

    form.append(
      etiquetteChamp("Date et heure", dateInput, dateInput.id),
      etiquetteChamp("Titre", titreInput, titreInput.id),
      marque.label,
      marque.autreLabel,
      reseau.label,
      envoyer
    );

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (envoiEnCours) return;
      const titre = titreInput.value.trim();
      if (!titre) {
        afficherErreur(session, "Le titre est obligatoire.");
        titreInput.focus();
        return;
      }
      const quand = dateLocaleVersISO(dateInput.value);
      if (!quand) {
        afficherErreur(session, "Choisis une date et une heure valides.");
        dateInput.focus();
        return;
      }
      executer(session, "planifier", {
        quand,
        titre,
        marque: marque.valeur(),
        reseau: reseau.valeur()
      }, envoyer, () => {
        viderBrouillon(brouillonCalendrier);
      });
    });

    details.append(form);
    suivreDetails(details, "calendrier");
    return details;
  }

  function creerPanneauCalendrier(session) {
    const panneau = creer("section", "v3-panneau v3-c6");
    panneau.append(creer("h2", "", "Calendrier"));

    if (session.etat.calendrier.length === 0 && session.etat.idees.length > 0) {
      panneau.append(creer("p", "v3-vide", "Aucune publication planifiée."));
    }

    const maintenant = Date.now();
    const finSemaine = maintenant + 7 * 24 * 60 * 60 * 1000;
    const semaine = [];
    const plusTard = [];
    const passe = [];

    const calendrier = session.etat.calendrier.slice().sort((a, b) => {
      const dateA = new Date(a && a.quand).getTime();
      const dateB = new Date(b && b.quand).getTime();
      const valeurA = Number.isNaN(dateA) ? Number.POSITIVE_INFINITY : dateA;
      const valeurB = Number.isNaN(dateB) ? Number.POSITIVE_INFINITY : dateB;
      return valeurA - valeurB;
    });

    calendrier.forEach((publication) => {
      const date = new Date(publication && publication.quand).getTime();
      if (!Number.isNaN(date) && date < maintenant) {
        passe.push(publication);
      } else if (!Number.isNaN(date) && date <= finSemaine) {
        semaine.push(publication);
      } else {
        plusTard.push(publication);
      }
    });

    ajouterGroupeCalendrier(panneau, session, "Cette semaine", semaine, false);
    ajouterGroupeCalendrier(panneau, session, "Plus tard", plusTard, false);
    ajouterGroupeCalendrier(panneau, session, "Passé", passe, true);
    panneau.append(creerFormulaireCalendrier(session));
    return panneau;
  }

  function dessiner(session) {
    if (!estVisible(session)) return;
    session.chargement.hidden = true;
    session.grille.replaceChildren(
      creerPanneauIdees(session),
      creerPanneauCalendrier(session)
    );
  }

  function dessinerReessayer(session) {
    const message = creer("p", "v3-vide", "Le contenu n’a pas pu être chargé.");
    const reessayer = bouton("Réessayer");
    reessayer.addEventListener("click", () => charger(session));
    session.grille.replaceChildren(message, reessayer);
  }

  async function charger(session) {
    if (session.chargementEnCours) return;
    session.chargementEnCours = true;

    if (estVisible(session)) {
      effacerErreur(session);
      session.chargement.hidden = false;
      session.grille.replaceChildren();
    }

    try {
      const etat = await obtenirEtat();
      try {
        MARQUES = ((await window.AgoraPilotage.lire("/api/espaces")).espaces ?? []).map(({ nom }) => nom);
      } catch { /* la liste reste vide : « Autre » marche toujours */ }
      session.etat = etat;
      session.charge = true;
      if (estVisible(session)) dessiner(session);
    } catch (erreur) {
      session.charge = false;
      if (estVisible(session)) {
        session.chargement.hidden = true;
        afficherErreur(session, erreur && erreur.message ? erreur.message : "Une erreur est survenue.");
        dessinerReessayer(session);
      }
    } finally {
      session.chargementEnCours = false;
    }
  }

  document.addEventListener("agora:page", (event) => {
    const session = sessionActive;
    if (!session) return;
    const page = event.detail && event.detail.page;

    if (page === "contenu") {
      session.visible = true;
      if (!session.zone.isConnected) return;
      if (session.charge && !envoiEnCours) {
        dessiner(session);
      } else if (!session.charge && !session.chargementEnCours) {
        charger(session);
      }
    } else if (page) {
      session.visible = false;
    }
  });

  (window.AgoraPages = window.AgoraPages || {}).contenu = (zone) => {
    const session = {
      zone,
      visible: true,
      charge: false,
      chargementEnCours: false,
      etat: { idees: [], calendrier: [] }
    };

    sessionActive = session;
    zone.replaceChildren();

    const page = creer("div", "v3-page");
    const titre = creer("h1", "v3-titre", "Contenu");
    titre.tabIndex = -1;

    const sous = creer("p", "v3-sous", "Idées, scripts et calendrier de tes publications.");
    const alerte = creer("p", "v3-vide");
    alerte.setAttribute("role", "alert");
    alerte.hidden = true;

    const chargement = creer("p", "v3-vide", "Chargement…");
    chargement.setAttribute("role", "status");

    const grille = creer("div", "v3-grille");

    session.alerte = alerte;
    session.chargement = chargement;
    session.grille = grille;

    page.append(titre, sous, alerte, chargement, grille);
    zone.append(page);

    charger(session);
    return titre;
  };
})();
