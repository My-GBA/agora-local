/* Conversations d'Agora : un fichier JSON par conversation, dans un dossier
   réservé au serveur. L'identifiant est validé avant tout accès disque. */
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync
} from "node:fs";
import { join, resolve } from "node:path";
import { ecrirePrive } from "./disque.mjs";

const ID_CONVERSATION = /^[0-9a-f]{32}$/;
export const LIMITE_CONVERSATION = 2 * 1024 * 1024;
export const LIMITE_CONVERSATIONS = 2000;
const TITRE_DEFAUT = "Nouvelle conversation";
const TITRE_MAX = 120;
export const MESSAGE_TROP_GRANDE = "Cette conversation dépasse 2 Mo. Crée une nouvelle conversation.";
const TITRE_AUTO_MAX = 80;

const MESSAGES = {
  id: "L'identifiant de la conversation est invalide.",
  introuvable: "Conversation introuvable.",
  existeDeja: "Cette conversation existe déjà.",
  titre: `Le titre doit contenir entre 1 et ${TITRE_MAX} caractères.`,
  tropGrande: MESSAGE_TROP_GRANDE,
  tropDeConversations: `Il y a déjà ${LIMITE_CONVERSATIONS} conversations. Mets-en une à la corbeille avant d'en créer une autre.`
};

/* Erreur lisible par le serveur HTTP, avec un code stable pour choisir le statut. */
class ErreurConversations extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ErreurConversations";
    this.code = code;
    this.statut = { TROP_GRANDE: 413, TROP_DE_CONVERSATIONS: 507, INTROUVABLE: 404, CONFLIT: 409, TITRE: 400, ID: 400 }[code] ?? 500;
  }
}

export function idConversationValide(id) {
  return typeof id === "string" && ID_CONVERSATION.test(id);
}

function validerId(id) {
  if (!idConversationValide(id)) throw new ErreurConversations("ID", MESSAGES.id);
  return id;
}

