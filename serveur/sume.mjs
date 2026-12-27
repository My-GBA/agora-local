/* Studio Sume : images, vidéos et cartes graphiques louées, avec le compte Sume
   de la personne. Deux règles d'argent, tenues ici et pas dans la page :
   - une création part seulement d'un devis demandé à Sume, une seule fois, et
     jamais plus cher que ce devis ;
   - une machine part seulement au prix relu chez Sume, avec une durée maximale. */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { ecrirePrive, lireJsonPrive, listeDeFiches } from "./disque.mjs";
import { ErreurHttp } from "./http.mjs";

const ID = "sume";
const DEVIS_MS = 10 * 60_000;
const CATALOGUE_MS = 60 * 60_000;
const CREATIONS_MAX = 60;
const OUTILS = {
  image: { prix: "estimate_image_cost", creer: "generate_image", routeur: "sume/image-router" },
  video: { prix: "estimate_video_cost", creer: "generate_video", routeur: "sume/video-router" }
};
const EXTENSIONS = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov"
};
const INCERTAIN = "On ne sait pas si c'est parti. Regarde sur ton compte Sume avant de recommencer.";
const HEURES = [1, 2, 4, 8, 12, 24];
const PAUSES = [5, 10, 15, 30, 60];
const refus = (statut, message) => new ErreurHttp(statut, message);
/* 409 : coffre fermé ou Sume débranché, arrêté par Agora avant tout envoi. */
const rienParti = (erreur) => erreur.rienParti === true || erreur.statut === 409;
const texte = (v, max) => String(v ?? "").trim().slice(0, max);
const nombre = (v) => (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/* Seulement les adresses de Sume, en https : c'est là que les fichiers sont pris. */
function chezSume(adresse) {
  if (!URL.canParse(String(adresse ?? ""))) return null;
  const u = new URL(adresse);
  return u.protocol === "https:" && !u.username && !u.password && !u.port && (u.hostname === "sume.com" || u.hostname.endsWith(".sume.com")) ? u.href : null;
}

/* Sume range sa réponse à des profondeurs différentes selon l'outil. */
const deballer = (r) => r?.response?.data ?? r?.response ?? r ?? {};

/* Un modèle vu par la page. Sume décrit une image par une liste de réglages, et
   une vidéo par une fiche. Un modèle qui exige une autre pièce (une vidéo à
   modifier, un son, une image à agrandir) n'a pas sa place ici : null. */
function ficheDe({ model = {}, details = {}, parameters = [] }, type) {
  const reglage = (nom) => (Array.isArray(parameters) ? parameters.find((p) => p?.field === nom) : null) ?? {};
  const liste = (v) => (Array.isArray(v) ? v.filter((x) => ["string", "number"].includes(typeof x)) : []);
  const f = { id: String(model.id ?? ""), nom: texte(model.name ?? model.id, 80) };
  if (type === "image") {
    const images = reglage("input_references");
    Object.assign(f, {
      formats: liste(reglage("aspect_ratio").values).map(String), tailles: liste(reglage("resolution").values).map(String),
      qualites: liste(reglage("quality").values).map(String), durees: [], taille: reglage("resolution").default ?? null,
      image: Number(images.max) > 0, premiereImage: false, son: false
    });
    return f.id && f.formats.length && !(Number(images.min) > 0) ? f : null;
  }
  const premiereImage = liste(details.supported_frame_images).includes("first_frame");
  Object.assign(f, {
    formats: liste(details.supported_aspect_ratios).map(String), tailles: liste(details.supported_resolutions).map(String),
    durees: liste(details.supported_durations).map(Number).filter(Number.isInteger), qualites: [], taille: null,
    premiereImage, image: premiereImage || liste(details.supported_input_references).includes("image_url"), son: details.generate_audio === true
  });
  return f.id && f.formats.length && f.durees.length ? f : null;
}

export function creerSume({ connexions, medias, dossier, fetchImpl = globalThis.fetch, maintenant = Date.now, envoiLibre = false }) {
  const fichier = join(dossier, "creations.json");
  let fiches = null;
  const devis = new Map();
  const catalogue = new Map();
  const suivis = new Map();
  let demarrage = false;
  let louerIncertain = null;
  /* Agora s'est arrêtée pendant un envoi : personne ne sait s'il est parti. */
  const lire = () => (fiches ??= lireJsonPrive(fichier, [], listeDeFiches)
    .map((f) => (f.statut === "envoi" ? { ...f, statut: "incertain", erreur: INCERTAIN } : f)));
  const garder = () => ecrirePrive(fichier, JSON.stringify(lire().slice(0, CREATIONS_MAX)));

  async function appeler(outil, args = {}) {
    const { ok, valeur, texte: brut } = await connexions.appelerOutil(ID, outil, args);
    const erreur = valeur?.error ?? valeur?.response?.error;
    if (ok && !erreur) return valeur ?? {};
    const message = String(erreur?.message ?? brut ?? "");
    const code = `${erreur?.code ?? ""} ${message}`;
    if (/insufficient_scope/i.test(code)) throw Object.assign(refus(403, "Sume est connecté en lecture seule. Débranche-le dans « Mes connexions », puis reconnecte-le en acceptant tout."), { rienParti: true });
    if (/insufficient_(balance|credit|funds)|payment_required/i.test(code)) throw Object.assign(refus(402, "Ton solde Sume ne suffit pas."), { rienParti: true });
    throw refus(502, `Sume répond : ${message.replace(/\s+/g, " ").slice(0, 300) || "erreur inconnue"}`);
  }

  async function etat() {
    const c = connexions.etat();
    const s = c.services.find((x) => x.id === ID);
    const vue = { ferme: c.ferme, relie: Boolean(s?.relie), aReconnecter: Boolean(s?.aReconnecter), solde: null };
    if (vue.relie) vue.solde = nombre(deballer(await appeler("balance")).balance?.available_usd);
    return vue;
  }

  const typeValide = (type) => {
    if (!Object.hasOwn(OUTILS, type)) throw refus(400, "Choisis une image ou une vidéo.");
    return type;
  };

  /* Toutes les fiches d'un coup, gardées une heure : la liste ne montre que des
     modèles qui marchent avec cette page. */
  async function lireModeles(type) {
    const r = deballer(await appeler("models_explore", { action: "list", type, limit: 100 }));
    const ids = (r.models ?? []).map((m) => m?.id).filter((id) => typeof id === "string");
    const fiches = new Map();
    const reste = [...ids];
    let souci = null;
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let id = reste.shift(); id; id = reste.shift()) {
        try {
          const f = ficheDe(deballer(await appeler("models_explore", { action: "get", model_id: id })), type);
          if (f) fiches.set(id, f);
        } catch (erreur) { souci = erreur; }
      }
    }));
    if (!fiches.size) throw souci ?? refus(502, "Sume n'a donné aucun modèle.");
    return { complet: !souci, modeles: ids.map((id) => fiches.get(id)).filter(Boolean) };
  }

  async function modeles(type) {
    typeValide(type);
    const garde = catalogue.get(type);
    if (garde && maintenant() - garde.quand < CATALOGUE_MS) return { modeles: (await garde.promesse).modeles };
    const promesse = lireModeles(type);
    catalogue.set(type, { quand: maintenant(), promesse });
    /* Une lecture ratée, même en partie, est refaite la prochaine fois. */
    const oublier = () => { if (catalogue.get(type)?.promesse === promesse) catalogue.delete(type); };
    promesse.then((l) => { if (!l.complet) oublier(); }, oublier);
    return { modeles: (await promesse).modeles };
  }

  /* L'image de départ part chez Sume seulement quand la personne l'a choisie. */
  async function envoyerImage(reference) {
    const media = medias.depuisReference(reference);
    if (!media?.image) throw refus(400, "Cette image n'est plus dans Agora.");
    const octets = await medias.lire(media);
    const r = deballer(await appeler("media_upload", { idempotency_key: `agora-${randomBytes(12).toString("hex")}`, payload: { content_type: media.type, size_bytes: octets.length, filename: `image.${EXTENSIONS[media.type] ?? "png"}`, media_type: "image" } }));
    const { upload, asset } = r;
    let envoyee = false;
    for (const adresse of [upload?.url, upload?.fallback_url]) {
      if (envoyee || !URL.canParse(String(adresse ?? "")) || !(envoiLibre || new URL(adresse).protocol === "https:")) continue;
      const { "content-length": _, ...entetes } = upload.headers ?? {};
      envoyee = await fetchImpl(adresse, { method: "PUT", headers: { ...entetes, "content-type": media.type }, body: octets, redirect: "error", signal: AbortSignal.timeout(60_000) }).then((x) => x.ok, () => false);
    }
    if (!envoyee || !asset?.id) throw refus(502, "L'image n'a pas pu partir chez Sume. Réessaie.");
    const url = chezSume(deballer(await appeler("media_confirm", { asset_id: asset.id, idempotency_key: `agora-${randomBytes(12).toString("hex")}` })).asset?.url);
    if (!url) throw refus(502, "Sume n'a pas rendu l'adresse de ton image.");
    return url;
  }

  async function reglagesDe(type, d) {
    const p = { model: texte(d.modele, 128), prompt: texte(d.demande, 8000) };
    if (!p.model) throw refus(400, "Choisis un modèle.");
    if (!p.prompt) throw refus(400, "Écris ce que tu veux voir.");
    if (d.format) p.aspect_ratio = texte(d.format, 12);
    if (d.taille) p.resolution = texte(d.taille, 20);
    if (d.qualite && type === "image") p.quality = texte(d.qualite, 12);
    if (d.duree && type === "video") p.duration = Number(d.duree);
    if (type === "video" && typeof d.son === "boolean") p.generate_audio = d.son;
    if (d.image) {
      const image_url = { url: await envoyerImage(d.image) };
      if (type === "video" && d.premiereImage === true) p.frame_images = [{ type: "image_url", image_url, frame_type: "first_frame" }];
      else p.input_references = [{ type: "image_url", image_url }];
    }
    return p;
  }

  async function prix(d) {
    const type = typeValide(d.type);
    const payload = await reglagesDe(type, d);
    const r = deballer(await appeler(OUTILS[type].prix, { model: OUTILS[type].routeur, payload }));
    const montant = nombre(r.charged_usd ?? r.usage?.usd);
    if (montant === null || montant < 0) throw refus(502, "Sume n'a pas donné le prix. Rien n'est lancé.");
    for (const [cle, v] of devis) if (maintenant() - v.quand > DEVIS_MS) devis.delete(cle);
    const id = randomBytes(16).toString("hex");
    devis.set(id, { type, payload, montant, quand: maintenant() });
    return { devis: id, prix: montant, possible: r.would_accept !== false };
  }

  async function creer({ devis: id, confirmation }) {
    if (confirmation !== "oui") throw refus(400, "Confirme d'abord le prix.");
    const v = devis.get(String(id ?? ""));
    /* Retiré avant l'appel : deux clics rapides ne paient qu'une fois. */
    devis.delete(String(id ?? ""));
    if (!v || maintenant() - v.quand > DEVIS_MS) throw refus(409, "Ce prix n'est plus valable. Demande-le de nouveau.");
    const fiche = { id, type: v.type, modele: v.payload.model, demande: v.payload.prompt.slice(0, 500), prix: v.montant, creee: maintenant(), statut: "envoi", travail: null, medias: [], erreur: null };
    lire().unshift(fiche);
    garder();
    try {
      const r = deballer(await appeler(OUTILS[v.type].creer, { model: OUTILS[v.type].routeur, idempotency_key: `agora-${id}`, max_spend_usd: v.montant, payload: v.payload }));
      fiche.travail = r.job?.id ?? r.id ?? r.job_id ?? r.request_id ?? null;
      if (!fiche.travail) throw refus(502, INCERTAIN);
      fiche.statut = "cours";
    } catch (erreur) {
      /* Solde vide ou droits absents : rien n'est parti, c'est sûr. Pour tout le
         reste (coupure, erreur interne de Sume), on ne sait pas : on le dit. */
      const sur = rienParti(erreur);
      fiche.statut = sur ? "echec" : "incertain";
      fiche.erreur = sur ? erreur.message : [INCERTAIN, erreur.message].filter((m, i) => !i || m !== INCERTAIN).join(" ");
      garder();
      throw refus(erreur.statut ?? 502, fiche.erreur);
    }
    garder();
    return { creation: montrer(fiche) };
  }

  async function prendre(adresse, type) {
    const url = chezSume(adresse);
    if (!url) return null;
    const r = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(120_000) });
    const genre = String(r.headers.get("content-type") ?? "").split(";")[0].trim();
    const extension = EXTENSIONS[genre];
    if (!r.ok || !extension || Number(r.headers.get("content-length") ?? 0) > medias.tailleMax) return null;
    const morceaux = [];
    let taille = 0;
    for await (const m of r.body) {
      taille += m.length;
      if (taille > medias.tailleMax) return null;
      morceaux.push(m);
    }
    return medias.enregistrerOctets(`${type}.${extension}`, Buffer.concat(morceaux), "sume");
  }

  /* Relit une création en cours. Deux onglets ne rangent pas deux fois le fichier. */
  function suivre(fiche) {
    if (!suivis.has(fiche.id)) {
      suivis.set(fiche.id, (async () => {
        const job = deballer(await appeler("jobs_get", { job_id: fiche.travail })).job ?? {};
        const statut = String(job.status ?? "").toLowerCase();
        if (["failed", "canceled", "cancelled"].includes(statut)) {
          fiche.statut = "echec";
          fiche.erreur = texte(job.error?.message ?? (statut === "failed" ? "Sume n'a pas réussi." : "Annulée chez Sume."), 300);
        } else if (statut === "completed") {
          const voulus = (job.result?.artifacts ?? []).filter((a) => a?.type === fiche.type || String(a?.content_type ?? "").startsWith(`${fiche.type}/`));
          const ranges = [];
          for (const a of voulus.slice(0, 8)) ranges.push(await prendre(a.url, fiche.type).catch(() => null));
          fiche.medias = ranges.filter(Boolean).map((m) => m.url);
          fiche.statut = "fini";
          fiche.erreur = ranges.length && ranges.every(Boolean) ? null : "Un fichier n'a pas pu être rangé ici. Il est sur ton compte Sume.";
        } else return;
        fiche.paye = nombre(job.usage_summary?.captured_usd);
        garder();
      })().finally(() => suivis.delete(fiche.id)));
    }
    return suivis.get(fiche.id);
  }

  const montrer = ({ travail, medias: urls, ...f }) => ({ ...f, medias: urls.map((u) => medias.depuisReference(u)).filter(Boolean).map(({ chemin, ...m }) => m) });

  async function creations() {
    const encours = lire().filter((f) => f.statut === "cours");
    let souci = null;
    if (encours.length && connexions.etat().services.some((s) => s.id === ID && s.relie)) {
      await Promise.all(encours.slice(0, 6).map((f) => suivre(f).catch((e) => { souci = e.message; })));
    }
    return { creations: lire().map(montrer), souci };
  }

  function retirer({ id }) {
    const i = lire().findIndex((f) => f.id === id);
    if (i < 0) throw refus(404, "Cette création n'est plus dans la liste.");
    if (["cours", "envoi"].includes(lire()[i].statut)) throw refus(409, "Attends la fin de cette création.");
    lire().splice(i, 1);
    garder();
    return { ok: true };
  }

  /* ---------- Cartes graphiques ---------- */

  const cartes = (r) => (r.types ?? []).map((t) => ({
    id: t.id, nom: texte(t.label ?? t.id, 60),
    cartes: (t.gpus ?? []).map((g) => {
      const p = (g.prices ?? []).find((x) => x.size === "standard") ?? g.prices?.[0];
      return { id: g.id, nom: texte(g.label ?? g.id, 60), memoire: nombre(g.vram_gb), prixHeure: nombre(p?.usd_per_hour), reserve: nombre(p?.hold_usd), demandee: g.availability?.high_demand === true };
    }).filter((g) => g.id && g.prixHeure !== null)
  })).filter((t) => t.cartes.length);

  const machineDe = (m) => ({
    id: String(m.machine_id ?? m.id ?? ""), nom: texte(m.name ?? m.label ?? "", 60), carte: texte(m.gpu?.label ?? m.gpu?.id ?? m.gpu ?? "", 40),
    type: texte(m.machine_type ?? m.type ?? "", 30), etat: texte(m.state ?? m.status ?? "", 30).toLowerCase(),
    prixHeure: nombre(m.usd_per_hour ?? m.price?.usd_per_hour ?? m.pricing?.usd_per_hour), depuis: m.ready_at ?? m.started_at ?? m.created_at ?? null
  });

  async function machines() {
    const r = deballer(await appeler("gpu_status"));
    const liste = r.machines ?? r.items ?? r.data;
    /* Une réponse qu'on ne comprend pas ne doit jamais passer pour « aucune machine ». */
    if (!Array.isArray(liste)) throw refus(502, "Agora n'arrive pas à lire tes machines. Regarde sur Sume si une machine tourne.");
    return liste.map(machineDe).filter((m) => m.id && !["stopped", "failed"].includes(m.etat));
  }

  async function gpu() {
    const [types, allumees] = await Promise.all([appeler("gpu_machine_types").then(deballer), machines().then((m) => ({ machines: m }), (e) => ({ machines: [], souci: e.message }))]);
    return { types: cartes(types), ...allumees };
  }

  async function louer({ type, carte, heures, pause, prixVu, conditions, confirmation }) {
    if (confirmation !== "oui") throw refus(400, "Confirme d'abord le prix.");
    if (conditions !== true) throw refus(400, "Lis et accepte d'abord les règles de Sume pour les machines.");
    if (!HEURES.includes(Number(heures)) || !PAUSES.includes(Number(pause))) throw refus(400, "Choisis la durée et la pause.");
    if (demarrage) throw refus(409, "Une machine est déjà en train de partir.");
    demarrage = true;
    try {
      const choix = cartes(deballer(await appeler("gpu_machine_types"))).find((t) => t.id === type)?.cartes.find((c) => c.id === carte);
      if (!choix) throw refus(409, "Cette carte n'est plus proposée.");
      if (nombre(prixVu) === null || choix.prixHeure > Number(prixVu)) throw refus(409, `Le prix a changé : ${(Math.ceil(choix.prixHeure * 100 - 1e-6) / 100).toFixed(2).replace(".", ",")} $ l'heure. Confirme de nouveau.`);
      /* Après un départ incertain, la même demande garde sa clé : Sume reconnaît
         le doublon au lieu d'allumer une deuxième machine. */
      const demande = JSON.stringify([type, carte, Number(heures), Number(pause)]);
      if (louerIncertain?.demande !== demande || maintenant() - louerIncertain.quand > DEVIS_MS) louerIncertain = { demande, quand: maintenant(), cle: `agora-${randomBytes(16).toString("hex")}` };
      const r = deballer(await appeler("gpu_start", {
        machine_type: type, gpu: carte, size: "standard", region: "auto", name: "Agora", idle_minutes: Number(pause), max_hours: Number(heures),
        max_usd_per_hour: choix.prixHeure, accept_terms: true, idempotency_key: louerIncertain.cle
      }).catch((erreur) => {
        if (rienParti(erreur)) {
          louerIncertain = null;
          throw erreur;
        }
        throw refus(502, `${erreur.message} Regarde sur Sume si une machine tourne avant de recommencer.`);
      }));
      louerIncertain = null;
      return { machine: machineDe(r.machine ?? r) };
    } finally {
      demarrage = false;
    }
  }

  const idMachine = (id) => {
    if (!/^gpu_[\w-]{1,120}$/.test(String(id ?? ""))) throw refus(400, "Cette machine est inconnue.");
    return id;
  };

  async function arreter({ id, confirmation }) {
    if (confirmation !== "oui") throw refus(400, "Confirme d'abord l'arrêt.");
    await appeler("gpu_stop", { machine_id: idMachine(id) });
    louerIncertain = null;
    return { ok: true };
  }

  async function ouvrir({ id }) {
    const adresse = chezSume(deballer(await appeler("gpu_open", { machine_id: idMachine(id) })).machine_page_url);
    if (!adresse) throw refus(502, "Sume n'a pas donné l'adresse de la machine.");
    return { adresse };
  }

  return { etat, modeles, prix, creer, creations, retirer, gpu, louer, arreter, ouvrir };
}
