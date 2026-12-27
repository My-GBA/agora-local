/* Tests du Studio vidéo : faux RunPod, faux Maestro, faux ssh et fausse
   horloge. Aucun appel réel, aucune clé réelle. On vérifie que rien ne part
   sans confirmation, que rien n'est arrêté tout seul, et que la clé ne sort
   jamais vers le navigateur ni vers un journal. */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOTE, lireConfiguration } from "./configuration.mjs";
import { creerServeur } from "./serveur.mjs";
import { creerStudio } from "./studio-gpu.mjs";
import { lancerProcessus } from "./studio-outils.mjs";

const CLE = "cle-runpod-secrete-987654";

function reponseJson(donnees, status = 200, ok = true) {
  return { ok, status, json: async () => donnees };
}

/* Une machine comme l'API v2 de RunPod la décrit. */
const formeV2 = (p) => ({
  id: p.id, name: p.name, status: p.desiredStatus, cost: p.costPerHr,
  gpu: { id: p.gpu?.displayName ?? p.gpu?.id ?? "NVIDIA A40", count: 1 },
  dataCenterId: p.machine?.dataCenterId ?? p.dataCenterIds?.[0] ?? null,
  ssh: { proxy: null, direct: p.publicIp && p.portMappings?.["22"] ? { host: p.publicIp, port: p.portMappings["22"], username: "root" } : null }
});

/* Faux RunPod + Maestro. Note tous les appels et garde les machines. */
function fauxFetch(etat = {}) {
  const appels = [];
  const pods = new Map();
  for (const p of etat.podsInit ?? []) {
    pods.set(p.id, { desiredStatus: "RUNNING", publicIp: "1.2.3.4", portMappings: { "22": 22022 }, costPerHr: 1.05, ...p });
  }
  const volumes = etat.volumes ?? [{ id: "vol-1", name: "maestro-stockage", size: 100, dataCenterId: "US-TX-4" }];
  const prix = etat.prix ?? { prixHeure: 1.0, stock: "High", memoire: 48 };
  let prochain = 1;

  const fetchImpl = async (url, options = {}) => {
    appels.push({ url, options });
    let corps = null;
    try {
      corps = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
    } catch {
      corps = options.body;
    }

    const carte = /\/catalog\/gpus\/([^?]+)\?include=AVAILABILITY&product=POD/.exec(url);
    if (carte) {
      const gpu = decodeURIComponent(carte[1]);
      const p = (etat.prixParGpu ?? {})[gpu] ?? prix;
      return reponseJson({ id: gpu, name: gpu, memory: p.memoire, price: { secure: p.prixHeure }, availability: p.stock?.toUpperCase() });
    }
    if (url.endsWith("/network-volumes")) {
      return reponseJson({ networkVolumes: volumes.map(({ dataCenterId, ...v }) => ({ ...v, dataCenter: dataCenterId })) });
    }
    if (url.endsWith("/pods") && (!options.method || options.method === "GET")) {
      return reponseJson({ pods: [...pods.values()].map(formeV2) });
    }
    if (url.endsWith("/pods") && options.method === "POST") {
      if (etat.creerErreur) return reponseJson({ title: "Bad Request", status: 400, detail: etat.creerErreur }, 400, false);
      const pod = {
        id: etat.podId ?? `pod-${prochain++}`,
        name: corps?.name,
        desiredStatus: etat.creerStatut ?? "RUNNING",
        costPerHr: etat.costPerHr ?? 1.05,
        publicIp: etat.publicIp ?? "1.2.3.4",
        portMappings: etat.portMappings ?? { "22": 22022 },
        ...corps
      };
      pods.set(pod.id, pod);
      return reponseJson(formeV2(pod), 201);
    }
    const podUnique = /\/pods\/([^/]+)$/.exec(url);
    if (podUnique) {
      const id = podUnique[1];
      if (options.method === "DELETE") {
        const pod = pods.get(id);
        if (etat.supprimerStatut) {
          if (pod) pod.desiredStatus = etat.supprimerStatut;
        } else {
          pods.delete(id);
        }
        return { ok: true, status: 204, json: async () => ({}) };
      }
      if (etat.verifierErreur) return reponseJson({}, 500, false);
      const pod = pods.get(id);
      if (!pod) return reponseJson({}, 404, false);
      return reponseJson(formeV2(pod));
    }

    const maestro = /^https:\/\/[a-z0-9-]+-42003\.proxy\.runpod\.net(.+)/.exec(url);
    if (maestro) {
      const chemin = maestro[1];
      if (chemin === "/api/v1/models") {
        return etat.maestroPret === false ? reponseJson({}, 503, false) : reponseJson({ models: [] });
      }
      if (chemin === "/api/v1/generate") {
        return reponseJson({ job_id: etat.jobId ?? "job-1", status: "queued" });
      }
      const statut = /^\/api\/v1\/status\/([^/]+)$/.exec(chemin);
      if (statut) return reponseJson(etat.statutJob ?? { status: "running", progress: 0.5, phase: "rendu", message: "", output_files: [] });
      if (chemin === "/api/v1/upload") {
        return reponseJson({ path: "/workspace/pinokio/api/Maestro.git/app/uploads/ref-1.jpg" });
      }
      const sortie = /^\/api\/v1\/outputs\/([^/]+)$/.exec(chemin);
      if (sortie) {
        if (etat.pannes > 0) { etat.pannes -= 1; return new Response("", { status: etat.statutPanne ?? 503 }); }
        return new Response(etat.fichier ?? new Uint8Array([1, 2, 3, 4]));
      }
    }

    return reponseJson({}, 404, false);
  };
  fetchImpl.appels = appels;
  fetchImpl.pods = pods;
  return fetchImpl;
}