function normaliserTexte(texte) {
  return String(texte ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/* Titre tiré des premiers mots de la première demande. */
export function titreDepuisMessage(message) {
  const texte = String(message ?? "").trim().replace(/\s+/g, " ");
  if (!texte) return TITRE_DEFAUT;
  if (texte.length <= TITRE_AUTO_MAX) return texte;
  const coupe = texte.slice(0, TITRE_AUTO_MAX - 1);
  const espace = coupe.lastIndexOf(" ");
  const debut = espace >= 40 ? coupe.slice(0, espace) : coupe;
  return `${debut.trimEnd()}…`;
}

function normaliserTitre(titre) {
  if (typeof titre !== "string") throw new ErreurConversations("TITRE", MESSAGES.titre);
  const propre = titre.trim().replace(/\s+/g, " ");
  if (!propre || propre.length > TITRE_MAX) {
    throw new ErreurConversations("TITRE", MESSAGES.titre);
  }
  return propre;
}

function instantTexte(maintenant) {
  return new Date(maintenant()).toISOString();
}

function dernieresIA(conversation) {
  const vus = [];
  for (let i = conversation.messages.length - 1; i >= 0 && vus.length < 3; i -= 1) {
    const message = conversation.messages[i];
    if (message?.role !== "ia" || typeof message.modele !== "string" || !message.modele) continue;
    if (!vus.includes(message.modele)) vus.push(message.modele);
  }
  return vus;
}

function resume(conversation) {
  return {
    id: conversation.id,
    ...(conversation.espace ? { espace: conversation.espace } : {}),
    titre: conversation.titre,
    creee: conversation.creee,
    modifiee: conversation.modifiee,
    messages: Array.isArray(conversation.messages) ? conversation.messages.length : 0,
    modeles: dernieresIA(conversation)
  };
}

/* Conversation relue depuis le disque. Un fichier absent, illisible ou dont
   l'identifiant ne correspond pas au nom est considéré comme introuvable. */
function lireConversation(fichier, id) {
  let donnees;
  try {
    donnees = JSON.parse(readFileSync(fichier, "utf8"));
  } catch {
    return null;
  }
  if (!donnees || typeof donnees !== "object" || Array.isArray(donnees)) return null;
  if (donnees.id !== id || !idConversationValide(donnees.id)) return null;
  if (typeof donnees.titre !== "string" || !donnees.titre.trim()) return null;
  if (!Array.isArray(donnees.messages)) return null;
  return {
    id: donnees.id,
    ...(idConversationValide(donnees.espace) ? { espace: donnees.espace } : {}),
    titre: donnees.titre,
    creee: typeof donnees.creee === "string" ? donnees.creee : null,
    modifiee: typeof donnees.modifiee === "string" ? donnees.modifiee : null,
    messages: donnees.messages.filter(
      (message) => message && typeof message === "object" && !Array.isArray(message)
    )
  };
}

export class StockageConversations {
  constructor({ dossier, maintenant = Date.now }) {
    this.dossier = resolve(dossier);
    this.corbeille = join(this.dossier, "corbeille");
    this.maintenant = maintenant;
    /* Résumé de chaque fichier déjà lu, gardé tant que le fichier ne change pas :
       la liste reste rapide avec beaucoup de discussions. */
    this.resumes = new Map();
  }

  assurerDossier(dossier = this.dossier) {
    mkdirSync(dossier, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dossier, 0o700);
    } catch {
      /* le dossier appartient peut-être à un autre utilisateur */
    }
  }

  fichier(id) {
    validerId(id);
    return join(this.dossier, `${id}.json`);
  }

  fichierCorbeille(id) {
    validerId(id);
    return join(this.corbeille, `${id}.json`);
  }

  compter() {
    let entrees;
    try {
      entrees = readdirSync(this.dossier, { withFileTypes: true });
    } catch {
      return 0;
    }
    return entrees.filter((entree) => entree.isFile() && ID_CONVERSATION.test(entree.name.replace(/\.json$/, "")) && entree.name.endsWith(".json")).length;
  }

  lire(id) {
    validerId(id);
    return lireConversation(this.fichier(id), id);
  }

  ecrire(conversation) {
    validerId(conversation.id);
    const contenu = JSON.stringify(conversation);
    if (Buffer.byteLength(contenu, "utf8") > LIMITE_CONVERSATION) {
      throw new ErreurConversations("TROP_GRANDE", MESSAGES.tropGrande);
    }
    ecrirePrive(this.fichier(conversation.id), contenu);
    return conversation;
  }

  creer({ titre = TITRE_DEFAUT, espace = null } = {}) {
    if (this.compter() >= LIMITE_CONVERSATIONS) {
      throw new ErreurConversations("TROP_DE_CONVERSATIONS", MESSAGES.tropDeConversations);
    }
    const maintenant = instantTexte(this.maintenant);
    const conversation = {
      id: randomBytes(16).toString("hex"),
      ...(espace ? { espace: validerId(espace) } : {}),
      titre: normaliserTitre(titre),
      creee: maintenant,
      modifiee: maintenant,
      messages: []
    };
    return this.ecrire(conversation);
  }

  ajouterMessages(id, messages) {
    const conversation = this.lire(id);
    if (!conversation) throw new ErreurConversations("INTROUVABLE", MESSAGES.introuvable);
    conversation.messages.push(...messages);
    conversation.modifiee = instantTexte(this.maintenant);
    return this.ecrire(conversation);
  }

  renommer(id, titre) {
    const conversation = this.lire(id);
    if (!conversation) throw new ErreurConversations("INTROUVABLE", MESSAGES.introuvable);
    conversation.titre = normaliserTitre(titre);
    conversation.modifiee = instantTexte(this.maintenant);
    return this.ecrire(conversation);
  }

  mettreCorbeille(id) {
    const fichier = this.fichier(id);
    if (!existsSync(fichier)) return false;
    this.assurerDossier();
    this.assurerDossier(this.corbeille);
    renameSync(fichier, this.fichierCorbeille(id));
    return true;
  }

  /* Restaure une conversation de la corbeille. Rend null si elle n'y est pas. */
  restaurer(id) {
    const fichier = this.fichierCorbeille(id);
    if (!existsSync(fichier)) return null;
    if (existsSync(this.fichier(id))) {
      throw new ErreurConversations("CONFLIT", MESSAGES.existeDeja);
    }
    const conversation = lireConversation(fichier, id);
    if (!conversation) return null;
    this.assurerDossier();
    renameSync(fichier, this.fichier(id));
    return this.lire(id);
  }

  lister({ q = "", espace = null } = {}) {
    return this.listerDans(this.dossier, { q, espace });
  }

  listerCorbeille({ q = "" } = {}) {
    return this.listerDans(this.corbeille, { q, tous: true });
  }

  resumer(fichier, id) {
    let marque;
    try {
      const { mtimeMs, size, ino } = statSync(fichier);
      marque = `${mtimeMs} ${size} ${ino}`;
    } catch {
      return null;
    }
    const garde = this.resumes.get(fichier);
    if (garde?.marque === marque) return garde.resume;
    const conversation = lireConversation(fichier, id);
    const vu = conversation && resume(conversation);
    this.resumes.set(fichier, { marque, resume: vu });
    return vu;
  }

  /* Sans espace demandé, la liste générale cache les conversations d'un espace
     business. `tous` les montre toutes (corbeille). */
  listerDans(dossier, { q = "", espace = null, tous = false } = {}) {
    let entrees;
    try {
      entrees = readdirSync(dossier, { withFileTypes: true });
    } catch {
      return [];
    }
    const recherche = normaliserTexte(q).trim();
    const liste = [];
    for (const entree of entrees) {
      if (!entree.isFile() || !entree.name.endsWith(".json")) continue;
      const id = entree.name.slice(0, -5);
      if (!idConversationValide(id)) continue;
      const fichier = join(dossier, entree.name);
      const vu = this.resumer(fichier, id);
      if (!vu || (espace ? vu.espace !== espace : !tous && Boolean(vu.espace))) continue;
      if (recherche) {
        const conversation = lireConversation(fichier, id);
        if (!conversation) continue;
        const dansTitre = normaliserTexte(conversation.titre).includes(recherche);
        const dansTextes = conversation.messages.some(
          (message) => normaliserTexte(message.texte).includes(recherche)
        );
        if (!dansTitre && !dansTextes) continue;
      }
      liste.push(vu);
    }
    liste.sort((a, b) => String(b.modifiee ?? "").localeCompare(String(a.modifiee ?? "")));
    return liste;
  }
}
