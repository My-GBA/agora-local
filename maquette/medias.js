/* Photos et vidéos dans la conversation d'Agora.
   Sous chaque média : « Télécharger », « Ouvrir en grand » et
   « Demander une modification ».

   Les fichiers viennent de /api/media/… : cette adresse exige la session Agora.
   Rien n'est public et aucun lien ne peut être deviné (le nom porte une empreinte). */
(() => {
  const PREFIXE = "/api/media/";

  function formaterTaille(octets) {
    const nombre = Number(octets);
    if (!Number.isFinite(nombre) || nombre < 0) return "-";
    if (nombre < 1024) return `${Math.round(nombre)} octets`;
    if (nombre < 1024 * 1024) return `${(nombre / 1024).toFixed(1).replace(".", ",")} Ko`;
    return `${(nombre / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo`;
  }

  function adresse(media) {
    return typeof media?.url === "string" && media.url.startsWith(PREFIXE) ? media.url : null;
  }

  /* Un lecteur pour la vidéo, un aperçu pour l'image, un lecteur audio sinon. */
  function visuel(media, { grand = false } = {}) {
    const source = adresse(media);
    if (!source || media.document) return null;
    if (media.video) {
      const video = document.createElement("video");
      video.src = source;
      video.controls = true;
      video.preload = "metadata";
      video.playsInline = true;
      video.className = "msg-media-visuel";
      video.setAttribute("aria-label", `Vidéo : ${media.nom || "média"}`);
      if (!grand) video.setAttribute("width", "640");
      return video;
    }
    if (media.audio) {
      const audio = document.createElement("audio");
      audio.src = source;
      audio.controls = true;
      audio.preload = "metadata";
      audio.className = "msg-media-visuel";
      audio.setAttribute("aria-label", `Audio : ${media.nom || "média"}`);
      return audio;
    }
    const image = document.createElement("img");
    image.src = source;
    image.loading = "lazy";
    image.decoding = "async";
    image.alt = `Aperçu : ${media.nom || "image"}`;
    image.className = "msg-media-visuel";
    return image;
  }

  /* ---------- La fenêtre « Ouvrir en grand » ---------- */
  let fenetre = null;

  function creerFenetre() {
    if (fenetre || typeof document === "undefined") return fenetre;
    fenetre = document.createElement("dialog");
    fenetre.className = "media-grand";
    fenetre.id = "media-grand";
    fenetre.setAttribute("aria-label", "Média en grand");
    const corps = document.createElement("div");
    corps.className = "media-grand-corps";
    const fermer = document.createElement("button");
    fermer.type = "button";
    fermer.className = "btn btn-quiet";
    fermer.textContent = "Fermer";
    fermer.addEventListener("click", () => fermerFenetre());
    fenetre.append(corps, fermer);
    fenetre.addEventListener("click", (evenement) => {
      /* Clic sur le fond sombre : on ferme. */
      if (evenement.target === fenetre) fermerFenetre();
    });
    fenetre.addEventListener("close", () => corps.replaceChildren());
    document.body.append(fenetre);
    return fenetre;
  }

  function ouvrirEnGrand(media) {
    const boite = creerFenetre();
    if (!boite) return;
    const corps = boite.querySelector(".media-grand-corps");
    corps.replaceChildren();
    const visuelGrand = visuel(media, { grand: true });
    if (visuelGrand) corps.append(visuelGrand);
    const lien = document.createElement("a");
    lien.className = "media-grand-lien";
    lien.href = `${adresse(media)}?telecharger=1`;
    lien.setAttribute("download", media.nom || "");
    lien.textContent = `Télécharger ${media.nom || "le fichier"}`;
    corps.append(lien);
    if (typeof boite.showModal === "function") boite.showModal();
    else boite.setAttribute("open", "");
    boite.querySelector("button")?.focus();
  }

  function fermerFenetre() {
    if (!fenetre) return;
    const video = fenetre.querySelector("video");
    if (video) video.pause();
    if (typeof fenetre.close === "function") fenetre.close();
    else fenetre.removeAttribute("open");
  }

  /* ---------- Le média joint au prochain message ---------- */
  let joint = null;
  let champJoint = null;
  let boutonRetirer = null;
  let texteJoint = null;
  let placeholderAvant = null;

  function creerChampJoint() {
    if (champJoint || typeof document === "undefined") return champJoint;
    const composer = document.getElementById("composer");
    if (!composer) return null;
    champJoint = document.createElement("p");
    champJoint.className = "media-joint";
    champJoint.id = "media-joint";
    champJoint.hidden = true;
    champJoint.setAttribute("role", "status");
    texteJoint = document.createElement("span");
    texteJoint.className = "media-joint-texte";
    boutonRetirer = document.createElement("button");
    boutonRetirer.type = "button";
    boutonRetirer.className = "lien-inline";
    boutonRetirer.textContent = "Retirer";
    boutonRetirer.addEventListener("click", () => viderJoint());
    champJoint.append(texteJoint, boutonRetirer);
    composer.prepend(champJoint);
    return champJoint;
  }

  function joindre(media) {
    const source = adresse(media);
    if (!source) return;
    joint = { url: source, nom: media.nom || "média", type: media.type || "" };
    const champ = creerChampJoint();
    if (!champ) return;
    champ.hidden = false;
    texteJoint.textContent = `Média joint : ${joint.nom}`;
    const saisie = document.getElementById("ask");
    if (saisie) {
      if (placeholderAvant === null) placeholderAvant = saisie.placeholder;
      saisie.placeholder = "Décris la modification à faire sur ce média…";
      saisie.focus({ preventScroll: true });
    }
    document.getElementById("composer")?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  function viderJoint() {
    joint = null;
    if (champJoint) champJoint.hidden = true;
    if (texteJoint) texteJoint.textContent = "";
    const saisie = typeof document === "undefined" ? null : document.getElementById("ask");
    if (saisie && placeholderAvant !== null) {
      saisie.placeholder = placeholderAvant;
      placeholderAvant = null;
    }
  }

  function jointCourant() {
    return joint;
  }

  /* ---------- Le bloc affiché sous une bulle ---------- */
  function bloc(medias) {
    if (typeof document === "undefined" || !Array.isArray(medias) || !medias.length) return null;
    const conteneur = document.createElement("div");
    conteneur.className = "msg-medias";
    for (const media of medias) {
      if (!adresse(media)) continue;
      const figure = document.createElement("figure");
      figure.className = "msg-media";

      const visuelMedia = visuel(media);
      if (visuelMedia) figure.append(visuelMedia);

      const legende = document.createElement("figcaption");
      legende.className = "msg-media-legende";
      legende.textContent = `${media.nom || "média"} · ${formaterTaille(media.taille)}`;
      figure.append(legende);

      const actions = document.createElement("div");
      actions.className = "msg-media-actions";

      const telecharger = document.createElement("a");
      telecharger.className = "btn btn-quiet";
      telecharger.href = `${adresse(media)}?telecharger=1`;
      telecharger.setAttribute("download", media.nom || "");
      telecharger.textContent = "Télécharger";

      const grand = document.createElement("button");
      grand.type = "button";
      grand.className = "btn btn-quiet";
      grand.textContent = "Ouvrir en grand";
      grand.addEventListener("click", () => ouvrirEnGrand(media));

      const modifier = document.createElement("button");
      modifier.type = "button";
      modifier.className = "btn btn-quiet";
      modifier.textContent = "Demander une modification";
      modifier.addEventListener("click", () => joindre(media));

      if (media.document) actions.append(telecharger);
      else actions.append(telecharger, grand, modifier);
      figure.append(actions);
      conteneur.append(figure);
    }
    return conteneur.childElementCount ? conteneur : null;
  }

  /* Rappel du média joint dans la bulle de la personne. */
  function blocJoint(media) {
    if (typeof document === "undefined" || !media || !adresse(media)) return null;
    const ligne = document.createElement("p");
    ligne.className = "msg-joint";
    const lien = document.createElement("a");
    lien.href = adresse(media);
    lien.target = "_blank";
    lien.rel = "noopener";
    lien.textContent = `Média joint : ${media.nom || "média"}`;
    ligne.append(lien);
    return ligne;
  }

  const api = { bloc, blocJoint, joindre, viderJoint, jointCourant, formaterTaille, adresse };
  if (typeof window !== "undefined") window.AgoraMedias = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