/* Faux ssh : note les commandes, renvoie l'état relevé préparé. */
function fauxSsh(etat = {}) {
  const appels = [];
  const ssh = async ({ commande, stdin, cle, hote, port, delaiMs }) => {
    appels.push({ commande, stdin, cle, hote, port, delaiMs });
    if (etat.erreur) return { code: 1, sortie: "", erreur: etat.erreur };
    if (commande.includes("relancer.sh etat")) {
      return { code: 0, sortie: JSON.stringify(etat.releve ?? {
        placeLibre: "50,0", gpuUtilisation: 0, derniereSortie: "", port42000: true, port42003: true
      }), erreur: "" };
    }
    if (commande.includes("relancer.sh maestro") && etat.maestroAbsent) return { code: 3, sortie: "", erreur: "" };
    if (commande.includes("test -d /workspace/agora-studio/pinokio-config")) {
      return { code: etat.pinokioConfig ?? 1, sortie: "", erreur: "" };
    }
    return { code: 0, sortie: "", erreur: "" };
  };
  ssh.appels = appels;
  ssh.etat = etat;
  return ssh;
}

async function demarrerStudio(t, options = {}) {
  const base = await mkdtemp(join(tmpdir(), "agora-studio-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const env = {
    AGORA_CONFIG_DIR: join(base, "claude-configs"),
    RUNPOD_API_KEY: options.cle ?? CLE,
    ...(options.env ?? {})
  };
  mkdirSync(env.AGORA_CONFIG_DIR, { recursive: true });

  const configuration = lireConfiguration(env);
  const horloge = { maintenant: options.debut ?? 1_700_000_000_000 };
  const maintenant = () => horloge.maintenant;
  const sommeil = options.sommeil ?? ((ms) => { horloge.maintenant += ms; return Promise.resolve(); });
  const journalAppels = [];
  const journal = { error: (...args) => journalAppels.push(args.join(" ")) };

  const fetchImpl = options.fetchImpl ?? fauxFetch();
  const ssh = options.ssh ?? fauxSsh();
  const genererCle = options.genererCle ?? (async () => ({ privee: "/tmp/studio_ssh", publique: "ssh-ed25519 AAAACLEPUBLIQUE" }));

  const medias = options.medias ?? {
    tailleMax: 1000,
    enregistrerOctets: async (nom) => ({ nom, url: `/api/media/${nom}`, type: "video/mp4" })
  };

  const studio = options.studio ?? creerStudio({
    env,
    fetchImpl,
    config: configuration,
    maintenant,
    medias,
    ssh,
    sommeil,
    genererCle,
    relancer: options.relancer ?? "#!/usr/bin/env bash\necho relancer",
    environnementMaestro: options.environnementMaestro ?? "PINOKIO_SHARE_LOCAL=false\nSERVER_PORT=42003",
    journal
  });

  const serveur = creerServeur({ sansMotDePasse: true,
    env,
    configuration,
    studio,
    lancerCommande: () => Promise.reject(new Error("commande absente"))
  });
  await new Promise((resoudre) => serveur.listen(0, HOTE, resoudre));
  t.after(() => new Promise((resoudre) => serveur.close(resoudre)));
  return {
    port: serveur.address().port,
    base,
    env,
    studio,
    fetchImpl,
    ssh,
    horloge,
    journalAppels,
    avancer: (ms) => { horloge.maintenant += ms; }
  };
}

async function get(port, chemin, entetes = {}) {
  const reponse = await fetch(`http://${HOTE}:${port}${chemin}`, { headers: entetes });
  return { code: reponse.status, corps: await reponse.json().catch(() => null) };
}

async function poster(port, chemin, corps, entetes = {}) {
  const reponse = await fetch(`http://${HOTE}:${port}${chemin}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...entetes },
    body: JSON.stringify(corps)
  });
  return { code: reponse.status, corps: await reponse.json().catch(() => null) };
}

async function lancerMachine(port) {
  const offre = await get(port, "/api/studio/offre");
  assert.equal(offre.code, 200);
  return poster(port, "/api/studio/demarrer", {
    gpu: offre.corps.gpu,
    prixHeureVu: offre.corps.totalHoraire,
    confirmation: "oui"
  });
}

/* ---------- Offre ---------- */

test("offre : prix total, stockage et disponibilité, sans machine", async (t) => {
  const { port } = await demarrerStudio(t);
  const { code, corps } = await get(port, "/api/studio/offre");
  assert.equal(code, 200);
  assert.equal(corps.cleManquante, false);
  assert.equal(corps.gpu, "NVIDIA L40S");
  assert.ok(corps.prixCarte > 0);
  assert.ok(corps.prixDisque > 0);
  assert.equal(corps.totalHoraire, Math.round((corps.prixCarte + corps.prixDisque) * 100) / 100);
  assert.equal(corps.disponible, true);
  assert.equal(corps.stockage.id, "vol-1");
  assert.equal(corps.stockage.centre, "US-TX-4");
});

test("offre : clé manquante expliquée en une phrase", async (t) => {
  const { port } = await demarrerStudio(t, { cle: "" });
  const { corps } = await get(port, "/api/studio/offre");
  assert.equal(corps.cleManquante, true);
  assert.match(corps.message, /Mes clés/);
});

test("offre : cartes de secours seulement quand la L40S manque", async (t) => {
  const fetchImpl = fauxFetch({ prix: { prixHeure: 1.0, stock: "None", memoire: 48 }, prixParGpu: { "NVIDIA RTX 6000 Ada Generation": { prixHeure: 0.9, stock: "High", memoire: 48 } } });
  const { port } = await demarrerStudio(t, { fetchImpl });
  const { corps } = await get(port, "/api/studio/offre");
  assert.equal(corps.disponible, false);
  assert.equal(corps.secours.length, 1);
  assert.equal(corps.secours[0].gpu, "NVIDIA RTX 6000 Ada Generation");
});

/* ---------- Démarrer ---------- */

test("demarrer : la confirmation « oui » est obligatoire", async (t) => {
  const { port } = await demarrerStudio(t);
  const { code, corps } = await poster(port, "/api/studio/demarrer", { gpu: "NVIDIA L40S", prixHeureVu: 1.05 });
  assert.equal(code, 400);
  assert.match(corps.erreur, /oui/);
});

test("demarrer : accepte un prix inchangé", async (t) => {
  const { port } = await demarrerStudio(t);
  const offre = await get(port, "/api/studio/offre");
  /* Le total comparé est le même que celui affiché : carte + disque. */
  const { code } = await poster(port, "/api/studio/demarrer", {
    gpu: "NVIDIA L40S", prixHeureVu: offre.corps.totalHoraire, confirmation: "oui"
  });
  assert.equal(code, 200);
});

test("demarrer : 409 avec le nouveau total quand il dépasse", async (t) => {
  const { port } = await demarrerStudio(t, { fetchImpl: fauxFetch({ prix: { prixHeure: 1.11, stock: "High", memoire: 48 } }) });
  const { code, corps } = await poster(port, "/api/studio/demarrer", {
    gpu: "NVIDIA L40S", prixHeureVu: 1.0, confirmation: "oui"
  });
  assert.equal(code, 409);
  assert.match(corps.erreur, /prix a changé/);
  assert.match(corps.erreur, /1\.12/);
});

test("demarrer : création avec les bons champs", async (t) => {
  const fetchImpl = fauxFetch();
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  const { code, corps } = await lancerMachine(port);
  assert.equal(code, 200);
  assert.equal(corps.ok, true);
  await studio.attendre();

  const creation = fetchImpl.appels.find((a) => a.url.endsWith("/pods") && a.options.method === "POST");
  const corpsPod = JSON.parse(creation.options.body);
  assert.equal(corpsPod.name, "agora-studio");
  assert.deepEqual(corpsPod.gpu, { id: "NVIDIA L40S", count: 1 });
  assert.equal(corpsPod.cloud, "SECURE");
  assert.deepEqual(corpsPod.dataCenterIds, ["US-TX-4"]);
  assert.deepEqual(corpsPod.mounts, { network: [{ volumeId: "vol-1", path: "/workspace" }] });
  assert.equal(corpsPod.disk, 80);
  assert.deepEqual(corpsPod.ports, ["22/tcp", "42003/http", "42000/http"]);
  assert.equal(corpsPod.env.PUBLIC_KEY, "ssh-ed25519 AAAACLEPUBLIQUE");
  assert.equal(corpsPod.image, "runpod/pytorch:2.1.0-cu1320-torch280-ubuntu2404");
  assert.equal("templateId" in corpsPod, false);
  /* L'API v2 refuse un champ inconnu. */
  assert.deepEqual(Object.keys(corpsPod).sort(), ["cloud", "dataCenterIds", "disk", "env", "gpu", "image", "mounts", "name", "ports"]);
});

test("demarrer : refuse une seconde machine", async (t) => {
  const { port } = await demarrerStudio(t);
  const premiere = await lancerMachine(port);
  assert.equal(premiere.code, 200);
  const seconde = await lancerMachine(port);
  assert.equal(seconde.code, 409);
  assert.match(seconde.corps.erreur, /existe déjà/);
});

/* ---------- Préparation ---------- */

test("préparation : les sept étapes avancent jusqu'à « Prêt »", async (t) => {
  const { port, studio } = await demarrerStudio(t);
  await lancerMachine(port);
  await studio.attendre();
  const { corps } = await get(port, "/api/studio/etat");
  assert.equal(corps.etapes.length, 7);
  assert.ok(corps.etapes.every((e) => e.fin !== null), "toutes les étapes finies");
  assert.equal(corps.etape, 7);
  assert.equal(corps.etapes[5].nom, "Téléchargement des modèles (environ 4 min la première fois)");
  assert.equal(corps.machine.modeles, "prets");
  assert.ok(corps.machine.liens.maestro, "lien Maestro présent");
  assert.match(corps.machine.liens.maestro, /42003\.proxy\.runpod\.net/);
});

test("préparation : machine jamais prête, erreur claire après 20 minutes", async (t) => {
  const fetchImpl = fauxFetch({ creerStatut: "CREATED", publicIp: null, portMappings: {} });
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();
  const { corps } = await get(port, "/api/studio/etat");
  assert.ok(corps.etapes[1].erreur, "l'étape « Machine en route » porte l'erreur");
  assert.match(corps.etapes[1].erreur, /20 minutes/);
  assert.match(corps.etapes[1].erreur, /reste allumée/);
  /* La machine reste dans l'état : rien n'est supprimé. */
  assert.ok(corps.machine);
});

test("reprise après redémarrage : l'état est relu", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "agora-studio-reprise-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const options = {
    env: { AGORA_CONFIG_DIR: join(base, "claude-configs") }
  };
  mkdirSync(join(base, "claude-configs"), { recursive: true });

  const premier = await demarrerStudio(t, options);
  await lancerMachine(premier.port);
  await premier.studio.attendre();
  const machineId = (await get(premier.port, "/api/studio/etat")).corps.machine.id;

  /* Un second serveur relit le même dossier de réglages : l'état est repris. */
  const second = await demarrerStudio(t, options);
  const { corps } = await get(second.port, "/api/studio/etat");
  assert.equal(corps.machine.id, machineId);
  assert.ok(corps.etapes.some((e) => e.fin !== null), "les étapes sont relues");
});

/* ---------- Coût ---------- */

test("coût en cours : costPerHr multiplié par le temps écoulé", async (t) => {
  const fetchImpl = fauxFetch({ costPerHr: 1.05 });
  const { port, studio, avancer } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();
  avancer(2 * 3600 * 1000); /* deux heures */
  const { corps } = await get(port, "/api/studio/etat");
  /* Le prix horaire et le coût couvrent la carte ET le disque de la machine. */
  assert.equal(corps.machine.prixHeure, 1.06);
  assert.equal(corps.machine.coutEnCours, 2.12);
  assert.equal(corps.machine.rappelCout, true);
});

/* ---------- Inactivité ---------- */

test("inactivité : un bandeau, jamais d'arrêt", async (t) => {
  const { port, studio, avancer, fetchImpl } = await demarrerStudio(t);
  await lancerMachine(port);
  await studio.attendre();

  avancer(61 * 60 * 1000);
  await studio.verifierInactivite();

  const { corps } = await get(port, "/api/studio/etat");
  assert.ok(corps.alerteInactivite, "le bandeau est signalé");
  assert.equal(corps.alerteInactivite.depuisMinutes, 61);
  assert.ok(corps.machine, "la machine n'est pas supprimée");
  assert.ok(!fetchImpl.appels.some((a) => a.options.method === "DELETE"), "jamais de suppression automatique");
});

/* ---------- Demande ---------- */

test("demande : refusée avant que Maestro soit prêt", async (t) => {
  const { port } = await demarrerStudio(t);
  const { code, corps } = await poster(port, "/api/studio/demande", { type: "video", texte: "Un essai", format: "9:16", duree: 5, references: [] });
  assert.equal(code, 409);
  assert.match(corps.erreur, /pas encore prêt|machine/);
});

test("demande : vidéo envoyée avec les bons paramètres et compte comme activité", async (t) => {
  const fetchImpl = fauxFetch();
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();

  const { code, corps } = await poster(port, "/api/studio/demande", {
    type: "video", texte: "Un essai de vidéo", format: "16:9", duree: 10, references: []
  });
  assert.equal(code, 200);
  assert.equal(corps.demande.statut, "queued");

  const generate = fetchImpl.appels.find((a) => a.url.includes("/api/v1/generate"));
  const params = JSON.parse(generate.options.body);
  assert.equal(params.model_type, "minimax_h3_ref2va");
  assert.equal(params.generation_mode, "video");
  assert.equal(params.resolution, "1344x768");
  assert.equal(params.video_length, 241);
  assert.equal(params.prompt, "Un essai de vidéo");
  assert.deepEqual(params.minimax_h3_references, []);
  assert.ok(Number.isInteger(params.seed));
});

test("demande : image avec le modèle z_image", async (t) => {
  const fetchImpl = fauxFetch();
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();

  const { code } = await poster(port, "/api/studio/demande", {
    type: "image", texte: "Un robot", format: "1:1", references: []
  });
  assert.equal(code, 200);
  const generate = fetchImpl.appels.find((a) => a.url.includes("/api/v1/generate"));
  const params = JSON.parse(generate.options.body);
  assert.equal(params.model_type, "z_image");
  assert.equal(params.generation_mode, "image");
  assert.equal(params.image_mode, 1);
  assert.equal(params.resolution, "1024x1024");
  assert.equal(params.num_inference_steps, 8);
});

test("demande : les références partent avec rôle et intention", async (t) => {
  const fetchImpl = fauxFetch();
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();

  await poster(port, "/api/studio/demande", {
    type: "video", texte: "Avec référence", format: "9:16", duree: 5,
    references: [{ fichier: "/workspace/.../uploads/ref-1.jpg", role: "Personnage", intention: "identity" }]
  });
  const generate = fetchImpl.appels.find((a) => a.url.includes("/api/v1/generate"));
  const params = JSON.parse(generate.options.body);
  assert.equal(params.minimax_h3_references.length, 1);
  assert.equal(params.minimax_h3_references[0].role, "Personnage");
  assert.equal(params.minimax_h3_references[0].image_intent, "identity");
  assert.equal(params.minimax_h3_references[0].path, "/workspace/.../uploads/ref-1.jpg");
});

test("référence : upload d'une image et chemin renvoyé", async (t) => {
  const fetchImpl = fauxFetch();
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();

  const reponse = await fetch(`http://${HOTE}:${port}/api/studio/reference`, {
    method: "POST",
    headers: { "content-type": "image/png" },
    body: new Uint8Array([1, 2, 3])
  });
  assert.equal(reponse.status, 200);
  const corps = await reponse.json();
  assert.equal(corps.path, "/workspace/pinokio/api/Maestro.git/app/uploads/ref-1.jpg");
});

