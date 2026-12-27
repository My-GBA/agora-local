/* Page « Mes connexions » : brancher Canva, Notion… avec son propre compte.
   Tout le texte est posé avec textContent, jamais avec innerHTML. */
(() => {
  "use strict";
  const creer = (balise, classe = "", texte) => {
    const e = document.createElement(balise);
    if (classe) e.className = classe;
    if (texte !== undefined) e.textContent = texte;
    return e;
  };
  let session = null;

  async function appeler(action, corps) {
    const reponse = await fetch(action ? `/api/connexions/${action}` : "/api/connexions", action
      ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corps ?? {}) }
      : {});
    const donnees = await reponse.json().catch(() => null);
    if (!reponse.ok) throw new Error(donnees?.erreur || "Une erreur est survenue.");
    return donnees;
  }

  function dire(texte, souci = false) {
    session.message.textContent = texte;
    session.message.classList.toggle("note-alerte", souci);
    session.message.hidden = !texte;
    if (souci) session.message.scrollIntoView({ block: "nearest" });
  }

  function bouton(texte, classe, action, attente = "Un instant…") {
    const b = creer("button", `btn ${classe}`, texte);
    b.type = "button";
    b.addEventListener("click", async () => {
      const s = session;
      const ligne = b.closest(".cx-service")?.dataset.id;
      dire("");
      b.disabled = true;
      b.textContent = attente;
      try {
        await action();
        await charger();
      } catch (erreur) {
        if (s === session) dire(erreur.message, true);
      } finally {
        b.disabled = false;
        b.textContent = texte;
      }
      /* La liste vient d'être redessinée : le clavier reprend au même service. */
      if (s !== session || !ligne || s.liste.contains(document.activeElement)) return;
      const rangee = [...s.liste.children].find((l) => l.dataset.id === ligne);
      (rangee?.querySelector(".cx-identifiants :is(a, input, button)") ?? rangee?.querySelector("button"))?.focus();
    });
    return b;
  }

  function champ(libelle, plus = {}) {
    const l = creer("label");
    const i = Object.assign(creer("input"), { autocomplete: "off", spellcheck: false }, plus);
    l.append(creer("span", "", libelle), i);
    return [l, i];
  }

  async function connecter(service, identifiants = {}) {
    const r = await appeler("connecter", { id: service.id, ...identifiants });
    if (r.adresse) {
      if (r.autreSite && !confirm(`${service.nom} t'envoie sur un autre site : ${r.site}. L'accès que tu donnes là-bas ira à « ${service.nom} ». Continue seulement si tu connais les deux. Continuer ?`)) return null;
      location.href = r.adresse;
      /* La page part chez le service : le bouton reste en attente. */
      return new Promise(() => {});
    }
    if (r.identifiants) {
      session.demande = { id: service.id, retour: r.retour, app: r.app };
      return null;
    }
    dire(`${service.nom} est connecté.`);
    return null;
  }

  /* Un service qui demande une « app » créée une seule fois (Canva). */
  function dessinerIdentifiants(service) {
    const d = session.demande;
    const f = creer("div", "v3-form cx-identifiants");
    f.append(creer("p", "", d.app
      ? `Une seule fois : crée une app chez ${service.nom}, puis colle ici ses deux codes.`
      : `${service.nom} n'accepte pas l'inscription automatique. Crée une app chez eux, puis colle ici ses codes.`));
    if (d.app) {
      const a = creer("a", "btn btn-quiet", `Ouvrir l'espace développeur de ${service.nom}`);
      a.href = d.app;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      f.append(a);
    }
    const [lr, retour] = champ("Adresse de retour à donner au service", { value: d.retour, readOnly: true });
    retour.addEventListener("focus", () => retour.select());
    const [li, id] = champ("Client ID");
    const [ls, secret] = champ("Client secret", { type: "password", autocomplete: "new-password" });
    const zone = creer("div", "note-actions");
    zone.append(
      bouton("Connecter", "btn-primary", () => {
        if (!id.value.trim()) throw new Error("Colle d'abord le Client ID.");
        return connecter(service, { clientId: id.value, clientSecret: secret.value });
      }, "Ouverture…"),
      bouton("Annuler", "btn-quiet", async () => { session.demande = null; })
    );
    f.append(lr, li, ls, zone);
    return f;
  }

  function dessinerService(service) {
    const ligne = creer("li", "cx-service");
    ligne.dataset.id = service.id;
    const texte = creer("div", "cx-texte");
    texte.append(creer("h3", "", service.nom), creer("p", "", service.aReconnecter ? "La connexion a expiré." : service.aide));
    const actions = creer("div", "cx-actions");
    if (service.relie) {
      actions.append(creer("span", "cx-etat", "Connecté"));
      const voir = bouton(session.outils.has(service.id) ? "Masquer" : "Voir", "btn-quiet", async () => {
        if (session.outils.has(service.id)) session.outils.delete(service.id);
        else session.outils.set(service.id, (await appeler("outils", { id: service.id })).outils);
      });
      voir.setAttribute("aria-label", `${voir.textContent} ce que sait faire ${service.nom}`);
      const fin = bouton("Débrancher", "btn-quiet", async () => {
        if (!confirm(service.perso ? `Débrancher ${service.nom} et l'enlever de la liste ?` : `Débrancher ${service.nom} ? Les IA d'Agora ne pourront plus s'en servir.`)) return;
        await appeler("debrancher", { id: service.id });
        session.outils.delete(service.id);
      });
      fin.setAttribute("aria-label", `Débrancher ${service.nom}`);
      actions.append(voir, fin);
    } else if (session.demande?.id !== service.id) {
      const b = bouton(service.aReconnecter ? "Reconnecter" : "Connecter", "btn-primary", () => connecter(service), "Ouverture…");
      b.setAttribute("aria-label", `${b.textContent} ${service.nom}`);
      actions.append(b);
      if (service.perso || service.aReconnecter) {
        const enlever = bouton(service.perso ? "Enlever" : "Débrancher", "btn-quiet", () => appeler("debrancher", { id: service.id }));
        enlever.setAttribute("aria-label", `${enlever.textContent} ${service.nom}`);
        actions.append(enlever);
      }
    }
    ligne.append(texte, actions);
    if (session.demande?.id === service.id) ligne.append(dessinerIdentifiants(service));
    const outils = service.relie ? session.outils.get(service.id) : null;
    if (outils) {
      const ul = creer("ul", "cx-outils");
      for (const o of outils) {
        const li = creer("li");
        li.append(creer("b", "", o.nom), creer("span", "", o.lecture && !service.perso ? "Lecture" : "Demande ton accord"));
        ul.append(li);
      }
      ligne.append(ul);
    }
    return ligne;
  }

  /* L'entrée dans Agora ouvre le coffre. S'il est resté fermé, c'est que le mot
     de passe a changé, ou que le fichier est abîmé. */
  function dessinerOuverture() {
    const f = creer("form", "v3-form");
    f.append(creer("p", "", "Ton coffre est resté fermé. Si ton mot de passe a changé, écris aussi l'ancien, une seule fois. Si le coffre est abîmé, repars de zéro."));
    const [lm, mot] = champ("Mot de passe Agora", { type: "password", autocomplete: "current-password" });
    const [la, ancien] = champ("Ancien mot de passe", { type: "password" });
    const finir = () => {
      session.reprendre = true;
      window.AgoraEtat?.();
    };
    const zone = creer("div", "note-actions");
    const ouvrir = bouton("Ouvrir", "btn-primary", async () => {
      if (!mot.value || !ancien.value) throw new Error("Écris les deux mots de passe.");
      await appeler("ouvrir", { motDePasse: mot.value, ancien: ancien.value });
      finir();
    }, "Ouverture…");
    ouvrir.type = "submit";
    zone.append(ouvrir, bouton("Repartir de zéro", "btn-quiet", async () => {
      if (!mot.value) throw new Error("Écris d'abord ton mot de passe Agora d'aujourd'hui.");
      if (!confirm("Repartir de zéro ? Tu devras remettre tes clés et reconnecter chaque service.")) return;
      await appeler("ouvrir", { motDePasse: mot.value, recommencer: true });
      finir();
    }));
    f.addEventListener("submit", (e) => e.preventDefault());
    f.append(lm, la, zone);
    return f;
  }

  function dessiner() {
    const s = session;
    const ferme = s.etat.ferme === true;
    s.ouverture.replaceChildren(...(ferme ? [dessinerOuverture()] : []));
    s.ajout.hidden = ferme;
    s.limite.hidden = ferme;
    s.liste.replaceChildren(...s.etat.services.map(dessinerService));
    /* Après l'ouverture, le clavier reprend au bon endroit. */
    if (s.reprendre) {
      s.reprendre = false;
      (ferme ? [...s.ouverture.querySelectorAll("input")].at(-1) : s.liste.querySelector("button"))?.focus();
    }
  }

  async function charger() {
    const s = session;
    try {
      const etat = await appeler();
      if (s !== session) return;
      s.etat = etat;
      dessiner();
    } finally {
      s.chargement.hidden = true;
    }
  }

  function panneauAjout() {
    const d = creer("details", "v3-panneau v3-c12");
    d.append(creer("summary", "", "Ajouter un autre service"));
    const f = creer("div", "v3-form");
    const [ln, nom] = champ("Nom", { placeholder: "Mon service", maxLength: 40 });
    const [lu, url] = champ("Adresse de son MCP", { type: "url", placeholder: "https://mcp.exemple.com/mcp" });
    const [lc, cle] = champ("Clé d'accès (seulement si le service en donne une)", { type: "password", autocomplete: "new-password" });
    f.append(creer("p", "note-note", "N'ajoute que des services en qui tu as confiance."), ln, lu, lc,
      bouton("Ajouter", "btn-primary", async () => {
        const r = await appeler("ajouter", { nom: nom.value, url: url.value, cle: cle.value });
        dire(r.ok ? `${nom.value.trim()} est connecté.` : `${nom.value.trim()} est ajouté. Clique sur « Connecter ».`);
        nom.value = url.value = cle.value = "";
        d.open = false;
      }, "Vérification…"));
    d.append(f);
    return d;
  }

  window.AgoraPages = window.AgoraPages || {};
  window.AgoraPages.connexions = (zone) => {
    const page = creer("div", "v3-page");
    const titre = creer("h1", "v3-titre", "Mes connexions");
    titre.tabIndex = -1;
    page.append(titre, creer("p", "v3-sous", "Branche tes services à Agora avec ton compte. Agora te demande ton accord avant un changement."));
    const message = creer("p", "cx-message");
    message.setAttribute("role", "status");
    message.hidden = true;
    const grille = creer("div", "v3-grille");
    const panneau = creer("section", "v3-panneau v3-c12");
    panneau.append(creer("h2", "", "Services"));
    const chargement = creer("p", "", "Chargement…");
    const liste = creer("ul", "cx-liste");
    const limite = creer("p", "note-note", "Seul Gemini peut s'en servir.");
    limite.hidden = true;
    const ouverture = creer("div");
    const ajout = panneauAjout();
    panneau.append(limite, chargement, ouverture, liste);
    grille.append(panneau, ajout);
    page.append(message, grille);
    zone.replaceChildren(page);
    session = { message, liste, limite, ouverture, ajout, chargement, etat: { services: [] }, outils: new Map(), demande: null };
    let retour = null;
    try {
      retour = JSON.parse(sessionStorage.getItem("agora-connexion") ?? "null");
      sessionStorage.removeItem("agora-connexion");
    } catch { /* rien à dire */ }
    if (retour) dire(retour.texte, retour.souci);
    charger().catch((erreur) => dire(erreur.message, true));
    return titre;
  };
})();
