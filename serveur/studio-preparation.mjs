/* Préparation en arrière-plan de la machine Studio : étapes réelles dans
   l'ordre, reprise après redémarrage d'Agora, relance d'une étape en erreur,
   et téléchargement des modèles sur le bon disque. Node 22, aucune
   dépendance. Tous les appels extérieurs viennent du contexte injecté. */
import { lirePod } from "./studio-runpod.mjs";

export function creerPreparation(contexte) {
  const {
    stockage,
    lireCle,
    executerSsh,
    fetchImpl,
    maintenant,
    sommeil,
    cheminSsh,
    lienMaestro,
    marquerEtape,
    terminerEtape,
    echouerEtape,
    noterErreur,
    contenuRelancer,
    contenuMaestroEnv,
    relireStatutsEnCours
  } = contexte;

  async function etapeEnRoute(pod) {
    const donnees = stockage.lire();
    marquerEtape(donnees, 1);
    const cle = lireCle();
    const echeance = maintenant() + 20 * 60_000;
    while (maintenant() < echeance) {
      const lu = await lirePod({ fetchImpl, cle, id: pod.id });
      if (lu?.desiredStatus === "RUNNING" && lu.publicIp && lu.portMappings?.["22"]) {
        pod.publicIp = lu.publicIp;
        pod.portSsh = lu.portMappings["22"];
        if (Number.isFinite(Number(lu.costPerHr))) pod.costPerHr = Number(lu.costPerHr);
        terminerEtape(donnees, 1);
        return;
      }
      await sommeil(10_000);
    }
    echouerEtape(donnees, 1, "La machine n'est pas devenue prête en 20 minutes. Elle reste allumée et coûte : regarde RunPod.");
  }

  async function etapeConnexion(pod) {
    const donnees = stockage.lire();
    marquerEtape(donnees, 2);
    const echeance = maintenant() + 5 * 60_000;
    while (maintenant() < echeance) {
      const resultat = await executerSsh({ commande: "true", cle: cheminSsh, hote: pod.publicIp, port: pod.portSsh, delaiMs: 20_000 });
      if (resultat.code === 0) {
        terminerEtape(donnees, 2);
        return;
      }
      await sommeil(10_000);
    }
    echouerEtape(donnees, 2, "La connexion SSH n'a pas répondu en 5 minutes. La machine reste allumée.");
  }

  async function envoyerScripts(pod) {
    const commun = { cle: cheminSsh, hote: pod.publicIp, port: pod.portSsh, delaiMs: 60_000 };
    const dossier = await executerSsh({ commande: "mkdir -p /workspace/agora-studio", ...commun });
    if (dossier.code !== 0) return dossier;
    const script = await executerSsh({
      commande: "cat > /workspace/agora-studio/relancer.sh && chmod +x /workspace/agora-studio/relancer.sh",
      stdin: contenuRelancer(),
      ...commun
    });
    if (script.code !== 0) return script;
    return executerSsh({ commande: "cat > /workspace/agora-studio/maestro.env", stdin: contenuMaestroEnv(), ...commun });
  }

  async function etapePinokio(pod) {
    const donnees = stockage.lire();
    marquerEtape(donnees, 3);
    const envoi = await envoyerScripts(pod);
    if (envoi.code !== 0) return echouerEtape(donnees, 3, `Les scripts n'ont pas pu être envoyés : ${envoi.erreur}`);
    const lancement = await executerSsh({
      commande: "bash /workspace/agora-studio/relancer.sh pinokio",
      cle: cheminSsh, hote: pod.publicIp, port: pod.portSsh, delaiMs: 10 * 60_000
    });
    pod.pinokioEcoute = lancement.code === 0;
    if (lancement.code !== 0) {
      noterErreur(donnees, `Pinokio n'a pas démarré : ${lancement.erreur || lancement.sortie}. Maestro peut continuer sans lui.`);
    }
    /* Réglage Pinokio absent du stockage : ce n'est pas une erreur, juste une
       note, la première fois. */
    const config = await executerSsh({ commande: "test -d /workspace/agora-studio/pinokio-config", cle: cheminSsh, hote: pod.publicIp, port: pod.portSsh, delaiMs: 20_000 });
    if (config.code !== 0) donnees.etapes[3].note = "Pinokio lancé sans réglage sauvegardé.";
    terminerEtape(donnees, 3);
  }

  async function etapeMaestro(pod) {
    const donnees = stockage.lire();
    marquerEtape(donnees, 4);
    const lancement = await executerSsh({
      commande: "bash /workspace/agora-studio/relancer.sh maestro",
      cle: cheminSsh, hote: pod.publicIp, port: pod.portSsh, delaiMs: 10 * 60_000
    });
    if (lancement.code === 3) return echouerEtape(donnees, 4, "Maestro n'est pas encore installé sur ton stockage. Clique sur « Ouvrir Pinokio », installe Maestro, puis clique sur « Relancer la préparation ». La machine reste allumée et coûte pendant ce temps.");
    if (lancement.code !== 0) return echouerEtape(donnees, 4, `Maestro n'a pas démarré : ${lancement.erreur || lancement.sortie || "raison inconnue"}. La machine reste allumée et coûte.`);
    terminerEtape(donnees, 4);
  }

  /* Relit l'état de la machine par ssh, y compris la taille des modèles. */
  async function releverMachine(pod) {
    const resultat = await executerSsh({
      commande: "bash /workspace/agora-studio/relancer.sh etat",
      cle: cheminSsh, hote: pod.publicIp, port: pod.portSsh, delaiMs: 30_000
    });
    if (resultat.code !== 0) return null;
    let releve;
    try { releve = JSON.parse(resultat.sortie || "{}"); } catch { return null; }
    pod.placeLibre = typeof releve.placeLibre === "string" ? releve.placeLibre : pod.placeLibre;
    pod.derniereSortie = typeof releve.derniereSortie === "string" ? releve.derniereSortie : pod.derniereSortie;
    pod.maestroEcoute = Boolean(releve.port42003);
    pod.pinokioEcoute = Boolean(releve.port42000);
    const tailleModeles = Number(releve.tailleModeles);
    if (Number.isFinite(tailleModeles)) {
      pod.tailleModeles = tailleModeles;
      if (tailleModeles > 0 && (pod.modeles ?? "absents") === "absents") pod.modeles = "telechargement";
    }
    return releve;
  }

  async function etapeModeles(pod) {
    const donnees = stockage.lire();
    marquerEtape(donnees, 5);
    const echeance = maintenant() + 15 * 60_000;
    while (maintenant() < echeance) {
      await releverMachine(pod);
      let pretMaestro = false;
      try {
        const reponse = await fetchImpl(lienMaestro(pod) + "/api/v1/models", { redirect: "error", signal: AbortSignal.timeout(30_000) });
        pretMaestro = Boolean(reponse?.ok);
      } catch {}
      if (pretMaestro) {
        pod.modeles = "prets";
        terminerEtape(donnees, 5);
        return;
      }
      await sommeil(15_000);
    }
    const journal = await executerSsh({
      commande: "tail -n 20 /workspace/agora-studio/maestro.log 2>/dev/null",
      cle: cheminSsh, hote: pod.publicIp, port: pod.portSsh, delaiMs: 20_000
    });
    const fin = (journal.sortie || "").trim();
    echouerEtape(donnees, 5, `Les modèles ne sont pas prêts après 15 minutes.${fin ? " Fin du journal : " + fin : ""}`);
  }

  async function etapePret(pod) {
    const donnees = stockage.lire();
    marquerEtape(donnees, 6);
    terminerEtape(donnees, 6);
  }

  /* Reprend la préparation depuis la première étape non finie, sans refaire
     les étapes déjà finies. Une étape en erreur est nettoyée puis retentée. */
  async function preparer(podId) {
    const donnees = stockage.lire();
    const pod = donnees.pod;
    if (!pod || pod.id !== podId) return;
    const etapes = [null, etapeEnRoute, etapeConnexion, etapePinokio, etapeMaestro, etapeModeles, etapePret];
    for (let index = 1; index < etapes.length; index++) {
      const etape = donnees.etapes[index];
      if (etape?.fin !== null) continue;
      if (etape) {
        etape.erreur = null;
        etape.note = null;
      }
      await etapes[index](pod);
    }
  }

  async function verifierInactivite() {
    const donnees = stockage.lire();
    const pod = donnees.pod;
    if (!pod) return;
    if (!pod.publicIp || !pod.portSsh) return;
    const cle = lireCle();
    if (!cle) return;

    /* Relit les demandes non finies : une demande restée « queued » dans l'état
       sans être relue ne doit pas compter comme activité pour toujours. */
    await relireStatutsEnCours();

    let actif = false;
    try {
      const derniereAvant = pod.derniereSortie;
      const releve = await releverMachine(pod);
      if (releve) {
        if (Number.isFinite(Number(releve.gpuUtilisation)) && Number(releve.gpuUtilisation) > 10) actif = true;
        if (typeof releve.derniereSortie === "string" && releve.derniereSortie && releve.derniereSortie !== derniereAvant) actif = true;
      }
    } catch {}

    const deuxHeures = 2 * 3600_000;
    if (donnees.demandes.some((d) =>
      !d.fini
      && ["queued", "running", "pending"].includes(d.statut)
      && (maintenant() - (d.derniereRelue ?? d.creee)) < deuxHeures
    )) actif = true;

    if (actif) donnees.derniereActivite = maintenant();
    stockage.sauvegarder();
  }

  return { preparer, verifierInactivite };
}
