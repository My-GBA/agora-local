/* Lancer un programme, le suivre et l'arrêter. */
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { arreterArbre, preparer, WINDOWS } from "../systeme.mjs";
import { environnementSansCles } from "./environnement.mjs";

/* Le silence le plus long accepté : une IA qui écrit encore n'est pas coupée. */
export const DELAI_MAX = 300_000;

export const LIMITE_SORTIE = 2 * 1024 * 1024;

/* Une seule ligne du flux en direct (un gros fichier lu tient sur une ligne). */
const LIMITE_LIGNE = 24 * 1024 * 1024;

/* Les programmes en cours : à l'arrêt d'Agora, aucun ne doit continuer seul
   (une demande payante, par exemple). */
export const enCours = new Set();

export function arreterTout() {
  for (const arreter of enCours) arreter();
  enCours.clear();
}

/* Lance une commande sans shell. Les arguments restent un tableau fixe et la demande
   passe seulement par l'entrée standard. Le processus est arrêté après un long silence,
   au-delà de 2 Mo de sortie, ou si la demande est abandonnée. */
export function lancerCommandeProcessus({
  commande,
  arguments: args,
  entree,
  dossier,
  delai = DELAI_MAX,
  signal,
  env,
  dejaPropre = false,
  surLigne = null
}) {
  return new Promise((resoudre, rejeter) => {
    if (signal?.aborted) {
      const cause = new Error("demande abandonnée");
      cause.code = "ABANDON";
      rejeter(cause);
      return;
    }

    let termine = false;
    let sortie = "";
    let erreur = "";
    let octets = 0;
    /* Avec `surLigne`, la sortie est lue ligne par ligne en direct et seules les
       lignes utiles à la réponse sont gardées : un long travail ne remplit
       jamais la limite de sortie avec ses étapes. */
    const decodeur = new StringDecoder("utf8");
    let reste = "";
    const trierLigne = (ligne) => {
      if (!ligne.trim()) return "";
      try {
        return surLigne(ligne) ? `${ligne}\n` : "";
      } catch {
        return "";
      }
    };
    let minuteur = null;
    let surAbandon = null;

    const arreterProcessus = () => arreterArbre(enfant);

    const finir = (action, valeur) => {
      if (termine) return;
      termine = true;
      if (minuteur) clearTimeout(minuteur);
      if (surAbandon) signal?.removeEventListener("abort", surAbandon);
      action(valeur);
    };

    let enfant;
    try {
      const propre = dejaPropre ? env : environnementSansCles(env);
      enfant = spawn(...preparer(commande, args, propre), {
        cwd: dossier,
        shell: false,
        detached: !WINDOWS,
        stdio: ["pipe", "pipe", "pipe"],
        env: propre
      });
      enCours.add(arreterProcessus);
    } catch (cause) {
      rejeter(cause);
      return;
    }

    const echouer = (code, message) => {
      const cause = new Error(message);
      cause.code = code;
      finir(rejeter, cause);
    };

    const ajouter = (morceau, flux) => {
      if (termine) return;
      let garde = null;
      if (surLigne && flux === "sortie") {
        const lignes = (reste + decodeur.write(morceau)).split("\n");
        reste = lignes.pop();
        garde = lignes.map(trierLigne).join("");
        octets += Buffer.byteLength(garde);
      } else {
        octets += Buffer.byteLength(morceau);
        garde = flux === "sortie" ? decodeur.write(morceau) : null;
      }
      if (octets > LIMITE_SORTIE || reste.length > LIMITE_LIGNE) {
        arreterProcessus();
        echouer("SORTIE", "sortie trop longue");
        return;
      }
      if (garde !== null) sortie += garde;
      else erreur += morceau;
    };

    enfant.stdout.on("data", (morceau) => ajouter(morceau, "sortie"));
    enfant.stderr.setEncoding("utf8").on("data", (morceau) => ajouter(morceau, "erreur"));
    enfant.stdin.on("error", () => {
      /* le processus a pu s'arrêter avant de lire toute la demande */
    });
    enfant.on("error", (cause) => {
      enCours.delete(arreterProcessus);
      finir(rejeter, cause);
    });
    enfant.on("close", (code) => {
      enCours.delete(arreterProcessus);
      if (!termine && surLigne && reste) sortie += trierLigne(reste);
      finir(resoudre, { code, sortie, erreur });
    });

    surAbandon = () => {
      arreterProcessus();
      echouer("ABANDON", "demande abandonnée");
    };
    signal?.addEventListener("abort", surAbandon, { once: true });
    if (signal?.aborted) surAbandon();

    minuteur = setTimeout(() => {
      arreterProcessus();
      echouer("DELAI", "délai dépassé");
    }, delai);
    enfant.stdout.on("data", () => { if (!termine) minuteur.refresh(); });

    enfant.stdin.end(String(entree ?? ""));
  });
}
