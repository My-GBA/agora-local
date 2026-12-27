(() => {
  "use strict";

  const URLS = new WeakMap();
  const STYLE_ID = "agora-rendu-style";
  const EXTENSIONS = {
    python: "py", javascript: "js", js: "js", typescript: "ts", ts: "ts",
    html: "html", css: "css", svg: "svg", json: "json", bash: "sh", sh: "sh",
    shell: "sh", zsh: "sh", sql: "sql", markdown: "md", md: "md",
    yaml: "yml", yml: "yml", xml: "xml"
  };

  const STYLE = `
.code-bloc {
  max-width: 100%; margin: 12px 0; overflow: hidden; white-space: normal;
  color: var(--text); background: var(--creux);
  border: 1px solid var(--rule); border-radius: 14px;
}
.code-tete {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 6px; padding: 6px 10px; background: var(--creux);
}
.code-langue {
  margin-right: auto; color: var(--faint); font-size: 12px;
  letter-spacing: .08em; text-transform: uppercase;
}
.code-tete .btn { min-height: 44px; }
.code-bloc pre {
  box-sizing: border-box; max-width: 100%; margin: 0; padding: 14px;
  overflow-x: auto; color: var(--text); white-space: pre; tab-size: 2;
  font: 13.5px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.code-apercu {
  box-sizing: border-box; max-width: 100%; padding: 12px; background: #ffffff0a;
}
.code-apercu img {
  display: block; max-width: 100%; height: auto; margin: 0 auto;
  background-color: #fff;
  background-image: linear-gradient(45deg, rgba(0,0,0,.06) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(0,0,0,.06) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(0,0,0,.06) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(0,0,0,.06) 75%);
  background-size: 20px 20px;
  background-position: 0 0, 0 10px, 10px -10px, -10px 0;
}
.code-programme {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 8px 12px; margin-bottom: 12px; font-size: 14px; line-height: 1.45;
}
.code-programme span { flex: 1 1 240px; }
.code-apercu iframe {
  display: block; max-width: 100%; background: #fff;
  border: 0; border-radius: 10px;
}
.code-bloc details summary {
  box-sizing: border-box; display: flex; align-items: center; min-height: 44px;
  padding: 8px 12px; color: var(--faint); cursor: pointer;
}
.code-bloc details pre { border-top: 1px solid var(--rule); }
.code-erreur-png { display: block; padding: 0 12px 12px; color: var(--accent); }
.code-bloc button:focus-visible, .code-bloc pre:focus-visible,
.code-bloc summary:focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .code-bloc, .code-bloc * { animation: none !important; transition: none !important; }
}
`;

  function installerStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = STYLE;
    document.head.appendChild(style);
  }

  function languePropre(langue) {
    return String(langue || "")
      .toLowerCase()
      .replace(/[^a-z0-9+#.-]/g, "")
      .slice(0, 20);
  }

  function nomFichier(extension) {
    const date = new Date();
    const p = (nombre) => String(nombre).padStart(2, "0");
    const jour = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}`;
    const heure = `${p(date.getHours())}${p(date.getMinutes())}`;
    return `agora-${jour}-${heure}.${extension}`;
  }

  function creerUrl(bulle, blob) {
    let urls = URLS.get(bulle);
    if (!urls) {
      urls = new Set();
      URLS.set(bulle, urls);
    }
    const url = URL.createObjectURL(blob);
    urls.add(url);
    return url;
  }

  function libererUrl(bulle, url) {
    URL.revokeObjectURL(url);
    const urls = URLS.get(bulle);
    if (!urls) return;
    urls.delete(url);
    if (urls.size === 0) URLS.delete(bulle);
  }

  function libererUrls(bulle) {
    const urls = URLS.get(bulle);
    if (!urls) return;
    urls.forEach((url) => URL.revokeObjectURL(url));
    URLS.delete(bulle);
  }

  function telechargerBlob(bulle, blob, nom) {
    const url = creerUrl(bulle, blob);
    const lien = document.createElement("a");
    lien.href = url;
    lien.download = nom;
    lien.style.display = "none";
    if (document.body) document.body.appendChild(lien);
    lien.click();
    if (lien.parentNode) lien.parentNode.removeChild(lien);
    window.setTimeout(() => libererUrl(bulle, url), 1000);
  }

  function telechargerCode(bulle, code, langue) {
    const extension = EXTENSIONS[langue] || "txt";
    const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
    telechargerBlob(bulle, blob, nomFichier(extension));
  }

  function decouperCode(texte) {
    const morceaux = [];
    let curseur = 0;
    let recherche = 0;

    while (recherche < texte.length) {
      const ouverture = texte.indexOf("```", recherche);
      if (ouverture === -1) break;

      if (ouverture > curseur) {
        morceaux.push({
          type: "texte",
          valeur: texte.slice(curseur, ouverture)
        });
      }

      const finInfo = texte.indexOf("\n", ouverture + 3);
      const limiteInfo = finInfo === -1 ? texte.length : finInfo;
      const info = texte.slice(ouverture + 3, limiteInfo);
      const premierMot = info.trim().split(/\s+/)[0] || "";
      const langue = languePropre(premierMot);
      const debutCode = finInfo === -1 ? texte.length : finInfo + 1;
      const fermeture = texte.indexOf("```", debutCode);

      if (fermeture === -1) {
        morceaux.push({
          type: "code",
          langue,
          code: texte.slice(debutCode)
        });
        curseur = texte.length;
        break;
      }

      let finCode = fermeture;
      if (finCode > debutCode && texte.charAt(finCode - 1) === "\n") {
        finCode -= 1;
        if (finCode > debutCode && texte.charAt(finCode - 1) === "\r") {
          finCode -= 1;
        }
      }

      let apres = fermeture + 3;
      const finLigne = texte.indexOf("\n", apres);
      const limiteLigne = finLigne === -1 ? texte.length : finLigne;
      const resteLigne = texte.slice(apres, limiteLigne);

      if (/^[\t ]*\r?$/.test(resteLigne)) {
        apres = finLigne === -1 ? texte.length : finLigne + 1;
      }

      morceaux.push({
        type: "code",
        langue,
        code: texte.slice(debutCode, finCode)
      });
      curseur = apres;
      recherche = apres;
    }

    if (curseur < texte.length) {
      morceaux.push({ type: "texte", valeur: texte.slice(curseur) });
    }
    return morceaux;
  }

  function chercherSvg(texte, depart) {
    const motif = /<svg(?=[\s/>])/ig;
    motif.lastIndex = depart;
    const trouve = motif.exec(texte);
    return trouve ? trouve.index : -1;
  }

  function trouverFinSvg(texte, debut, dernier) {
    const balises = /<\/?svg(?=[\s/>])[^>]*>/ig;
    balises.lastIndex = debut;
    let niveau = 0;
    let ouvert = false;
    const suivante = () => (balises.lastIndex <= dernier ? balises.exec(texte) : null);
    let resultat = suivante();

    while (resultat) {
      const balise = resultat[0];
      const fermante = balise.charAt(1) === "/";
      const autofermee = /\/>$/.test(balise);

      if (fermante) {
        if (ouvert) {
          niveau -= 1;
          if (niveau === 0) return balises.lastIndex;
        }
      } else if (autofermee) {
        if (!ouvert) return -1;
      } else {
        ouvert = true;
        niveau += 1;
      }
      resultat = suivante();
    }
    return -1;
  }

  function decouperSvg(texte, sortie) {
    let curseur = 0;
    /* Sans « > » plus loin, aucune balise ne se ferme : inutile de chercher. */
    const dernier = texte.lastIndexOf(">");

    while (curseur < texte.length) {
      const debut = chercherSvg(texte, curseur);
      if (debut === -1) break;
      const fin = trouverFinSvg(texte, debut, dernier);
      if (fin === -1) break;

      if (debut > curseur) {
        sortie.push({ type: "texte", valeur: texte.slice(curseur, debut) });
      }
      sortie.push({
        type: "code",
        langue: "svg",
        code: texte.slice(debut, fin)
      });
      curseur = fin;
    }

    if (curseur < texte.length) {
      sortie.push({ type: "texte", valeur: texte.slice(curseur) });
    }
  }

  function analyser(texte) {
    const sortie = [];
    decouperCode(texte).forEach((morceau) => {
      if (morceau.type === "code") sortie.push(morceau);
      else decouperSvg(morceau.valeur, sortie);
    });
    return sortie;
  }

  function svgAffichable(code) {
    let debut = code.replace(/^\s+/, "");
    debut = debut.replace(/^<\?xml\s[\s\S]*?\?>\s*/i, "");
    return /^<svg(?=[\s/>])/i.test(debut);
  }

  function codeEstHtml(code) {
    const debut = code.replace(/^\s+/, "");
    return /^<!doctype\s+html(?=[\s>])/i.test(debut)
      || /^<html(?=[\s>])/i.test(debut);
  }

  function creerBouton(libelle, action) {
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "btn btn-quiet";
    bouton.textContent = libelle;
    bouton.addEventListener("click", action);
    return bouton;
  }

  function creerPre(code, langue) {
    const pre = document.createElement("pre");
    pre.setAttribute("tabindex", "0");
    pre.setAttribute("aria-label", `Code ${langue || "code"}`);
    const contenu = document.createElement("code");
    contenu.className = "code-texte";
    contenu.textContent = code;
    pre.appendChild(contenu);
    return pre;
  }

  function creerDetails(code, langue) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Voir le code";
    details.appendChild(summary);
    details.appendChild(creerPre(code, langue));
    return details;
  }

  function afficherErreurPng(figure) {
    let message = figure.querySelector(".code-erreur-png");
    if (!message) {
      message = document.createElement("small");
      message.className = "code-erreur-png";
      figure.appendChild(message);
    }
    message.textContent = "PNG impossible pour cette image.";
  }

  function attendreImage(image) {
    if (image.complete && image.naturalWidth > 0) return Promise.resolve();
    if (image.complete) return Promise.reject(new Error("Image indisponible"));

    return new Promise((resolve, reject) => {
      image.addEventListener("load", () => {
        if (image.naturalWidth > 0) resolve();
        else reject(new Error("Image indisponible"));
      }, { once: true });
      image.addEventListener("error", () => {
        reject(new Error("Image indisponible"));
      }, { once: true });
    });
  }

  async function exporterPng(bulle, image, figure) {
    try {
      await attendreImage(image);
      const naturelle = image.naturalWidth > 0 && image.naturalHeight > 0;
      const baseLargeur = naturelle ? image.naturalWidth : 1024;
      const baseHauteur = naturelle ? image.naturalHeight : 1024;
      const ratio = Math.min(1, 4096 / baseLargeur, 4096 / baseHauteur);
      const largeur = Math.max(1, Math.round(baseLargeur * ratio));
      const hauteur = Math.max(1, Math.round(baseHauteur * ratio));
      const canvas = document.createElement("canvas");
      canvas.width = largeur;
      canvas.height = hauteur;
      const contexte = canvas.getContext("2d");
      if (!contexte) throw new Error("Canvas indisponible");
      contexte.drawImage(image, 0, 0, largeur, hauteur);

      const blob = await new Promise((resolve, reject) => {
        try {
          canvas.toBlob((resultat) => {
            if (resultat) resolve(resultat);
            else reject(new Error("Conversion impossible"));
          }, "image/png");
        } catch (erreur) {
          reject(erreur);
        }
      });

      telechargerBlob(bulle, blob, nomFichier("png"));
    } catch (erreur) {
      afficherErreurPng(figure);
    }
  }

  /* Une page écrite par une IA s'affiche d'abord sans programme et sans aucune
     adresse d'internet. Un programme tourne dans « /apercu », une boîte fermée
     par le serveur. Le cadre ne peut pas changer d'adresse. Un programme peut encore passer par WebRTC,
     qu'aucune règle ne bloque : il ne démarre que si la personne le demande. */
  const INTERDITS = "script, link, meta, base, template, iframe, frame, frameset, object, embed, portal, fencedframe";

  function lirePage(texte) {
    return new DOMParser().parseFromString(texte, "text/html");
  }

  function entetePage() {
    return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'">`;
  }

  function adresseGardee(attribut) {
    return attribut.value.trim().startsWith("#");
  }

  function aProgramme(page) {
    return Boolean(page.querySelector("script, template, iframe")) || [...page.querySelectorAll("*")].some((element) =>
      [...element.attributes].some((a) => /^on/i.test(a.name) || /^[\s\0-\x20]*j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t\s*:/i.test(a.value)));
  }

  function pageSansSortie(code) {
    const entete = entetePage();
    let corps = code;
    /* Relire ce qu'on a écrit : le navigateur peut comprendre autrement un texte
       piégé. On n'affiche que si la relecture ne trouve plus rien d'interdit. */
    for (let tour = 0; tour < 6; tour += 1) {
      const page = lirePage(entete + corps);
      const elements = [...page.querySelectorAll(INTERDITS)].slice(1);
      const adresses = [...page.querySelectorAll("*")].flatMap((element) =>
        [...element.attributes].filter((a) => /^(?:.*:)?href$|^ping$|^action$|^formaction$|^on/i.test(a.name) && !adresseGardee(a)).map((a) => [element, a]));
      if (tour && !elements.length && !adresses.length) return entete + corps;
      elements.forEach((element) => element.remove());
      adresses.forEach(([element, a]) => element.removeAttributeNode(a));
      page.querySelector("meta")?.remove();
      corps = page.documentElement.outerHTML;
    }
    return `${entete}<p>Cette page ne peut pas être montrée sans risque. Lis son code en dessous.</p>`;
  }

  function montrerPage(cadre, code, programme) {
    if (!programme) {
      cadre.setAttribute("sandbox", "");
      cadre.srcdoc = pageSansSortie(code);
      return cadre;
    }
    /* Un cadre neuf : vider l'ancien déclenche un chargement de trop, et le
       programme partirait avant que la boîte soit prête. */
    const boite = cadre.cloneNode(false);
    boite.removeAttribute("srcdoc");
    boite.setAttribute("sandbox", "allow-scripts allow-forms");
    boite.src = "/apercu";
    boite.addEventListener("load", () => boite.contentWindow.postMessage(code, "*"), { once: true });
    cadre.replaceWith(boite);
    return boite;
  }

  function creerBloc(bulle, morceau) {
    const code = morceau.code;
    const langue = languePropre(morceau.langue);
    const nomLangue = langue || "code";
    const estSvg = langue === "svg";
    const svgValide = estSvg && svgAffichable(code);
    const estHtml = !estSvg && (langue === "html" || codeEstHtml(code));
    const figure = document.createElement("figure");
    const tete = document.createElement("div");
    const etiquette = document.createElement("span");
    let image = null;
    let cadre = null;

    figure.className = "code-bloc";
    tete.className = "code-tete";
    etiquette.className = "code-langue";
    etiquette.textContent = nomLangue;
    tete.appendChild(etiquette);

    tete.appendChild(creerBouton("Copier", async () => {
      const bouton = tete.querySelector(".btn");
      try {
        await navigator.clipboard.writeText(code);
        if (bouton) bouton.textContent = "Copié";
      } catch (erreur) {
        if (bouton) bouton.textContent = "Copie impossible";
      }
      window.setTimeout(() => {
        if (bouton) bouton.textContent = "Copier";
      }, 1500);
    }));

    tete.appendChild(creerBouton("Télécharger", () => {
      telechargerCode(bulle, code, langue);
    }));

    if (svgValide) {
      image = document.createElement("img");
      image.alt = "Image créée par l'IA";
      image.src = creerUrl(bulle, new Blob([code], { type: "image/svg+xml" }));
      tete.appendChild(creerBouton("Télécharger en PNG", () => {
        exporterPng(bulle, image, figure);
      }));
    }

    if (estHtml) {
      tete.appendChild(creerBouton("Plein écran", () => {
        if (!cadre) return;
        try {
          const demande = cadre.requestFullscreen();
          if (demande && typeof demande.catch === "function") {
            demande.catch(() => {});
          }
        } catch (erreur) {
          return;
        }
      }));
    }

    figure.appendChild(tete);

    if (svgValide) {
      const apercu = document.createElement("div");
      apercu.className = "code-apercu";
      apercu.appendChild(image);
      figure.appendChild(apercu);
      figure.appendChild(creerDetails(code, langue));
    } else if (estHtml) {
      cadre = document.createElement("iframe");
      cadre.setAttribute("referrerpolicy", "no-referrer");
      cadre.setAttribute("width", "100%");
      cadre.setAttribute("height", "420");
      cadre.style.width = "100%";
      cadre.style.height = "420px";
      cadre.title = "Aperçu de la page";
      montrerPage(cadre, code, false);

      const apercu = document.createElement("div");
      apercu.className = "code-apercu";
      if (aProgramme(lirePage(code))) {
        const barre = document.createElement("div");
        const note = document.createElement("span");
        barre.className = "code-programme";
        note.textContent = "Cette page contient un programme, arrêté pour ta sécurité. Une page piégée pourrait envoyer son contenu sur internet.";
        const lancer = creerBouton("Lancer le programme", () => {
          cadre = montrerPage(cadre, code, true);
          barre.remove();
        });
        barre.append(note, lancer);
        apercu.appendChild(barre);
      }
      apercu.appendChild(cadre);
      figure.appendChild(apercu);
      figure.appendChild(creerDetails(code, langue));
    } else {
      figure.appendChild(creerPre(code, langue));
    }

    return figure;
  }

  /* ---------- Mise en page du texte (gras, titres, listes, tableaux, liens) ----------
     Tout est créé en éléments : le texte d'une IA n'est jamais lu comme du HTML. */
  function lienSur(adresse) {
    if (/^\/(?!\/)/.test(adresse)) return adresse;
    try {
      const url = new URL(adresse);
      return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  }

  const MOTIF_LIGNE = /(?<!`)(`+)(?!`)([^`]+?)\1(?!`)|\*\*([^\s*](?:[\s\S]{0,4000}?[^\s])?)\*\*|(?<![\w*])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?![\w*])|~~([^~\n]+)~~|!?\[([^\]\n]{0,1000})\]\(<?([^\s)>]{1,2000})>?(?:\s{1,9}"[^"]{0,500}")?\)|(https?:\/\/[^\s<>()\[\]"'`]+)/;

  /* Passé ce moment, la suite de la réponse reste en texte simple : la page répond toujours. */
  let limite = Infinity;

  function enLigne(parent, texte) {
    /* Une ligne démesurée reste en texte simple : elle ne fige pas la page. */
    if (texte.length > 20_000 || performance.now() > limite) return void parent.append(texte);
    let reste = texte;
    while (reste) {
      const m = MOTIF_LIGNE.exec(reste);
      if (!m) break;
      if (m.index) parent.append(reste.slice(0, m.index));
      let suite = m.index + m[0].length;
      let element = null;
      if (m[2] !== undefined) {
        element = document.createElement("code");
        element.textContent = m[2].trim() || m[2];
      } else if (m[3] !== undefined || m[4] !== undefined || m[5] !== undefined) {
        element = document.createElement(m[3] !== undefined ? "strong" : m[4] !== undefined ? "em" : "del");
        enLigne(element, m[3] ?? m[4] ?? m[5]);
      } else {
        let adresse = m[7] ?? m[8];
        if (m[8]) {
          /* La ponctuation de fin de phrase ne fait pas partie de l'adresse. */
          let bout = adresse.length;
          while (bout && ".,;:!?*_".includes(adresse[bout - 1])) bout -= 1;
          const propre = adresse.slice(0, bout);
          suite -= adresse.length - propre.length;
          adresse = propre;
        }
        const href = lienSur(adresse);
        if (href) {
          element = document.createElement("a");
          element.href = href;
          element.target = "_blank";
          element.rel = "noopener noreferrer";
          if (m[7]) enLigne(element, m[6] || adresse);
          else element.textContent = adresse;
        }
      }
      parent.append(element ?? reste.slice(m.index, suite));
      reste = reste.slice(suite);
    }
    if (reste) parent.append(reste);
  }

  const MOTIF_LISTE = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
  const cellules = (ligne) => ligne.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
  const estSeparateur = (ligne) => cellules(ligne).every((c) => /^:?-+:?$/.test(c));
  const largeur = (blanc) => blanc.replace(/\t/g, "    ").length;

  function creerListe(lignes, depart, profondeur = 0) {
    const [, blanc, puce] = MOTIF_LISTE.exec(lignes[depart]);
    const retrait = largeur(blanc);
    const ordonnee = /\d/.test(puce);
    const liste = document.createElement(ordonnee ? "ol" : "ul");
    if (ordonnee && parseInt(puce, 10) !== 1) liste.start = parseInt(puce, 10);
    let i = depart;
    let element = null;
    while (i < lignes.length) {
      const ligne = lignes[i];
      const m = MOTIF_LISTE.exec(ligne);
      if (m) {
        const r = largeur(m[1]);
        if (r >= retrait + 2 && element && profondeur < 12) {
          const [sous, suite] = creerListe(lignes, i, profondeur + 1);
          element.append(sous);
          i = suite;
          continue;
        }
        if (r < retrait || /\d/.test(m[2]) !== ordonnee) break;
        element = document.createElement("li");
        enLigne(element, m[3].replace(/^\[( |x)\]\s+/i, (_, x) => (x === " " ? "☐ " : "☑ ")));
        liste.append(element);
      } else if (!ligne.trim()) {
        /* Une ligne vide ne coupe la liste que si la suite n'en fait plus partie. */
        const suivante = lignes[i + 1] ?? "";
        const n = MOTIF_LISTE.exec(suivante);
        if (!(n && largeur(n[1]) >= retrait) && !/^\s{2,}\S/.test(suivante)) break;
      } else if (/^\s{2,}\S/.test(ligne) && element) {
        element.append(document.createElement("br"));
        enLigne(element, ligne.trim());
      } else break;
      i += 1;
    }
    return [liste, i];
  }

  /* Sans motif à rallonge : une ligne piégée (des milliers d'espaces) figeait la page. */
  function lireTitre(ligne) {
    const m = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/.exec(ligne);
    if (!m) return null;
    let fin = m[2].trimEnd();
    /* Les dièses de fin ne ferment le titre que s'ils sont à part : « C# » reste entier. */
    const mot = fin.slice(Math.max(fin.lastIndexOf(" "), fin.lastIndexOf("\t")) + 1);
    if (/^#+$/.test(mot)) fin = fin.slice(0, -mot.length).trimEnd();
    return [ligne, m[1], fin];
  }

  function mettreEnPage(parent, texte, profondeur = 0) {
    /* Trop de citations l'une dans l'autre : le texte brut, sans bloquer la page. */
    if (profondeur > 12) return void parent.append(texte);
    const lignes = texte.replace(/\r\n?|[\u2028\u2029]/g, "\n").split("\n");
    let paragraphe = [];
    const finir = () => {
      if (!paragraphe.length) return;
      const p = document.createElement("p");
      paragraphe.forEach((ligne, i) => {
        if (i) p.append(document.createElement("br"));
        enLigne(p, ligne.trim());
      });
      parent.append(p);
      paragraphe = [];
    };
    let i = 0;
    while (i < lignes.length) {
      const ligne = lignes[i];
      const titre = lireTitre(ligne);
      if (!ligne.trim()) finir();
      else if (titre) {
        finir();
        /* La page a déjà ses titres 1 et 2 : ceux d'une réponse commencent à 3. */
        const h = document.createElement(`h${Math.min(6, titre[1].length + 2)}`);
        h.className = `t${Math.min(3, titre[1].length)}`;
        enLigne(h, titre[2]);
        parent.append(h);
      } else if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(ligne)) {
        finir();
        parent.append(document.createElement("hr"));
      } else if (/^\s{0,3}>/.test(ligne)) {
        finir();
        const bloc = [];
        while (i < lignes.length && /^\s{0,3}>/.test(lignes[i])) bloc.push(lignes[i++].replace(/^\s{0,3}>\s?/, ""));
        const citation = document.createElement("blockquote");
        mettreEnPage(citation, bloc.join("\n"), profondeur + 1);
        parent.append(citation);
        continue;
      } else if (ligne.includes("|") && lignes[i + 1]?.includes("-") && lignes[i + 1].includes("|") && estSeparateur(lignes[i + 1])) {
        finir();
        const cadre = document.createElement("div");
        cadre.className = "tableau-cadre";
        cadre.tabIndex = 0;
        cadre.setAttribute("role", "region");
        cadre.setAttribute("aria-label", "Tableau");
        const table = document.createElement("table");
        const ajouter = (balise, valeurs, dans) => {
          const tr = document.createElement("tr");
          for (const valeur of valeurs) {
            const cellule = document.createElement(balise);
            enLigne(cellule, valeur);
            tr.append(cellule);
          }
          dans.append(tr);
        };
        const tete = document.createElement("thead");
        const corps = document.createElement("tbody");
        ajouter("th", cellules(ligne), tete);
        i += 2;
        while (i < lignes.length && lignes[i].includes("|") && lignes[i].trim()) ajouter("td", cellules(lignes[i++]), corps);
        table.append(tete, corps);
        cadre.append(table);
        parent.append(cadre);
        continue;
      } else if (MOTIF_LISTE.test(ligne)) {
        finir();
        const [liste, suite] = creerListe(lignes, i);
        parent.append(liste);
        i = suite;
        continue;
      } else paragraphe.push(ligne);
      i += 1;
    }
    finir();
  }

  /* `direct` : la réponse est en train de s'écrire, donc pas d'aperçu ni de boutons. */
  function remplir(bulle, texte, { direct = false } = {}) {
    if (!bulle || typeof bulle.appendChild !== "function") return;
    installerStyle();
    libererUrls(bulle);
    bulle.textContent = "";

    const valeur = typeof texte === "string" ? texte : "";
    const fragment = document.createDocumentFragment();
    limite = performance.now() + 1000;

    analyser(valeur).forEach((morceau) => {
      if (morceau.type === "code") {
        if (direct) {
          const figure = document.createElement("figure");
          figure.className = "code-bloc";
          figure.append(creerPre(morceau.code, morceau.langue));
          fragment.appendChild(figure);
        } else fragment.appendChild(creerBloc(bulle, morceau));
      } else if (morceau.valeur) {
        mettreEnPage(fragment, morceau.valeur);
      }
    });

    bulle.appendChild(fragment);
  }

  window.AgoraRendu = { remplir };
})();