test("demande finie : le fichier est téléchargé et rangé", async (t) => {
  const fetchImpl = fauxFetch({
    statutJob: { status: "completed", progress: 1, phase: "fini", message: "", output_files: ["video.mp4"] }
  });
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();
  await poster(port, "/api/studio/demande", { type: "video", texte: "Une vidéo", format: "9:16", duree: 5, references: [] });

  const statut = await get(port, "/api/studio/demande/job-1");
  assert.equal(statut.code, 200);
  assert.equal(statut.corps.demande.statut, "completed");
  assert.equal(statut.corps.demande.fichiers.length, 1);
  assert.ok(statut.corps.demande.fichiers[0].url);
});

/* ---------- Suppression ---------- */

test("suppression : vérifiée avant de dire « supprimée », coût gardé", async (t) => {
  const fetchImpl = fauxFetch({ costPerHr: 1.05 });
  const { port, studio, avancer } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();
  avancer(3600 * 1000); /* une heure */

  const { corps: etatAvant } = await get(port, "/api/studio/etat");
  const podId = etatAvant.machine.id;
  const { code, corps } = await poster(port, "/api/studio/arreter", { confirmation: "oui", podId });
  assert.equal(code, 200);
  assert.equal(corps.ok, true);
  assert.equal(corps.coutFinal, 1.06);

  const { corps: etatApres } = await get(port, "/api/studio/etat");
  assert.equal(etatApres.machine, null);
  assert.equal(etatApres.coutFinal, 1.06);
});

