/* Installe l'outil officiel de Google (google-colab-cli) dans le dossier
   d'Agora, sans rien changer ailleurs sur l'ordinateur. On prend d'abord uv,
   l'installeur : version fixe, contenu vérifié. uv apporte le bon Python et
   l'outil. Ce qui est déjà téléchargé est gardé pour un second essai. */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const VERSION_OUTIL = "0.8.1";
const VERSION_UV = "0.14.0";
/* Aucun paquet plus récent que cette date : tout le monde reçoit la même chose. */
const DATE_PAQUETS = "2026-12-27T00:00:00Z";
const EMPREINTES = {
  "darwin-arm64": ["aarch64-apple-darwin", "9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1"],
  "darwin-x64": ["x86_64-apple-darwin", "07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45"],
  "linux-arm64": ["aarch64-unknown-linux-gnu", "8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef"],
  "linux-x64": ["x86_64-unknown-linux-gnu", "5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9"]
};
const TOTAL_KO = 470_000;
const DELAI_MS = 60 * 60_000;
const ECHEC = "L'installation n'a pas réussi. Réessaie : ce qui est déjà téléchargé est gardé. Si ça ne marche toujours pas, utilise les lignes à coller.";

export function creerInstallation({ dossier, environnement, demarrerProcessus = spawn, chercher = fetch, plateforme = `${process.platform}-${process.arch}`, empreintes = EMPREINTES }) {
  let etat = null;
  let souci = "";
  let mesure = null;
  let ferme = false;
  const ouverts = new Set();
  const coupure = new AbortController();

  function lancer(programme, args, ajouts = {}, delai = DELAI_MS) {
    return new Promise((resoudre) => {
      /* Un groupe à part : à la fermeture d'Agora, tout ce qu'il a lancé part avec. */
      const p = demarrerProcessus(programme, args, { cwd: dossier, env: { ...environnement(), ...ajouts }, stdio: ["ignore", "pipe", "ignore"], detached: true });
      const tuer = () => { try { process.kill(-p.pid, "SIGKILL"); } catch { p.kill("SIGKILL"); } };
      ouverts.add(tuer);
      let sortie = "";
      p.stdout.setEncoding("utf8").on("data", (t) => { if (sortie.length < 10_000) sortie += t; });
      const minuteur = setTimeout(tuer, delai);
      const finir = (code) => { clearTimeout(minuteur); ouverts.delete(tuer); resoudre({ code, sortie }); };
      p.on("error", () => finir(1));
      p.on("close", finir);
    });
  }

  async function prendreUv() {
    const base = join(dossier, "installeur");
    const [nom, empreinte] = empreintes[plateforme] ?? [];
    if (!nom) throw new Error("Cet ordinateur n'est pas prévu par l'installation. Utilise les lignes à coller.");
    const uv = join(base, `uv-${nom}`, "uv");
    rmSync(base, { recursive: true, force: true });
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const reponse = await chercher(`https://github.com/astral-sh/uv/releases/download/${VERSION_UV}/uv-${nom}.tar.gz`,
      { signal: AbortSignal.any([coupure.signal, AbortSignal.timeout(15 * 60_000)]) }).catch(() => null);
    const octets = reponse?.ok ? Buffer.from(await reponse.arrayBuffer().catch(() => new ArrayBuffer(0))) : null;
    if (!octets?.length) throw new Error("Le téléchargement n'a pas marché. Vérifie ta connexion internet, puis réessaie.");
    if (createHash("sha256").update(octets).digest("hex") !== empreinte) throw new Error("Le fichier reçu n'est pas le bon. Rien n'a été installé. Réessaie plus tard.");
    const archive = join(base, "uv.tar.gz");
    writeFileSync(archive, octets, { mode: 0o600 });
    const r = await lancer("/usr/bin/tar", ["-xzf", archive, "-C", base]);
    if (r.code !== 0 || !existsSync(uv)) throw new Error(ECHEC);
    return uv;
  }

  async function installer() {
    mkdirSync(dossier, { recursive: true, mode: 0o700 });
    const uv = await prendreUv();
    if (ferme) return;
    const r = await lancer(uv, ["tool", "install", "--force", "--no-config", "--managed-python", "--python", "3.12", "--exclude-newer", DATE_PAQUETS,
      `google-colab-cli==${VERSION_OUTIL}`, "--with", "keyrings.alt"], {
      UV_CACHE_DIR: join(dossier, "cache"), UV_TOOL_BIN_DIR: join(dossier, "bin"), UV_TOOL_DIR: join(dossier, "outil"),
      UV_PYTHON_INSTALL_DIR: join(dossier, "python"), UV_PYTHON_INSTALL_BIN: "0", UV_HTTP_TIMEOUT: "120"
    });
    if (r.code !== 0 || !existsSync(join(dossier, "bin", "colab"))) throw new Error(ECHEC);
    for (const reste of ["cache", "installeur"]) rmSync(join(dossier, reste), { recursive: true, force: true });
  }

  /* Avancement réel : la place prise par ce qui est déjà arrivé. */
  async function mesurer() {
    if (!etat || mesure) return;
    mesure = lancer("/usr/bin/du", ["-sk", join(dossier, "cache"), join(dossier, "python")], {}, 10_000);
    const { sortie } = await mesure;
    mesure = null;
    const ko = sortie.split("\n").reduce((total, ligne) => total + (parseInt(ligne, 10) || 0), 0);
    if (etat) etat.pourcent = Math.max(etat.pourcent, Math.min(95, Math.round((ko / TOTAL_KO) * 95)));
  }

  return {
    /* Rend la main tout de suite : l'écran suit l'avancement avec lire(). */
    demarrer() {
      if (etat || ferme) return;
      souci = "";
      etat = { pourcent: 0 };
      installer().catch((erreur) => { souci = erreur?.message || ECHEC; }).finally(() => { etat = null; });
    },
    lire() {
      mesurer();
      return { installation: etat && { ...etat }, souciInstallation: souci };
    },
    fermer() {
      ferme = true;
      coupure.abort();
      for (const tuer of ouverts) tuer();
    }
  };
}
