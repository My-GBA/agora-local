/* Page « Studio Sume » : images, vidéos et machines, avec le compte Sume de la
   personne. Rien ne part sans un prix affiché puis confirmé ; le serveur le
   vérifie aussi. Tout le texte est posé avec textContent, jamais avec innerHTML. */
(() => {
  "use strict";
  /* Lien affilié de l'auteur d'Agora. La page le dit à côté du bouton. */
  const INSCRIPTION = "https://www.sume.com/a/96jykdc9gz";
  const RECHARGER = "https://www.sume.com/pricing";
  const REGLES = "https://www.sume.com/terms";
  const COMPTE = "https://www.sume.com/assets";
  const MACHINES = "https://www.sume.com/gpu";
  /* Montrés en premier ; tous les autres modèles de Sume suivent. */
  const CONSEILLES = {
    image: ["google/nano-banana-3", "openai/gpt-image-2.6", "google/nano-banana-pro", "bytedance-seed/seedream-5.5"],
    video: ["seedance-2.6", "seedance-2.6-flash", "kling-4.5-preview", "happywan"]
  };
  const AIDES = {
    "google/nano-banana-3": "Le plus récent de Google. Accepte des images de départ.",
    "openai/gpt-image-2.6": "Photos, et textes exacts écrits dans l'image.",
    "google/nano-banana-pro": "Photos de produits et miniatures de vidéos.",
    "bytedance-seed/seedream-5.5": "Garder le même personnage d'une image à l'autre.",
    "seedance-2.6": "Le choix habituel de Sume, avec du son.",
    "seedance-2.6-flash": "La version Flash de Seedance 2.6, avec du son.",
    "kling-4.5-preview": "Dessins animés et plans longs, avec du son.",
    happywan: "Plans de 2 à 45 secondes, avec du son."
  };
  const ONGLETS = [["image", "Image"], ["video", "Vidéo"], ["gpu", "Machines"]];
  const ETATS_MACHINE = { requested: "Demandée", waiting_for_gpu: "Attend une carte", starting: "Démarre", ready: "Allumée", stopping: "S'arrête" };
  const QUALITES = { auto: "Automatique", low: "Simple", medium: "Moyenne", high: "Haute", xhigh: "Très haute", max: "Maximum" };

  const creer = (balise, classe = "", texte) => {
    const e = document.createElement(balise);
    if (classe) e.className = classe;
    if (texte !== undefined) e.textContent = texte;
    return e;
  };
  /* Un prix est arrondi au-dessus, un solde au-dessous : jamais de bonne surprise fausse. */
  const dollars = (n, arrondi = Math.ceil) => {
    if (n === null || n === undefined) return "prix inconnu";
    const d = n > 0 && n < 0.01 ? 4 : 2;
    const marge = arrondi === Math.ceil ? -1e-6 : 1e-6;
    return `${(arrondi(n * 10 ** d + marge) / 10 ** d).toFixed(d).replace(".", ",")} $`;
  };
  let s = null;

  async function appeler(chemin, corps, options) {
    const r = await fetch(`/api/sume${chemin}`, options ?? (corps
      ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corps) } : {})).catch(() => null);
    if (!r) throw new Error("Agora ne répond pas. Est-elle encore ouverte ?");
    const d = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(d?.erreur || "Une erreur est survenue."), { statut: r.status });
    return d;
  }

  function dire(texte = "", souci = false, recharger = false) {
    s.message.replaceChildren(document.createTextNode(texte), ...(recharger ? [document.createTextNode(" "), lien("Recharger chez Sume", RECHARGER, "lien-inline")] : []));
    s.message.classList.toggle("note-alerte", souci);
    s.message.hidden = !texte;
    if (souci) s.message.scrollIntoView({ block: "nearest" });
  }
  const direErreur = (e) => dire(e.message, true, e.statut === 402);

  function lien(texte, adresse, classe = "btn btn-quiet") {
    const a = creer("a", classe, texte);
    a.href = adresse;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }

  function bouton(texte, classe, action, attente = "Un instant…") {
    const b = creer("button", `btn ${classe}`, texte);
    b.type = "button";
    b.addEventListener("click", async () => {
      const moi = s;
      dire();
      b.disabled = true;
      b.textContent = attente;
      try {
        await action();
      } catch (e) {
        if (moi === s) direErreur(e);
      } finally {
        b.disabled = false;
        b.textContent = texte;
      }
    });
    return b;
  }

  function choix(libelle, options, valeur) {
    const l = creer("label");
    const sel = creer("select");
    for (const [v, t] of options) sel.append(new Option(t, v));
    if (valeur !== undefined && options.some(([v]) => String(v) === String(valeur))) sel.value = valeur;
    l.append(creer("span", "", libelle), sel);
    return [l, sel];
  }

  function caseA(libelle, cochee = false) {
    const l = creer("label", "cles-case");
    const i = creer("input");
    i.type = "checkbox";
    i.checked = cochee;
    l.append(i, creer("span", "", libelle));
    return [l, i];
  }

  /* ---------- Pas encore connecté ---------- */

  async function connecter() {
    const r = await fetch("/api/connexions/connecter", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "sume" }) });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(d?.erreur || "Sume ne répond pas.");
    if (d.adresse) {
      if (d.autreSite && !confirm(`Sume t'envoie sur un autre site : ${d.site}. Continuer ?`)) return undefined;
      try { sessionStorage.setItem("agora-connexion-page", "sume"); } catch { /* retour sur « Mes connexions » */ }
      location.href = d.adresse;
      return new Promise(() => {});
    }
    return demarrer();
  }

  function accueil(etat) {
    const p = creer("section", "v3-panneau sume-accueil");
    if (etat.ferme) {
      const a = creer("a", "btn btn-primary", "Ouvrir le coffre");
      a.href = "#/connexions";
      p.append(creer("h2", "", "Ton coffre est fermé"), creer("p", "", "Ouvre-le d'abord dans « Mes connexions »."), a);
      return p;
    }
    p.append(creer("h2", "", etat.aReconnecter ? "La connexion à Sume a expiré" : "Branche ton compte Sume"),
      creer("p", "", "Un seul compte pour créer des images, des vidéos, et louer une carte graphique à la seconde. Tu paies Sume directement, avec ton solde."));
    const zone = creer("div", "note-actions");
    zone.append(bouton(etat.aReconnecter ? "Reconnecter mon compte" : "Connecter mon compte", "btn-primary", connecter, "Ouverture…"));
    if (!etat.aReconnecter) zone.append(lien("Créer mon compte Sume", INSCRIPTION));
    p.append(zone);
    if (!etat.aReconnecter) p.append(creer("p", "note-note", "« Créer mon compte » est un lien affilié : l'auteur d'Agora peut toucher une commission."));
    return p;
  }

  /* ---------- Image et vidéo ---------- */

  function panneauCreation(type) {
    const m = s.memoire[type] ??= { demande: "", modele: null, reglages: {}, image: null };
    const p = creer("section", "v3-panneau");
    const f = creer("form", "v3-form sume-form");
    const ld = creer("label");
    const demande = creer("textarea");
    demande.rows = 4;
    demande.maxLength = 8000;
    demande.placeholder = type === "image" ? "Une tasse de thé fumante sur une table en bois, lumière du matin" : "La caméra avance doucement vers une tasse de thé fumante";
    demande.value = m.demande;
    ld.append(creer("span", "", "Ce que tu veux voir"), demande);
    const [lm, modele] = choix("Modèle", [["", "Chargement…"]]);
    modele.disabled = true;
    const aide = creer("p", "note-note sume-aide");
    const rangee = creer("div", "sume-rangee");
    const depart = creer("div", "sume-depart");
    const devis = creer("div", "sume-devis");
    devis.setAttribute("role", "status");
    const voir = bouton("Voir le prix", "btn-primary", demanderPrix, "Je demande le prix…");
    voir.type = "submit";
    voir.disabled = true;
    f.addEventListener("submit", (e) => e.preventDefault());
    f.append(ld, depart, lm, aide, rangee, voir, devis);
    p.append(f);
    let champs = {};
    let fiche = null;

    /* Un réglage changé : l'ancien prix ne vaut plus rien. */
    const perime = () => { devis.replaceChildren(); voir.hidden = false; };
    f.addEventListener("input", () => { m.demande = demande.value; perime(); });

    function dessinerDepart() {
      const choisir = creer("input");
      choisir.hidden = true;
      choisir.type = "file";
      choisir.accept = "image/png,image/jpeg,image/webp";
      choisir.addEventListener("change", async () => {
        const fichier = choisir.files[0];
        if (!fichier) return;
        dire();
        try {
          m.image = (await appeler("/image", null, { method: "POST", headers: { "content-type": fichier.type }, body: fichier })).url;
          perime();
          dessinerDepart();
        } catch (e) { direErreur(e); }
      });
      if (m.image) {
        const img = creer("img");
        img.src = m.image;
        img.alt = "Image de départ";
        depart.replaceChildren(img, bouton("Retirer l'image", "btn-quiet", () => { m.image = null; perime(); dessinerDepart(); }));
      } else depart.replaceChildren(choisir, bouton("Ajouter une image de départ", "btn-quiet", () => choisir.click()));
      const accepte = fiche?.image !== false;
      depart.hidden = !accepte && !m.image;
      if (m.image) depart.append(creer("p", accepte ? "note-note" : "sume-erreur", accepte ? "Elle part chez Sume quand tu demandes le prix." : "Ce modèle ne part pas d'une image. La tienne ne sera pas utilisée."));
    }

    function charger(id) {
      m.modele = id;
      champs = {};
      rangee.replaceChildren();
      fiche = s.modeles[type].find((x) => x.id === id);
      aide.textContent = AIDES[id] ?? "";
      /* Certains modèles ne partent jamais d'une image : elle attend, sans être envoyée. */
      dessinerDepart();
      const ajouter = (nom, libelle, options, defaut) => {
        if (!options.length) return;
        const [l, sel] = choix(libelle, options, m.reglages[nom] ?? defaut);
        sel.addEventListener("change", () => { m.reglages[nom] = sel.value; });
        champs[nom] = sel;
        rangee.append(l);
      };
      ajouter("format", "Format", fiche.formats.filter((v) => v !== "adaptive" || !fiche.formats.includes("auto")).map((v) => [v, { "16:9": "16:9 (large)", "9:16": "9:16 (téléphone)", "1:1": "1:1 (carré)", auto: "Automatique", adaptive: "Automatique" }[v] ?? v]), "16:9");
      ajouter("taille", "Taille", fiche.tailles.map((v) => [v, v]), type === "video" ? "720p" : fiche.taille ?? "1K");
      if (type === "video") ajouter("duree", "Durée", fiche.durees.map((v) => [v, `${v} secondes`]), 5);
      else ajouter("qualite", "Qualité", fiche.qualites.map((v) => [v, QUALITES[v] ?? v]), "medium");
      if (type === "video" && fiche.son) {
        const [l, son] = caseA("Avec du son", m.reglages.son !== false);
        son.addEventListener("change", () => { m.reglages.son = son.checked; });
        champs.son = son;
        rangee.append(l);
      }
      voir.disabled = false;
    }

    async function demanderPrix() {
      if (!demande.value.trim()) {
        demande.focus();
        throw new Error("Écris d'abord ce que tu veux voir.");
      }
      const d = {
        type, modele: m.modele, demande: demande.value, image: fiche.image ? m.image : null, premiereImage: fiche?.premiereImage === true,
        ...Object.fromEntries(Object.entries(champs).map(([nom, c]) => [nom, c.type === "checkbox" ? c.checked : c.value]))
      };
      const avant = JSON.stringify([m.demande, m.modele, m.image, m.reglages]);
      const r = await appeler("/prix", d);
      if (!f.isConnected || avant !== JSON.stringify([m.demande, m.modele, m.image, m.reglages])) return;
      const phrase = creer("p", "sume-prix");
      phrase.append(creer("strong", "", dollars(r.prix)), creer("span", "", r.possible ? "pris sur ton solde Sume" : "ton solde Sume ne suffit pas"));
      const zone = creer("div", "note-actions");
      if (r.possible) {
        zone.append(bouton(`Créer pour ${dollars(r.prix)}`, "btn-primary", async () => {
          try {
            await appeler("/creer", { devis: r.devis, confirmation: "oui" });
            dire("C'est parti. Le résultat arrive plus bas.");
          } finally {
            perime();
            voir.focus();
            rafraichir();
            solde();
          }
        }, "Je lance…"));
      } else zone.append(lien("Recharger chez Sume", RECHARGER, "btn btn-primary"));
      zone.append(bouton("Annuler", "btn-quiet", () => { perime(); voir.focus(); }));
      devis.replaceChildren(phrase, zone);
      voir.hidden = true;
      zone.querySelector("button, a").focus();
    }

    modele.addEventListener("change", () => { dire(); charger(modele.value); });
    (async () => {
      const moi = s;
      const liste = s.modeles[type] = (await appeler(`/modeles?type=${type}`)).modeles;
      if (moi !== s) return;
      if (!liste.length) throw new Error("Sume n'a donné aucun modèle.");
      const conseilles = CONSEILLES[type].map((id) => liste.find((x) => x.id === id || x.id.endsWith(`/${id}`))).filter(Boolean);
      const groupe = (nom, modeles) => {
        const g = creer("optgroup");
        g.label = nom;
        g.append(...modeles.map((x) => new Option(x.nom, x.id)));
        return g;
      };
      modele.replaceChildren(...[["Conseillés", conseilles], ["Tous les autres", liste.filter((x) => !conseilles.includes(x))]].filter(([, l]) => l.length).map(([n, l]) => groupe(n, l)));
      if (m.modele) modele.value = m.modele;
      if (modele.selectedIndex < 0) modele.selectedIndex = 0;
      modele.disabled = false;
      charger(modele.value);
    })().catch(direErreur);
    return p;
  }

  /* ---------- Résultats ---------- */

  function carteCreation(c) {
    const li = creer("li", "sume-creation");
    const titre = creer("p", "sume-demande", c.demande);
    const meta = creer("p", "note-note", `${c.type === "video" ? "Vidéo" : "Image"} · ${c.modele} · ${c.statut === "echec" && !c.paye ? "non lancée ou ratée" : c.statut === "incertain" ? `${dollars(c.prix)}, peut-être payés` : dollars(c.paye ?? c.prix)}`);
    const media = window.AgoraMedias?.bloc?.(c.medias);
    /* « Demander une modification » ouvre la discussion : pas ici. */
    media?.querySelectorAll("button").forEach((b) => { if (/modification/.test(b.textContent)) b.remove(); });
    if (c.statut === "cours" || c.statut === "envoi") {
      const attente = creer("div", `sume-attente sume-${c.type}`);
      attente.append(creer("span", "", "En cours. Tu peux quitter la page."));
      li.append(attente);
    } else if (media) li.append(media);
    li.append(titre, meta);
    if (c.erreur) li.append(creer("p", "sume-erreur", c.erreur));
    if (c.statut !== "cours" && c.statut !== "envoi") {
      const zone = creer("div", "note-actions");
      if (c.statut === "incertain") zone.append(lien("Regarder sur Sume", COMPTE));
      const image = c.medias.find((m) => m.image);
      if (image) {
        zone.append(bouton("En faire une vidéo", "btn-quiet", () => {
          (s.memoire.video ??= { demande: "", modele: null, reglages: {}, image: null }).image = image.url;
          montrer("video", true);
        }));
      }
      zone.append(bouton("Retirer de la liste", "btn-quiet", async () => {
        await appeler("/retirer", { id: c.id });
        rafraichir();
      }));
      li.append(zone);
    }
    return li;
  }

  async function rafraichir() {
    const moi = s;
    clearTimeout(moi.minuteur);
    try {
      const d = await appeler("/creations");
      if (moi !== s || !moi.page.isConnected) return;
      const vue = JSON.stringify(d.creations);
      if (vue !== moi.vue) {
        const arrivees = (moi.creations ?? []).some((c) => c.statut === "cours" && d.creations.some((n) => n.id === c.id && n.statut !== "cours"));
        const finies = (moi.creations ?? []).filter((c) => c.statut === "cours" && d.creations.some((n) => n.id === c.id && n.statut === "fini")).length;
        moi.vue = vue;
        moi.creations = d.creations;
        /* Une carte qui n'a pas bougé reste en place : la vidéo continue. */
        const anciennes = new Map([...moi.liste.children].map((li) => [li.dataset.vue, li]));
        moi.liste.replaceChildren(...d.creations.map((c) => {
          const cle = JSON.stringify(c);
          const li = anciennes.get(cle) ?? carteCreation(c);
          li.dataset.vue = cle;
          return li;
        }));
        if (finies) {
          dire(finies > 1 ? "Tes créations sont arrivées." : "Ta création est arrivée.");
        }
        if (arrivees) solde();
      }
      moi.vide.hidden = d.creations.length > 0;
      moi.souciCreations.textContent = d.souci ?? "";
      if (d.creations.some((c) => ["cours", "envoi"].includes(c.statut))) moi.minuteur = setTimeout(rafraichir, document.hidden ? 20_000 : 5000);
    } catch (e) {
      if (moi !== s) return;
      moi.souciCreations.textContent = e.message;
      moi.minuteur = setTimeout(rafraichir, 20_000);
    }
  }

  /* ---------- Machines ---------- */

  function panneauGpu() {
    const p = creer("section", "v3-panneau");
    let vueOffre = null;
    const allumees = creer("div", "sume-machines");
    const f = creer("form", "v3-form sume-form");
    f.addEventListener("submit", (e) => e.preventDefault());
    p.append(allumees, creer("h2", "", "Louer une machine"),
      creer("p", "", "Un ordinateur avec une grosse carte graphique, dans ton navigateur : Blender déjà installé, ou une machine vide pour ton code. Tu paies à la seconde."), f);

    function dessinerMachines(d) {
      allumees.replaceChildren();
      if (d.souci) {
        const a = creer("p", "note-alerte", `${d.souci} `);
        a.append(lien("Ouvrir Sume", MACHINES, "lien-inline"));
        allumees.append(a);
      }
      if (!d.machines.length) return;
      allumees.append(creer("h2", "", "Machines allumées"));
      for (const m of d.machines) {
        const ligne = creer("div", "v3-ligne");
        const t = creer("div");
        t.append(creer("strong", "", m.carte || m.nom || m.id), creer("small", "", `${ETATS_MACHINE[m.etat] ?? m.etat} · ${dollars(m.prixHeure)} l'heure`));
        const zone = creer("div", "cx-actions");
        zone.append(bouton("Ouvrir", "btn-primary", async () => {
          /* L'onglet s'ouvre au clic, sinon le navigateur le bloque. */
          const onglet = window.open("", "_blank");
          try {
            const { adresse } = await appeler("/ouvrir", { id: m.id });
            if (onglet) {
              onglet.opener = null;
              onglet.location.replace(adresse);
            } else location.href = adresse;
          } catch (e) {
            onglet?.close();
            throw e;
          }
        }), bouton("Arrêter", "btn-danger", async () => {
          if (!confirm("Arrêter cette machine ? Garde tes fichiers dans /workspace : le reste est effacé.")) return;
          await appeler("/arreter", { id: m.id, confirmation: "oui" });
          dire("Arrêt demandé. Tu ne paies que le temps utilisé.");
          await charger();
          solde();
        }, "J'arrête…"));
        ligne.append(t, zone);
        allumees.append(ligne);
      }
    }

    function dessinerForme(types) {
      if (!types.length) return f.replaceChildren(creer("p", "", "Sume ne propose aucune machine pour l'instant."));
      const [lt, type] = choix("Machine", types.map((t) => [t.id, { blender: "Blender (3D, avec écran)", compute: "Calcul (code et modèles)", desktop: "Bureau Linux (avec écran)", artcraft: "Artcraft (avec écran)" }[t.id] ?? t.nom]));
      const [lc, carte] = choix("Carte graphique", []);
      const [lh, heures] = choix("Durée maximale", [1, 2, 4, 8, 12, 24].map((h) => [h, `${h} h`]), 1);
      const [lp, pause] = choix("Arrêt si personne ne s'en sert", [5, 10, 15, 30, 60].map((v) => [v, `après ${v} minutes`]), 10);
      const rangee = creer("div", "sume-rangee sume-rangee-large");
      rangee.append(lt, lc, lh, lp);
      const prix = creer("p", "sume-prix");
      const [lr, regles] = caseA("J'ai lu et j'accepte les règles de Sume pour les machines.");
      const louer = bouton("Louer", "btn-primary", async () => {
        const c = courante();
        if (!regles.checked) {
          regles.focus();
          throw new Error("Lis et accepte d'abord les règles de Sume.");
        }
        if (!confirm(`Louer ${c.nom} à ${dollars(c.prixHeure)} l'heure, ${heures.value} h au maximum (${dollars(c.prixHeure * heures.value)}) ?`)) return;
        try {
          await appeler("/louer", { type: type.value, carte: c.id, heures: Number(heures.value), pause: Number(pause.value), prixVu: c.prixHeure, conditions: true, confirmation: "oui" });
          dire("Ta machine démarre.");
        } finally {
          await charger();
          solde();
        }
      }, "Je loue…");
      const courante = () => types.find((t) => t.id === type.value).cartes.find((c) => c.id === carte.value);
      const maj = () => {
        const c = courante();
        prix.replaceChildren(creer("strong", "", `${dollars(c.prixHeure)} l'heure`), creer("span", "", `${dollars(c.prixHeure * heures.value)} au maximum pour ${heures.value} h`));
      };
      const cartes = () => {
        const liste = types.find((t) => t.id === type.value).cartes;
        carte.replaceChildren(...liste.map((c) => new Option(`${c.nom}, ${c.memoire} Go · ${dollars(c.prixHeure)}/h${c.demandee ? " · très demandée" : ""}`, c.id)));
        maj();
      };
      type.addEventListener("change", cartes);
      carte.addEventListener("change", maj);
      heures.addEventListener("change", maj);
      cartes();
      f.replaceChildren(rangee, prix, lr, lien("Lire les règles chez Sume", REGLES, "lien-inline"), louer);
      return undefined;
    }

    async function charger() {
      const d = await appeler("/gpu");
      if (!p.isConnected) return;
      dessinerMachines(d);
      /* Prix ou cartes changés : le formulaire suit, avec les mêmes choix. */
      const offre = JSON.stringify(d.types, (cle, v) => (cle === "demandee" ? undefined : v));
      if (offre !== vueOffre) {
        const avant = [...f.querySelectorAll("select")].map((x) => x.value);
        dessinerForme(d.types);
        vueOffre = offre;
        [...f.querySelectorAll("select")].forEach((x, i) => {
          if (![...x.options].some((o) => o.value === avant[i])) return;
          x.value = avant[i];
          x.dispatchEvent(new Event("change"));
        });
      }
      clearTimeout(s.minuteurGpu);
      if (d.machines.length || d.souci) s.minuteurGpu = setTimeout(() => { if (p.isConnected) charger().catch(direErreur); }, 15_000);
    }
    f.append(creer("p", "", "Chargement…"));
    queueMicrotask(() => charger().catch((e) => {
      f.replaceChildren(bouton("Réessayer", "btn-quiet", charger));
      direErreur(e);
    }));
    return p;
  }

  /* ---------- Page ---------- */

  function montrer(onglet, focus = false) {
    s.onglet = onglet;
    dire();
    for (const b of s.onglets.children) {
      const ici = b.dataset.onglet === onglet;
      b.setAttribute("aria-selected", String(ici));
      b.tabIndex = ici ? 0 : -1;
      if (ici && focus) b.focus();
    }
    s.corps.setAttribute("aria-labelledby", `sume-o-${onglet}`);
    s.corps.replaceChildren(onglet === "gpu" ? panneauGpu() : panneauCreation(onglet));
    s.resultats.hidden = onglet === "gpu";
    if (focus) s.onglets.scrollIntoView({ block: "nearest" });
  }

  async function solde() {
    const moi = s;
    const e = await appeler("").catch(() => null);
    if (moi === s && e?.solde !== null && e?.solde !== undefined) moi.solde.textContent = `Solde Sume : ${dollars(e.solde, Math.floor)}`;
  }

  async function demarrer() {
    const moi = s;
    const etat = await appeler("");
    if (moi !== s) return;
    if (!etat.relie) return s.zone.replaceChildren(accueil(etat));
    s.solde.textContent = etat.solde === null ? "" : `Solde Sume : ${dollars(etat.solde, Math.floor)}`;
    s.onglets = creer("div", "sume-onglets");
    s.onglets.setAttribute("role", "tablist");
    s.onglets.setAttribute("aria-label", "Que veux-tu faire ?");
    for (const [id, nom] of ONGLETS) {
      const b = creer("button", "", nom);
      b.type = "button";
      b.id = `sume-o-${id}`;
      b.dataset.onglet = id;
      b.setAttribute("role", "tab");
      b.setAttribute("aria-controls", "sume-corps");
      b.addEventListener("click", () => montrer(id));
      s.onglets.append(b);
    }
    s.onglets.addEventListener("keydown", (e) => {
      const pas = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!pas) return;
      e.preventDefault();
      const i = ONGLETS.findIndex(([id]) => id === s.onglet);
      montrer(ONGLETS[(i + pas + ONGLETS.length) % ONGLETS.length][0], true);
    });
    s.corps = creer("div");
    s.corps.id = "sume-corps";
    s.corps.setAttribute("role", "tabpanel");
    s.resultats = creer("section", "sume-resultats");
    s.liste = creer("ul", "sume-liste");
    s.vide = creer("p", "note-note", "Tes images et tes vidéos arriveront ici.");
    s.souciCreations = creer("p", "sume-erreur");
    s.resultats.append(creer("h2", "", "Mes créations"), s.souciCreations, s.vide, s.liste);
    s.zone.replaceChildren(s.onglets, s.corps, s.resultats);
    montrer("image");
    return rafraichir();
  }

  window.AgoraPages = window.AgoraPages || {};
  window.AgoraPages.sume = (zone) => {
    clearTimeout(s?.minuteur);
    clearTimeout(s?.minuteurGpu);
    const page = creer("div", "v3-page sume-page");
    const titre = creer("h1", "v3-titre", "Studio Sume");
    titre.tabIndex = -1;
    const solde = creer("p", "sume-solde");
    const tete = creer("div", "sume-tete");
    tete.append(titre, solde);
    const message = creer("p", "cx-message");
    message.setAttribute("role", "status");
    message.hidden = true;
    const corps = creer("div");
    corps.append(creer("p", "", "Chargement…"));
    page.append(tete, creer("p", "v3-sous", "Images, vidéos et cartes graphiques. Tu vois toujours le prix avant de payer."), message, corps);
    zone.replaceChildren(page);
    /* Ce qui est écrit reste si on change de page, jusqu'à la fermeture. */
    s = { page, zone: corps, solde, message, modeles: s?.modeles ?? {}, memoire: s?.memoire ?? {} };
    let retour = null;
    try {
      retour = JSON.parse(sessionStorage.getItem("agora-connexion") ?? "null");
      sessionStorage.removeItem("agora-connexion");
    } catch { /* rien à dire */ }
    const moi = s;
    demarrer().then(() => { if (retour && moi === s) dire(retour.texte, retour.souci); }, (e) => {
      if (moi !== s) return;
      corps.replaceChildren(bouton("Réessayer", "btn-quiet", demarrer));
      direErreur(e);
    });
    return titre;
  };
})();
