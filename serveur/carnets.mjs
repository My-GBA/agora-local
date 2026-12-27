import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { ecrirePrive, lireJsonPrive, listeDeFiches } from "./disque.mjs";

const MESSAGE_CHAMPS = "Vérifie les champs du formulaire.";
const STATUTS_PUBLICATION = new Set(["a-faire", "a-valider", "programme", "publie"]);
const MOTIF_ISO = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

export class ErreurCarnet extends Error {
  constructor(statut, message) {
    super(message);
    this.statut = statut;
  }
}

function erreurChamps() {
  return new ErreurCarnet(400, MESSAGE_CHAMPS);
}

function identifiant() {
  return randomBytes(6).toString("hex");
}

function maintenant() {
  return new Date().toISOString();
}

function texte(valeur, max, obligatoire = false) {
  const contenu = typeof valeur === "string" ? valeur.trim() : "";
  if (contenu.length > max || (obligatoire && !contenu)) throw erreurChamps();
  return contenu;
}

function joursDansMois(annee, mois) {
  if (mois === 2) {
    const bissextile = annee % 4 === 0 && (annee % 100 !== 0 || annee % 400 === 0);
    return bissextile ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(mois) ? 30 : 31;
}

function dateISO(valeur) {
  if (typeof valeur !== "string") throw erreurChamps();
  const brut = valeur.trim();
  const correspondance = MOTIF_ISO.exec(brut);
  if (!correspondance) throw erreurChamps();

  const annee = Number(correspondance[1]);
  const mois = Number(correspondance[2]);
  const jour = Number(correspondance[3]);
  const heure = correspondance[4] === undefined ? 0 : Number(correspondance[4]);
  const minute = correspondance[5] === undefined ? 0 : Number(correspondance[5]);
  const seconde = correspondance[6] === undefined ? 0 : Number(correspondance[6]);

  if (mois < 1 || mois > 12 || jour < 1 || jour > joursDansMois(annee, mois)) throw erreurChamps();
  if (heure > 23 || minute > 59 || seconde > 59) throw erreurChamps();

  const zone = correspondance[8];
  if (zone && zone.toUpperCase() !== "Z") {
    const chiffres = zone.slice(1).replace(":", "");
    if (Number(chiffres.slice(0, 2)) > 23 || Number(chiffres.slice(2)) > 59) throw erreurChamps();
  }

  const temps = Date.parse(brut);
  if (!Number.isFinite(temps)) throw erreurChamps();
  return new Date(temps).toISOString();
}

function datePublication(valeur) {
  if (typeof valeur !== "string" || !valeur.trim()) throw erreurChamps();
  return dateISO(valeur);
}

function statutParmi(valeur, autorises, defaut) {
  if (defaut !== undefined && valeur === undefined) return defaut;
  const statut = typeof valeur === "string" ? valeur.trim() : "";
  if (!autorises.has(statut)) throw erreurChamps();
  return statut;
}

function comparerDate(champ) {
  return (a, b) => {
    const difference = Date.parse(a[champ]) - Date.parse(b[champ]);
    return Number.isFinite(difference) ? difference : 0;
  };
}

export function creerCarnets(dossier) {
  const fichierDe = (carnet) => {
    if (carnet !== "contenu") throw new ErreurCarnet(404, "Carnet introuvable.");
    return join(dossier, `${carnet}.json`);
  };
  const valide = (etat) => listeDeFiches(etat?.idees) && listeDeFiches(etat.calendrier);
  const lire = (carnet) => lireJsonPrive(fichierDe(carnet), { idees: [], calendrier: [] }, valide);
  const enregistrer = (carnet, etat) => ecrirePrive(fichierDe(carnet), JSON.stringify(etat));

  function modifierContenu(etat, action, donnees) {
    if (action === "idee") {
      if (etat.idees.length >= 500) throw new ErreurCarnet(400, "Trop d’idées.");
      const titre = texte(donnees.titre, 200, true);
      const marque = texte(donnees.marque, 60);
      const note = texte(donnees.note, 2000);
      etat.idees.unshift({ id: identifiant(), titre, marque, note, cree: maintenant() });
      return;
    }

    if (action === "retirer-idee") {
      const index = etat.idees.findIndex((element) => element.id === donnees.id);
      if (index === -1) throw new ErreurCarnet(404, "Élément introuvable.");
      etat.idees.splice(index, 1);
      return;
    }

    if (action === "planifier") {
      if (etat.calendrier.length >= 500) throw new ErreurCarnet(400, "Trop de publications.");
      const quand = datePublication(donnees.quand);
      const titre = texte(donnees.titre, 200, true);
      const marque = texte(donnees.marque, 60);
      const reseau = texte(donnees.reseau, 40);
      const statut = statutParmi(donnees.statut, STATUTS_PUBLICATION, "a-faire");
      etat.calendrier.push({
        id: identifiant(),
        quand,
        titre,
        marque,
        reseau,
        statut,
        cree: maintenant()
      });
      etat.calendrier.sort(comparerDate("quand"));
      return;
    }

    if (action === "statut") {
      const publication = etat.calendrier.find((element) => element.id === donnees.id);
      if (!publication) throw new ErreurCarnet(404, "Élément introuvable.");
      publication.statut = statutParmi(donnees.statut, STATUTS_PUBLICATION);
      return;
    }

    if (action === "retirer") {
      const index = etat.calendrier.findIndex((element) => element.id === donnees.id);
      if (index === -1) throw new ErreurCarnet(404, "Élément introuvable.");
      etat.calendrier.splice(index, 1);
      return;
    }

    if (action === "idee-vers-calendrier") {
      const index = etat.idees.findIndex((element) => element.id === donnees.id);
      if (index === -1) throw new ErreurCarnet(404, "Élément introuvable.");
      if (etat.calendrier.length >= 500) throw new ErreurCarnet(400, "Trop de publications.");
      const quand = datePublication(donnees.quand);
      const idee = etat.idees[index];
      etat.calendrier.push({
        id: identifiant(),
        quand,
        titre: idee.titre,
        marque: idee.marque,
        reseau: "",
        statut: "a-faire",
        cree: maintenant()
      });
      etat.calendrier.sort(comparerDate("quand"));
      etat.idees.splice(index, 1);
      return;
    }

    throw new ErreurCarnet(404, "Action inconnue.");
  }

  function modifier(carnet, action, donnees) {
    const etat = lire(carnet);
    if (!donnees || typeof donnees !== "object" || Array.isArray(donnees)) throw erreurChamps();
    modifierContenu(etat, action, donnees);
    enregistrer(carnet, etat);
    return etat;
  }

  return { lire, modifier };
}