test("suppression : la confirmation est obligatoire", async (t) => {
  const { port } = await demarrerStudio(t);
  const { code } = await poster(port, "/api/studio/arreter", { podId: "pod-1" });
  assert.equal(code, 400);
});

/* ---------- Secrets et accès ---------- */

test("la clé RunPod ne sort jamais dans une réponse ni un journal", async (t) => {
  const fetchImpl = fauxFetch();
  const { port, studio, journalAppels } = await demarrerStudio(t, { fetchImpl, cle: CLE });
  await get(port, "/api/studio/offre");
  await lancerMachine(port);
  await studio.attendre();
  await get(port, "/api/studio/etat");

  const textes = [];
  for (const appel of [
    await get(port, "/api/studio/offre"),
    await get(port, "/api/studio/etat")
  ]) {
    textes.push(JSON.stringify(appel.corps));
  }
  for (const texte of textes) assert.ok(!texte.includes(CLE), "la clé ne sort pas dans une réponse");
  assert.ok(!journalAppels.join(" ").includes(CLE), "la clé ne sort pas dans un journal");
});

test("POST refusé avec une mauvaise origine", async (t) => {
  const { port } = await demarrerStudio(t);
  const { code, corps } = await poster(port, "/api/studio/demarrer", {
    gpu: "NVIDIA L40S", prixHeureVu: 1.0, confirmation: "oui"
  }, { origin: "http://mauvais.example" });
  assert.equal(code, 403);
  assert.match(corps.erreur, /origine/i);
});

