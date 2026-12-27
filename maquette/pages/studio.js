/* Page Studio vidéo : rendu, actions et chargement. La construction des cartes
   vit dans pages/studio-construction.js, chargé avant ce fichier. Règle
   absolue : rien ne part sans le clic de confirmation de la personne sur un prix
   affiché, et rien n'est jamais arrêté sans lui. Tout le texte est posé avec
   textContent, jamais avec innerHTML. */
(() => {
  const outils = (typeof window !== "undefined" && window.AgoraStudioConstruction)
    || (typeof module !== "undefined" && require("./studio-construction.js"))
    || {};
  const {
    noeud,
    dollars,
    duree,
    tailleOctets,
    construireCle,
    construireMachine,
    construireEtapes,
    construireDemande,
    construirePrepare,
    construireSuppression,
    construireAutres
  } = outils;

  const TITRE = "Studio RunPod";
  let minuteur = null;

  function dureeEtape(etape) {
    if (!etape?.debut) return null;
    const fin = etape.fin ?? Date.now();
    const secondes = Math.max(0, Math.round((fin - etape.debut) / 1000));
    if (secondes < 60) return `${secondes} s`;
    return `${Math.floor(secondes / 60)} min ${secondes % 60} s`;
  }

  async function fetchJson(chemin, options = {}) {
    const reponse = await fetch(chemin, { headers: { accept: "application/json" }, ...options }).catch(() => null);
    if (!reponse) return { erreur: "Agora ne répond pas. Est-elle encore ouverte ?" };
    const donnees = await reponse.json().catch(() => null);
    if (!reponse.ok) return { erreur: donnees?.erreur || `HTTP ${reponse.status}`, code: reponse.status };
    return donnees;
  }

  /* ---------- Rendu ---------- */
  function dessinerEtapes(refs, donnees) {
    const etapes = Array.isArray(donnees.etapes) ? donnees.etapes : [];
    const machine = donnees.machine;
    etapes.forEach((etape, index) => {
      const item = refs.etapes[index];
      if (!item) return;
      item.querySelector(".studio-etape-nom").textContent = etape.nom || "…";
      const dureeElement = item.querySelector(".studio-etape-duree");
      item.classList.toggle("en-cours", donnees.etape === index);
      item.classList.toggle("faite", Boolean(etape.fin));
      item.classList.toggle("en-erreur", Boolean(etape.erreur));
      const ligneDuree = dureeEtape(etape);
      const taille = index === 5 ? tailleOctets(machine?.tailleModeles) : "";
      const message = etape.erreur ? etape.erreur : (etape.note || "");
      const morceaux = [ligneDuree, taille, message].filter(Boolean).join(" · ");
      dureeElement.textContent = morceaux;
    });
  }

  function statutDemande(demande) {
    if (!demande) return "inconnu";
    if (["completed", "complete", "done", "succeeded"].includes(demande.statut)) {
      return demande.erreur ? `Terminée, mais avec une erreur : ${demande.erreur}` : "Terminée";
    }
    if (demande.statut === "cancelled") return "Annulée";
    if (["failed", "error"].includes(demande.statut)) {
      return demande.erreur ? `Échouée : ${demande.erreur}` : "Échouée";
    }
    if (demande.statut === "running") {
      const progress = Number.isFinite(Number(demande.progress))
        ? `${Math.round(Number(demande.progress) * 100)} %`
        : "";
      return [demande.phase || "En cours", progress].filter(Boolean).join(" · ") || "En cours";
    }
    if (["queued", "pending"].includes(demande.statut)) return "En attente";
    return demande.statut || "inconnu";
  }

  function dessinerDemandes(refs, donnees) {
    const demandes = Array.isArray(donnees.demandes) ? donnees.demandes : [];
    if (!demandes.length) {
      refs.listeDemandes.replaceChildren(noeud(refs.doc, "li", "studio-note", "Aucune demande pour l'instant."));
      return;
    }
    refs.listeDemandes.replaceChildren(...demandes.map((demande) => {
      const item = noeud(refs.doc, "li", "studio-demande");
      const meta = noeud(refs.doc, "div", "studio-demande-meta");
      meta.append(
        noeud(refs.doc, "span", null, demande.type === "video" ? "Vidéo" : "Image"),
        noeud(refs.doc, "span", null, demande.format || "inconnu"),
        noeud(refs.doc, "span", "pill p-neu", statutDemande(demande))
      );
      item.append(noeud(refs.doc, "div", "studio-demande-texte", demande.texte), meta);
      if (demande.erreur) item.append(noeud(refs.doc, "div", "studio-demande-erreur", demande.erreur));
      if (Array.isArray(demande.fichiers)) {
        for (const fichier of demande.fichiers) {
          const ligneFichier = noeud(refs.doc, "div", "studio-demande-fichier");
          if (fichier.url) {
            const lien = noeud(refs.doc, "a", null, "Télécharger");
            lien.href = fichier.url;
            ligneFichier.append(lien, noeud(refs.doc, "span", null, " · Rangé dans Agora → médias"));
          } else {
            ligneFichier.textContent = `${fichier.nom || "Fichier"} : pas rangé dans Agora${fichier.refus ? ` (${fichier.refus})` : ""}.${fichier.refus === "introuvable" ? "" : " Prends-le dans Maestro."}`;
          }
          item.append(ligneFichier);
        }
      }
      return item;
    }));
  }

  function dessinerAutres(refs, donnees) {
    const autres = Array.isArray(donnees.autresMachines) ? donnees.autresMachines : [];
    refs.autCarte.hidden = autres.length === 0 && !donnees.machinesIllisibles;
    refs.autNote.textContent = donnees.machinesIllisibles
      ? "RunPod ne répond pas ou refuse ta clé. Regarde sur ton compte RunPod si une machine tourne."
      : "Toutes les machines du compte, pour ne jamais en oublier une qui coûte.";
    refs.autres.replaceChildren(...autres.map((autre) => {
      const item = noeud(refs.doc, "li", "studio-autre");
      item.append(
        noeud(refs.doc, "span", "studio-autre-nom", autre.nom || autre.id || "inconnu"),
        noeud(refs.doc, "span", "studio-autre-meta", `${autre.gpu || "inconnu"} · ${dollars(autre.prixHeure)} / h`)
      );
      const bouton = noeud(refs.doc, "button", "btn btn-danger studio-bouton", "Supprimer");
      bouton.type = "button";
      bouton.addEventListener("click", () => demanderSuppression(refs, autre.id, autre.nom || autre.id));
      item.append(bouton);
      return item;
    }));
  }

  function dessiner(refs) {
    const donnees = refs.donnees;
    if (!donnees) return;

    if (donnees.cleManquante) {
      refs.cle.hidden = false;
      refs.cleTexte.textContent = donnees.messageCle || "Ajoute d'abord ta clé RunPod dans « Mes clés ».";
      refs.machine.hidden = true;
      refs.etapesCarte.hidden = true;
      refs.demandeCarte.hidden = true;
      refs.prepare.hidden = true;
      refs.autCarte.hidden = true;
      return;
    }
    refs.cle.hidden = true;

    const machine = donnees.machine;
    refs.machine.hidden = !machine;
    refs.prepare.hidden = Boolean(machine);

    if (machine) {
      refs.ligneGpu.valeur.textContent = machine.gpu || "inconnu";
      refs.lignePrix.valeur.textContent = `${dollars(machine.prixHeure)} / h`;
      refs.ligneEcoule.valeur.textContent = duree(machine.creee);
      refs.ligneCout.valeur.textContent = (machine.coutEnCours !== null && machine.coutEnCours !== undefined)
        ? `environ ${dollars(machine.coutEnCours)}`
        : "inconnu";
      refs.lignePlace.valeur.textContent = machine.placeLibre || "inconnu";
      refs.averti.hidden = !machine.avertissement;
      refs.averti.textContent = machine.avertissement
        ? "Attention : le prix réel dépasse le prix affiché. La machine tourne, tu décides."
        : "";
      refs.rappel.hidden = !machine.rappelCout;
      refs.rappel.textContent = machine.rappelCout
        ? `La machine tourne depuis plus d'une heure. Coût jusqu'ici : environ ${dollars(machine.coutEnCours)}.`
        : "";
      refs.lienMaestro.hidden = !machine.liens?.maestro;
      refs.lienMaestro.href = machine.liens?.maestro || "#";
      refs.lienPinokio.hidden = !machine.liens?.pinokio;
      refs.liensPublics.hidden = refs.lienMaestro.hidden && refs.lienPinokio.hidden;
      refs.lienPinokio.href = machine.liens?.pinokio || "#";

      const prete = Boolean(machine.liens?.maestro);
      refs.etapesCarte.hidden = prete;
      refs.demandeCarte.hidden = !prete;
      if (!prete) {
        dessinerEtapes(refs, donnees);
        refs.relancer.hidden = !donnees.etapes.some((etape) => etape?.erreur);
      } else {
        refs.relancer.hidden = true;
        refs.dureeChamp.hidden = refs.type.value !== "video";
        dessinerDemandes(refs, donnees);
      }
    } else {
      refs.etapesCarte.hidden = true;
      refs.demandeCarte.hidden = true;
    }

    dessinerAutres(refs, donnees);

    if (donnees.coutFinal !== null && donnees.coutFinal !== undefined && !machine) {
      refs.statutArret.textContent = `Machine supprimée. Coût de la séance : environ ${dollars(donnees.coutFinal)}.`;
      refs.machine.hidden = false;
      refs.ligneCout.valeur.textContent = `environ ${dollars(donnees.coutFinal)}`;
    }
  }

  function dessinerOffre(refs, offre) {
    if (!offre || offre.cleManquante) return;
    refs.offre = offre;
    refs.ligneCarte.valeur.textContent = offre.gpu || "inconnu";
    refs.prixGrand.textContent = (offre.totalHoraire !== null && offre.totalHoraire !== undefined)
      ? `${dollars(offre.totalHoraire)} / heure`
      : "inconnu";
    const stockage = offre.stockage;
    refs.ligneStockage.valeur.textContent = stockage
      ? `${stockage.nom} (${stockage.taille ?? "inconnu"} Go, ${stockage.centre ?? "inconnu"})`
      : "inconnu";
    refs.ligneDispo.valeur.textContent = (offre.stock === null || offre.stock === undefined)
      ? "inconnu"
      : (offre.disponible ? "Disponible" : "Indisponible");
    refs.noteStockage.textContent = offre.stockageMensuel
      ? `Le stockage coûte en plus environ ${dollars(offre.stockageMensuel)} par mois, même machine éteinte.`
      : "Le stockage réseau coûte en plus chaque mois, même machine éteinte.";
    refs.boutonPreparer.disabled = !offre.disponible;

    refs.secours.replaceChildren();
    if (!offre.disponible) {
      for (const secours of Array.isArray(offre.secours) ? offre.secours : []) {
        const item = noeud(refs.doc, "li", "studio-autre");
        item.append(
          noeud(refs.doc, "span", "studio-autre-nom", secours.gpu),
          noeud(refs.doc, "span", "studio-autre-meta", `${dollars(secours.totalHoraire)} / h`)
        );
        const bouton = noeud(refs.doc, "button", "btn btn-primary studio-bouton", "Choisir");
        bouton.type = "button";
        bouton.addEventListener("click", () => ouvrirConfirmation(refs, secours.gpu, secours.totalHoraire));
        item.append(bouton);
        refs.secours.append(item);
      }
    }
  }

  /* ---------- Actions ---------- */

  function ouvrirConfirmation(refs, gpu, prixHeureVu) {
    refs.offreCible = { gpu, prixHeureVu };
    refs.texteConf.textContent = `Louer une ${gpu} à ${dollars(prixHeureVu)}/h ? Ça coûte tant que la machine n'est pas supprimée.`;
    refs.confirmation.hidden = false;
    refs.boutonPreparer.hidden = true;
  }

  function demanderSuppression(refs, podId, nom) {
    refs.suppressionCible = { podId };
    /* Dire vrai avant de supprimer : un travail pas encore rangé dans Agora. */
    const reste = (refs.donnees?.demandes ?? []).filter((d) => (!d.telecharge || d.fichiers?.some((f) => !f.url)) && !d.erreur && !["failed", "cancelled"].includes(d.statut)).length;
    refs.texteSupp.textContent = `${nom ? `Supprimer « ${nom} » ?` : "Supprimer la machine ?"} Le stockage et Maestro restent. ${reste
      ? `Attention : ${reste === 1 ? "une demande n'est pas encore rangée" : `${reste} demandes ne sont pas encore rangées`} dans Agora.`
      : "Tes fichiers finis sont rangés dans Agora."}`;
    refs.confirmerSuppression.hidden = false;
  }

  async function demarrerMachine(refs) {
    const cible = refs.offreCible;
    if (!cible) return;
    refs.statutPrepare.textContent = "Préparation…";
    refs.statutPrepare.classList.remove("erreur");
    const donnees = await fetchJson("/api/studio/demarrer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ gpu: cible.gpu, prixHeureVu: cible.prixHeureVu, confirmation: "oui" })
    });
    if (donnees?.erreur) {
      refs.statutPrepare.textContent = donnees.erreur;
      refs.statutPrepare.classList.add("erreur");
      return;
    }
    refs.confirmation.hidden = true;
    refs.boutonPreparer.hidden = false;
    refs.offreCible = null;
    await charger(refs);
  }

  async function arreterMachine(refs) {
    const cible = refs.suppressionCible;
    if (!cible) return;
    refs.statutArret.textContent = "Suppression…";
    const donnees = await fetchJson("/api/studio/arreter", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmation: "oui", podId: cible.podId })
    });
    if (donnees?.erreur) {
      refs.statutArret.textContent = donnees.erreur;
      return;
    }
    refs.confirmerSuppression.hidden = true;
    refs.suppressionCible = null;
    await charger(refs);
  }

  async function relancerPreparation(refs) {
    refs.statutArret.textContent = "";
    const donnees = await fetchJson("/api/studio/relancer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmation: "oui" })
    });
    if (donnees?.erreur) {
      refs.statutArret.textContent = donnees.erreur;
      return;
    }
    await charger(refs);
  }

  async function ajouterReference(refs) {
    const fichier = refs.fichierRef.files?.[0];
    if (!fichier) {
      refs.statutDemande.textContent = "Choisis d'abord une image.";
      return;
    }
    refs.statutDemande.textContent = "Envoi de l'image…";
    let donnees;
    try {
      const reponse = await fetch("/api/studio/reference", {
        method: "POST",
        headers: { "content-type": fichier.type },
        body: fichier
      });
      donnees = await reponse.json().catch(() => null);
      if (!reponse.ok) throw new Error(donnees?.erreur || "L'image n'a pas pu être envoyée.");
    } catch (erreur) {
      refs.statutDemande.textContent = erreur?.message || "L'image n'a pas pu être envoyée.";
      return;
    }
    refs.references.push({
      fichier: donnees.path,
      role: refs.roleRef.value.trim() || "référence",
      intention: refs.intentionRef.value
    });
    refs.fichierRef.value = "";
    refs.roleRef.value = "";
    refs.statutDemande.textContent = "";
    dessinerReferences(refs);
  }

  function dessinerReferences(refs) {
    if (!refs.references.length) {
      refs.listeRefs.replaceChildren(noeud(refs.doc, "li", "studio-note", "Aucune image de référence."));
      return;
    }
    refs.listeRefs.replaceChildren(...refs.references.map((reference, index) => {
      const item = noeud(refs.doc, "li", "studio-reference");
      item.append(
        noeud(refs.doc, "span", "studio-reference-nom", reference.fichier.split("/").pop() || reference.fichier),
        noeud(refs.doc, "span", "studio-reference-role", reference.role),
        noeud(refs.doc, "span", "studio-reference-intention", reference.intention === "object" ? "objet" : "personnage")
      );
      const retirer = noeud(refs.doc, "button", "btn btn-quiet studio-bouton", "Retirer");
      retirer.type = "button";
      retirer.addEventListener("click", () => {
        refs.references.splice(index, 1);
        dessinerReferences(refs);
      });
      item.append(retirer);
      return item;
    }));
  }

  async function lancerDemande(refs) {
    const type = refs.type.value;
    const texte = refs.texte.value.trim();
    const format = refs.format.value;
    const duree = Number(refs.duree.value);
    if (!texte) {
      refs.statutDemande.textContent = "Écris ta demande.";
      return;
    }
    refs.statutDemande.textContent = "Envoi…";
    const corps = {
      type,
      texte,
      format,
      references: refs.references.map(({ fichier, role, intention }) => ({ fichier, role, intention }))
    };
    if (type === "video") corps.duree = duree;
    const donnees = await fetchJson("/api/studio/demande", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(corps)
    });
    if (donnees?.erreur) {
      refs.statutDemande.textContent = donnees.erreur;
      return;
    }
    refs.texte.value = "";
    refs.statutDemande.textContent = "";
    await charger(refs);
  }

  /* ---------- Chargement ---------- */

  async function charger(refs) {
    const donnees = await fetchJson("/api/studio/etat");
    if (donnees?.erreur) {
      refs.cle.hidden = false;
      refs.cleTexte.textContent = "Le Studio n'a pas pu être lu. Réessaie plus tard.";
      return;
    }
    if (!donnees) return;
    refs.donnees = donnees;

    if (donnees.machine?.liens?.maestro && Array.isArray(donnees.demandes)) {
      for (const demande of donnees.demandes.filter((d) => !d.fini)) {
        const statut = await fetchJson(`/api/studio/demande/${encodeURIComponent(demande.id)}`);
        if (statut?.demande) {
          const index = donnees.demandes.findIndex((d) => d.id === demande.id);
          if (index >= 0) donnees.demandes[index] = statut.demande;
        }
      }
    }

    dessiner(refs);

    if (!donnees.machine && !donnees.cleManquante) {
      const offre = await fetchJson("/api/studio/offre");
      if (offre && !offre.erreur) dessinerOffre(refs, offre);
      else {
        refs.boutonPreparer.disabled = true;
        refs.noteStockage.textContent = offre?.erreur || "RunPod ne répond pas. Réessaie dans un moment.";
      }
    }
  }

  function brancher(refs) {
    refs.boutonPreparer.addEventListener("click", () => {
      const offre = refs.offre;
      if (!offre) return;
      ouvrirConfirmation(refs, offre.gpu, offre.totalHoraire);
    });
    refs.annuler.addEventListener("click", () => {
      refs.confirmation.hidden = true;
      refs.boutonPreparer.hidden = false;
      refs.offreCible = null;
    });
    refs.ouiLouer.addEventListener("click", () => demarrerMachine(refs));
    refs.arret.addEventListener("click", () => demanderSuppression(refs, refs.donnees?.machine?.id, null));
    refs.boutonSupprimer.addEventListener("click", () => arreterMachine(refs));
    refs.relancer.addEventListener("click", () => relancerPreparation(refs));
    refs.annulerSuppression.addEventListener("click", () => {
      refs.confirmerSuppression.hidden = true;
      refs.suppressionCible = null;
      refs.statutArret.textContent = "";
    });
    refs.type.addEventListener("change", () => {
      refs.dureeChamp.hidden = refs.type.value !== "video";
    });
    refs.boutonAjout.addEventListener("click", () => ajouterReference(refs));
    refs.lancer.addEventListener("click", (evenement) => {
      evenement.preventDefault();
      lancerDemande(refs);
    });
  }

  /* ---------- Page ---------- */

  function afficher(conteneur) {
    const doc = conteneur.ownerDocument ?? document;
    conteneur.replaceChildren();
    if (minuteur) clearInterval(minuteur);

    const titre = noeud(doc, "h1", null, TITRE);
    titre.id = "titre-page";
    titre.tabIndex = -1;
    const intro = noeud(doc, "p", "page-a-venir", "Des vidéos et des images avec Maestro, sur une carte graphique louée avec ton compte RunPod. Rien n'est loué sans ta confirmation.");

    const refs = { doc };
    refs.cle = construireCle(doc, refs);
    refs.machine = construireMachine(doc, refs);
    refs.etapesCarte = construireEtapes(doc, refs);
    refs.demandeCarte = construireDemande(doc, refs);
    refs.prepare = construirePrepare(doc, refs);
    refs.confirmerSuppression = construireSuppression(doc, refs);
    refs.autCarte = construireAutres(doc, refs);

    const page = noeud(doc, "div", "studio-page");
    page.append(
      titre,
      intro,
      refs.cle,
      refs.confirmerSuppression,
      refs.machine,
      refs.etapesCarte,
      refs.demandeCarte,
      refs.prepare,
      refs.autCarte
    );
    conteneur.append(page);

    dessinerReferences(refs);
    brancher(refs);
    charger(refs);
    /* La page quittée ne demande plus rien. */
    minuteur = setInterval(() => {
      if (!page.isConnected) clearInterval(minuteur);
      else if (!doc.hidden) charger(refs);
    }, 10_000);
    return titre;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { TITRE, afficher, dollars, duree, dureeEtape, statutDemande };
  }
  if (typeof window !== "undefined") (window.AgoraPages = window.AgoraPages || {}).studio = afficher;
})();
