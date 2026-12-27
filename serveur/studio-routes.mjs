/* Routes HTTP du Studio : offre, démarrer, état, arrêter et relancer. Node 22,
   aucune dépendance. Tout ce qui touche le monde extérieur vient du contexte
   injecté par studio-gpu.mjs. */
import { rmSync } from "node:fs";
import { repondreErreur, repondreJson } from "./http.mjs";
import {
  PRIX_STOCKAGE_GO_MOIS,
  creerPod,
  lirePodSuppression,
  listerPods,
  listerVolumes,
  prixGpu,
  resumeAutre,
  supprimerPod
} from "./studio-runpod.mjs";

export function creerRoutes(contexte) {
  const {
    stockage,
    fetchImpl,
    maintenant,
    sommeil,
    lireCle,
    gpu,
    secours,
    choisirVolume,
    pret,
    prixDisque,
    prixHoraireTotal,
    lienMaestro,
    lienPinokio,
    inactiviteMin,
    arrondir2,
    noterErreur,
    MESSAGES,
    genererCle,
    cheminSsh,
    fichierHotes,
    disqueGo,
    template,
    image,
    verrou,
    lancerPreparation
  } = contexte;

  async function offre(requete, reponse) {
    const cle = lireCle();
    if (!cle) return repondreJson(reponse, 200, { cleManquante: true, message: MESSAGES.cleManquante });
    const volumes = await listerVolumes({ fetchImpl, cle });
    if (!volumes) return repondreErreur(reponse, 502, MESSAGES.runpodMuet);
    const volume = choisirVolume(volumes);
    const prix = await prixGpu({ fetchImpl, cle, gpu });
    const prixCarte = prix.prixHeure ?? null;
    const prixDisqueHeure = prixDisque();
    const total = prixCarte === null ? null : prixCarte + prixDisqueHeure;
    const stock = prix.stock ?? null;
    const disponible = prixCarte !== null && ["High", "Medium", "Low"].includes(stock);
    const repli = [];
    if (stock === "None") {
      for (const nom of secours) {
        const p = await prixGpu({ fetchImpl, cle, gpu: nom });
        if (p.erreur) continue;
        const pCarte = p.prixHeure ?? null;
        if (pCarte !== null && ["High", "Medium", "Low"].includes(p.stock)) {
          repli.push({
            gpu: nom,
            prixHeure: arrondir2(pCarte),
            totalHoraire: arrondir2(pCarte + prixDisqueHeure),
            stock: p.stock,
            memoire: p.memoire ?? null
          });
        }
      }
    }
    return repondreJson(reponse, 200, {
      cleManquante: false,
      gpu,
      memoire: prix.memoire ?? null,
      prixCarte: prixCarte === null ? null : arrondir2(prixCarte),
      prixDisque: arrondir2(prixDisqueHeure),
      totalHoraire: total === null ? null : arrondir2(total),
      disponible,
      stock,
      stockage: volume ? { id: volume.id, nom: volume.nom, taille: volume.taille, centre: volume.centre } : null,
      stockageMensuel: volume?.taille ? arrondir2(volume.taille * PRIX_STOCKAGE_GO_MOIS) : null,
      secours: repli
    });
  }

  async function demarrer(corps, reponse) {
    const { gpu: gpuChoisi, prixHeureVu, confirmation, volume: volumeChoisi } = corps;
    if (confirmation !== "oui") return repondreErreur(reponse, 400, MESSAGES.confirmation);
    if (!Number.isFinite(Number(prixHeureVu))) return repondreErreur(reponse, 400, "Le prix affiché est manquant.");
    const prixVu = Number(prixHeureVu);
    const etat = stockage.lire();
    if (etat.pod) return repondreErreur(reponse, 409, MESSAGES.dejaMachine);
    /* Verrou synchrone posé juste après la vérification : deux clics rapides
       ou deux onglets ne créent qu'une seule machine. */
    if (verrou.enCreation) return repondreErreur(reponse, 409, MESSAGES.dejaMachine);
    verrou.enCreation = true;
    try {
      const cle = lireCle();
      if (!cle) return repondreErreur(reponse, 500, MESSAGES.cleManquante);
      const volumes = await listerVolumes({ fetchImpl, cle });
      if (!volumes) return repondreErreur(reponse, 502, MESSAGES.runpodMuet);
      const volume = volumeChoisi
        ? volumes.find((v) => v.id === volumeChoisi) ?? { id: volumeChoisi, nom: volumeChoisi, taille: null, centre: null }
        : choisirVolume(volumes);
      if (!volume) return repondreErreur(reponse, 409, MESSAGES.pasDeStockage);
      const carte = gpuChoisi || gpu;
      const prix = await prixGpu({ fetchImpl, cle, gpu: carte });
      const prixCarte = prix.prixHeure ?? null;
      const total = prixCarte === null ? null : prixCarte + prixDisque();
      if (prix.erreur || total === null) return repondreErreur(reponse, 502, MESSAGES.prixInconnu);
      if (total > prixVu + 0.01) {
        return repondreErreur(reponse, 409, `Le prix a changé : il est maintenant de ${arrondir2(total)} $/h.`);
      }
      const cleSsh = await genererCle(cheminSsh);
      rmSync(fichierHotes, { force: true });
      const configuration = {
        name: "agora-studio",
        ...(template ? { templateId: template } : { imageName: image }),
        gpuTypeIds: [carte],
        gpuCount: 1,
        cloudType: "SECURE",
        networkVolumeId: volume.id,
        volumeMountPath: "/workspace",
        containerDiskInGb: disqueGo,
        ports: ["22/tcp", "42003/http", "42000/http"],
        env: { PUBLIC_KEY: cleSsh.publique }
      };
      if (volume.centre) configuration.dataCenterIds = [volume.centre];
      const cree = await creerPod({ fetchImpl, cle, configuration });
      if (cree.erreur) return repondreErreur(reponse, 502, `RunPod a répondu : ${cree.erreur}`);
      const pod = cree.pod;
      const instant = maintenant();
      const costPerHr = Number.isFinite(Number(pod.costPerHr)) ? Number(pod.costPerHr) : null;
      const disqueReel = prixDisque();
      etat.pod = {
        id: pod.id,
        gpu: carte,
        centre: volume.centre ?? "inconnu",
        prixHeureVu: prixVu,
        costPerHr,
        prixDisque: disqueReel,
        creee: instant,
        publicIp: null,
        portSsh: null,
        placeLibre: null,
        derniereSortie: null,
        maestroEcoute: false,
        pinokioEcoute: false,
        modeles: "absents",
        tailleModeles: 0,
        avertissement: costPerHr !== null && costPerHr + disqueReel > prixVu + 0.01
      };
      etat.etapes = etat.etapes.map((etape, index) => ({
        nom: etape.nom ?? "Étape",
        debut: index === 0 ? instant : null,
        fin: index === 0 ? instant : null,
        erreur: null,
        note: null
      }));
      etat.etape = 1;
      etat.derniereActivite = instant;
      etat.coutFinal = null;
      stockage.sauvegarder();
      lancerPreparation(pod.id);
      return repondreJson(reponse, 200, {
        ok: true,
        machine: resumeMachine(etat.pod, etat),
        avertissement: etat.pod.avertissement
      });
    } finally {
      verrou.enCreation = false;
    }
  }

  function resumeMachine(pod, etat) {
    const ecoule = pod.creee ? (maintenant() - pod.creee) / 3600_000 : 0;
    const prixCarte = Number.isFinite(Number(pod.costPerHr)) ? Number(pod.costPerHr) : null;
    const prixDisqueHeure = Number.isFinite(Number(pod.prixDisque)) ? Number(pod.prixDisque) : prixDisque();
    const prixHeure = prixCarte === null ? null : prixCarte + prixDisqueHeure;
    const cout = prixHeure === null ? null : prixHeure * ecoule;
    const pretStudio = pret(etat);
    return {
      id: pod.id,
      gpu: pod.gpu,
      centre: pod.centre,
      prixCarte: prixCarte === null ? null : arrondir2(prixCarte),
      prixDisque: arrondir2(prixDisqueHeure),
      prixHeure: prixHeure === null ? null : arrondir2(prixHeure),
      creee: pod.creee,
      ecouleHeures: ecoule,
      coutEnCours: cout === null ? null : arrondir2(cout),
      avertissement: pod.avertissement,
      rappelCout: ecoule > 1,
      publicIp: pod.publicIp,
      placeLibre: pod.placeLibre,
      modeles: pod.modeles ?? "absents",
      tailleModeles: pod.tailleModeles ?? null,
      liens: {
        maestro: pretStudio ? lienMaestro(pod) : null,
        pinokio: pretStudio || pod.pinokioEcoute ? lienPinokio(pod) : null
      }
    };
  }

  function inactivite(etat, pod) {
    const reference = etat.derniereActivite ?? pod.creee;
    if (!reference) return null;
    const depuis = maintenant() - reference;
    if (depuis <= inactiviteMin * 60_000) return null;
    const total = prixHoraireTotal(pod);
    const cout = total === null ? null : arrondir2(total * ((maintenant() - pod.creee) / 3600_000));
    return { depuisMinutes: Math.round(depuis / 60_000), coutEnCours: cout };
  }

  async function etat(requete, reponse) {
    const cle = lireCle();
    const donnees = stockage.lire();
    const pod = donnees.pod;
    let autres = [];
    let machinesIllisibles = false;
    if (cle) {
      try {
        const pods = await listerPods({ fetchImpl, cle });
        machinesIllisibles = !pods;
        autres = (pods ?? []).filter((p) => !pod || p.id !== pod.id).map(resumeAutre);
      } catch {}
    }
    return repondreJson(reponse, 200, {
      cleManquante: !cle,
      messageCle: !cle ? MESSAGES.cleManquante : null,
      machine: pod ? resumeMachine(pod, donnees) : null,
      etapes: donnees.etapes,
      etape: donnees.etape,
      erreurs: donnees.erreurs.slice(-5),
      derniereActivite: donnees.derniereActivite,
      alerteInactivite: pod ? inactivite(donnees, pod) : null,
      autresMachines: autres,
      machinesIllisibles,
      demandes: donnees.demandes,
      coutFinal: donnees.coutFinal,
      derniereMachine: donnees.derniereMachine
    });
  }

  async function arreter(corps, reponse) {
    if (corps.confirmation !== "oui") return repondreErreur(reponse, 400, MESSAGES.confirmation);
    if (typeof corps.podId !== "string" || !corps.podId) return repondreErreur(reponse, 400, "La machine à supprimer manque.");
    const cle = lireCle();
    if (!cle) return repondreErreur(reponse, 500, MESSAGES.cleManquante);
    const donnees = stockage.lire();
    const cible = donnees.pod?.id === corps.podId ? donnees.pod : null;
    const resultat = await supprimerPod({ fetchImpl, cle, id: corps.podId });
    if (resultat.erreur) return repondreErreur(reponse, 502, `RunPod a répondu : ${resultat.erreur}`);
    let supprimee = false;
    for (let essai = 0; essai < 10 && !supprimee; essai++) {
      const lecture = await lirePodSuppression({ fetchImpl, cle, id: corps.podId });
      if (lecture.absente || lecture.pod?.desiredStatus === "TERMINATED") supprimee = true;
      else await sommeil(2_000);
    }
    if (!supprimee) {
      const message = "Suppression demandée mais pas confirmée : regarde RunPod.";
      noterErreur(donnees, message);
      return repondreErreur(reponse, 502, message);
    }
    if (cible) {
      const ecoule = (maintenant() - cible.creee) / 3600_000;
      const total = prixHoraireTotal(cible);
      const cout = total === null ? null : arrondir2(total * ecoule);
      donnees.coutFinal = cout;
      donnees.derniereMachine = {
        id: cible.id, gpu: cible.gpu, centre: cible.centre,
        prixCarte: cible.costPerHr ?? null,
        prixDisque: cible.prixDisque ?? null,
        prixHeure: total === null ? null : arrondir2(total),
        creee: cible.creee, cout
      };
      donnees.pod = null;
      donnees.etape = -1;
    }
    stockage.sauvegarder();
    return repondreJson(reponse, 200, { ok: true, message: "Machine supprimée.", coutFinal: donnees.coutFinal });
  }

  /* Relance la préparation à partir de la première étape non finie, sans créer
     de machine. Confirmé par « oui ». */
  async function relancer(corps, reponse) {
    if (corps.confirmation !== "oui") return repondreErreur(reponse, 400, MESSAGES.confirmation);
    const donnees = stockage.lire();
    const pod = donnees.pod;
    if (!pod) return repondreErreur(reponse, 409, MESSAGES.pasDeMachine);
    lancerPreparation(pod.id);
    return repondreJson(reponse, 200, { ok: true });
  }

  return { offre, demarrer, etat, arreter, relancer };
}