test("POST refusé sans type JSON", async (t) => {
  const { port } = await demarrerStudio(t);
  const reponse = await fetch(`http://${HOTE}:${port}/api/studio/demarrer`, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: "pas du json"
  });
  assert.equal(reponse.status, 403);
});

/* ---------- Cas limites ---------- */

/* 1. Double création : deux clics rapides ne créent qu'une machine. */
test("demarrer : deux appels simultanés, une seule création", async (t) => {
  const fetchImpl = fauxFetch();
  const { port } = await demarrerStudio(t, { fetchImpl });
  const offre = await get(port, "/api/studio/offre");
  const corps = { gpu: offre.corps.gpu, prixHeureVu: offre.corps.totalHoraire, confirmation: "oui" };
  const [a, b] = await Promise.all([
    poster(port, "/api/studio/demarrer", corps),
    poster(port, "/api/studio/demarrer", corps)
  ]);
  const creations = fetchImpl.appels.filter((x) => x.url.endsWith("/pods") && x.options.method === "POST");
  assert.equal(creations.length, 1, "une seule machine créée");
  assert.equal([a.code, b.code].sort().join(","), "200,409");
});

/* 2. Prix : un stock inconnu s'affiche « inconnu » sans cartes de secours. */
test("offre : stock inconnu sans cartes de secours", async (t) => {
  const fetchImpl = fauxFetch({ prix: { prixHeure: 1.09, stock: null, memoire: 48 } });
  const { port } = await demarrerStudio(t, { fetchImpl });
  const { corps } = await get(port, "/api/studio/offre");
  assert.equal(corps.stock, null);
  assert.equal(corps.disponible, false);
  assert.equal(corps.secours.length, 0);
});

/* 3. Image : templateId seulement quand la variable est remplie. */
test("demarrer : templateId quand AGORA_STUDIO_TEMPLATE est rempli", async (t) => {
  const fetchImpl = fauxFetch();
  const { port } = await demarrerStudio(t, { fetchImpl, env: { AGORA_STUDIO_TEMPLATE: "gabarit-1" } });
  await lancerMachine(port);
  const creation = fetchImpl.appels.find((a) => a.url.endsWith("/pods") && a.options.method === "POST");
  const corpsPod = JSON.parse(creation.options.body);
  assert.equal(corpsPod.templateId, "gabarit-1");
  assert.equal("image" in corpsPod, false);
});

