/* Appels à l'API RunPod pour le Studio vidéo. Aucune clé n'est lue ici :
   elle est passée en paramètre par studio-gpu.mjs, relue à
   chaque appel, et jamais écrite dans un journal. Node 22, aucune dépendance. */

const BASE_RUNPOD = "https://api.runpod.io/v2";

/* Le disque est facturé 0,10 $ par Go et par mois ; on l'exprime à l'heure en
   divisant par 730 heures par mois, comme le fait RunPod. */
export const PRIX_DISQUE_GO_HEURE = 0.10 / 730;
/* Le stockage réseau coûte 0,07 $ par Go et par mois, calculé depuis la taille
   réelle du volume (100 Go → 7,00 $ par mois). Jamais écrit en dur. */
export const PRIX_STOCKAGE_GO_MOIS = 0.07;

/* En-têtes d'authentification RunPod. */
function entetes(cle) {
  return {
    accept: "application/json",
    "content-type": "application/json",
    authorization: `Bearer ${cle}`
  };
}

/* L'API v2 a ses propres noms. Le reste du Studio garde les siens : la
   traduction se fait ici, dans les deux sens. */
function corpsMachine(c) {
  return {
    name: c.name,
    ...(c.templateId ? { templateId: c.templateId } : { image: c.imageName }),
    gpu: { id: c.gpuTypeIds[0], count: c.gpuCount },
    cloud: c.cloudType,
    ...(c.dataCenterIds ? { dataCenterIds: c.dataCenterIds } : {}),
    mounts: { network: [{ volumeId: c.networkVolumeId, path: c.volumeMountPath }] },
    disk: c.containerDiskInGb,
    ports: c.ports,
    env: c.env
  };
}

function lireMachine(pod) {
  if (!pod?.id) return null;
  const direct = pod.ssh?.direct;
  return {
    id: pod.id,
    name: pod.name,
    desiredStatus: pod.status,
    costPerHr: pod.cost ?? null,
    gpu: { displayName: pod.gpu?.id },
    machine: { dataCenterId: pod.dataCenterId ?? undefined },
    publicIp: direct?.host ?? null,
    portMappings: direct?.port ? { 22: direct.port } : {}
  };
}

/* Lit un corps de réponse en JSON, en tolérant une réponse vide. */
async function lireJson(reponse) {
  try {
    return await reponse.json();
  } catch {
    return null;
  }
}

/* Message d'erreur RunPod, propre et sans secret. */
const messageErreur = async (reponse) => texteErreur(await lireJson(reponse), reponse.status);

function texteErreur(corps, statut) {
  if (corps && typeof corps.message === "string") return corps.message;
  if (corps && typeof corps.error === "string") return corps.error;
  if (corps && typeof corps.detail === "string") return corps.detail;
  return `erreur ${statut}.`;
}

function normaliserListe(donnees) {
  if (Array.isArray(donnees?.pods)) return donnees.pods;
  if (Array.isArray(donnees?.networkVolumes)) return donnees.networkVolumes;
  return [];
}

/* Crée la machine RunPod. Retourne { pod } ou { erreur }. */
export async function creerPod({ fetchImpl, cle, configuration }) {
  let reponse;
  try {
    reponse = await fetchImpl(`${BASE_RUNPOD}/pods`, {
      redirect: "error",
      method: "POST",
      headers: entetes(cle),
      body: JSON.stringify(corpsMachine(configuration)),
      signal: AbortSignal.timeout(30_000)
    });
  } catch {
    return { erreur: "L'API RunPod ne répond pas." };
  }
  if (!reponse) return { erreur: "L'API RunPod ne répond pas." };
  const corps = await lireJson(reponse);
  const pod = reponse.status === 201 ? lireMachine(corps) : null;
  return pod ? { pod } : { erreur: texteErreur(corps, reponse.status) };
}

/* Relit une machine. Retourne l'objet ou null. */
export async function lirePod({ fetchImpl, cle, id }) {
  let reponse;
  try {
    reponse = await fetchImpl(`${BASE_RUNPOD}/pods/${encodeURIComponent(id)}`, {
      redirect: "error",
      headers: entetes(cle),
      signal: AbortSignal.timeout(20_000)
    });
  } catch {
    return null;
  }
  if (!reponse) return null;
  if (reponse.status === 404) return null;
  if (!reponse.ok) return null;
  return lireMachine(await lireJson(reponse));
}

/* Relit une machine juste après une suppression, en distinguant « absente »
   (404) d'une panne de réseau ou d'une erreur HTTP. Sert à ne jamais dire
   « supprimée » à tort. */
