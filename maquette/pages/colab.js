/* Page Google Colab : connecter son compte, louer une machine, y travailler,
   l'arrêter. Rien n'est loué sans une confirmation. Tout le texte est posé avec
   textContent, jamais avec innerHTML. */
(() => {
  "use strict";
  const creer = (balise, classe = "", texte) => {
    const e = document.createElement(balise);
    if (classe) e.className = classe;
    if (texte !== undefined) e.textContent = texte;
    return e;
  };
  const nombre = (v) => (Number.isFinite(v) ? v.toLocaleString("fr-CH", { maximumFractionDigits: 2 }) : "?");
  const STATUTS = { "en-cours": "En cours", fini: "Terminé", erreur: "Erreur", interrompu: "Interrompu" };
  let session = null;
  let minuteur = null;

  async function appeler(action, corps) {
    const reponse = await fetch(action ? `/api/colab/${action}` : "/api/colab", action
      ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corps ?? {}) }
      : {});
    const donnees = await reponse.json().catch(() => null);
    if (!reponse.ok) throw new Error(donnees?.erreur || "Une erreur est survenue.");
    return donnees;
  }

  function bouton(texte, classe, action) {
    const b = creer("button", `btn ${classe}`, texte);
    b.type = "button";
    b.addEventListener("click", () => faire(b, action));
    return b;
  }

  async function faire(b, action) {
    const s = session;
    s.alerte.hidden = true;
    b.disabled = true;
    s.occupe = true;
    const texte = b.textContent;
    if (b.dataset.attente) b.textContent = b.dataset.attente;
    let souci = null;
    try {
      await action();
    } catch (erreur) {
      souci = erreur.message;
    }
    s.occupe = false;
    b.disabled = false;
    b.textContent = texte;
    await charger();
    if (souci) {
      s.alerte.textContent = souci;
      s.alerte.hidden = false;
    }
  }

  function panneau(titre, note = "") {
    const p = creer("section", "v3-panneau v3-c12");
    const h = creer("h2", "", titre);
    if (note) h.append(creer("span", "", note));
    p.append(h);
    return p;
  }

  function champ(libelle, controle) {
    const l = creer("label");
    l.append(creer("span", "", libelle), controle);
    return l;
  }

  function dessinerConnexion(etat) {
    const s = session;
    const p = panneau("Ton compte Google");
    const f = creer("div", "v3-form");
    if (!s.adresse) {
      f.append(creer("p", "", "Connecte ton compte pour louer une machine chez Google et travailler depuis Agora. La location se paie avec tes unités Colab."));
      f.append(creer("p", "colab-note", "Google te demandera aussi l'accès à Google Cloud et aux fichiers créés par Colab : c'est son outil officiel qui le veut. Agora ne voit jamais ton mot de passe."));
      const b = bouton("Connecter mon compte Google", "btn-primary", async () => { s.adresse = (await appeler("connecter")).adresse; });
      b.dataset.attente = "Ouverture…";
      f.append(b);
    } else {
      const lien = creer("a", "btn btn-primary", "1. Ouvrir la page de Google");
      lien.href = s.adresse;
      lien.target = "_blank";
      lien.rel = "noopener noreferrer";
      const code = creer("input");
      code.autocomplete = "off";
      code.spellcheck = false;
      f.append(lien, champ("2. Colle ici le code donné par Google", code),
        bouton("Valider", "btn-primary", async () => {
          try { await appeler("code", { code: code.value }); } finally { s.adresse = null; }
        }),
        bouton("Annuler", "btn-quiet", async () => { s.adresse = null; }));
    }
    p.append(f);
    if (etat.souci) p.append(creer("p", "colab-note", etat.souci));
    return p;
  }

  function dessinerCompte(etat) {
    const p = panneau("Ton compte", `${nombre(etat.compte.solde)} unités`);
    const ligne = creer("div", "colab-actions");
    const acheter = creer("a", "btn btn-quiet", "Acheter des unités");
    acheter.href = "https://colab.research.google.com/signup";
    acheter.target = "_blank";
    acheter.rel = "noopener noreferrer";
    ligne.append(acheter);
    if (!etat.machine && !etat.inconnu) ligne.append(bouton("Déconnecter", "btn-quiet", () => appeler("deconnecter")));
    p.append(ligne);
    return p;
  }

  function dessinerLocation(etat) {
    const s = session;
    const p = panneau("Louer une machine");
    if (etat.location) {
      p.append(creer("p", "", `Google prépare la machine ${etat.location.carte}… Cela peut prendre 3 minutes.`));
      return p;
    }
    if (etat.autres > 0) p.append(creer("p", "colab-note", "Attention : une autre machine est déjà ouverte sur ton compte, en dehors d'Agora. Elle peut coûter aussi."), lienColab());
    const vide = !(etat.compte.solde > 0);
    const choix = creer("fieldset", "v3-choix");
    choix.append(creer("legend", "visuel-cache", "Carte graphique"));
    for (const m of etat.machines) {
      const l = creer("label");
      const r = creer("input");
      r.type = "radio";
      r.name = "colab-carte";
      r.value = m.id;
      r.checked = m.id === s.carte;
      r.disabled = vide;
      r.addEventListener("change", () => { s.carte = m.id; });
      l.append(r, creer("b", "", m.nom), creer("small", "", m.aide));
      choix.append(l);
    }
    p.append(choix);
    if (vide) {
      p.append(creer("p", "colab-note", "Il te faut des unités Colab. Sans solde payé, Google interdit de travailler depuis une autre page que la sienne."));
      return p;
    }
    const zone = creer("div", "colab-actions");
    if (!s.confirmer) {
      const b = creer("button", "btn btn-primary", "Louer cette machine");
      b.type = "button";
      b.addEventListener("click", () => { s.confirmer = true; dessiner(); s.grille.querySelector("[data-confirmer]")?.focus(); });
      zone.append(b);
    } else {
      p.append(creer("p", "colab-note", `La machine ${s.carte} utilisera tes unités tant qu'elle est allumée. Le débit exact s'affiche dès qu'elle démarre. Pense à l'arrêter.`));
      const oui = bouton("Oui, louer", "btn-primary", async () => {
        s.confirmer = false;
        await appeler("louer", { carte: s.carte, confirme: true });
      });
      oui.dataset.confirmer = "1";
      oui.dataset.attente = "Préparation, jusqu'à 3 minutes…";
      const non = creer("button", "btn btn-quiet", "Annuler");
      non.type = "button";
      non.addEventListener("click", () => { s.confirmer = false; dessiner(); });
      zone.append(oui, non);
    }
    p.append(zone);
    return p;
  }

  /* Google ne répond pas : on le dit, et on laisse toujours de quoi arrêter. */
  function dessinerInconnu(etat) {
    const p = panneau("Machine : état inconnu");
    p.append(creer("p", "", "Google ne répond pas. Une machine est peut-être allumée et peut coûter."));
    if (etat.compte.parHeure > 0) p.append(creer("p", "colab-note", `Ton compte dépense ${nombre(etat.compte.parHeure)} unités par heure en ce moment.`));
    const zone = creer("div", "colab-actions");
    zone.append(bouton("Vérifier", "btn-primary", async () => {}), boutonArreter(), lienColab());
    p.append(zone);
    return p;
  }

  function lienColab() {
    const a = creer("a", "btn btn-quiet", "Voir sur Google Colab");
    a.href = "https://colab.research.google.com/";
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }

  function boutonArreter() {
    const stop = bouton("Arrêter la machine", "btn-danger", () => {
      if (!confirm("Arrêter la machine ? Les fichiers restés dessus seront effacés par Google.")) return null;
      return appeler("arreter");
    });
    stop.dataset.attente = "Arrêt…";
    return stop;
  }

  function dessinerMachine(etat) {
    const p = panneau(`Machine allumée : ${etat.machine.carte}`, etat.compte.parHeure === null ? "" : `${nombre(etat.compte.parHeure)} unités / heure`);
    const { solde, parHeure } = etat.compte;
    if (parHeure > 0) p.append(creer("p", "colab-note", `À ce rythme, il te reste environ ${nombre(Math.floor(solde / parHeure))} h. Elle coûte tant qu'elle est allumée.`));
    const zone = creer("div", "colab-actions");
    zone.append(boutonArreter(), bouton("Ouvrir dans Colab", "btn-quiet", async () => {
      const onglet = window.open("about:blank", "_blank");
      try {
        const { adresse } = await appeler("adresse");
        if (onglet) { onglet.opener = null; onglet.location.href = adresse; }
      } catch (erreur) {
        onglet?.close();
        throw erreur;
      }
    }));
    p.append(zone);
    return p;
  }

  function dessinerTravail(etat) {
    const s = session;
    const p = panneau("Travailler");
    const enCours = etat.travaux.some((t) => t.statut === "en-cours");
    const f = creer("div", "v3-form");
    const code = creer("textarea", "colab-code");
    code.rows = 6;
    code.spellcheck = false;
    code.value = s.code;
    code.addEventListener("input", () => { s.code = code.value; });
    const lancer = bouton("Lancer", "btn-primary", () => appeler("lancer", { code: s.code }));
    lancer.disabled = enCours;
    const actions = creer("div", "colab-actions");
    actions.append(lancer);
    if (enCours) actions.append(bouton("Interrompre", "btn-quiet", () => appeler("interrompre")));
    const demander = creer("a", "btn btn-quiet", "Demander à une IA");
    demander.href = "#/accueil";
    demander.addEventListener("click", () => {
      const ask = document.getElementById("ask");
      if (!ask.value) {
        ask.value = "Sur ma machine Google Colab : ";
        ask.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    actions.append(demander);
    const fichier = creer("input");
    fichier.placeholder = "resultat.mp4";
    fichier.value = s.fichier;
    fichier.addEventListener("input", () => { s.fichier = fichier.value; });
    const recuperer = bouton("Récupérer", "btn-quiet", async () => { s.recus.unshift((await appeler("fichier", { chemin: s.fichier })).media); });
    recuperer.dataset.attente = "Copie…";
    f.append(champ("Code Python", code), actions, champ("Récupérer un fichier de la machine", fichier), recuperer);
    for (const media of s.recus) f.append(lienMedia(media));
    p.append(f);
    return p;
  }

  function lienMedia(media) {
    const a = creer("a", "", `Télécharger ${media.nom}`);
    a.href = media.url;
    a.download = media.nom;
    return a;
  }

  function dessinerTravaux(etat) {
    if (!etat.travaux.length) return null;
    const p = panneau("Résultats");
    for (const t of etat.travaux) {
      const d = creer("details", "colab-travail");
      const premier = t === etat.travaux[0];
      d.open = session.ouverts.get(t.id) ?? premier;
      d.addEventListener("toggle", () => session.ouverts.set(t.id, d.open));
      d.append(creer("summary", "", `${STATUTS[t.statut]} · ${Math.max(1, Math.round(((t.fin ?? Date.now()) - t.debut) / 1000))} s · ${t.origine === "toi" ? "" : `${t.origine} · `}${t.code.trim().split("\n")[0].slice(0, 60)}`));
      const pre = creer("pre", "", t.sortie.trim() || (t.statut === "en-cours" ? "Le travail a commencé…" : "Aucune sortie."));
      pre.tabIndex = 0;
      d.append(pre);
      for (const media of t.medias) {
        const img = creer("img");
        img.src = media.url;
        img.alt = "Image produite par le code";
        d.append(img, lienMedia(media));
      }
      p.append(d);
    }
    return p;
  }

  function avancer(etat) {
    const barre = session.grille.querySelector(".colab-barre");
    if (!barre || !etat.installation) return;
    barre.value = etat.installation.pourcent;
    session.grille.querySelector(".colab-pourcent").textContent = `${etat.installation.pourcent} %`;
  }

  /* Pour les lecteurs d'écran : le début et la fin, pas chaque pour cent. */
  function annoncerInstallation(etat) {
    const s = session;
    const enCours = Boolean(etat.installation);
    if (enCours === s.installait) return;
    if (enCours) s.annonce.textContent = "Installation en cours.";
    else if (s.installait) s.annonce.textContent = etat.installe ? "Installation terminée. Connecte ton compte Google." : etat.souciInstallation;
    if (enCours || s.installait) s.titre.focus({ preventScroll: true });
    s.installait = enCours;
  }

  function dessiner() {
    const s = session;
    const { etat } = s;
    s.chargement.hidden = true;
    annoncerInstallation(etat);
    /* Pendant l'installation, seule la barre bouge : le reste n'est pas refait. */
    if (etat.installation && s.grille.querySelector(".colab-barre")) { avancer(etat); return; }
    const actif = document.activeElement;
    const garde = s.grille.contains(actif) && /^(INPUT|TEXTAREA)$/.test(actif.tagName) ? [...s.grille.querySelectorAll("input,textarea")].indexOf(actif) : -1;
    const [debut, fin] = garde >= 0 && actif.type !== "radio" ? [actif.selectionStart, actif.selectionEnd] : [];
    const blocs = [];
    if (etat.sansWindows) {
      const p = panneau("Pas encore possible sur Windows");
      const actions = creer("div", "colab-actions");
      const studio = creer("a", "btn btn-primary", "Aller au Studio RunPod");
      studio.href = "#/studio";
      const google = creer("a", "btn btn-quiet", "Ouvrir Colab chez Google");
      google.href = "https://colab.research.google.com/";
      google.target = "_blank";
      google.rel = "noopener noreferrer";
      actions.append(studio, google);
      p.append(creer("p", "", "Google ne propose pas encore son outil pour Windows. Deux solutions : le Studio RunPod, ici dans Agora, ou la page de Google dans ton navigateur."), actions);
      blocs.push(p);
    } else if (!etat.installe) {
      const p = panneau(etat.installation ? "Installation" : "Pas encore installé");
      if (etat.installation) {
        const barre = creer("progress", "colab-barre");
        barre.max = 100;
        barre.setAttribute("aria-label", "Avancement de l'installation");
        p.append(creer("p", "", "Installation en cours. Tu peux aller sur une autre page, elle continue. Laisse Agora ouverte."), barre, creer("p", "colab-note colab-pourcent"));
      } else {
        if (etat.souciInstallation) p.append(creer("p", "colab-alerte", etat.souciInstallation));
        p.append(creer("p", "", "Il faut l'outil officiel de Google. L'installer est gratuit et ne loue rien. Il prend environ 800 Mo dans le dossier d'Agora. Le temps dépend de ta connexion internet."));
        const actions = creer("div", "colab-actions");
        const b = bouton("Installer l'outil de Google", "btn-primary", async () => {
          await appeler("installer");
          /* Noté ici : un échec immédiat doit aussi être annoncé. */
          s.installait = true;
          s.annonce.textContent = "Installation en cours.";
          s.titre.focus({ preventScroll: true });
        });
        b.dataset.attente = "Départ…";
        actions.append(b);
        const aide = creer("details", "colab-travail");
        aide.open = s.aide;
        aide.addEventListener("toggle", () => { s.aide = aide.open; });
        aide.append(creer("summary", "", "Le bouton ne marche pas ?"),
          creer("p", "", "Ouvre le Terminal de ton ordinateur et colle ces deux lignes, l'une après l'autre. Elles installent l'outil sur ton ordinateur, en dehors d'Agora. Puis recharge cette page."),
          creer("pre", "colab-code", "curl -LsSf https://astral.sh/uv/install.sh | sh\n~/.local/bin/uv tool install google-colab-cli==0.8.1 --with keyrings.alt"));
        p.append(actions, aide);
      }
      blocs.push(p);
    } else if (!etat.connecte) blocs.push(dessinerConnexion(etat));
    else {
      if (etat.machine) blocs.push(dessinerMachine(etat), dessinerTravail(etat));
      else if (etat.inconnu) blocs.push(dessinerInconnu(etat));
      else blocs.push(dessinerLocation(etat));
      blocs.push(dessinerTravaux(etat), dessinerCompte(etat));
    }
    s.grille.replaceChildren(...blocs.filter(Boolean));
    avancer(etat);
    if (garde >= 0) {
      const champs = s.grille.querySelectorAll("input,textarea");
      champs[garde]?.focus({ preventScroll: true });
      if (debut !== undefined && debut !== null) champs[garde]?.setSelectionRange?.(debut, fin);
    }
  }

  async function charger() {
    const s = session;
    clearTimeout(minuteur);
    try {
      const etat = await appeler();
      const nouveau = JSON.stringify(etat);
      if (s !== session || !s.visible) return;
      s.etat = etat;
      /* Pas de redessin inutile : la saisie et la lecture ne bougent pas. */
      if (nouveau !== s.empreinte || !s.occupe) {
        s.empreinte = nouveau;
        if (!s.occupe) dessiner();
      }
    } catch (erreur) {
      s.chargement.hidden = true;
      s.alerte.textContent = erreur.message;
      s.alerte.hidden = false;
    }
    if (s !== session || !s.visible) return;
    const presse = s.etat?.location || s.etat?.installation || s.etat?.travaux?.some((t) => t.statut === "en-cours");
    minuteur = setTimeout(() => {
      if (document.hidden || s.occupe) { minuteur = setTimeout(charger, 3000); return; }
      charger();
    }, presse ? 1500 : 30_000);
  }

  document.addEventListener("agora:page", (e) => {
    if (!session || e.detail?.page === "colab") return;
    session.visible = false;
    clearTimeout(minuteur);
  });

  (window.AgoraPages = window.AgoraPages || {}).colab = (zone) => {
    const ancien = session;
    const page = creer("div", "v3-page");
    const titre = creer("h1", "v3-titre", "Google Colab");
    titre.tabIndex = -1;
    const alerte = creer("p", "colab-alerte");
    alerte.setAttribute("role", "alert");
    alerte.hidden = true;
    const chargement = creer("p", "v3-vide", "Chargement…");
    chargement.setAttribute("role", "status");
    const grille = creer("div", "v3-grille");
    const annonce = creer("p", "visuel-cache");
    annonce.setAttribute("role", "status");
    const prix = creer("p", "colab-prix");
    const tarifs = creer("a", "", "Voir les prix de Google");
    tarifs.href = "https://colab.research.google.com/signup";
    tarifs.target = "_blank";
    tarifs.rel = "noopener noreferrer";
    prix.append(creer("strong", "", "C'est payant. "), "Pour passer par Agora, Google demande des unités Colab achetées sur ton compte. Tu les paies à Google, pas à Agora. ", tarifs);
    page.append(titre, creer("p", "v3-sous", "Loue une carte graphique chez Google et travaille dessus depuis Agora, avec ton compte."), prix, annonce, alerte, chargement, grille);
    zone.replaceChildren(page);
    session = {
      visible: true, occupe: false, empreinte: "", etat: null, adresse: ancien?.adresse ?? null, confirmer: false,
      carte: ancien?.carte ?? "T4", code: ancien?.code ?? "!nvidia-smi", fichier: ancien?.fichier ?? "", recus: ancien?.recus ?? [],
      ouverts: ancien?.ouverts ?? new Map(), alerte, chargement, grille, titre, annonce, aide: false, installait: false
    };
    charger();
    return titre;
  };
})();