/* 4. Reprise : une préparation en cours reprend à l'étape non finie. */
function fauxFetchAccroche(etat = {}) {
  const base = fauxFetch(etat);
  const accroche = async (url, options = {}) => {
    if (/\/pods\/[^/]+$/.test(url) && (!options.method || options.method === "GET")) {
      return new Promise(() => {}); /* ne répond jamais : la machine reste en préparation */
    }
    return base(url, options);
  };
  accroche.appels = base.appels;
  accroche.pods = base.pods;
  return accroche;
}

test("reprise : une préparation en cours reprend sans refaire les étapes finies", async (t) => {
  const base = await mkdtemp(join(tmpdir(), "agora-studio-reprise2-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const options = { env: { AGORA_CONFIG_DIR: join(base, "claude-configs") } };
  mkdirSync(join(base, "claude-configs"), { recursive: true });

  const premier = await demarrerStudio(t, { ...options, fetchImpl: fauxFetchAccroche() });
  await lancerMachine(premier.port);

  /* Le second serveur relit le même état, et RunPod répond que la machine
     existe toujours et tourne. */
  const second = await demarrerStudio(t, { ...options, fetchImpl: fauxFetch({ podsInit: [{ id: "pod-1" }] }) });
  await second.studio.attendre();
  const { corps } = await get(second.port, "/api/studio/etat");
  assert.ok(corps.machine, "la machine est reprise");
  assert.ok(corps.etapes.every((e) => e.fin !== null), "toutes les étapes finissent");
});

/* 4. Relance : reprend l'étape en erreur sans créer de machine. */
test("relancer : reprend l'étape en erreur sans créer de machine", async (t) => {
  const fetchImpl = fauxFetch();
  const ssh = fauxSsh();
  ssh.etat.erreur = "connexion refusée";
  const { port, studio } = await demarrerStudio(t, { fetchImpl, ssh });
  await lancerMachine(port);
  await studio.attendre();
  let { corps } = await get(port, "/api/studio/etat");
  assert.ok(corps.etapes[2].erreur, "l'étape Connexion est en erreur");

  ssh.etat.erreur = null;
  const { code } = await poster(port, "/api/studio/relancer", { confirmation: "oui" });
  assert.equal(code, 200);
  await studio.attendre();
  ({ corps } = await get(port, "/api/studio/etat"));
  assert.ok(corps.etapes.every((e) => e.fin !== null), "la préparation finit");
  const creations = fetchImpl.appels.filter((a) => a.url.endsWith("/pods") && a.options.method === "POST");
  assert.equal(creations.length, 1, "aucune machine nouvelle");
});

/* 5. Suppression : EXITED n'est pas « supprimée », la machine reste. */
test("suppression : EXITED n'est pas confirmée, la machine reste", async (t) => {
  const fetchImpl = fauxFetch({ supprimerStatut: "EXITED" });
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();
  const podId = (await get(port, "/api/studio/etat")).corps.machine.id;
  const { code, corps } = await poster(port, "/api/studio/arreter", { confirmation: "oui", podId });
  assert.equal(code, 502);
  assert.match(corps.erreur, /pas confirmée/);
  assert.ok((await get(port, "/api/studio/etat")).corps.machine, "la machine reste dans l'état");
});

/* 5. Suppression : une panne à la relecture n'est pas « supprimée ». */
test("suppression : une panne à la relecture n'est pas confirmée", async (t) => {
  const fetchImpl = fauxFetch({ verifierErreur: true });
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();
  const podId = (await get(port, "/api/studio/etat")).corps.machine.id;
  const { code } = await poster(port, "/api/studio/arreter", { confirmation: "oui", podId });
  assert.equal(code, 502);
  assert.ok((await get(port, "/api/studio/etat")).corps.machine, "la machine reste dans l'état");
});

/* 6. Inactivité : une demande non relue depuis plus de 2 h ne bloque plus. */
test("inactivité : une demande en attente non relue ne bloque plus l'alerte", async (t) => {
  const fetchImpl = fauxFetch({ statutJob: { status: "queued", progress: 0, phase: "", message: "", output_files: [] } });
  const { port, studio, avancer } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();
  await poster(port, "/api/studio/demande", { type: "video", texte: "Une vidéo", format: "9:16", duree: 5, references: [] });

  avancer(3 * 3600 * 1000);
  await studio.verifierInactivite();
  assert.ok((await get(port, "/api/studio/etat")).corps.alerteInactivite, "l'alerte s'affiche malgré la demande en attente");
});

/* 7. Fin d'une demande : failed et cancelled sont finis avec l'erreur. */
test("demande : failed marque la fin avec l'erreur de Maestro", async (t) => {
  const fetchImpl = fauxFetch({
    statutJob: { status: "failed", progress: 0, phase: "", message: "", error: "mémoire insuffisante", output_files: [] }
  });
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();
  await poster(port, "/api/studio/demande", { type: "video", texte: "Une vidéo", format: "9:16", duree: 5, references: [] });
  const { corps } = await get(port, "/api/studio/demande/job-1");
  assert.equal(corps.demande.statut, "failed");
  assert.equal(corps.demande.fini, true);
  assert.equal(corps.demande.erreur, "mémoire insuffisante");
});

/* 7. Fin d'une demande : l'adresse de sortie n'utilise que le nom de fichier. */
test("demande : l'adresse de sortie est réduite au nom de fichier", async (t) => {
  const fetchImpl = fauxFetch({
    statutJob: { status: "completed", progress: 1, phase: "", message: "", output_files: ["/workspace/.../outputs/video.mp4"] }
  });
  const { port, studio } = await demarrerStudio(t, { fetchImpl });
  await lancerMachine(port);
  await studio.attendre();
  await poster(port, "/api/studio/demande", { type: "video", texte: "Une vidéo", format: "9:16", duree: 5, references: [] });
  await get(port, "/api/studio/demande/job-1");
  const sortie = fetchImpl.appels.find((a) => a.url.includes("/api/v1/outputs/"));
  assert.ok(sortie.url.endsWith("/api/v1/outputs/video.mp4"), "le chemin est réduit au nom seul");
});

/* 7. Fin d'une demande : le fichier n'est déposé qu'une seule fois. */
test("demande : le fichier fini n'est déposé qu'une fois", async (t) => {
  const depots = [];
  const medias = {
    tailleMax: 1000,
    enregistrerOctets: async (nom) => {
      depots.push(nom);
      return { nom, url: `/api/media/${nom}`, type: "video/mp4" };
    }
  };
  const fetchImpl = fauxFetch({ statutJob: { status: "completed", progress: 1, phase: "", message: "", output_files: ["video.mp4"] } });
  const { port, studio } = await demarrerStudio(t, { fetchImpl, medias });
  await lancerMachine(port);
  await studio.attendre();
  await poster(port, "/api/studio/demande", { type: "video", texte: "Une vidéo", format: "9:16", duree: 5, references: [] });
  await get(port, "/api/studio/demande/job-1");
  assert.equal(depots.length, 1, "un seul dépôt");
});

test("demande finie : un téléchargement raté est repris, un fichier trop gros est refusé une fois pour toutes", async (t) => {
  const statutJob = { status: "completed", progress: 1, phase: "", message: "", output_files: ["video.mp4"] };
  const demander = async (options) => {
    const { port, studio } = await demarrerStudio(t, { fetchImpl: fauxFetch({ statutJob, ...options }) });
    await lancerMachine(port);
    await studio.attendre();
    await poster(port, "/api/studio/demande", { type: "video", texte: "Une vidéo", format: "9:16", duree: 5, references: [] });
    return async () => (await get(port, "/api/studio/demande/job-1")).corps.demande;
  };
  const relire = await demander({ pannes: 1 });
  assert.equal((await relire()).telecharge, false);
  const finie = await relire();
  assert.equal(finie.telecharge, true);
  assert.equal(finie.fichiers.length, 1);
  const absent = await demander({ pannes: 99, statutPanne: 404 });
  for (let i = 0; i < 4; i += 1) assert.equal((await absent()).telecharge, false);
  assert.equal((await absent()).fichiers[0].refus, "introuvable");
  const gros = await (await demander({ fichier: new Uint8Array(1001) }))();
  assert.deepEqual(gros.fichiers, [{ nom: "video.mp4", media: null, url: null, refus: "trop gros" }]);
});

test("demande finie : tous les fichiers, une seule fois, et chaque refus est dit", async (t) => {
  const depots = [];
  const medias = { tailleMax: 1000, enregistrerOctets: async (nom) => {
    await new Promise((fin) => setTimeout(fin, 20));
    if (nom.endsWith(".json")) return null;
    depots.push(nom);
    return { nom, url: `/api/media/${nom}` };
  } };
  const output_files = ["a.mp4", "b.mp4", "c.mp4", "meta.json", ...Array.from({ length: 20 }, (_, i) => `v${i}.mp4`)];
  const { port, studio } = await demarrerStudio(t, { medias, fetchImpl: fauxFetch({ statutJob: { status: "completed", progress: 1, phase: "", message: "", output_files } }) });
  await lancerMachine(port);
  await studio.attendre();
  await poster(port, "/api/studio/demande", { type: "video", texte: "Une vidéo", format: "9:16", duree: 5, references: [] });
  await Promise.all([1, 2, 3].map(() => get(port, "/api/studio/demande/job-1")));
  let demande = {};
  for (let i = 0; i < 50 && !demande.telecharge; i += 1) demande = (await get(port, "/api/studio/demande/job-1")).corps.demande;
  assert.equal(new Set(depots).size, depots.length, "aucun doublon");
  assert.equal(depots.length, 19);
  assert.equal(demande.fichiers.find((f) => f.nom === "meta.json").refus, "type non accepté");
  assert.equal(demande.fichiers.filter((f) => f.refus === "trop de fichiers").length, 4);
});

/* 8. Jamais de tiret long dans une réponse visible. */
test("aucun tiret long dans les réponses de l'API Studio", async (t) => {
  const { port, studio } = await demarrerStudio(t);
  const { corps: offre } = await get(port, "/api/studio/offre");
  assert.ok(!JSON.stringify(offre).includes("—"), "offre sans tiret long");
  await lancerMachine(port);
  await studio.attendre();
  const { corps: etat } = await get(port, "/api/studio/etat");
  assert.ok(!JSON.stringify(etat).includes("—"), "état sans tiret long");
});

/* 10. Coût mensuel du stockage depuis la taille réelle du volume. */
test("offre : le coût mensuel suit la taille réelle (100 Go → 7 $)", async (t) => {
  const fetchImpl = fauxFetch({
    volumes: [{ id: "vol-essai", name: "stockage-essai", size: 100, dataCenterId: "EU-RO-1" }]
  });
  const { port } = await demarrerStudio(t, { fetchImpl });
  const { corps } = await get(port, "/api/studio/offre");
  assert.equal(corps.stockage.taille, 100);
  assert.equal(corps.stockageMensuel, 7);
});

/* 11. Une variable mal écrite ne fait pas tomber Agora. */
test("réglage mal écrit : valeur par défaut et avertissement", async (t) => {
  const { port, journalAppels } = await demarrerStudio(t, { env: { AGORA_STUDIO_DISQUE_GO: "abc" } });
  const { corps } = await get(port, "/api/studio/offre");
  assert.ok(journalAppels.join(" ").includes("AGORA_STUDIO_DISQUE_GO"), "l'avertissement est noté");
  assert.equal(corps.prixDisque, Math.round(80 * (0.10 / 730) * 100) / 100, "le disque reste à 80 Go");
});

/* 12. Modèles : « telechargement » quand la taille est lue mais Maestro pas prêt. */
test("modèles : « telechargement » avec la taille réelle lue", async (t) => {
  const ssh = fauxSsh({
    releve: { placeLibre: "30,0", gpuUtilisation: 0, derniereSortie: "", port42000: false, port42003: true, tailleModeles: 123456 }
  });
  const fetchImpl = fauxFetch({ maestroPret: false });
  const { port, studio } = await demarrerStudio(t, { ssh, fetchImpl });
  await lancerMachine(port);
  await studio.attendre();
  const { corps } = await get(port, "/api/studio/etat");
  assert.equal(corps.machine.modeles, "telechargement");
  assert.equal(corps.machine.tailleModeles, 123456);
  assert.ok(corps.etapes[5].erreur, "l'étape modèles porte l'erreur après 15 minutes");
});

/* 13. Réglage Pinokio absent : une note, pas une erreur. */
test("préparation : note quand le réglage Pinokio manque", async (t) => {
  const { port, studio } = await demarrerStudio(t);
  await lancerMachine(port);
  await studio.attendre();
  const { corps } = await get(port, "/api/studio/etat");
  assert.equal(corps.etapes[3].note, "Pinokio lancé sans réglage sauvegardé.");
  assert.equal(corps.etapes[3].erreur, null);
});

/* 12 et 13 : le script relancer.sh place les modèles, recrée les sorties et
   range le réglage Pinokio, et reste syntaxiquement valide. */
test("relancer.sh : modèles, sorties et réglage Pinokio, syntaxe valide", () => {
  const chemin = fileURLToPath(new URL("../installation/studio-pod/relancer.sh", import.meta.url));
  const contenu = readFileSync(chemin, "utf8");
  assert.match(contenu, /maestro-ckpts/);
  assert.match(contenu, /app\/outputs/);
  assert.match(contenu, /pinokio-config/);
  assert.match(contenu, /tailleModeles/);
  if (process.platform !== "win32") execFileSync("bash", ["-n", chemin]);
});

/* Première fois : Maestro n'est pas sur le stockage. */
test("préparation : Maestro absent, message clair et lien Pinokio visible", async (t) => {
  const { port, studio } = await demarrerStudio(t, { ssh: fauxSsh({ maestroAbsent: true }) });
  await lancerMachine(port);
  await studio.attendre();
  const { corps } = await get(port, "/api/studio/etat");
  assert.match(corps.etapes[4].erreur, /pas encore installé.*Ouvrir Pinokio/);
  assert.equal(corps.etapes[5].debut, null, "on n'attend pas les modèles pour rien");
  assert.ok(corps.machine.liens.pinokio);
});

test("relancer.sh : lit bien les ports, et ne crée rien si Maestro est absent", { skip: process.platform === "win32" || existsSync("/workspace") }, () => {
  const chemin = fileURLToPath(new URL("../installation/studio-pod/relancer.sh", import.meta.url));
  const dossier = mkdtempSync(join(tmpdir(), "agora-ss-"));
  writeFileSync(join(dossier, "ss"), "#!/bin/sh\necho 'LISTEN 0 511 0.0.0.0:42000 0.0.0.0:*'\necho 'LISTEN 0 511 0.0.0.0:420031 0.0.0.0:*'\n", { mode: 0o755 });
  const env = { ...process.env, PATH: `${dossier}:${process.env.PATH}` };
  const releve = JSON.parse(execFileSync("bash", [chemin, "etat"], { env, stdio: ["ignore", "pipe", "ignore"] }).toString());
  assert.equal(releve.port42000, true);
  assert.equal(releve.port42003, false);
  assert.equal(spawnSync("bash", [chemin, "maestro"], { env }).status, 3);
  assert.equal(existsSync("/workspace"), false);
});

test("un programme trop long est arrêté et rend une erreur, sans recevoir de clé", async () => {
  const lent = await lancerProcessus(process.execPath, ["-e", "setTimeout(() => {}, 20_000)"], { delaiMs: 200 });
  assert.deepEqual([lent.code, lent.erreur], [-1, "Délai dépassé."]);
  process.env.CLE_TEMOIN = "temoin-secret";
  const env = await lancerProcessus(process.execPath, ["-p", "JSON.stringify(process.env)"], {});
  delete process.env.CLE_TEMOIN;
  assert.match(env.sortie, /PATH/i);
  assert.doesNotMatch(env.sortie, /temoin-secret/);
});

test("RunPod muet ou clé refusée : on le dit, on ne croit pas « aucune machine »", async (t) => {
  const fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => "" });
  const { port } = await demarrerStudio(t, { fetchImpl });
  assert.equal((await get(port, "/api/studio/etat")).corps.machinesIllisibles, true);
  const offre = await get(port, "/api/studio/offre");
  assert.equal(offre.statut ?? offre.code ?? offre.status, 502);
  assert.match(offre.corps.erreur, /refuse ta clé/);
});
