/* Page « Mes clés » : la personne branche ses IA avec ses propres clés.
   Une clé enregistrée ne revient jamais ici. Tout le texte passe par textContent. */
(() => {
  "use strict";
  const creer = (balise, classe = "", texte) => {
    const e = document.createElement(balise);
    if (classe) e.className = classe;
    if (texte !== undefined) e.textContent = texte;
    return e;
  };
  let session = null;

  async function appeler(adresse, corps) {
    const reponse = await fetch(adresse, corps
      ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corps) }
      : {});
    const donnees = await reponse.json().catch(() => null);
    if (!reponse.ok) throw new Error(donnees?.erreur || "Une erreur est survenue.");
    return donnees;
  }

  const de = (nom) => (/^[aeiouy]/i.test(nom) ? `d'${nom}` : `de ${nom}`);

  /* Le message se pose sur la ligne de l'IA, sinon en haut de la page. */
  function dire(s, texte, souci = false, id = null, aide = null) {
    const rangee = id ? [...s.liste.children].find((l) => l.dataset.id === id) : null;
    if (texte) (rangee ? rangee.querySelector(".cx-actions") : s.sous).after(s.message);
    s.message.textContent = texte;
    const lien = window.AgoraPaiement?.(aide);
    if (lien) s.message.append(document.createElement("br"), lien);
    s.message.classList.toggle("note-alerte", souci);
    s.message.hidden = !texte;
    if (texte) s.message.scrollIntoView({ block: "center" });
  }

  /* `action` rend le texte à afficher, ou rien. */
  function bouton(texte, classe, action, attente = "Un instant…") {
    const b = creer("button", `btn ${classe}`, texte);
    b.type = "button";
    b.addEventListener("click", async () => {
      const s = session;
      const id = b.closest(".cx-service")?.dataset.id;
      let resultat = [];
      dire(s, "");
      b.disabled = true;
      b.textContent = attente;
      try {
        const fait = await action();
        await charger(s);
        if (s === session) resultat = fait?.note ? [fait.note, Boolean(fait.aide), fait.aide] : [fait];
      } catch (erreur) {
        if (s === session) resultat = [erreur.message, true];
      } finally {
        b.disabled = false;
        b.textContent = texte;
      }
      /* La liste a été redessinée : le clavier reprend à la même IA. */
      if (s !== session) return;
      if (!s.zone.contains(document.activeElement)) {
        const rangee = id ? [...s.liste.children].find((l) => l.dataset.id === id) : s.zone;
        (rangee?.querySelector("input") ?? rangee?.querySelector("button"))?.focus();
      }
      if (resultat[0]) dire(s, resultat[0], resultat[1], id, resultat[2]);
    });
    return b;
  }

  function champ(libelle, plus = {}) {
    const l = creer("label");
    const i = Object.assign(creer("input"), { autocomplete: "off", spellcheck: false }, plus);
    l.append(creer("span", "", libelle), i);
    return [l, i];
  }

  function formulaire(service) {
    const f = creer("form", "v3-form cx-identifiants");
    f.addEventListener("submit", (e) => e.preventDefault());
    const lien = creer("a", "btn btn-quiet", `Ouvrir la page ${de(service.nom)}`);
    lien.href = service.lien;
    lien.target = "_blank";
    lien.rel = "noopener noreferrer";
    const [lc, cle] = champ(`Ta clé ${service.nom}`, { type: "password", autocomplete: "new-password" });
    f.append(creer("p", "", "Crée une clé chez eux, copie-la, puis colle-la ici."), lien, lc);
    if (service.abonnement) f.append(creer("p", "note-alerte", `Avec ta clé, chaque réponse de ${service.id === "openai" ? "Codex" : service.nom} est payée à l'usage, à la place de l'abonnement.`));
    let adresse = null;
    if (service.id === "qwen") {
      const [la, i] = champ("Adresse de ton espace Alibaba Cloud", { type: "url", value: service.adresse, placeholder: "https://…maas.aliyuncs.com" });
      adresse = i;
      f.append(la);
    }
    let gratuite = null;
    if (service.id === "gemini") {
      const l = creer("label", "cles-case");
      gratuite = Object.assign(creer("input"), { type: "checkbox", checked: service.gratuite });
      l.append(gratuite, creer("span", "", "C'est une clé gratuite, sans facturation"));
      f.append(l);
    }
    const zone = creer("div", "note-actions");
    const envoi = bouton("Enregistrer", "btn-primary", async () => {
      const r = await appeler("/api/cles/enregistrer", {
        id: service.id, cle: cle.value, ...(adresse ? { adresse: adresse.value } : {}), ...(gratuite ? { gratuite: gratuite.checked } : {})
      });
      session.ouvert = null;
      window.AgoraEtat?.();
      return r.note ? r : `La clé ${service.nom} est enregistrée.`;
    }, "Vérification…");
    envoi.type = "submit";
    zone.append(envoi, bouton("Annuler", "btn-quiet", () => { session.ouvert = null; }));
    f.append(zone);
    return f;
  }

  function dessinerService(service) {
    const ligne = creer("li", "cx-service");
    ligne.dataset.id = service.id;
    const texte = creer("div", "cx-texte");
    texte.append(creer("h3", "", service.nom), creer("p", "", service.abonnement ? `${service.aide} ${service.branchee ? "Payée à l'usage avec ta clé." : "Sans clé : par l'abonnement."}` : service.aide));
    const actions = creer("div", "cx-actions");
    const ajouter = (libelle, classe, action, attente) => {
      const b = bouton(libelle, classe, action, attente);
      b.setAttribute("aria-label", `${libelle} : ${service.nom}`);
      actions.append(b);
    };
    const ouvert = session.ouvert === service.id;
    actions.append(creer("span", service.branchee ? "cx-etat" : "cx-etat cx-manque", service.branchee ? "Branchée" : service.abonnement ? "Sans clé" : "Clé manquante"));
    if (!ouvert) {
      const ouvrir = () => { session.ouvert = service.id; };
      if (service.branchee) {
        ajouter("Tester", "btn-quiet", async () => {
          const r = await appeler("/api/cles/tester", { id: service.id });
          return r.note ? r : `La clé ${service.nom} marche.`;
        }, "Test…");
        ajouter("Changer", "btn-quiet", ouvrir);
        ajouter("Enlever", "btn-quiet", async () => {
          if (!confirm(`Enlever la clé ${service.nom} ? ${service.abonnement ? "Agora repassera par l'abonnement, s'il est connecté." : service.service ? "Une machine déjà allumée continue de coûter : arrête-la d'abord." : "Cette IA ne répondra plus dans Agora."}`)) return null;
          await appeler("/api/cles/enlever", { id: service.id });
          window.AgoraEtat?.();
          return `La clé ${service.nom} est enlevée d'Agora.`;
        });
      } else {
        ajouter("Ajouter ma clé", "btn-primary", ouvrir);
      }
    }
    ligne.append(texte, actions);
    /* Le formulaire ouvert est gardé tel quel : ce qui est collé n'est pas perdu. */
    if (ouvert) {
      if (session.forme?.id !== service.id) session.forme = { id: service.id, zone: formulaire(service) };
      ligne.append(session.forme.zone);
    }
    return ligne;
  }

  /* L'entrée dans Agora ouvre le coffre, sauf si le mot de passe a changé. */
  function dessinerOuverture() {
    const f = creer("p", "", "Tes clés sont restées fermées : ton mot de passe a changé, ou le coffre est abîmé. ");
    const lien = creer("a", "", "Ouvre ton coffre dans « Mes connexions »");
    lien.href = "#/connexions";
    f.append(lien, ".");
    return f;
  }

  async function charger(s) {
    try {
      const etat = await appeler("/api/cles");
      if (s !== session) return;
      if (!s.ouvert) s.forme = null;
      s.ouverture.replaceChildren(...(etat.ferme ? [dessinerOuverture()] : []));
      s.liste.replaceChildren(...etat.services.map(dessinerService));
    } finally {
      s.chargement.hidden = true;
    }
  }

  window.AgoraPages = window.AgoraPages || {};
  window.AgoraPages.cles = (zone) => {
    const page = creer("div", "v3-page");
    const titre = creer("h1", "v3-titre", "Mes clés");
    titre.tabIndex = -1;
    const sous = creer("p", "v3-sous", "Branche tes IA et tes services avec tes propres clés. Agora vérifie la clé, puis la garde sans jamais la montrer.");
    page.append(titre, sous);
    const message = creer("p", "cx-message");
    message.setAttribute("role", "status");
    message.hidden = true;
    const grille = creer("div", "v3-grille");
    const panneau = creer("section", "v3-panneau v3-c12");
    const chargement = creer("p", "", "Chargement…");
    const ouverture = creer("div");
    const liste = creer("ul", "cx-liste");
    panneau.append(creer("h2", "", "Tes clés"), chargement, ouverture, liste);
    grille.append(panneau);
    page.append(message, grille);
    zone.replaceChildren(page);
    const s = session = { zone: page, sous, message, liste, ouverture, chargement, ouvert: null };
    charger(s).catch((erreur) => { if (s === session) dire(s, erreur.message, true); });
    return titre;
  };
})();
