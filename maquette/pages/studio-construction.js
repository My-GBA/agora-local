/* Construction de la page Studio vidéo : petites fonctions d'affichage et
   cartes de l'interface. Ce fichier ne fait que bâtir des éléments, jamais de
   réseau. Il est chargé avant pages/studio.js et pose ses outils sur
   window.AgoraStudioConstruction. Tout le texte est posé avec textContent. */
(() => {
  function noeud(doc, tag, classe = null, contenu = null) {
    const element = doc.createElement(tag);
    if (classe) element.className = classe;
    if (contenu !== null) element.textContent = String(contenu);
    return element;
  }

  function dollars(valeur) {
    if (valeur === null || valeur === undefined || !Number.isFinite(Number(valeur))) return "inconnu";
    return `${Number(valeur).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
  }

  function duree(instant) {
    if (!instant) return "inconnu";
    const secondes = Math.max(0, Math.round((Date.now() - instant) / 1000));
    if (secondes < 60) return `${secondes} s`;
    if (secondes < 3600) return `${Math.floor(secondes / 60)} min`;
    const heures = Math.floor(secondes / 3600);
    return `${heures} h ${Math.floor((secondes % 3600) / 60)} min`;
  }

  function tailleOctets(octets) {
    if (!Number.isFinite(Number(octets)) || Number(octets) <= 0) return "";
    const go = Number(octets) / (1024 * 1024 * 1024);
    if (go >= 1) return `${go.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Go`;
    return `${Math.round(Number(octets) / (1024 * 1024))} Mo`;
  }

  function ligne(doc, etiquette, valeurInitiale = "inconnu") {
    const element = noeud(doc, "div", "studio-ligne");
    const valeur = noeud(doc, "span", "studio-valeur", valeurInitiale);
    element.append(noeud(doc, "span", "studio-label", etiquette), valeur);
    return { element, valeur };
  }

  function champSelect(doc, etiquette, options, id) {
    const element = noeud(doc, "div", "studio-champ");
    const label = noeud(doc, "label", null, etiquette);
    label.htmlFor = id;
    const select = noeud(doc, "select", "studio-select");
    select.id = id;
    for (const [valeur, nom] of options) {
      const option = doc.createElement("option");
      option.value = valeur;
      option.textContent = nom;
      select.append(option);
    }
    element.append(label, select);
    return { element, select };
  }

  function construireCle(doc, refs) {
    const carte = noeud(doc, "section", "studio-carte");
    carte.hidden = true;
    carte.setAttribute("aria-labelledby", "studio-h-cle");
    const titre = noeud(doc, "h2", null, "Clé RunPod");
    titre.id = "studio-h-cle";
    refs.cleTexte = noeud(doc, "p", "studio-note", "");
    const besoins = noeud(doc, "ol", "studio-besoins");
    for (const texte of [
      "Un compte RunPod avec du crédit. RunPod facture à l'heure, tant que la machine existe.",
      "Un stockage réseau RunPod de 100 Go ou plus. Il coûte aussi chaque mois.",
      "Maestro, à installer une fois avec Pinokio sur ce stockage."
    ]) besoins.append(noeud(doc, "li", null, texte));
    const lien = noeud(doc, "a", "btn btn-primary studio-bouton", "Ajouter ma clé");
    lien.href = "#/cles";
    const actions = noeud(doc, "div", "studio-actions");
    actions.append(lien);
    carte.append(titre, refs.cleTexte, noeud(doc, "h3", null, "Il te faut"), besoins, actions);
    return carte;
  }

  function construireMachine(doc, refs) {
    const carte = noeud(doc, "section", "studio-carte");
    carte.hidden = true;
    carte.setAttribute("aria-labelledby", "studio-h-machine");
    const titre = noeud(doc, "h2", null, "La machine");
    titre.id = "studio-h-machine";

    refs.arret = noeud(doc, "button", "btn btn-danger studio-bouton", "Arrêter et supprimer la machine");
    refs.arret.type = "button";

    const lignes = noeud(doc, "div", "studio-lignes");
    refs.ligneGpu = ligne(doc, "Carte graphique");
    refs.lignePrix = ligne(doc, "Prix horaire");
    refs.ligneEcoule = ligne(doc, "Temps écoulé");
    refs.ligneCout = ligne(doc, "Coût en cours");
    refs.lignePlace = ligne(doc, "Place libre");
    lignes.append(
      refs.ligneGpu.element, refs.lignePrix.element, refs.ligneEcoule.element,
      refs.ligneCout.element, refs.lignePlace.element
    );

    refs.liens = noeud(doc, "div", "studio-actions");
    refs.lienMaestro = noeud(doc, "a", "btn btn-primary studio-bouton", "Ouvrir Maestro");
    refs.lienMaestro.target = "_blank";
    refs.lienMaestro.rel = "noopener";
    refs.lienPinokio = noeud(doc, "a", "btn btn-quiet studio-bouton", "Ouvrir Pinokio");
    refs.lienPinokio.target = "_blank";
    refs.lienPinokio.rel = "noopener";
    refs.liens.append(refs.lienMaestro, refs.lienPinokio);

    refs.liensPublics = noeud(doc, "p", "studio-note", "Ne partage pas ces deux liens : toute personne qui les a peut se servir de ta machine, sans mot de passe, tant qu'elle existe.");
    refs.averti = noeud(doc, "p", "studio-averti");
    refs.averti.hidden = true;
    refs.rappel = noeud(doc, "p", "studio-note");
    refs.rappel.hidden = true;

    refs.statutArret = noeud(doc, "p", "studio-statut");
    refs.statutArret.setAttribute("role", "status");
    refs.statutArret.setAttribute("aria-live", "polite");

    carte.append(titre, refs.arret, lignes, refs.liens, refs.liensPublics, refs.averti, refs.rappel, refs.statutArret);
    return carte;
  }

  function construireEtapes(doc, refs) {
    const carte = noeud(doc, "section", "studio-carte");
    carte.hidden = true;
    carte.setAttribute("aria-labelledby", "studio-h-etapes");
    const titre = noeud(doc, "h2", null, "Préparation");
    titre.id = "studio-h-etapes";
    const liste = noeud(doc, "ol", "studio-etapes");
    refs.etapes = [];
    for (let i = 0; i < 7; i++) {
      const item = noeud(doc, "li", "studio-etape");
      const texte = noeud(doc, "span", "studio-etape-texte");
      texte.append(
        noeud(doc, "span", "studio-etape-nom", "…"),
        noeud(doc, "span", "studio-etape-duree", "")
      );
      item.append(noeud(doc, "span", "studio-etape-num", String(i + 1)), texte);
      item.dataset.index = String(i);
      liste.append(item);
      refs.etapes.push(item);
    }
    refs.relancer = noeud(doc, "button", "btn btn-quiet studio-bouton", "Relancer la préparation");
    refs.relancer.type = "button";
    refs.relancer.hidden = true;
    carte.append(titre, liste, refs.relancer);
    return carte;
  }

  function construireDemande(doc, refs) {
    const carte = noeud(doc, "section", "studio-carte");
    carte.hidden = true;
    carte.setAttribute("aria-labelledby", "studio-h-demande");
    const titre = noeud(doc, "h2", null, "Ta demande");
    titre.id = "studio-h-demande";
    carte.append(titre);

    const formulaire = noeud(doc, "form", "studio-form");
    formulaire.noValidate = true;

    const rangee = noeud(doc, "div", "studio-rangee");
    const type = champSelect(doc, "Type", [["video", "Vidéo"], ["image", "Image"]], "studio-type");
    const format = champSelect(doc, "Format", [["9:16", "9:16"], ["16:9", "16:9"], ["1:1", "1:1"]], "studio-format");
    format.select.value = "9:16";
    const dureeChamp = champSelect(doc, "Durée", [["5", "5 secondes"], ["10", "10 secondes"]], "studio-duree");
    rangee.append(type.element, format.element, dureeChamp.element);

    const champTexte = noeud(doc, "div", "studio-champ");
    const labelTexte = noeud(doc, "label", null, "Décris la vidéo ou l'image");
    labelTexte.htmlFor = "studio-texte";
    const zoneTexte = noeud(doc, "textarea", "studio-texte");
    zoneTexte.id = "studio-texte";
    zoneTexte.setAttribute("rows", "4");
    champTexte.append(labelTexte, zoneTexte);

    const refsTitre = noeud(doc, "h3", null, "Images de référence (facultatif)");
    const listeRefs = noeud(doc, "ul", "studio-references");

    const ajout = noeud(doc, "div", "studio-rangee");
    const fichierChamp = noeud(doc, "div", "studio-champ");
    const labelFichier = noeud(doc, "label", null, "Image jpg, png ou webp");
    labelFichier.htmlFor = "studio-ref-fichier";
    const fichier = doc.createElement("input");
    fichier.type = "file";
    fichier.id = "studio-ref-fichier";
    fichier.accept = "image/jpeg,image/png,image/webp";
    fichierChamp.append(labelFichier, fichier);
    const roleChamp = noeud(doc, "div", "studio-champ");
    const labelRole = noeud(doc, "label", null, "Rôle");
    labelRole.htmlFor = "studio-ref-role";
    const role = noeud(doc, "input", "studio-input");
    role.id = "studio-ref-role";
    role.type = "text";
    role.placeholder = "Ex. le personnage";
    roleChamp.append(labelRole, role);
    const intention = champSelect(doc, "C'est", [["identity", "un personnage"], ["object", "un objet"]], "studio-ref-intention");
    ajout.append(fichierChamp, roleChamp, intention.element);
    const boutonAjout = noeud(doc, "button", "btn btn-quiet studio-bouton", "Ajouter l'image");
    boutonAjout.type = "button";

    const actions = noeud(doc, "div", "studio-actions");
    refs.lancer = noeud(doc, "button", "btn btn-primary studio-bouton", "Lancer");
    refs.lancer.type = "submit";
    refs.statutDemande = noeud(doc, "p", "studio-statut");
    refs.statutDemande.setAttribute("role", "status");
    refs.statutDemande.setAttribute("aria-live", "polite");
    actions.append(refs.lancer);

    const demandesTitre = noeud(doc, "h3", null, "Demandes");
    const listeDemandes = noeud(doc, "ul", "studio-demandes");

    formulaire.append(
      rangee, champTexte, refsTitre, listeRefs, ajout, boutonAjout,
      actions, refs.statutDemande, demandesTitre, listeDemandes
    );
    carte.append(formulaire);

    refs.type = type.select;
    refs.format = format.select;
    refs.duree = dureeChamp.select;
    refs.dureeChamp = dureeChamp.element;
    refs.texte = zoneTexte;
    refs.listeRefs = listeRefs;
    refs.fichierRef = fichier;
    refs.roleRef = role;
    refs.intentionRef = intention.select;
    refs.boutonAjout = boutonAjout;
    refs.listeDemandes = listeDemandes;
    refs.references = [];
    return carte;
  }

  function construirePrepare(doc, refs) {
    const carte = noeud(doc, "section", "studio-carte");
    carte.hidden = true;
    carte.setAttribute("aria-labelledby", "studio-h-preparer");
    const titre = noeud(doc, "h2", null, "Préparer le studio");
    titre.id = "studio-h-preparer";

    refs.prixGrand = noeud(doc, "p", "studio-prix", "inconnu");
    const lignes = noeud(doc, "div", "studio-lignes");
    refs.ligneCarte = ligne(doc, "Carte graphique");
    refs.ligneStockage = ligne(doc, "Stockage");
    refs.ligneDispo = ligne(doc, "Disponibilité");
    lignes.append(refs.ligneCarte.element, refs.ligneStockage.element, refs.ligneDispo.element);

    refs.noteStockage = noeud(doc, "p", "studio-note", "Le stockage réseau coûte en plus chaque mois, même machine éteinte.");
    refs.secours = noeud(doc, "ul", "studio-autres");

    refs.boutonPreparer = noeud(doc, "button", "btn btn-primary studio-bouton", "Préparer le studio");
    refs.boutonPreparer.type = "button";

    refs.confirmation = noeud(doc, "div", "studio-carte");
    refs.confirmation.hidden = true;
    const titreConf = noeud(doc, "h2", null, "Confirmer la location");
    refs.texteConf = noeud(doc, "p", "studio-note", "");
    const actionsConf = noeud(doc, "div", "studio-actions");
    refs.ouiLouer = noeud(doc, "button", "btn btn-primary studio-bouton", "Oui, louer");
    refs.ouiLouer.type = "button";
    refs.annuler = noeud(doc, "button", "btn btn-quiet studio-bouton", "Annuler");
    refs.annuler.type = "button";
    actionsConf.append(refs.ouiLouer, refs.annuler);
    refs.confirmation.append(titreConf, refs.texteConf, actionsConf);

    refs.statutPrepare = noeud(doc, "p", "studio-statut");
    refs.statutPrepare.setAttribute("role", "status");
    refs.statutPrepare.setAttribute("aria-live", "polite");

    carte.append(
      titre, refs.prixGrand, lignes, refs.noteStockage, refs.secours,
      refs.boutonPreparer, refs.confirmation, refs.statutPrepare
    );
    return carte;
  }

  function construireSuppression(doc, refs) {
    const carte = noeud(doc, "section", "studio-carte");
    carte.hidden = true;
    const titre = noeud(doc, "h2", null, "Supprimer la machine");
    refs.texteSupp = noeud(doc, "p", "studio-note", "");
    const actions = noeud(doc, "div", "studio-actions");
    refs.boutonSupprimer = noeud(doc, "button", "btn btn-danger studio-bouton", "Oui, supprimer");
    refs.boutonSupprimer.type = "button";
    refs.annulerSuppression = noeud(doc, "button", "btn btn-quiet studio-bouton", "Annuler");
    refs.annulerSuppression.type = "button";
    actions.append(refs.boutonSupprimer, refs.annulerSuppression);
    carte.append(titre, refs.texteSupp, actions);
    return carte;
  }

  function construireAutres(doc, refs) {
    const carte = noeud(doc, "section", "studio-carte");
    carte.hidden = true;
    carte.setAttribute("aria-labelledby", "studio-h-autres");
    const titre = noeud(doc, "h2", null, "Autres machines RunPod");
    titre.id = "studio-h-autres";
    const note = noeud(doc, "p", "studio-note", "Toutes les machines du compte, pour ne jamais en oublier une qui coûte.");
    refs.autNote = note;
    refs.autres = noeud(doc, "ul", "studio-autres");
    carte.append(titre, note, refs.autres);
    return carte;
  }

  const api = {
    noeud,
    dollars,
    duree,
    tailleOctets,
    ligne,
    champSelect,
    construireCle,
    construireMachine,
    construireEtapes,
    construireDemande,
    construirePrepare,
    construireSuppression,
    construireAutres
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.AgoraStudioConstruction = api;
})();
