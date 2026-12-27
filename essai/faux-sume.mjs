/* Faux Sume, pour les tests et l'essai : mêmes formes de réponses, aucun argent. */
import { readFileSync } from "node:fs";

const FICHIERS = "https://media.sume.com/artifacts/";
const IMAGE = readFileSync(new URL("../docs/discussion.png", import.meta.url));
const VIDEO = Buffer.from("AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDE=", "base64");
const api = (data) => ({ object: "mcp_public_api_response", http_status: 200, response: { data } });
const erreur = (code, message) => ({ error: { code, message } });
const lit = (name) => ({ name, annotations: { readOnlyHint: true }, inputSchema: { type: "object" } });
const agit = (name) => ({ name, inputSchema: { type: "object" } });

export function creerFauxSume({ dureeMs = 6000 } = {}) {
  const etat = { solde: 12.4, travaux: new Map(), machines: [], lectureSeule: false, prixL4: 1.1852, muet: false, panne: false };
  const outils = [...["balance", "models_explore", "estimate_image_cost", "estimate_video_cost", "jobs_get", "gpu_machine_types", "gpu_status", "gpu_open"].map(lit),
    ...["generate_image", "generate_video", "media_upload", "media_confirm", "gpu_start", "gpu_stop"].map(agit)];
  const MODELES = {
    image: [
      { id: "google/nano-banana-3", name: "Nano Banana 3", purpose: "Photos et retouches.", parameters: [{ field: "aspect_ratio", values: ["auto", "1:1", "16:9", "9:16", "4:5"] }, { field: "resolution", values: ["1K", "2K", "4K"] }, { field: "input_references", min: 0, max: 14 }] },
      { id: "openai/gpt-image-2.6", name: "GPT Image 2.6 Flare", purpose: "Photos avec du texte.", parameters: [{ field: "aspect_ratio", values: ["1:1", "16:9", "9:16"] }, { field: "quality", values: ["low", "medium", "high"], default: "high" }] },
      { id: "topaz-labs/topaz-upscale", name: "Topaz Image Upscale", purpose: "Agrandit une image.", parameters: [{ field: "resolution", values: ["2K", "4K"] }, { field: "input_references", min: 1, max: 1 }] }
    ],
    video: [
      { id: "seedance-2.6", name: "Seedance 2.6", purpose: "Vidéos de tous les jours, avec du son.", supported_aspect_ratios: ["16:9", "9:16", "1:1"], supported_resolutions: ["480p", "720p", "1080p"], supported_durations: [5, 10, 15], supported_frame_images: ["first_frame", "last_frame"], generate_audio: true },
      { id: "kling-o1", name: "Kling O1", purpose: "Vidéos sans son.", supported_aspect_ratios: ["16:9", "9:16"], supported_resolutions: ["720p", "1080p"], supported_durations: [3, 5, 10], supported_frame_images: ["first_frame"], generate_audio: false },
      { id: "sync-lipsync-3", name: "Sync Lipsync 3", purpose: "Doublage.", supported_aspect_ratios: [], supported_resolutions: [], supported_durations: [2, 3], supported_frame_images: [], supported_input_references: ["video_url", "audio_url"], generate_audio: true }
    ]
  };
  const tous = [...MODELES.image, ...MODELES.video];
  const prixDe = (p) => (MODELES.image.some((m) => m.id === p.model) ? 0.05 : 0.2 * (p.duration ?? 5));
  const carte = (id, label, vram_gb, usd_per_hour) => ({ id, label, vram_gb, prices: [{ size: "standard", usd_per_hour, hold_usd: usd_per_hour / 4 }], availability: { high_demand: false } });

  function creer(type, a) {
    if (etat.lectureSeule) return erreur("insufficient_scope", "insufficient_scope");
    if (etat.panne) return erreur("internal", "upstream timeout");
    const prix = prixDe(a.payload);
    if (prix > etat.solde) return erreur("insufficient_balance", "Not enough balance");
    const connu = [...etat.travaux.values()].find((t) => t.cle === a.idempotency_key);
    const id = connu?.id ?? `job_${etat.travaux.size + 1}`;
    if (!connu) {
      etat.solde -= prix;
      etat.travaux.set(id, { id, type, prix, cle: a.idempotency_key, debut: Date.now(), rate: /échoue/i.test(a.payload.prompt), demande: a });
    }
    return type === "video" ? { response: { id, status: "pending" } } : api({ request_id: id, job: { id, status: "queued" } });
  }

  function repondre(nom, a) {
    if (nom === "balance") return api({ balance: { available_usd: etat.solde.toFixed(2) } });
    if (nom === "models_explore") {
      if (a.action === "get") {
        const m = tous.find((x) => x.id === a.model_id);
        return m ? { model: { id: m.id, name: m.name }, ...(m.parameters ? { parameters: m.parameters } : { details: m }) } : erreur("not_found", "Unknown model");
      }
      return { models: MODELES[a.type].map(({ id, name, purpose }) => ({ id, name, purpose })) };
    }
    if (nom.startsWith("estimate_")) return { object: "mcp_cost_estimate", charged_usd: prixDe(a.payload).toFixed(2), would_accept: prixDe(a.payload) <= etat.solde };
    if (nom === "generate_image") return creer("image", a);
    if (nom === "generate_video") return creer("video", a);
    if (nom === "media_upload") return api({ asset: { id: "asset_1", url: null }, upload: { url: "https://depot.example/asset_1", headers: { "content-type": a.payload.content_type, "content-length": String(a.payload.size_bytes) } } });
    if (nom === "media_confirm") return api({ asset: { id: a.asset_id, url: "https://media.sume.com/assets/asset_1/source.png" } });
    if (nom === "jobs_get") {
      const t = etat.travaux.get(a.job_id);
      if (!t) return erreur("not_found", "Unknown job");
      if (Date.now() - t.debut < dureeMs) return api({ job: { id: t.id, status: "processing" } });
      if (t.rate) return api({ job: { id: t.id, status: "failed", error: { message: "Le modèle a refusé cette demande." } } });
      return api({ job: { id: t.id, status: "completed", usage_summary: { captured_usd: t.prix.toFixed(2) }, result: { artifacts: [{ type: t.type, url: `${FICHIERS}${t.id}/${t.type}`, content_type: t.type === "video" ? "video/mp4" : "image/png" }] } } });
    }
    if (nom === "gpu_machine_types") return { object: "gpu_machine_catalog", types: [
      { id: "blender", label: "Blender desktop", gpus: [carte("L4", "NVIDIA L4", 24, etat.prixL4), carte("L40S", "NVIDIA L40S", 48, 2.4352)] },
      { id: "compute", label: "GPU compute", gpus: [carte("L4", "NVIDIA L4", 24, etat.prixL4), carte("H100", "NVIDIA H100", 80, 4.74)] }] };
    if (nom === "gpu_status") return etat.muet ? { surprise: true } : { object: "list", data: etat.machines };
    if (nom === "gpu_start") {
      if (etat.panne) return erreur("internal", "upstream timeout");
      if (etat.lectureSeule) return erreur("insufficient_scope", "insufficient_scope");
      const machine = { machine_id: `gpu_${etat.machines.length + 1}`, name: a.name, gpu: a.gpu, machine_type: a.machine_type, state: "ready", usd_per_hour: a.max_usd_per_hour, started_at: new Date().toISOString() };
      etat.machines.push(machine);
      return { machine };
    }
    if (nom === "gpu_stop") {
      etat.machines.find((m) => m.machine_id === a.machine_id).state = "stopped";
      return { ok: true };
    }
    if (nom === "gpu_open") return { machine_page_url: `https://www.sume.com/gpu/${a.machine_id}` };
    return erreur("unknown_tool", nom);
  }

  /* Les fichiers que Sume rend, et l'adresse où on dépose une image. */
  async function reseau(adresse, options = {}) {
    const u = String(adresse);
    if (options.method === "PUT") return new Response(null, { status: 200 });
    if (u.startsWith(FICHIERS)) return new Response(u.endsWith("video") ? VIDEO : IMAGE, { headers: { "content-type": u.endsWith("video") ? "video/mp4" : "image/png" } });
    return null;
  }
  return { etat, outils, repondre, reseau };
}
