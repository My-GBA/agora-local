/* Fichiers joints par la personne : trombone, glisser-déposer ou coller une image.
   Chaque fichier part tout de suite sur le serveur (POST /api/pieces) ; le message
   cite ensuite les noms rangés. Claude et Codex lisent les fichiers sur le disque. */
(() => {
  const MAX = 8;
  const TAILLE_MAX = 30 * 1024 * 1024;

  function typeCourt(nom, type) {
    const ext = String(nom || "").split(".").pop().toUpperCase().slice(0, 4);
    if (String(type || "").startsWith("image/")) return "IMG";
    return ext || "FICH";
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { typeCourt, MAX, TAILLE_MAX };
  }
  if (typeof document === "undefined") return;

  const $ = (id) => document.getElementById(id);
  const liste = $("pieces-liste");
  const entree = $("pieces-fichier");
  const bouton = $("joindre");
  const formulaire = $("composer");
  const champ = $("ask");
  if (!liste || !entree || !bouton || !formulaire) return;

  let pieces = [];
  let numero = 0;
  const dire = (texte) => window.AgoraUI?.toast?.(texte);

  function rendre() {
    liste.replaceChildren();
    liste.hidden = pieces.length === 0;
    for (const piece of pieces) {
      const li = document.createElement("li");
      li.className = `piece${piece.statut === "erreur" ? " erreur" : ""}`;
      if (piece.apercu) {
        const img = document.createElement("img");
        img.src = piece.apercu;
        img.alt = "";
        li.append(img);
      } else {
        const t = document.createElement("span");
        t.className = "piece-type";
        t.setAttribute("aria-hidden", "true");
        t.textContent = typeCourt(piece.nom, piece.type);
        li.append(t);
      }
      const nom = document.createElement("span");
      nom.className = "piece-nom";
      nom.textContent = piece.nom;
      nom.title = piece.nom;
      li.append(nom);
      if (piece.statut !== "ok") {
        const etat = document.createElement("span");
        etat.className = "piece-etat";
        etat.textContent = piece.statut === "envoi" ? "envoi…" : piece.erreur;
        li.append(etat);
      }
      const retirer = document.createElement("button");
      retirer.type = "button";
      retirer.textContent = "×";
      retirer.setAttribute("aria-label", `Retirer ${piece.nom}`);
      retirer.addEventListener("click", () => {
        retirerPiece(piece.id);
        champ?.focus();
      });
      li.append(retirer);
      liste.append(li);
    }
  }

  function retirerPiece(id) {
    const piece = pieces.find((p) => p.id === id);
    if (piece?.apercu) URL.revokeObjectURL(piece.apercu);
    pieces = pieces.filter((p) => p.id !== id);
    rendre();
  }

  async function envoyer(fichier) {
    if (pieces.length >= MAX) {
      dire("Huit fichiers au maximum par message.");
      return;
    }
    const piece = {
      id: ++numero,
      nom: fichier.name || "image-collee.png",
      type: fichier.type || "",
      statut: "envoi",
      apercu: fichier.type?.startsWith("image/") ? URL.createObjectURL(fichier) : null
    };
    pieces.push(piece);
    if (fichier.size > TAILLE_MAX) {
      piece.statut = "erreur";
      piece.erreur = "plus de 30 Mo";
      rendre();
      return;
    }
    rendre();
    try {
      const reponse = await fetch("/api/pieces", {
        method: "POST",
        headers: { "content-type": fichier.type || "application/octet-stream", "x-nom": encodeURIComponent(piece.nom) },
        body: fichier
      });
      const donnees = await reponse.json().catch(() => null);
      if (!reponse.ok || !donnees?.fichier) throw new Error(donnees?.erreur || "envoi raté");
      if (!pieces.includes(piece)) return; /* retiré pendant l'envoi */
      piece.statut = "ok";
      piece.fichier = donnees.fichier;
    } catch (erreur) {
      piece.statut = "erreur";
      piece.erreur = erreur.message || "envoi raté";
      dire(`${piece.nom} : ${piece.erreur}`);
    }
    rendre();
  }

  function ajouter(fichiers) {
    const tous = [...(fichiers || [])];
    if (!tous.length) return;
    for (const fichier of tous) envoyer(fichier);
    if (tous.some((f) => /\.(docx|xlsx|pptx|mp3|m4a|wav|mp4|mov)$/i.test(f.name))) {
      dire("Joins plutôt une image, un PDF ou un texte : les IA lisent mal les autres fichiers.");
      return;
    }
    const choisis = [...document.querySelectorAll('#choix-ia input[name="ia"]:checked')].map((e) => e.value);
    if (choisis.length && !choisis.some((id) => id === "claude" || id === "codex")) {
      dire("Pour lire un fichier, choisis plutôt Claude ou Codex.");
    }
  }

  bouton.addEventListener("click", () => entree.click());
  entree.addEventListener("change", () => {
    ajouter(entree.files);
    entree.value = "";
  });

  /* Glisser un fichier n'importe où sur la discussion. */
  const zone = $("vue-accueil") || formulaire;
  let profondeur = 0;
  const contientFichiers = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  zone.addEventListener("dragenter", (e) => {
    if (!contientFichiers(e)) return;
    e.preventDefault();
    profondeur += 1;
    formulaire.classList.add("depot");
  });
  zone.addEventListener("dragover", (e) => { if (contientFichiers(e)) e.preventDefault(); });
  zone.addEventListener("dragleave", () => {
    profondeur = Math.max(0, profondeur - 1);
    if (!profondeur) formulaire.classList.remove("depot");
  });
  zone.addEventListener("drop", (e) => {
    if (!contientFichiers(e)) return;
    e.preventDefault();
    profondeur = 0;
    formulaire.classList.remove("depot");
    ajouter(e.dataTransfer.files);
  });

  /* Coller une capture d'écran dans le champ. */
  champ?.addEventListener("paste", (e) => {
    const fichiers = [...(e.clipboardData?.files || [])];
    if (!fichiers.length) return;
    e.preventDefault();
    ajouter(fichiers);
  });

  /* Les petites vignettes sous un message de la personne. */
  function bloc(liste) {
    if (!Array.isArray(liste) || !liste.length) return null;
    const conteneur = document.createElement("div");
    conteneur.className = "msg-pieces";
    for (const piece of liste) {
      if (typeof piece?.url !== "string" || !piece.url.startsWith("/api/pieces/")) continue;
      const lien = document.createElement("a");
      lien.href = piece.url;
      lien.target = "_blank";
      lien.rel = "noopener";
      lien.setAttribute("aria-label", `Ouvrir ${piece.nom || "le fichier"}`);
      if (String(piece.type || "").startsWith("image/")) {
        const img = document.createElement("img");
        img.src = piece.url;
        img.alt = "";
        img.loading = "lazy";
        lien.append(img);
      } else {
        const t = document.createElement("span");
        t.className = "piece-type";
        t.setAttribute("aria-hidden", "true");
        t.textContent = typeCourt(piece.nom, piece.type);
        lien.append(t);
      }
      const nom = document.createElement("span");
      nom.textContent = piece.nom || "fichier";
      lien.append(nom);
      conteneur.append(lien);
    }
    return conteneur.children.length ? conteneur : null;
  }

  window.AgoraPieces = {
    enCours: () => pieces.some((p) => p.statut === "envoi"),
    /* Pièces prêtes, pour le message : noms rangés et version affichable. */
    pretes: () => pieces.filter((p) => p.statut === "ok").map((p) => ({ fichier: p.fichier, nom: p.nom, type: p.type, url: `/api/pieces/${p.fichier}` })),
    vider: () => {
      for (const p of pieces) if (p.apercu) URL.revokeObjectURL(p.apercu);
      pieces = [];
      rendre();
    },
    /* Message refusé avant d'être lu : ses fichiers, déjà envoyés, reviennent. */
    remettre: (rendues) => {
      if (pieces.length) return;
      pieces = rendues.map((p) => ({ id: ++numero, nom: p.nom, type: p.type, fichier: p.fichier, statut: "ok", apercu: p.type?.startsWith("image/") ? p.url : null }));
      rendre();
    },
    bloc
  };
})();
