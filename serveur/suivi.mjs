import { randomBytes } from "node:crypto";

/* Suivi d'une demande en cours : ce que l'IA fait (étapes) et le début de sa
   réponse, pour l'afficher en direct. Rien n'est écrit sur le disque : le suivi
   vit en mémoire et disparaît quand la réponse est enregistrée. */

const ETAPES_MAX = 40;
const TEXTE_MAX = 200_000;

function court(valeur, max = 80) {
  const texte = String(valeur ?? "").replace(/\s+/g, " ").trim();
  return texte.length > max ? `${texte.slice(0, max - 1)}…` : texte;
}

function nomFichier(chemin) {
  return court(String(chemin ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "", 60);
}

function hote(adresse) {
  try {
    return new URL(String(adresse)).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/* Une phrase simple par outil de Claude Code. */
export function phraseOutil(nom, entree = {}) {
  const avec = (debut, detail) => (detail ? `${debut} ${detail}` : debut);
  switch (nom) {
    case "Read": return avec("Lit", nomFichier(entree.file_path) || "un fichier");
    case "Write": return avec("Écrit", nomFichier(entree.file_path) || "un fichier");
    case "Edit":
    case "NotebookEdit": return avec("Modifie", nomFichier(entree.file_path ?? entree.notebook_path) || "un fichier");
    case "Bash": return entree.description ? `Commande : ${court(entree.description)}` : "Lance une commande";
    case "Grep":
    case "Glob": return avec("Cherche dans les fichiers", entree.pattern ? `« ${court(entree.pattern, 50)} »` : "");
    case "WebSearch": return avec("Cherche sur le web", entree.query ? `« ${court(entree.query, 60)} »` : "");
    case "WebFetch": return avec("Lit la page", hote(entree.url));
    case "Skill": return avec("Utilise le skill", court(entree.skill, 40));
    case "Task":
    case "Agent": return avec("Confie une partie :", court(entree.description, 60) || "sous-agent");
    default: {
      const outil = /^mcp__(.+?)__(.+)$/.exec(String(nom ?? ""));
      if (outil) return `Utilise ${court(outil[1].replace(/^claude_ai_/, "").replace(/_/g, " "), 30)}`;
      return "Travaille";
    }
  }
}

const PHRASES_ACTIONS = {
  chercher_google: (e) => `Cherche avec Google « ${court(e.question, 60)} »`,
  outils_du_service: (e) => `Regarde ce que sait faire ${court(e.service, 30)}`,
  utiliser_service: (e) => `Utilise ${court(e.service, 30)}`,
};

function phraseAction(nom, entree) {
  return Object.hasOwn(PHRASES_ACTIONS, nom) ? PHRASES_ACTIONS[nom](entree ?? {}) : "Travaille";
}

export function creerSuivi(masquer = (texte) => texte) {
  const enCours = new Map();
  return {
    ouvrir(id) {
      const fiche = { modele: "", texte: "", etapes: [], accords: [] };
      enCours.set(id, fiche);
      const etape = (phrase) => {
        const propre = court(masquer(String(phrase ?? "")), 140);
        if (!propre || fiche.etapes.at(-1) === propre) return;
        fiche.etapes.push(propre);
        if (fiche.etapes.length > ETAPES_MAX) fiche.etapes.shift();
      };
      return {
        etape,
        modele(nom) {
          fiche.modele = nom;
          fiche.texte = "";
        },
        /* Pour une IA appelée en direct (Gemini) : son texte, puis ses actions. */
        debutTexte() {
          fiche.texte = "";
        },
        texte(morceau) {
          if (fiche.texte.length < TEXTE_MAX) fiche.texte += morceau;
        },
        action(nom, entree) {
          etape(phraseAction(nom, entree));
        },
        /* Lit une ligne du flux de Claude Code ou de Codex. */
        ligne(evenement) {
          if (evenement?.type === "stream_event") {
            /* Un sous-agent a son propre texte : il ne se mélange pas à la réponse. */
            if (evenement.parent_tool_use_id) return;
            const e = evenement.event;
            if (e?.type === "message_start") fiche.texte = "";
            else if (e?.type === "content_block_delta" && e.delta?.type === "text_delta") {
              if (fiche.texte.length < TEXTE_MAX) fiche.texte += e.delta.text ?? "";
            }
          } else if (evenement?.type === "assistant") {
            for (const bloc of evenement.message?.content ?? []) {
              if (bloc?.type === "tool_use") etape(phraseOutil(bloc.name, bloc.input ?? {}));
            }
          } else if (evenement?.type === "item.started" || evenement?.type === "item.completed") {
            const item = evenement.item ?? {};
            if (item.type === "command_execution" && evenement.type === "item.started") etape("Lance une commande");
            else if (item.type === "file_change") etape("Modifie des fichiers");
            else if (item.type === "web_search") etape("Cherche sur le web");
            else if (item.type === "agent_message" && typeof item.text === "string") fiche.texte = item.text;
          }
        },
        /* Demande l'accord de la personne et attend sa réponse. Sans réponse, c'est non. */
        confirmer(demande, signal = null, attenteMs = 120_000) {
          return new Promise((resoudre) => {
            const accord = { id: randomBytes(12).toString("hex"), demande };
            const finir = (oui) => {
              clearTimeout(minuteur);
              signal?.removeEventListener("abort", refuser);
              fiche.accords = fiche.accords.filter((a) => a !== accord);
              resoudre(oui === true);
              fiche.accords[0]?.armer();
            };
            const refuser = () => finir(false);
            let minuteur = null;
            /* Une seule carte à la fois : le temps compte quand elle est affichée. */
            accord.armer = () => { minuteur ??= setTimeout(refuser, attenteMs); };
            accord.finir = finir;
            if (signal?.aborted) return finir(false);
            signal?.addEventListener("abort", refuser, { once: true });
            fiche.accords.push(accord);
            fiche.accords[0].armer();
          });
        },
        etapes: () => [...fiche.etapes],
        fermer() {
          for (const accord of [...fiche.accords]) accord.finir(false);
          if (enCours.get(id) === fiche) enCours.delete(id);
        }
      };
    },
    lire(id) {
      const fiche = enCours.get(id);
      if (!fiche) return { actif: false };
      const accord = fiche.accords[0];
      return {
        actif: true, modele: fiche.modele, texte: masquer(fiche.texte), etapes: [...fiche.etapes],
        ...(accord ? { accord: { id: accord.id, ...accord.demande, detail: masquer(accord.demande.detail) } } : {})
      };
    },
    repondre(id, idAccord, oui) {
      const accord = enCours.get(id)?.accords.find((a) => a.id === idAccord);
      if (!accord) return false;
      accord.finir(oui === true);
      return true;
    }
  };
}