export async function lirePodSuppression({ fetchImpl, cle, id }) {
  let reponse;
  try {
    reponse = await fetchImpl(`${BASE_RUNPOD}/pods/${encodeURIComponent(id)}`, {
      redirect: "error",
      headers: entetes(cle),
      signal: AbortSignal.timeout(20_000)
    });
  } catch {
    return { erreur: true };
  }
  if (!reponse) return { erreur: true };
  if (reponse.status === 404) return { absente: true };
  if (!reponse.ok) return { erreur: true };
  const pod = lireMachine(await lireJson(reponse));
  return pod ? { pod } : { erreur: true };
}

/* Toutes les machines du compte, y compris celles créées ailleurs.
   `null` : la lecture a échoué, ce n'est pas « aucune machine ». */
export async function listerPods({ fetchImpl, cle }) {
  let reponse;
  try {
    reponse = await fetchImpl(`${BASE_RUNPOD}/pods`, {
      redirect: "error",
      headers: entetes(cle),
      signal: AbortSignal.timeout(20_000)
    });
  } catch {
    return null;
  }
  if (!reponse || !reponse.ok) return null;
  return normaliserListe(await lireJson(reponse)).map(lireMachine).filter(Boolean);
}

/* Supprime une machine. Retourne { ok } ou { erreur }. */
export async function supprimerPod({ fetchImpl, cle, id }) {
  let reponse;
  try {
    reponse = await fetchImpl(`${BASE_RUNPOD}/pods/${encodeURIComponent(id)}`, {
      redirect: "error",
      method: "DELETE",
      headers: entetes(cle),
      signal: AbortSignal.timeout(20_000)
    });
  } catch {
    return { erreur: "L'API RunPod ne répond pas." };
  }
  if (!reponse) return { erreur: "L'API RunPod ne répond pas." };
  if (reponse.ok || reponse.status === 404) return { ok: true };
  return { erreur: await messageErreur(reponse) };
}

/* Les volumes du compte, avec leur nom, leur taille et leur centre de données.
   `null` : la lecture a échoué. */
export async function listerVolumes({ fetchImpl, cle }) {
  let reponse;
  try {
    reponse = await fetchImpl(`${BASE_RUNPOD}/network-volumes`, {
      redirect: "error",
      headers: entetes(cle),
      signal: AbortSignal.timeout(20_000)
    });
  } catch {
    return null;
  }
  if (!reponse || !reponse.ok) return null;
  return normaliserListe(await lireJson(reponse)).map((volume) => ({
    id: volume.id,
    nom: volume.name ?? "inconnu",
    taille: volume.size ?? null,
    centre: volume.dataCenter ?? null
  }));
}

/* Prix horaire et disponibilité d'un type de carte.
   Retourne { prixHeure, stock, memoire } ou { erreur }. */
export async function prixGpu({ fetchImpl, cle, gpu }) {
  let reponse;
  try {
    reponse = await fetchImpl(`${BASE_RUNPOD}/catalog/gpus/${encodeURIComponent(gpu)}?include=AVAILABILITY&product=POD&cloud=SECURE`, {
      redirect: "error",
      headers: entetes(cle),
      signal: AbortSignal.timeout(20_000)
    });
  } catch {
    return { erreur: "Le prix de la carte n'a pas pu être lu." };
  }
  if (!reponse) return { erreur: "Le prix de la carte n'a pas pu être lu." };
  const type = await lireJson(reponse);
  if (!reponse.ok || !type?.id) return { erreur: "Le prix de la carte n'a pas pu être lu." };
  const nombre = (valeur) => (Number.isFinite(valeur) ? valeur : null);
  return {
    prixHeure: nombre(type.price?.secure),
    stock: { HIGH: "High", MEDIUM: "Medium", LOW: "Low", NONE: "None" }[type.availability] ?? null,
    memoire: nombre(type.memory)
  };
}

/* Récap compact d'une machine du compte, pour la liste « autres machines ». */
export function resumeAutre(pod) {
  const gpu = pod?.gpu?.displayName ?? "inconnu";
  const centre = pod?.machine?.dataCenterId ?? "inconnu";
  const prix = pod?.costPerHr ?? null;
  return {
    id: pod?.id ?? "inconnu",
    nom: pod?.name ?? "inconnu",
    gpu,
    centre,
    prixHeure: Number.isFinite(Number(prix)) ? Number(prix) : null,
    etat: pod?.desiredStatus ?? "inconnu"
  };
}
