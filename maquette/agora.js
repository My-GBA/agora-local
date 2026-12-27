/* Agora : la discussion (une question, une réponse), la liste des conversations
   et l'état des IA. */
(() => {
  const $ = (id) => document.getElementById(id);

  /* Le champ ne se vide que s'il contient encore le texte qui vient d'être envoyé. */
  function doitViderChamp(valeurActuelle, texteSaisi) {
    return valeurActuelle === texteSaisi;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { doitViderChamp, estAbonnement, texteCout, texteDuree };
  }
  if (typeof document === "undefined") return;

  const NS = "http://www.w3.org/2000/svg";
  const CLE_IA = "agora.ia";
  const CLE_EQUIPE = "agora.equipe";
  const IA_CHOISIES = ["claude", "codex", "deepseek", "deepseek-v4-pro", "qwen", "openrouter", "gemini"];

  /* ---------- Petits messages ---------- */
  let toastTimer;
  function toast(msg) {
    const t = $("toast");
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    const cercle = document.createElementNS(NS, "circle");
    cercle.setAttribute("cx", "10"); cercle.setAttribute("cy", "10");
    cercle.setAttribute("r", "9"); cercle.setAttribute("fill", "currentColor");
    const chemin = document.createElementNS(NS, "path");
    chemin.setAttribute("d", "M6 10.5l2.6 2.5L14 7.5");
    chemin.setAttribute("stroke", "var(--surface)"); chemin.setAttribute("stroke-width", "2");
    chemin.setAttribute("fill", "none");
    chemin.setAttribute("stroke-linecap", "round"); chemin.setAttribute("stroke-linejoin", "round");
    svg.append(cercle, chemin);
    t.replaceChildren(svg, document.createTextNode(String(msg ?? "")));
    t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }
  /* Partagé avec les pages : même petit message, même onde. */
  window.AgoraUI = { toast };
  /* ---------- Conversations : fil, mémoire et menu de gauche ----------
     Chaque conversation peut avoir sa demande en cours : on change de
     conversation sans rien perdre, la réponse arrive quand même et la
     conversation la montre au retour. Le brouillon et l'endroit où on lisait
     sont gardés par conversation. */
  const boutonEnvoi = $("envoyer");
  const CLE_CONVERSATION = "agora.conversation";
  const CLE_POSITIONS = "agora.positions";
  const CLASSES_MODELES = {
    Claude: "m-claude",
    "DeepSeek Flash": "m-deepseek",
    "DeepSeek V4 Pro": "m-deepseek-pro",
    Codex: "m-codex",
    Qwen: "m-qwen",
    OpenRouter: "m-openrouter",
    Gemini: "m-gemini"
  };
  /* Demandes en cours, par conversation. */
  const envois = new Map();
  /* Réponses arrivées pendant que la personne était ailleurs. */
  const nonLues = new Set();
  const brouillons = new Map();
  let conversationCourante = null;
  let listeConversations = [];
  let minuterieRecherche = null;
  let dernierFocus = null;
  let colleEnBas = true;
  let modeChoix = false;
  const choisies = new Set();

  function remplirEcriture(texte) {
    const champ = $("ask");
    champ.value = texte;
    champ.dispatchEvent(new Event("input", { bubbles: true }));
    champ.focus();
  }

  function arreterDemande(id = conversationCourante) {
    const envoi = envois.get(id);
    if (!envoi || envoi.arretee) return;
    envoi.arretee = true;
    envoi.controle.abort();
    if (id !== conversationCourante) return;
    /* Si la personne a déjà commencé un nouveau texte, on ne l'efface pas. */
    if (!$("ask").value.trim()) remplirEcriture(envoi.texte);
    $("fil-etat").textContent = "Arrêté";
  }

  /* Échap : ferme d'abord ce qui est ouvert (menu, options), sinon arrête la demande en cours. */
  document.addEventListener("keydown", evenement => {
    if (evenement.key !== "Escape") return;
    if ($("conversations-panneau").classList.contains("ouvert")) {
      fermerConversations();
      return;
    }
    const options = $("ecriture-options");
    if (options?.open) {
      options.open = false;
      options.querySelector("summary")?.focus();
      return;
    }
    if (envois.has(conversationCourante)) {
      evenement.preventDefault();
      arreterDemande();
    }
  });

  function lireDerniereConversation() {
    try {
      const id = localStorage.getItem(CLE_CONVERSATION);
      return typeof id === "string" && /^[0-9a-f]{32}$/.test(id) ? id : null;
    } catch {
      return null;
    }
  }

  function retenirConversation(id) {
    try {
      if (id) localStorage.setItem(CLE_CONVERSATION, id);
      else localStorage.removeItem(CLE_CONVERSATION);
    } catch {
      /* le navigateur peut refuser le stockage local */
    }
  }

  function heureCourte(quand) {
    const date = new Date(quand);
    if (Number.isNaN(date.getTime())) return "-";
    return date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }

  function dateCourte(quand) {
    const date = new Date(quand);
    if (Number.isNaN(date.getTime())) return "-";
    return date.toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });
  }

  function texteJetons(jetons) {
    const entree = Number.isFinite(jetons?.entree) ? jetons.entree : "-";
    const sortie = Number.isFinite(jetons?.sortie) ? jetons.sortie : "-";
    return `${entree} entrée · ${sortie} sortie`;
  }

  /* Temps et coût : un coût absent reste « coût inconnu », jamais 0,00 $.
     Claude et Codex sont des abonnements : aucun montant, « inclus ». */
  function texteDuree(dureeMs) {
    if (!Number.isFinite(dureeMs) || dureeMs < 0) return "temps inconnu";
    const secondes = dureeMs / 1000;
    if (secondes < 10) return `${secondes.toFixed(1).replace(".", ",")} s`;
    return `${Math.round(secondes)} s`;
  }

  function texteCout(coutUsd, abonnement = false) {
    if (abonnement === true) return "inclus dans l'abonnement";
    if (!Number.isFinite(coutUsd) || coutUsd < 0) return "coût inconnu";
    const texte = new Intl.NumberFormat("fr-FR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 4
    }).format(coutUsd);
    return `${texte} $`;
  }

  function estAbonnement(message) {
    if (message?.coutAbonnement === true) return true;
    if (message?.coutAbonnement === false) return false;
    /* Anciens messages : le nom affiché suffit à reconnaître un abonnement. */
    return message?.modele === "Claude" || message?.modele === "Codex";
  }

  function classeMessage(message) {
    if (message.role === "personne") return "msg-personne";
    return `msg-ia ${CLASSES_MODELES[message.modele] ?? ""}`.trim();
  }

  function elementMessage(message) {
    const article = document.createElement("article");
    article.className = `msg ${classeMessage(message)}${message.erreur ? " msg-erreur" : ""}`;

    const dePersonne = message.role === "personne";
    const deIA = message.role === "ia";

    if (message.tache) {
      const tache = document.createElement("p");
      tache.className = "msg-tache";
      tache.textContent = `Tâche : ${message.tache}`;
      article.append(tache);
    }

    const bulle = document.createElement("div");
    bulle.className = "msg-bulle";
    if (deIA && !message.erreur && window.AgoraRendu) {
      /* Code, images SVG et pages HTML : affichés avec Copier, Télécharger et aperçu. */
      bulle.classList.add("mise-en-page");
      window.AgoraRendu.remplir(bulle, message.texte ?? "");
    } else {
      bulle.textContent = message.erreur
        ? [message.texte, message.erreur].filter(Boolean).join("\n\n")
        : message.texte ?? "";
    }

    if (deIA && message.tache) article.append(piedMessage(message));
    article.append(bulle);
    if (deIA) article.append(...liensPaiement(message));
    /* Ce que l'IA a vraiment fait avec un service connecté, repliable. */
    if (message.role === "ia" && window.AgoraActions && Array.isArray(message.actions)) {
      const faites = window.AgoraActions.bloc(message.actions);
      if (faites) article.append(faites);
    }
    if (dePersonne) {
      const actions = document.createElement("div");
      actions.className = "msg-actions";
      const heure = document.createElement("span");
      heure.textContent = heureCourte(message.quand);
      actions.append(heure,
        boutonIcone("Modifier", ICONE_CRAYON, () => remplirEcriture(message.texte ?? "")),
        boutonCopier(message.texte ?? ""));
      article.append(actions);
    }

    /* Photos et vidéos produites par l'IA : aperçu ou lecteur, puis 3 boutons. */
    if (typeof AgoraMedias !== "undefined") {
      const medias = AgoraMedias.bloc(message.medias);
      if (medias) article.append(medias);
      const joint = AgoraMedias.blocJoint(message.mediaJoint);
      if (joint) article.append(joint);
    }
    /* Fichiers joints par la personne (images, PDF…). */
    if (typeof AgoraPieces !== "undefined" && Array.isArray(message.pieces)) {
      const pieces = AgoraPieces.bloc(message.pieces);
      if (pieces) article.append(pieces);
    }

    if (deIA && Array.isArray(message.etapes) && message.etapes.length) article.append(blocEtapes(message.etapes));

    /* Mode ensemble : le travail de chaque IA reste replié sous la réponse finale. */
    if (message.role === "ia" && Array.isArray(message.sousReponses) && message.sousReponses.length) {
      const details = document.createElement("details");
      details.className = "msg-delegues";
      const resume = document.createElement("summary");
      resume.textContent = `Qui a fait quoi (${message.sousReponses.length})`;
      details.append(resume);
      for (const sous of message.sousReponses) {
        details.append(elementMessage({
          role: "ia",
          modele: sous.modele,
          tache: sous.tache,
          texte: sous.reponse,
          quand: message.quand,
          jetons: sous.jetons,
          dureeMs: sous.dureeMs,
          coutUsd: sous.coutUsd,
          medias: sous.medias,
          erreur: sous.erreur,
          aide: sous.aide,
          choix: sous.choix
        }));
      }
      article.append(details);
    }
    if (deIA && !message.tache) article.append(piedMessage(message));
    return article;
  }

  /* Plus de crédit, limite atteinte ou clé refusée : le lien est juste en dessous. */
  function liensPaiement(message) {
    /* En équipe, le travail de chacun est replié : son lien monte ici. */
    if (message.tache) return [];
    const pannes = [...(Array.isArray(message.relais) ? message.relais : []), ...(Array.isArray(message.sousReponses) ? message.sousReponses.filter((sous) => sous.erreur) : [])];
    const aides = [message.erreur ? message.aide : null, ...pannes.map((panne) => panne.aide)];
    const vues = new Set();
    const liens = [];
    for (const aide of aides) {
      const lien = window.AgoraPaiement?.(aide);
      if (!lien || vues.has(lien.textContent)) continue;
      vues.add(lien.textContent);
      const raison = { credit: "Plus de crédit.", limite: "Limite atteinte.", cle: ["claude", "codex"].includes(aide.ia) ? "Pas connecté." : "Clé refusée." }[aide.type];
      const ligne = document.createElement("p");
      ligne.className = "ligne-paiement";
      if (!message.erreur || aide !== message.aide) ligne.append(`${raison} `);
      ligne.append(lien);
      liens.push(ligne);
    }
    return liens;
  }

  /* Qui a répondu, en une ligne sous la réponse. Le détail est au survol. */
  function piedMessage(message) {
    const pied = document.createElement("div");
    pied.className = "msg-actions msg-pied";
    if (!message.erreur && message.texte) pied.append(boutonCopier(message.texte));
    const qui = document.createElement("span");
    qui.className = "msg-qui";
    const nom = document.createElement("b");
    nom.textContent = message.modele || "Agora";
    qui.append(nom);
    const suite = [];
    const libelle = String(message.choix?.libelle ?? "");
    const niveau = /haiku|sonnet|opus/i.exec(libelle)?.[0];
    if (niveau) suite.push(niveau[0].toUpperCase() + niveau.slice(1).toLowerCase());
    if (message.modele === "OpenRouter" && message.modeleTechnique && message.modeleTechnique !== "openrouter/free") suite.push(message.modeleTechnique.split("/").at(-1));
    if (Number.isFinite(message.dureeMs)) suite.push(texteDuree(message.dureeMs));
    if (!estAbonnement(message) && Number.isFinite(message.coutUsd)) suite.push(texteCout(message.coutUsd));
    if (suite.length) qui.append(` · ${suite.join(" · ")}`);
    qui.title = [
      heureCourte(message.quand),
      texteCout(message.coutUsd, estAbonnement(message)),
      libelle,
      message.choix?.raison,
      message.skill ? `skill : ${message.skill}` : "",
      message.jetons ? texteJetons(message.jetons) : ""
    ].filter(Boolean).join("\n");
    pied.append(qui);
    if (Array.isArray(message.relais) && message.relais.length && !message.erreur) {
      const relais = document.createElement("span");
      relais.className = "msg-relais";
      relais.textContent = `a pris le relais : ${message.relais.map((panne) => panne.modele).join(" et ")} en panne`;
      relais.title = message.relais.map((panne) => `${panne.modele} : ${panne.erreur}`).join("\n");
      pied.append(relais);
    }
    return pied;
  }

  function boutonIcone(libelle, chemin, action) {
    const bouton = document.createElement("button");
    bouton.type = "button";
    bouton.className = "btn-icone";
    bouton.title = libelle;
    bouton.setAttribute("aria-label", libelle);
    bouton.append(icone(chemin));
    bouton.addEventListener("click", action);
    return bouton;
  }

  function boutonCopier(texte) {
    const bouton = boutonIcone("Copier", ICONE_COPIER, async () => {
      let reussi = true;
      try { await navigator.clipboard.writeText(texte); } catch { reussi = false; }
      bouton.replaceChildren(icone(reussi ? ICONE_FAIT : ICONE_COPIER));
      toast(reussi ? "Copié." : "Copie impossible dans ce navigateur.");
      setTimeout(() => bouton.replaceChildren(icone(ICONE_COPIER)), 1500);
    });
    return bouton;
  }

  function blocEtapes(etapes) {
    const details = document.createElement("details");
    details.className = "msg-etapes";
    const resume = document.createElement("summary");
    resume.textContent = etapes.length > 1 ? `${etapes.length} étapes` : "1 étape";
    const liste = document.createElement("ol");
    for (const etape of etapes) {
      const ligne = document.createElement("li");
      ligne.textContent = etape;
      liste.append(ligne);
    }
    details.append(resume, liste);
    return details;
  }

  /* Anciennes conversations où plusieurs IA répondaient à la fois : la première
     bonne réponse est montrée, les autres sont repliées dessous. */
  function ajouterMessages(fil, messages) {
    for (let i = 0; i < messages.length; i += 1) {
      if (messages[i].role !== "ia") {
        fil.append(elementMessage(messages[i]));
        continue;
      }
      const groupe = [messages[i]];
      while (messages[i + 1]?.role === "ia") groupe.push(messages[i += 1]);
      const choisie = groupe.find((message) => !message.erreur) ?? groupe[0];
      const article = elementMessage(choisie);
      const autres = groupe.filter((message) => message !== choisie);
      if (autres.length) {
        const details = document.createElement("details");
        details.className = "msg-delegues";
        const resume = document.createElement("summary");
        resume.textContent = autres.length > 1 ? `${autres.length} autres réponses` : "1 autre réponse";
        details.append(resume, ...autres.map(elementMessage));
        article.append(details);
      }
      fil.append(article);
    }
  }

  /* ---------- Défilement : suivre la fin, garder l'endroit ---------- */
  function lirePositions() {
    try {
      const brut = JSON.parse(localStorage.getItem(CLE_POSITIONS) ?? "{}");
      return brut && typeof brut === "object" ? brut : {};
    } catch {
      return {};
    }
  }
  const positions = lirePositions();
  let minuteriePosition = null;

  function ecrirePositions() {
    try {
      const cles = Object.keys(positions);
      /* On garde les 60 dernières conversations lues. */
      for (const cle of cles.slice(0, Math.max(0, cles.length - 60))) delete positions[cle];
      localStorage.setItem(CLE_POSITIONS, JSON.stringify(positions));
    } catch {
      /* le navigateur peut refuser le stockage local */
    }
  }

  function estEnBas() {
    const fil = $("fil");
    return fil.scrollHeight - fil.scrollTop - fil.clientHeight < 80;
  }

  function garderPosition() {
    if (!conversationCourante) return;
    const fil = $("fil");
    delete positions[conversationCourante];
    positions[conversationCourante] = { haut: Math.round(fil.scrollTop), bas: estEnBas() };
    ecrirePositions();
  }

  function allerEnBas() {
    const fil = $("fil");
    fil.scrollTop = fil.scrollHeight;
    colleEnBas = true;
    $("fil-bas").hidden = true;
  }

  $("fil").addEventListener("scroll", () => {
    colleEnBas = estEnBas();
    $("fil-bas").hidden = colleEnBas;
    clearTimeout(minuteriePosition);
    minuteriePosition = setTimeout(garderPosition, 300);
  }, { passive: true });
  /* Une image qui finit de charger allonge le fil : on reste collé à la fin. */
  $("fil").addEventListener("load", () => { if (colleEnBas) allerEnBas(); }, true);
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => { if (colleEnBas) allerEnBas(); }).observe($("fil"));
  }
  $("fil-bas").addEventListener("click", () => {
    allerEnBas();
    $("ask").focus({ preventScroll: true });
  });

  function faireDefiler() {
    requestAnimationFrame(allerEnBas);
  }

  /* ---------- Le fil ---------- */
  /* Pendant le travail : ce que l'IA fait, puis sa réponse qui s'écrit. */
  function elementAttente(envoi) {
    const attente = document.createElement("div");
    attente.className = "fil-attente msg msg-ia";
    const texte = document.createElement("div");
    texte.className = "msg-bulle mise-en-page";
    /* Le texte arrive par petits bouts : un lecteur d'écran lira la réponse finie. */
    texte.setAttribute("aria-live", "off");
    const ligne = document.createElement("p");
    ligne.className = "attente-ligne";
    const etape = document.createElement("span");
    etape.setAttribute("role", "status");
    etape.textContent = "Réfléchit…";
    const temps = document.createElement("span");
    temps.className = "num";
    temps.setAttribute("aria-live", "off");
    ligne.append(etape, temps);
    attente.append(texte, ligne);

    let dernier = "";
    let lecture = false;
    const maj = async () => {
      const secondes = Math.round((Date.now() - envoi.debut) / 1000);
      temps.textContent = secondes >= 3 ? `${secondes} s` : "";
      if (lecture || document.hidden || envoi.arretee) return;
      lecture = true;
      try {
        const reponse = await fetch(`/api/suivi?conversation=${encodeURIComponent(envoi.id)}`);
        const suivi = reponse.ok ? await reponse.json() : null;
        if (!suivi?.actif || !attente.isConnected || envoi.arretee) return;
        montrerAccord(attente, envoi.id, suivi.accord);
        const phrase = suivi.accord ? "Attend ton accord" : suivi.texte ? "Écrit…" : suivi.etapes?.at(-1) ?? "Réfléchit…";
        const complete = suivi.modele ? `${suivi.modele} · ${phrase}` : phrase;
        if (etape.textContent !== complete) etape.textContent = complete;
        if (suivi.texte && suivi.texte !== dernier) {
          dernier = suivi.texte;
          const suivre = colleEnBas;
          window.AgoraRendu?.remplir(texte, dernier, { direct: true });
          if (suivre) allerEnBas();
        }
      } catch {
        /* le suivi est un plus : la réponse arrive de toute façon */
      } finally {
        lecture = false;
      }
    };
    maj();
    const minuterie = setInterval(() => {
      if (!attente.isConnected) clearInterval(minuterie);
      else maj();
    }, 1000);
    return attente;
  }

  /* Une IA veut changer quelque chose dans un service connecté : rien ne part
     sans un « Oui » de la personne. */
  function montrerAccord(attente, conversation, accord) {
    const ancien = attente.querySelector(".accord");
    if (ancien?.dataset.id === accord?.id) return;
    ancien?.remove();
    if (!accord) return;
    const carte = document.createElement("section");
    carte.className = accord.admin ? "accord accord-admin" : "accord";
    carte.dataset.id = accord.id;
    const titre = document.createElement("h3");
    titre.id = `accord-${accord.id}`;
    titre.textContent = `${accord.service} : ${accord.titre}`;
    carte.setAttribute("aria-labelledby", titre.id);
    const note = document.createElement("p");
    note.setAttribute("role", "status");
    note.textContent = accord.efface
      ? "Cette action peut effacer ou remplacer quelque chose. Tu es d'accord ?"
      : "L'IA veut faire cette action avec ton compte. Tu es d'accord ?";
    const detail = document.createElement("pre");
    detail.tabIndex = 0;
    detail.setAttribute("aria-label", "Ce qui sera envoyé");
    detail.textContent = accord.detail;
    const zone = document.createElement("div");
    zone.className = "note-actions";
    for (const [texte, classe, oui] of [["Oui, faire", "btn-primary", true], ["Non", "btn-quiet", false]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `btn ${classe}`;
      b.textContent = texte;
      b.addEventListener("click", async () => {
        for (const autre of zone.children) autre.disabled = true;
        try {
          const r = await fetch("/api/suivi/accord", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ conversation, id: accord.id, oui })
          });
          if (!r.ok) throw new Error((await r.json().catch(() => null))?.erreur);
          note.textContent = oui ? "D'accord, c'est parti." : "Refusé. Rien n'a été fait.";
        } catch (erreur) {
          note.textContent = erreur.message || "Agora ne répond pas. Réessaie.";
          for (const autre of zone.children) autre.disabled = false;
        }
      });
      zone.append(b);
    }
    carte.append(titre, note, detail, zone);
    const suivre = colleEnBas;
    attente.append(carte);
    if (suivre) allerEnBas();
  }

  /* Discussion vide : le bonjour et la zone d'écriture au centre de l'écran. */
  function montrerVide(estVide) {
    $("fil-vide").hidden = !estVide;
    $("vue-accueil").classList.toggle("vide", estVide);
    if (!estVide) return;
    const heure = new Date().getHours();
    $("fil-bonjour").textContent = `${heure >= 6 && heure < 18 ? "Bonjour" : "Bonsoir"}`;
  }

  function montrerEnvoi(envoi) {
    montrerVide(false);
    $("fil").append(elementMessage(envoi.messagePersonne), elementAttente(envoi));
  }

  function majBoutons() {
    const enCours = envois.has(conversationCourante);
    boutonEnvoi.classList.toggle("bouton-stop", enCours);
    boutonEnvoi.setAttribute("aria-label", enCours ? "Arrêter" : "Envoyer");
    boutonEnvoi.title = enCours ? "Arrêter" : "Envoyer";
    boutonEnvoi.classList.toggle("pret", enCours || Boolean($("ask").value.trim()));
    if (enCours) boutonEnvoi.setAttribute("aria-keyshortcuts", "Escape");
    else boutonEnvoi.removeAttribute("aria-keyshortcuts");
  }

  function changerBrouillon(versId) {
    const champ = $("ask");
    brouillons.set(conversationCourante ?? "", champ.value);
    const suivant = brouillons.get(versId ?? "") ?? "";
    if (champ.value !== suivant) {
      champ.value = suivant;
      champ.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function afficherFil(conversation, { position = "restaurer" } = {}) {
    const id = conversation?.id ?? null;
    if (id !== conversationCourante) {
      garderPosition();
      changerBrouillon(id);
    }
    conversationCourante = id;
    nonLues.delete(id);
    const fil = $("fil");
    const vide = $("fil-vide");
    fil.replaceChildren(vide);
    const messages = Array.isArray(conversation?.messages)
      ? conversation.messages.filter((message) => message?.delegue !== true)
      : [];
    ajouterMessages(fil, messages);
    const envoi = envois.get(id);
    if (envoi) montrerEnvoi(envoi);
    montrerVide(messages.length === 0 && !envoi);
    $("fil-titre").textContent = conversation?.titre || "Nouvelle conversation";
    $("fil-titre").title = conversation?.titre || "";
    $("fil-etat").textContent = envoi
      ? "Travail en cours"
      : "";
    retenirConversation(conversationCourante);
    majBoutons();
    rendreListe();
    const garde = positions[id];
    if (position === "restaurer" && garde && garde.bas === false) {
      fil.scrollTop = garde.haut;
      colleEnBas = estEnBas();
      $("fil-bas").hidden = colleEnBas;
    } else {
      allerEnBas();
      faireDefiler();
    }
  }

  function nouvelleConversation({ focus = true } = {}) {
    garderPosition();
    changerBrouillon(null);
    conversationCourante = null;
    const vide = $("fil-vide");
    $("fil").replaceChildren(vide);
    montrerVide(true);
    $("fil-titre").textContent = "Nouvelle conversation";
    $("fil-titre").title = "";
    $("fil-etat").textContent = "";
    retenirConversation(null);
    majBoutons();
    rendreListe();
    allerEnBas();
    if (focus) $("ask").focus();
  }

  async function chargerConversation(id, options = {}) {
    const reponse = await fetch(`/api/conversations/${encodeURIComponent(id)}`);
    if (!reponse.ok) throw new Error("Cette conversation n'a pas pu être ouverte.");
    const conversation = await reponse.json();
    afficherFil(conversation, options);
    return conversation;
  }

  async function chargerListe(q = "") {
    const adresse = q
      ? `/api/conversations?q=${encodeURIComponent(q)}`
      : "/api/conversations";
    const reponse = await fetch(adresse);
    if (!reponse.ok) throw new Error("Les conversations n'ont pas pu être chargées.");
    const donnees = await reponse.json();
    listeConversations = Array.isArray(donnees?.conversations) ? donnees.conversations : [];
    rendreListe();
    return listeConversations;
  }

  /* ---------- Le menu de gauche : la liste ---------- */
  const NS_ICONE = "http://www.w3.org/2000/svg";
  function icone(chemin) {
    const svg = document.createElementNS(NS_ICONE, "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(NS_ICONE, "path");
    p.setAttribute("d", chemin);
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.6");
    p.setAttribute("fill", "none");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    svg.append(p);
    return svg;
  }
  const ICONE_CRAYON = "M12.5 4.5l3 3L7 16H4v-3l8.5-8.5z";
  const ICONE_COPIER = "M7.500 7.500h8v8h-8zM12.500 7.500v-3h-8v8h3";
  const ICONE_FAIT = "M4.500 10.500l3.500 3.500 7.500-8";
  const ICONE_CORBEILLE = "M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10";

  function majChoix() {
    const n = choisies.size;
    $("conv-choix-compte").textContent = `${n} choisie${n > 1 ? "s" : ""}`;
    $("conv-effacer-choix").disabled = n === 0;
    $("conv-effacer-choix").textContent = n ? `Effacer (${n})` : "Effacer";
  }

  function rendreListe() {
    const liste = $("conversations-liste");
    liste.replaceChildren();
    $("conversations-vide").hidden = listeConversations.length > 0;

    for (const conversation of listeConversations) {
      const ligne = document.createElement("div");
      ligne.className = `conv-row${conversation.id === conversationCourante ? " actif" : ""}`;
      const titreTexte = conversation.titre || "Sans titre";

      if (modeChoix) {
        const case_ = document.createElement("input");
        case_.type = "checkbox";
        case_.className = "conv-choix";
        case_.checked = choisies.has(conversation.id);
        case_.setAttribute("aria-label", `Choisir ${titreTexte}`);
        case_.addEventListener("change", () => {
          if (case_.checked) choisies.add(conversation.id);
          else choisies.delete(conversation.id);
          majChoix();
        });
        ligne.append(case_);
      }

      const ouvrir = document.createElement("button");
      ouvrir.type = "button";
      ouvrir.className = "conv-ouvrir";
      ouvrir.dataset.conversation = conversation.id;
      if (conversation.id === conversationCourante) ouvrir.setAttribute("aria-current", "true");
      const titre = document.createElement("span");
      titre.className = "conv-titre";
      titre.textContent = titreTexte;
      const meta = document.createElement("span");
      meta.className = "conv-meta";
      const enTravail = envois.has(conversation.id);
      const etat = enTravail ? "travail en cours" : nonLues.has(conversation.id) ? "nouvelle réponse" : "";
      meta.textContent = etat;
      meta.hidden = !etat;
      ouvrir.title = `${titreTexte} · ${dateCourte(conversation.modifiee)}`;
      ouvrir.append(titre, meta);
      ouvrir.addEventListener("click", () => {
        if (modeChoix) {
          if (choisies.has(conversation.id)) choisies.delete(conversation.id);
          else choisies.add(conversation.id);
          majChoix();
          rendreListe();
          return;
        }
        ouvrirConversation(conversation.id);
      });

      ligne.append(ouvrir);
      if (enTravail || nonLues.has(conversation.id)) {
        const point = document.createElement("span");
        point.className = `conv-etat${enTravail ? " travail" : ""}`;
        point.setAttribute("aria-hidden", "true");
        ligne.append(point);
      }

      if (!modeChoix) {
        const actions = document.createElement("div");
        actions.className = "conv-actions";
        const renommer = document.createElement("button");
        renommer.type = "button";
        renommer.title = "Renommer";
        renommer.setAttribute("aria-label", `Renommer ${titreTexte}`);
        renommer.append(icone(ICONE_CRAYON));
        renommer.addEventListener("click", () => afficherRenommage(ligne, conversation));
        const effacer = document.createElement("button");
        effacer.type = "button";
        effacer.className = "effacer";
        effacer.title = "Effacer";
        effacer.setAttribute("aria-label", `Effacer ${titreTexte}`);
        effacer.append(icone(ICONE_CORBEILLE));
        effacer.addEventListener("click", () => effacerConversations([conversation.id]));
        actions.append(renommer, effacer);
        ligne.append(actions);
      }
      liste.append(ligne);
    }
  }

  async function ouvrirConversation(id) {
    try {
      await initialisationDiscussion;
      /* La discussion vit sur sa page : ouvrir une conversation depuis une autre page y ramène. */
      if (window.AgoraRoute?.page?.() !== "accueil") window.AgoraRoute.montrer("accueil");
      fermerConversations({ rendreFocus: false });
      await chargerConversation(id);
      $("ask").focus({ preventScroll: true });
    } catch (erreur) {
      toast(erreur.message);
    }
  }

  window.AgoraUI.ouvrirConversation = ouvrirConversation;
  window.AgoraUI.arreterDemande = arreterDemande;
  window.AgoraUI.demandeEnCours = () => envois.has(conversationCourante) || creationEnCours;

  /* Après un changement, le clavier revient sur la conversation, pas en haut de la page. */
  function viserConversation(id) {
    $("conversations-liste").querySelector(`[data-conversation="${id}"]`)?.focus();
  }

  function afficherRenommage(ligne, conversation) {
    const formulaire = document.createElement("form");
    formulaire.className = "conv-renommer";
    const champ = document.createElement("input");
    champ.type = "text";
    champ.maxLength = 120;
    champ.value = conversation.titre || "";
    champ.setAttribute("aria-label", "Nouveau titre");
    const enregistrer = document.createElement("button");
    enregistrer.type = "submit";
    enregistrer.textContent = "Enregistrer";
    const annuler = document.createElement("button");
    annuler.type = "button";
    annuler.textContent = "Annuler";
    formulaire.append(champ, enregistrer, annuler);
    ligne.replaceChildren(formulaire);
    champ.focus();
    champ.select();
    const abandonner = () => { rendreListe(); viserConversation(conversation.id); };
    annuler.addEventListener("click", abandonner);
    champ.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.stopPropagation(); abandonner(); }
    });
    formulaire.addEventListener("submit", async e => {
      e.preventDefault();
      const titre = champ.value.trim();
      if (!titre) {
        toast("Le titre ne peut pas être vide.");
        return;
      }
      try {
        const reponse = await fetch(`/api/conversations/${encodeURIComponent(conversation.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ titre })
        });
        const donnees = await reponse.json().catch(() => null);
        if (!reponse.ok) throw new Error(donnees?.erreur || "Le titre n'a pas pu être changé.");
        toast("Conversation renommée.");
        if (conversation.id === conversationCourante) $("fil-titre").textContent = titre;
        await chargerListe($("conversations-recherche").value);
        viserConversation(conversation.id);
      } catch (erreur) {
        toast(erreur.message);
      }
    });
  }

  /* ---------- Effacer (avec « Annuler » pendant 10 secondes) ---------- */
  let minuterieAnnuler = null;
  let aRestaurer = [];

  function montrerAnnuler(ids, ouverteAvant) {
    aRestaurer = ids;
    const barre = $("annuler-barre");
    $("annuler-texte").textContent = ids.length > 1
      ? `${ids.length} conversations effacées.`
      : "Conversation effacée.";
    barre.hidden = false;
    $("annuler-bouton").focus();
    clearTimeout(minuterieAnnuler);
    minuterieAnnuler = setTimeout(() => { barre.hidden = true; aRestaurer = []; }, 10000);
    $("annuler-bouton").onclick = async () => {
      barre.hidden = true;
      clearTimeout(minuterieAnnuler);
      const ids2 = aRestaurer;
      aRestaurer = [];
      let rates = 0;
      for (const id of ids2) {
        const r = await fetch(`/api/conversations/${encodeURIComponent(id)}/restaurer`, { method: "POST" }).catch(() => null);
        if (!r?.ok) rates += 1;
      }
      await chargerListe($("conversations-recherche").value).catch(() => {});
      if (rates) toast("Une conversation n'a pas pu revenir.");
      else toast(ids2.length > 1 ? "Conversations revenues." : "Conversation revenue.");
      if (ouverteAvant && ids2.includes(ouverteAvant)) chargerConversation(ouverteAvant).catch(() => {});
    };
  }

  async function effacerConversations(ids) {
    if (!ids.length) return;
    const ouverteAvant = conversationCourante;
    const effacees = [];
    for (const id of ids) {
      /* Une demande en cours dans cette conversation s'arrête d'abord. */
      const envoi = envois.get(id);
      if (envoi) { envoi.arretee = true; envoi.controle.abort(); envois.delete(id); }
      try {
        const reponse = await fetch(`/api/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
        if (reponse.ok) effacees.push(id);
      } catch {
        /* on continue avec les autres */
      }
    }
    if (effacees.length < ids.length) toast("Certaines conversations n'ont pas pu être effacées.");
    for (const id of effacees) { choisies.delete(id); nonLues.delete(id); delete positions[id]; brouillons.delete(id); }
    ecrirePositions();
    if (effacees.includes(conversationCourante)) nouvelleConversation({ focus: false });
    await chargerListe($("conversations-recherche").value).catch(() => {});
    majChoix();
    if (effacees.length) montrerAnnuler(effacees, ouverteAvant);
  }

  $("conv-choisir").addEventListener("click", () => {
    modeChoix = !modeChoix;
    choisies.clear();
    $("conv-choisir").setAttribute("aria-pressed", String(modeChoix));
    $("conv-choisir").textContent = modeChoix ? "Terminé" : "Choisir";
    $("conv-choix-barre").hidden = !modeChoix;
    majChoix();
    rendreListe();
  });
  $("conv-effacer-choix").addEventListener("click", async () => {
    await effacerConversations([...choisies]);
  });

  /* ---------- Le menu de gauche : tiroir sur téléphone ---------- */
  const petitEcran = matchMedia("(max-width: 900px)");
  /* Menu ouvert, le clavier et la lecture d'écran restent dedans ; fermé, ils n'y entrent pas. */
  function limiterAuMenu(ouvert) {
    $("conversations-panneau").inert = petitEcran.matches && !ouvert;
    for (const id of ["bar", "principal"]) $(id).inert = ouvert;
  }
  limiterAuMenu(false);

  function ouvrirConversations() {
    dernierFocus = document.activeElement;
    $("conversations-panneau").classList.add("ouvert");
    $("cote-fond").hidden = false;
    limiterAuMenu(true);
    $("ouvrir-conversations").setAttribute("aria-expanded", "true");
    document.body.style.overflow = "hidden";
    chargerListe($("conversations-recherche").value).catch(erreur => toast(erreur.message));
    $("nouvelle-conversation").focus();
  }

  function fermerConversations({ rendreFocus = true } = {}) {
    const panneau = $("conversations-panneau");
    if (!panneau.classList.contains("ouvert")) return;
    panneau.classList.remove("ouvert");
    $("cote-fond").hidden = true;
    limiterAuMenu(false);
    $("ouvrir-conversations").setAttribute("aria-expanded", "false");
    document.body.style.overflow = "";
    if (rendreFocus && dernierFocus && typeof dernierFocus.focus === "function") dernierFocus.focus();
    dernierFocus = null;
  }

  $("ouvrir-conversations").addEventListener("click", ouvrirConversations);
  $("conversations-fermer").addEventListener("click", () => fermerConversations());
  $("cote-fond").addEventListener("click", () => fermerConversations());
  petitEcran.addEventListener?.("change", () => {
    if (!petitEcran.matches) fermerConversations({ rendreFocus: false });
    limiterAuMenu($("conversations-panneau").classList.contains("ouvert"));
  });
  for (const lien of document.querySelectorAll(".cote .nav a")) {
    lien.addEventListener("click", () => fermerConversations({ rendreFocus: false }));
  }
  /* Sur ordinateur, la colonne se replie (choix gardé dans le navigateur). */
  function replierCote(replie, { focus = false } = {}) {
    document.body.classList.toggle("cote-repliee", replie);
    $("deplier-cote").hidden = !replie;
    try { localStorage.setItem("agora.cote", replie ? "repliee" : "ouverte"); } catch { /* stockage refusé */ }
    if (focus) $(replie ? "deplier-cote" : "replier-cote").focus();
  }
  try { if (localStorage.getItem("agora.cote") === "repliee") replierCote(true); } catch { /* stockage refusé */ }
  $("replier-cote").addEventListener("click", () => replierCote(true, { focus: true }));
  $("deplier-cote").addEventListener("click", () => replierCote(false, { focus: true }));
  $("nouvelle-mobile").addEventListener("click", () => $("nouvelle-conversation").click());
  $("conv-chercher").addEventListener("click", () => {
    const champ = $("conversations-recherche");
    champ.hidden = !champ.hidden;
    $("conv-chercher").setAttribute("aria-expanded", String(!champ.hidden));
    if (!champ.hidden) { champ.focus(); return; }
    if (champ.value) { champ.value = ""; chargerListe().catch((erreur) => toast(erreur.message)); }
  });
  $("nouvelle-conversation").addEventListener("click", () => {
    if (window.AgoraRoute?.page?.() !== "accueil") window.AgoraRoute.montrer("accueil");
    fermerConversations({ rendreFocus: false });
    nouvelleConversation();
  });
  $("conversations-recherche").addEventListener("input", e => {
    clearTimeout(minuterieRecherche);
    minuterieRecherche = setTimeout(() => {
      chargerListe(e.target.value).catch(erreur => toast(erreur.message));
    }, 250);
  });
  /* En revenant sur la discussion, on reprend à l'endroit gardé. */
  document.addEventListener("agora:page", (e) => {
    if (e.detail?.page !== "accueil") return;
    requestAnimationFrame(() => {
      const garde = positions[conversationCourante];
      if (garde && garde.bas === false) {
        $("fil").scrollTop = garde.haut;
        colleEnBas = estEnBas();
        $("fil-bas").hidden = colleEnBas;
      } else {
        allerEnBas();
      }
    });
  });

  /* Une seule IA répond. Le choix est gardé dans le navigateur ; un ancien
     choix de plusieurs IA redevient une seule (Claude s'il en faisait partie). */
  function lireChoixIA() {
    try {
      const garde = JSON.parse(localStorage.getItem(CLE_IA) ?? "null");
      const valides = (Array.isArray(garde) ? garde : [garde]).filter((id) => IA_CHOISIES.includes(id));
      if (valides.length) return valides.includes("claude") ? "claude" : valides[0];
    } catch {
      /* le navigateur peut refuser le stockage local */
    }
    return "claude";
  }

  function iaChoisie() {
    return document.querySelector('#choix-ia input[name="ia"]:checked')?.value ?? "claude";
  }

  /* L'IA choisie dirige ; les autres IA branchées l'aident (six au plus). */
  const ORDRE_EQUIPE = ["claude", "codex", "deepseek", "qwen", "gemini", "openrouter"];
  function equipe(chef) {
    const libres = ORDRE_EQUIPE.filter((id) => id !== chef
      && !document.querySelector(`#choix-ia input[value="${id}"]`)?.disabled);
    return [chef, ...libres].slice(0, 6);
  }

  const choixGarde = lireChoixIA();
  for (const entree of document.querySelectorAll('#choix-ia input[name="ia"]')) {
    entree.checked = entree.value === choixGarde;
    entree.addEventListener("change", () => {
      try { localStorage.setItem(CLE_IA, JSON.stringify([entree.value])); } catch { /* valable pour cette session */ }
      majResumeIA();
    });
  }
  const caseEquipe = $("equipe");
  try { caseEquipe.checked = localStorage.getItem(CLE_EQUIPE) === "oui"; } catch { /* stockage refusé */ }
  caseEquipe.addEventListener("change", () => {
    try { localStorage.setItem(CLE_EQUIPE, caseEquipe.checked ? "oui" : "non"); } catch { /* rien */ }
    majResumeIA();
  });

  /* Un clic à côté ferme le choix de l'IA. */
  document.addEventListener("click", (evenement) => {
    const options = $("ecriture-options");
    if (options.open && !options.contains(evenement.target)) options.open = false;
  });
  $("ask").addEventListener("input", majBoutons);

  /* Puissance de Claude et Codex : automatique par défaut, gardée dans le navigateur. */
  const CLE_NIVEAU = "agora.niveau";
  const NIVEAUX_PAGE = { auto: "", leger: "Haiku", normal: "Sonnet", fort: "Opus" };
  const choixNiveau = $("niveau-ia");
  function niveauChoisi() {
    const valeur = choixNiveau?.value ?? "auto";
    return Object.hasOwn(NIVEAUX_PAGE, valeur) ? valeur : "auto";
  }
  if (choixNiveau) {
    try {
      const garde = localStorage.getItem(CLE_NIVEAU);
      if (garde && Object.hasOwn(NIVEAUX_PAGE, garde)) choixNiveau.value = garde;
    } catch {
      /* stockage refusé : automatique */
    }
    choixNiveau.addEventListener("change", () => {
      try { localStorage.setItem(CLE_NIVEAU, niveauChoisi()); } catch { /* rien */ }
      majResumeIA();
    });
  }

  /* OpenRouter : la personne choisit le modèle. Le choix est gardé par Agora. */
  const choixModele = $("modele-openrouter");
  const GROUPES_MODELES = { gratuit: "Gratuits", kimi: "Kimi (payant)", autre: "Les autres (payants)" };
  const enDollars = (n) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: n < 0.1 ? 3 : 2 })} $`;
  let openRouter = null;
  let demandeOpenRouter = null;
  const modeleChoisi = () => openRouter?.modeles.find((m) => m.id === openRouter.choisi);

  function dessinerOpenRouter(souci = "") {
    if (!openRouter) return;
    const { choisi, modeles } = openRouter;
    choixModele.replaceChildren();
    if (!modeleChoisi()) choixModele.append(new Option(choisi, choisi));
    for (const [groupe, titre] of Object.entries(GROUPES_MODELES)) {
      const liste = modeles.filter((m) => m.groupe === groupe);
      if (!liste.length) continue;
      const zone = document.createElement("optgroup");
      zone.label = titre;
      zone.append(...liste.map((m) => new Option(groupe === "gratuit" ? m.nom : `${m.nom} · ${enDollars(m.prix.entree)} / ${enDollars(m.prix.sortie)}`, m.id)));
      choixModele.append(zone);
    }
    choixModele.value = choisi;
    const m = modeleChoisi();
    $("modele-openrouter-note").textContent = souci
      || (!modeles.length ? "La liste d’OpenRouter ne répond pas. Réessaie plus tard."
        : !m ? "Ce modèle n’est plus dans la liste. Choisis-en un autre."
        : m.groupe === "gratuit" ? "Gratuit. N’y mets rien de privé."
        : `Payant, sur ton compte OpenRouter. Pour environ 700 000 mots : ${enDollars(m.prix.entree)} lus, ${enDollars(m.prix.sortie)} écrits.`);
  }

  /* Relu à chaque ouverture : le choix a pu changer dans « Mes clés ». */
  function chargerOpenRouter() {
    return demandeOpenRouter ??= fetch("/api/openrouter")
      .then((r) => (r.ok ? r.json() : null))
      .then((etat) => {
        if (!etat) return;
        openRouter = etat;
        dessinerOpenRouter();
        majResumeIA();
      })
      .catch(() => { /* nouvel essai à la prochaine ouverture */ })
      .finally(() => { demandeOpenRouter = null; });
  }
  $("ecriture-options").addEventListener("toggle", () => {
    if ($("ecriture-options").open && iaChoisie() === "openrouter") chargerOpenRouter();
  });
  choixModele.addEventListener("change", async () => {
    let souci = "";
    choixModele.disabled = true;
    try {
      const r = await fetch("/api/openrouter", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: choixModele.value }) });
      const donnees = await r.json().catch(() => null);
      if (r.ok) openRouter.choisi = donnees.choisi;
      else souci = donnees?.erreur || "Le choix n’a pas été gardé.";
    } catch {
      souci = "Le choix n’a pas été gardé. Réessaie.";
    }
    choixModele.disabled = false;
    dessinerOpenRouter(souci);
    majResumeIA();
    choixModele.focus();
  });

  function majResumeIA() {
    const id = iaChoisie();
    const nom = document.querySelector(`#choix-ia input[value="${id}"]`)?.closest("label").querySelector("b").textContent ?? "Claude";
    const reglable = id === "claude" || id === "codex";
    choixNiveau.closest("label").hidden = !reglable;
    const force = reglable ? NIVEAUX_PAGE[niveauChoisi()] : "";
    $("choix-openrouter").hidden = id !== "openrouter";
    if (id === "openrouter" && !openRouter) chargerOpenRouter();
    const precis = id === "openrouter" ? modeleChoisi() : null;
    $("ia-resume").textContent = [precis && precis.id !== "openrouter/free" ? precis.nom : id === "openrouter" && openRouter && !precis && openRouter.choisi !== "openrouter/free" ? openRouter.choisi.split("/").at(-1) : force ? `${nom} ${force}` : nom, caseEquipe.checked ? "équipe" : ""].filter(Boolean).join(" + ");
  }
  majResumeIA();

  /* Une IA sans clé n'est pas proposée. */
  function majIADisponibles(modeles) {
    for (const [id, branchee] of Object.entries(modeles)) {
      const entree = document.querySelector(`#choix-ia input[value="${id}"]`);
      if (!entree) continue;
      entree.disabled = !branchee;
      entree.closest("label").hidden = !branchee;
    }
    /* L'IA choisie n'est pas là : on prend la première qui l'est. */
    const libres = [...document.querySelectorAll("#choix-ia input:not(:disabled)")];
    if (libres.length && !libres.some((entree) => entree.checked)) {
      libres[0].checked = true;
      majResumeIA();
    }
    /* « avec » : une clé ou un programme connecté. */
    $("premiere-cle").hidden = modeles.claude !== false || modeles.codex !== false || Object.values(modeles).some(Boolean);
  }

  async function creerConversationVide(titre) {
    const reponse = await fetch("/api/conversations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ titre })
    });
    const donnees = await reponse.json().catch(() => null);
    if (!reponse.ok || !donnees?.id) throw new Error(donnees?.erreur || "La conversation n'a pas pu être créée.");
    return donnees;
  }

  let creationEnCours = false;

  async function envoyerDemande() {
    if (creationEnCours || envois.has(conversationCourante)) return;

    const champ = $("ask");
    const texteSaisi = champ.value;
    const pieces = typeof AgoraPieces !== "undefined" ? AgoraPieces.pretes() : [];
    if (typeof AgoraPieces !== "undefined" && AgoraPieces.enCours()) {
      toast("Attends la fin de l'envoi des fichiers.");
      return;
    }
    let message = texteSaisi.trim();
    if (!message && pieces.length) message = pieces.length > 1 ? "Regarde ces fichiers." : "Regarde ce fichier.";
    if (!message) {
      toast("Écris d'abord ta demande");
      champ.focus();
      return;
    }

    const chef = iaChoisie();
    const ensemble = caseEquipe.checked && equipe(chef).length > 1;
    const modeles = ensemble ? equipe(chef) : [chef];
    $("ecriture-options").open = false;

    /* Une nouvelle conversation est créée tout de suite : elle a son nom dans
       la liste et on peut la quitter et y revenir pendant que l'équipe travaille. */
    let id = conversationCourante;
    if (!id) {
      let creee;
      creationEnCours = true;
      try {
        creee = await creerConversationVide(titreDepuisTexte(message));
      } catch (erreur) {
        toast(erreur.message);
        return;
      } finally {
        creationEnCours = false;
      }
      if (!creee) return;
      id = creee.id;
      conversationCourante = id;
      retenirConversation(id);
      $("fil-titre").textContent = creee.titre || "Nouvelle conversation";
      listeConversations = [{ id, titre: creee.titre, messages: 0, modifiee: new Date().toISOString() },
        ...listeConversations.filter((c) => c.id !== id)];
    }

    /* « Demander une modification » joint un média au message suivant. */
    const mediaJoint = typeof AgoraMedias !== "undefined" ? AgoraMedias.jointCourant() : null;
    const corps = {
      modeles,
      mode: ensemble ? "ensemble" : "une",
      niveau: niveauChoisi(),
      /* Le modèle que la page montre : le serveur refuse s'il est devenu payant. */
      ...(modeles.includes("openrouter") && openRouter ? { modeleOpenRouter: openRouter.choisi } : {}),
      message,
      conversation: id,
      ...(mediaJoint ? { mediaJoint: mediaJoint.url } : {}),
      ...(pieces.length ? { pieces: pieces.map((p) => p.fichier) } : {})
    };

    const envoi = {
      id,
      controle: new AbortController(),
      texte: texteSaisi,
      ensemble,
      arretee: false,
      debut: Date.now(),
      messagePersonne: {
        role: "personne",
        modele: null,
        texte: message,
        quand: new Date().toISOString(),
        jetons: null,
        ...(mediaJoint ? { mediaJoint } : {}),
        ...(pieces.length ? { pieces } : {})
      }
    };
    envois.set(id, envoi);

    /* Le champ et les fichiers repartent à zéro tout de suite. */
    champ.value = "";
    brouillons.delete(id);
    champ.dispatchEvent(new Event("input", { bubbles: true }));
    if (mediaJoint && typeof AgoraMedias !== "undefined") AgoraMedias.viderJoint();
    if (pieces.length) AgoraPieces.vider();

    $("fil-etat").textContent = "Travail en cours";
    montrerEnvoi(envoi);
    allerEnBas();
    majBoutons();
    rendreListe();

    let erreurTexte = null;
    try {
      const reponse = await fetch("/api/demande", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corps),
        signal: envoi.controle.signal
      });
      const donnees = await reponse.json().catch(() => null);
      if (!reponse.ok) erreurTexte = donnees?.erreur || "Le serveur n'a pas répondu correctement.";
      if (reponse.status === 409 && typeof donnees?.modeleOpenRouter === "string") {
        openRouter = { modeles: openRouter?.modeles ?? [], choisi: donnees.modeleOpenRouter };
        dessinerOpenRouter();
        majResumeIA();
        chargerOpenRouter();
        /* Rien n'est parti : ce qui était joint revient avec le texte. */
        if (conversationCourante === id) {
          if (pieces.length) AgoraPieces.remettre(pieces);
          if (mediaJoint && typeof AgoraMedias !== "undefined") AgoraMedias.joindre(mediaJoint);
          if (champ.value.trim()) remplirEcriture(`${envoi.texte}\n${champ.value}`);
        } else {
          /* La personne est ailleurs : le texte l'attend dans cette conversation. */
          brouillons.set(id, [envoi.texte, brouillons.get(id)].filter(Boolean).join("\n"));
          if (pieces.length) toast("Message pas envoyé. Pense à remettre tes fichiers.");
        }
      }
    } catch (erreur) {
      if (envoi.arretee) erreurTexte = null;
      else erreurTexte = erreur instanceof TypeError
        ? "Le serveur ne répond pas. Vérifie qu'il est bien lancé."
        : erreur.message || "Erreur inconnue.";
    }

    envois.delete(id);

    if (envoi.arretee) {
      if (conversationCourante === id) {
        const attente = $("fil").querySelector(".fil-attente");
        if (attente) {
          attente.querySelector(".accord")?.remove();
          attente.querySelector(".attente-ligne").textContent = "Arrêté par toi.";
          attente.className = "msg msg-ia demande-arretee";
        }
        $("fil-etat").textContent = "Arrêté";
      }
      majBoutons();
      rendreListe();
      return;
    }

    if (conversationCourante === id) {
      /* La réponse arrive dans la conversation ouverte : on la montre en entier. */
      const suivre = colleEnBas;
      try {
        await chargerConversation(id, { position: suivre ? "bas" : "restaurer" });
        if (!suivre) $("fil-bas").hidden = false;
      } catch {
        /* le fil reste tel quel, l'erreur est dite juste en dessous */
      }
      if (erreurTexte) {
        $("fil").querySelector(".fil-attente")?.remove();
        const dernier = $("fil").lastElementChild;
        if (!dernier?.classList.contains("msg-erreur")) {
          $("fil").append(elementMessage({ role: "ia", modele: "Agora", texte: "", quand: new Date().toISOString(), jetons: null, erreur: erreurTexte }));
          if (colleEnBas) allerEnBas();
        }
        $("fil-etat").textContent = erreurTexte;
        /* Le texte revient dans le champ pour pouvoir réessayer. */
        if (!champ.value.trim()) remplirEcriture(envoi.texte);
      }
    } else {
      /* La personne est ailleurs : un point dans la liste et un petit message. */
      nonLues.add(id);
      const titre = listeConversations.find((c) => c.id === id)?.titre || "une conversation";
      toast(erreurTexte ? `Souci dans « ${titre} »` : `Réponse arrivée dans « ${titre} »`);
    }
    majBoutons();
    chargerListe($("conversations-recherche").value).catch(() => rendreListe());
  }

  function titreDepuisTexte(texte) {
    const propre = String(texte).replace(/\s+/g, " ").trim();
    return propre.length > 60 ? `${propre.slice(0, 57)}…` : propre || "Nouvelle conversation";
  }

  $("composer").addEventListener("submit", e => {
    e.preventDefault();
    /* Pendant un travail, seul un vrai clic sur Stop arrête.
       La touche Entrée ne doit jamais arrêter le travail par erreur. */
    if (envois.has(conversationCourante)) {
      if (e.submitter === boutonEnvoi) arreterDemande();
      return;
    }
    envoyerDemande();
  });

  /* Au chargement, rouvre la dernière conversation, à l'endroit où on lisait. */
  const initialisationDiscussion = (async () => {
    try {
      const liste = await chargerListe();
      const voulue = lireDerniereConversation();
      if (voulue && liste.some(conversation => conversation.id === voulue)) {
        await chargerConversation(voulue);
      } else if (liste.length > 0) {
        await chargerConversation(liste[0].id);
      } else {
        nouvelleConversation({ focus: false });
      }
    } catch (erreur) {
      $("fil-etat").textContent = erreur.message;
      nouvelleConversation({ focus: false });
    }
  })();
  addEventListener("pagehide", garderPosition);

  /* ---------- Déconnexion ---------- */
  const boutonDeconnexion = $("deconnexion");
  let demandeEtat;
  window.AgoraEtat = function lireEtat() {
    demandeEtat ??= fetch("/api/etat", { headers: { accept: "application/json" } })
      .then((reponse) => reponse.ok ? reponse.json() : null)
      .then((etat) => {
        if (etat?.motDePasse) boutonDeconnexion.hidden = false;
        if (etat?.modeles) {
          majIADisponibles(etat.modeles);
        }
        return etat;
      })
      .catch(() => null)
      .finally(() => { demandeEtat = null; });
    return demandeEtat;
  };
  boutonDeconnexion.addEventListener("click", async () => {
    boutonDeconnexion.disabled = true;
    try {
      await fetch("/api/deconnexion", { method: "POST" });
    } catch {
      /* la page de connexion reste accessible même si le serveur a coupé */
    }
    location.assign("/connexion");
  });

  window.AgoraEtat();
})();
