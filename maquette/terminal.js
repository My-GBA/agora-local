/* Le terminal dans la page : un vrai terminal de cet ordinateur, que seule la
   personne utilise. Aucune IA n'y écrit. */
(() => {
  const $ = (id) => document.getElementById(id);
  let term = null;
  let ajusteur = null;
  let flux = null;
  let ouvert = false;
  let pret = false;
  let fileEntree = "";
  let minuterieEntree = null;
  let envoiEnCours = Promise.resolve();

  function etat(texte) {
    const zone = $("terminal-etat");
    if (zone) zone.textContent = texte;
  }

  async function poster(action, corps = {}) {
    const reponse = await fetch(`/api/terminal/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(corps)
    });
    let donnees = {};
    try {
      donnees = await reponse.json();
    } catch {
      /* réponse vide */
    }
    if (!reponse.ok) throw new Error(donnees.erreur || "Le terminal ne répond pas.");
    return donnees;
  }

  function envoyer(texte) {
    fileEntree += texte;
    if (minuterieEntree) return;
    minuterieEntree = setTimeout(() => {
      const morceau = fileEntree;
      fileEntree = "";
      minuterieEntree = null;
      envoiEnCours = envoiEnCours
        .then(() => poster("entree", { texte: morceau }))
        .catch((erreur) => etat(erreur.message));
    }, 12);
  }

  function creerTerminal() {
    if (term) return;
    term = new window.Terminal({
      cursorBlink: true,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: window.matchMedia("(max-width: 640px)").matches ? 13 : 14,
      scrollback: 5000,
      convertEol: false,
      theme: {
        background: "#1f1e1d",
        foreground: "#e8ecff",
        cursor: "#3ee0ff",
        selectionBackground: "#2a3d7a"
      }
    });
    ajusteur = new window.FitAddon.FitAddon();
    term.loadAddon(ajusteur);
    term.open($("terminal-ecran"));
    /* Nom en français pour les lecteurs d'écran. */
    term.textarea?.setAttribute("aria-label", "Saisie du terminal. Maj + Échap pour en sortir");
    /* Le terminal prend toutes les touches, Tab compris. Maj + Échap en sort
       toujours : sans cela, le clavier resterait enfermé dedans. */
    term.attachCustomKeyEventHandler((evenement) => {
      if (evenement.key !== "Escape" || !evenement.shiftKey) return true;
      if (evenement.type === "keydown") reduire();
      return false;
    });
    term.onData((donnees) => {
      if (!ouvert) return;
      envoyer(donnees);
    });
    let minuterieTaille = null;
    const surTaille = () => {
      clearTimeout(minuterieTaille);
      minuterieTaille = setTimeout(ajuster, 120);
    };
    window.addEventListener("resize", surTaille);
    new ResizeObserver(surTaille).observe($("terminal-ecran"));
  }

  function ajuster() {
    if (!term || $("terminal-panneau").hidden) return;
    try {
      ajusteur.fit();
    } catch {
      return;
    }
    if (ouvert) poster("taille", { colonnes: term.cols, lignes: term.rows }).catch(() => {});
  }

  function decoder(base64) {
    const binaire = atob(base64);
    const octets = new Uint8Array(binaire.length);
    for (let i = 0; i < binaire.length; i += 1) octets[i] = binaire.charCodeAt(i);
    return octets;
  }

  /* Un message du serveur : « event: … » puis « data: … ». */
  function recevoir(message) {
    const champs = Object.fromEntries(message.split("\n").map((l) => /^(event|data): ?(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
    if (champs.data === undefined) return;
    let donnees = {};
    try { donnees = JSON.parse(champs.data); } catch { /* message vide */ }
    if (champs.event === "fin") return finSession(donnees.raison || "Terminal fermé.");
    if (champs.event === "remplace") return finSession("Terminal ouvert dans une autre fenêtre.", { garderServeur: true });
    const rejeu = champs.event === "rejeu";
    if (rejeu) term.reset();
    if (donnees.d) term.write(decoder(donnees.d));
    if (!pret || rejeu) etat("Prêt.");
    pret = true;
  }

  /* Écoute le terminal. Si la connexion tombe, on la reprend. */
  async function brancherFlux() {
    flux?.abort();
    const ici = flux = new AbortController();
    while (flux === ici) {
      try {
        const reponse = await fetch("/api/terminal/flux", { signal: ici.signal });
        if (!reponse.ok) throw new Error("flux refusé");
        const lecteur = reponse.body.pipeThrough(new TextDecoderStream()).getReader();
        let reste = "";
        for (;;) {
          const { done, value } = await lecteur.read();
          if (done || flux !== ici) break;
          const messages = (reste + value).split("\n\n");
          reste = messages.pop();
          messages.forEach(recevoir);
        }
      } catch { /* on réessaie plus bas */ }
      if (flux !== ici) return;
      etat("Connexion perdue, reconnexion…");
      await new Promise((fin) => setTimeout(fin, 1500));
    }
  }

  function finSession(raison, { garderServeur = false } = {}) {
    flux?.abort();
    flux = null;
    const etaitOuvert = ouvert;
    ouvert = false;
    pret = false;
    etat(raison);
    $("terminal-relancer").hidden = false;
    if (term && etaitOuvert && !garderServeur) term.write(`\r\n\x1b[33m${raison}\x1b[0m\r\n`);
  }

  async function demarrer() {
    creerTerminal();
    $("terminal-relancer").hidden = true;
    etat("Ouverture…");
    try {
      ajusteur.fit();
    } catch {
      /* taille par défaut */
    }
    try {
      const reponse = await poster("ouvrir", { colonnes: term.cols, lignes: term.rows });
      if (reponse.nouveau) term.reset();
    } catch (erreur) {
      etat(erreur.message);
      $("terminal-relancer").hidden = false;
      return;
    }
    ouvert = true;
    pret = false;
    brancherFlux();
    term.focus();
  }

  function montrer() {
    const panneau = $("terminal-panneau");
    panneau.hidden = false;
    document.body.classList.add("terminal-visible");
    $("ouvrir-terminal").setAttribute("aria-expanded", "true");
    if (!ouvert) demarrer();
    else {
      setTimeout(ajuster, 50);
      term.focus();
    }
  }

  function reduire() {
    $("terminal-panneau").hidden = true;
    document.body.classList.remove("terminal-visible");
    $("ouvrir-terminal").setAttribute("aria-expanded", "false");
    /* Sur téléphone, le bouton est dans le menu fermé : on vise le bouton du menu. */
    $($("ouvrir-terminal").closest("[inert]") ? "ouvrir-conversations" : "ouvrir-terminal").focus();
  }

  async function fermer() {
    try {
      await poster("fermer");
    } catch {
      /* déjà fermé */
    }
    finSession("Terminal fermé.");
    reduire();
  }

  function initialiser() {
    const bouton = $("ouvrir-terminal");
    if (!bouton) return;
    bouton.hidden = false;
    bouton.addEventListener("click", () => {
      if ($("terminal-panneau").hidden) montrer();
      else reduire();
    });
    $("terminal-reduire").addEventListener("click", reduire);
    $("terminal-fermer").addEventListener("click", fermer);
    $("terminal-relancer").addEventListener("click", demarrer);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialiser);
  else initialiser();
})();
