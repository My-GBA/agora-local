/* Navigation par adresse : #/accueil, #/cles, #/memoire,
   #/reglages. Une adresse vide ou inconnue renvoie à l'accueil.
   Le routeur met à jour aria-current, le titre de l'onglet et le focus. */
(() => {
  const PAGES = {
    accueil: { titre: "Discussion" },
    business: { titre: "Mes business" },
    cles: { titre: "Mes clés" },
    connexions: { titre: "Mes connexions" },
    tableau: { titre: "Tableau de bord" },
    memoire: { titre: "Historique" },
    contenu: { titre: "Contenu" },
    skills: { titre: "Mes skills" },
    studio: { titre: "Studio RunPod" },
    sume: { titre: "Studio Sume" },
    colab: { titre: "Google Colab" },
    reglages: { titre: "Réglages" }
  };
  const NOMS = Object.keys(PAGES);

  /* Lit l'adresse et rend la page connue, sinon l'accueil. */
  function pageDepuisAdresse(adresse) {
    const brut = typeof adresse === "string" ? adresse : "";
    const sansDiem = brut.startsWith("#") ? brut.slice(1) : brut;
    const sansBarre = sansDiem.startsWith("/") ? sansDiem.slice(1) : sansDiem;
    const segment = sansBarre.split(/[/?#]/)[0].toLowerCase();
    return NOMS.includes(segment) ? segment : "accueil";
  }

  function adresseDepuisPage(page) {
    return `#/${NOMS.includes(page) ? page : "accueil"}`;
  }

  function titreDepuisPage(page) {
    return `${PAGES[NOMS.includes(page) ? page : "accueil"].titre} · Agora`;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { PAGES, adresseDepuisPage, pageDepuisAdresse, titreDepuisPage };
  }
  if (typeof document === "undefined") return;

  const $ = (id) => document.getElementById(id);
  let pageCourante = null;

  function afficher(adresse = location.hash, { focus = true } = {}) {
    const page = pageDepuisAdresse(adresse);
    const propre = adresseDepuisPage(page);
    if (typeof adresse !== "string" || adresse !== propre) {
      try {
        history.replaceState(null, "", propre);
      } catch {
        location.hash = propre;
      }
    }

    /* Discussion (le chat) est dans la page ; les autres sont dessinées. */
    const accueil = page === "accueil";
    $("vue-accueil").hidden = !accueil;
    const zone = $("vue-page");
    zone.hidden = accueil;
    document.body.classList.toggle("en-discussion", accueil);
    let titre = accueil ? $("titre-discussion") : null;
    if (!accueil) {
      const afficherPage = window.AgoraPages?.[page];
      if (typeof afficherPage === "function") {
        titre = afficherPage(zone) || titre;
      } else {
        /* Une page absente ne doit jamais laisser un écran vide. */
        return afficher(adresseDepuisPage("accueil"), { focus });
      }
    }

    for (const lien of document.querySelectorAll(".nav a[data-page]")) {
      if (lien.dataset.page === page) lien.setAttribute("aria-current", "page");
      else lien.removeAttribute("aria-current");
    }

    /* Une page rangée dans « Plus » : on ouvre « Plus » pour montrer où on est. */
    const plus = $("nav-plus");
    const ici = plus?.querySelector('[aria-current="page"]');
    if (ici) {
      plus.open = true;
      ici.scrollIntoView({ block: "nearest" });
    }

    document.title = titreDepuisPage(page);
    pageCourante = page;
    document.dispatchEvent(new CustomEvent("agora:page", { detail: { page } }));
    if (focus) {
      window.scrollTo({ top: 0, behavior: "auto" });
      if (titre && typeof titre.focus === "function") titre.focus({ preventScroll: true });
    }
    return page;
  }

  /* Montre une page sans voler le focus (la boîte remplit le champ d'écriture, par exemple). */
  function montrer(page) {
    const cible = adresseDepuisPage(page);
    try {
      history.replaceState(null, "", cible);
    } catch {
      /* l'adresse reste l'ancienne : sans gravité */
    }
    return afficher(cible, { focus: false });
  }

  function aller(page) {
    const cible = adresseDepuisPage(page);
    if (location.hash === cible) afficher(cible);
    else location.hash = cible;
  }

  window.AgoraRoute = {
    PAGES,
    adresseDepuisPage,
    aller,
    afficher,
    montrer,
    page: () => pageCourante,
    pageDepuisAdresse,
    titreDepuisPage
  };
  document.querySelector('.saut[href="#principal"]')?.addEventListener("click", (event) => {
    event.preventDefault();
    $("principal").focus();
  });
  window.addEventListener("hashchange", () => afficher(location.hash));
  if (location.hash) afficher(location.hash);
  else montrer("accueil");
})();
