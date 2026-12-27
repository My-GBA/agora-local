/* Demandes envoyées à Maestro depuis le Studio : vidéo, image, références,
   statut et rangement des fichiers finis dans les médias d'Agora. Node 22,
   aucune dépendance. Tous les appels extérieurs viennent du contexte injecté. */
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { lireOctets, lireReponse, repondreErreur, repondreJson } from "./http.mjs";

const RESOLUTIONS = { "9:16": "768x1344", "16:9": "1344x768", "1:1": "1024x1024" };
const FICHIERS_MAX = 20;
const ESSAIS_MAX = 5;
const TAILLE_REFERENCE_MAX = 20 * 1024 * 1024;
const EXTENSIONS_IMAGE = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const STATUTS_REUSSIS = ["completed", "complete", "done", "succeeded"];
const STATUTS_FINIS = [...STATUTS_REUSSIS, "failed", "cancelled"];

export function creerDemandes(contexte) {
  const {
    stockage,
    fetchImpl,
    maintenant,
    aleatoire,
    lienMaestro,
    pret,
    paramsVideoBase,
    medias,
    MESSAGES
  } = contexte;

  function referenceMaestro(reference) {
    const chemin = reference.fichier;
    const nom = basename(chemin);
    return {
      id: randomUUID(),
      type: "image",
      path: chemin,
      filename: nom,
      url: "/api/v1/uploads/" + nom,
      duration_seconds: null,
      has_audio: false,
      role: reference.role ?? "",
      image_intent: reference.intention === "object" ? "object" : "identity",
      remove_background: false
    };
  }

  function paramsVideo({ texte, format, duree, references }) {
    const base = { ...paramsVideoBase() };
    const longueur = duree === 10 ? 241 : 124;
    base.prompt = texte;
    base.resolution = RESOLUTIONS[format];
    base.video_length = longueur;
    base.sliding_window_size = longueur;
    base.seed = aleatoire();
    base.minimax_h3_references = references.map(referenceMaestro);
    base.minimax_h3_runtime_references = references.map(referenceMaestro);
    base.generation_mode = "video";
    base.model_type = "minimax_h3_ref2va";
    return base;
  }

  function paramsImage({ texte, format }) {
    return {
      model_type: "z_image",
      generation_mode: "image",
      image_mode: 1,
      prompt: texte,
      resolution: RESOLUTIONS[format],
      num_inference_steps: 8,
      guidance_scale: 1,
      image_refs: [],
      seed: aleatoire()
    };
  }

  /* Applique un statut Maestro à une demande. `fini` couvre aussi les échecs :
     la demande ne sera plus relue, mais son erreur reste affichée. */
  function appliquerStatut(demande, statut) {
    demande.statut = statut.status ?? demande.statut;
    demande.progress = Number.isFinite(Number(statut.progress)) ? Number(statut.progress) : null;
    demande.phase = typeof statut.phase === "string" ? statut.phase : null;
    demande.message = typeof statut.message === "string" ? statut.message : null;
    if (STATUTS_FINIS.includes(demande.statut)) {
      demande.fini = true;
      if (statut.error || statut.oom_info) demande.erreur = statut.error ?? statut.oom_info;
    }
  }

  /* Dépose chaque fichier fini une seule fois dans les médias d'Agora. Un
     téléchargement raté est repris à la lecture suivante : `telecharge` ne
     devient vrai que quand tout est rangé. */
  const rangements = new Set();
  async function rangerFichiers(demande, statut, pod) {
    if (!STATUTS_REUSSIS.includes(demande.statut) || demande.telecharge || rangements.has(demande.id)) return;
    rangements.add(demande.id);
    try { await telechargerFichiers(demande, statut, pod); } finally { rangements.delete(demande.id); }
  }

  async function telechargerFichiers(demande, statut, pod) {
    const noms = Array.isArray(statut.output_files) ? statut.output_files.map((nom) => basename(String(nom))) : [];
    const refuser = (nom, refus) => demande.fichiers.push({ nom, media: null, url: null, refus });
    /* Absent ou vide plusieurs fois de suite : il n'arrivera plus. */
    const introuvable = (nom) => {
      const essais = (demande.essais ??= {});
      essais[nom] = (essais[nom] ?? 0) + 1;
      if (essais[nom] >= ESSAIS_MAX) refuser(nom, "introuvable");
    };
    for (const [rang, nom] of noms.entries()) {
      if (demande.fichiers.some((fichier) => fichier.nom === nom)) continue;
      if (rang >= FICHIERS_MAX) { refuser(nom, "trop de fichiers"); continue; }
      let reponse;
      try {
        reponse = await fetchImpl(lienMaestro(pod) + "/api/v1/outputs/" + encodeURIComponent(nom), {
          redirect: "error",
          signal: AbortSignal.timeout(120_000)
        });
      } catch { continue; }
      if (!reponse?.ok) {
        if (reponse?.status === 404) introuvable(nom);
        continue;
      }
      /* Une panne sera reprise. Un refus est définitif, et la page le montre. */
      const tampon = await lireReponse(reponse, medias.tailleMax).catch(() => undefined);
      if (tampon?.length === 0) { introuvable(nom); continue; }
      const media = tampon && await medias.enregistrerOctets(nom, tampon, "studio").catch(() => undefined);
      if (media === undefined) continue;
      if (media) demande.fichiers.push({ nom, media, url: media.url });
      else refuser(nom, tampon ? "type non accepté" : "trop gros");
    }
    demande.telecharge = noms.length > 0 && noms.every((nom) => demande.fichiers.some((fichier) => fichier.nom === nom));
  }

  async function demande(corps, reponse) {
    const { type, texte, format, duree, references } = corps;
    const donnees = stockage.lire();
    const pod = donnees.pod;
    if (!pod) return repondreErreur(reponse, 409, MESSAGES.pasDeMachine);
    if (!pret(donnees)) return repondreErreur(reponse, 409, MESSAGES.pasPret);
    if (type !== "video" && type !== "image") return repondreErreur(reponse, 400, "Le type doit être « video » ou « image ».");
    if (typeof texte !== "string" || !texte.trim()) return repondreErreur(reponse, 400, "Écris ta demande.");
    if (!RESOLUTIONS[format]) return repondreErreur(reponse, 400, "Le format doit être 9:16, 16:9 ou 1:1.");
    if (type === "video" && duree !== 5 && duree !== 10) return repondreErreur(reponse, 400, "La durée doit être 5 ou 10 secondes.");
    const refs = Array.isArray(references) ? references : [];
    const params = type === "video"
      ? paramsVideo({ texte: texte.trim(), format, duree: duree ?? 5, references: refs })
      : paramsImage({ texte: texte.trim(), format });
    let reponseMaestro;
    try {
      reponseMaestro = await fetchImpl(lienMaestro(pod) + "/api/v1/generate", {
        redirect: "error",
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(30_000)
      });
    } catch {
      return repondreErreur(reponse, 502, "Maestro ne répond pas.");
    }
    if (!reponseMaestro?.ok) return repondreErreur(reponse, 502, "Maestro a refusé la demande.");
    const reponseJsonMaestro = await reponseMaestro.json().catch(() => null);
    const id = reponseJsonMaestro?.job_id ?? reponseJsonMaestro?.id;
    if (!id) return repondreErreur(reponse, 502, "Maestro n'a pas renvoyé d'identifiant de travail.");
    const nouvelle = {
      id,
      texte: texte.trim(),
      type,
      format,
      duree: type === "video" ? (duree ?? 5) : null,
      statut: reponseJsonMaestro.status ?? "queued",
      phase: null,
      progress: null,
      message: null,
      erreur: null,
      creee: maintenant(),
      derniereRelue: maintenant(),
      fichiers: [],
      telecharge: false,
      fini: false
    };
    donnees.demandes.unshift(nouvelle);
    if (donnees.demandes.length > 50) donnees.demandes.length = 50;
    donnees.derniereActivite = maintenant();
    stockage.sauvegarder();
    return repondreJson(reponse, 200, { ok: true, demande: nouvelle });
  }

  async function reference(requete, reponse) {
    const type = String(requete.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase();
    if (!EXTENSIONS_IMAGE[type]) return repondreErreur(reponse, 403, "Envoie une image jpg, png ou webp.");
    const donnees = stockage.lire();
    const pod = donnees.pod;
    if (!pod) return repondreErreur(reponse, 409, MESSAGES.pasDeMachine);
    if (!pret(donnees)) return repondreErreur(reponse, 409, MESSAGES.pasPret);
    const tampon = await lireOctets(requete, TAILLE_REFERENCE_MAX, "L'image dépasse 20 Mo.");
    if (!tampon.length) return repondreErreur(reponse, 400, "Image vide.");
    const formulaire = new FormData();
    formulaire.append("file", new Blob([tampon], { type }), "reference." + EXTENSIONS_IMAGE[type]);
    let reponseMaestro;
    try {
      reponseMaestro = await fetchImpl(lienMaestro(pod) + "/api/v1/upload", {
        redirect: "error",
        method: "POST",
        body: formulaire,
        signal: AbortSignal.timeout(60_000)
      });
    } catch {
      return repondreErreur(reponse, 502, "Maestro ne répond pas.");
    }
    if (!reponseMaestro?.ok) return repondreErreur(reponse, 502, "Maestro a refusé l'image.");
    const donneesUpload = await reponseMaestro.json().catch(() => null);
    const chemin = donneesUpload?.path ?? donneesUpload?.file_path ?? donneesUpload?.filename ?? donneesUpload?.upload?.path;
    if (typeof chemin !== "string" || !chemin) return repondreErreur(reponse, 502, "Maestro n'a pas renvoyé le chemin de l'image.");
    donnees.derniereActivite = maintenant();
    stockage.sauvegarder();
    return repondreJson(reponse, 200, { ok: true, path: chemin, nom: basename(chemin), url: "/api/v1/uploads/" + basename(chemin) });
  }

  async function demandeStatut(requete, reponse, id) {
    const donnees = stockage.lire();
    const demande = donnees.demandes.find((d) => d.id === id);
    if (!demande) return repondreErreur(reponse, 404, "Demande introuvable.");
    const pod = donnees.pod;
    if (!pod) return repondreErreur(reponse, 409, MESSAGES.pasDeMachine);
    let reponseMaestro;
    try {
      reponseMaestro = await fetchImpl(lienMaestro(pod) + "/api/v1/status/" + encodeURIComponent(id), { redirect: "error", signal: AbortSignal.timeout(30_000) });
    } catch {
      return repondreErreur(reponse, 502, "Maestro ne répond pas.");
    }
    if (!reponseMaestro?.ok) return repondreErreur(reponse, 502, "Maestro a refusé de donner le statut.");
    const statut = await reponseMaestro.json().catch(() => null) ?? {};
    appliquerStatut(demande, statut);
    demande.derniereRelue = maintenant();
    await rangerFichiers(demande, statut, pod);
    stockage.sauvegarder();
    return repondreJson(reponse, 200, { demande });
  }

  /* Relit le statut Maestro de toutes les demandes non finies. Sert au
     minuteur d'inactivité : une demande restée « queued » sans être relue ne
     doit pas compter comme activité pour toujours. */
  async function relireStatutsEnCours() {
    const donnees = stockage.lire();
    const pod = donnees.pod;
    if (!pod) return;
    for (const demande of donnees.demandes) {
      if (demande.fini && (demande.telecharge || !STATUTS_REUSSIS.includes(demande.statut))) continue;
      let reponse;
      try {
        reponse = await fetchImpl(lienMaestro(pod) + "/api/v1/status/" + encodeURIComponent(demande.id), { redirect: "error", signal: AbortSignal.timeout(15_000) });
      } catch { continue; }
      if (!reponse?.ok) continue;
      const statut = await reponse.json().catch(() => null);
      if (!statut || typeof statut !== "object") continue;
      /* On marque les états finis, mais on ne rafraîchit pas derniereRelue ici :
         c'est la page ouverte qui « relit » une demande. Une demande non relue
         depuis plus de 2 h cesse donc de compter comme activité. */
      appliquerStatut(demande, statut);
      await rangerFichiers(demande, statut, pod);
    }
    stockage.sauvegarder();
  }

  return { demande, reference, demandeStatut, relireStatutsEnCours };
}
