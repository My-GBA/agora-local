import { pipeline } from "node:stream";

/* Envoie un fichier au navigateur. Un fichier illisible ou une lecture coupée
   ferme les deux côtés : le serveur continue, et aucun fichier ne reste ouvert. */
export function envoyerFichier(lecture, reponse) {
  pipeline(lecture, reponse, () => {});
}
