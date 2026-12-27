/* Ce qu'une IA reçoit : son environnement et ses refus. */
import { join, resolve } from "node:path";
import { masquerSecrets } from "../masquage.mjs";

/* Une IA ne reçoit que le nécessaire pour démarrer. Tout le reste (clés, mots
   de passe, réglages d'autres programmes) ne lui arrive jamais : une liste de ce
   qui est permis n'oublie rien, une liste de ce qui est interdit oublie toujours. */
const VARIABLES_PERMISES = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LANGUAGE", "TERM", "TZ", "TMPDIR", "TEMP", "TMP",
  "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA",
  "SYSTEMDRIVE", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "USERNAME", "HOMEDRIVE", "HOMEPATH", "PROCESSOR_ARCHITECTURE",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
  "CLAUDE_CONFIG_DIR", "CODEX_HOME"
]);

export function environnementSansCles(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([nom]) => VARIABLES_PERMISES.has(nom.toUpperCase()) || nom.startsWith("LC_")));
}

/* La clé posée dans « Mes clés » pour Claude ou Codex, sinon rien. */
export const cleCli = (modele, env) => (modele.cleAgora ? String(env[modele.cleAgora] ?? "").trim() : "");

/* Avec sa clé, une IA ne reçoit que la sienne. */
export function environnementCli(modele, env) {
  const cle = cleCli(modele, env);
  return { ...environnementSansCles(env), ...(cle ? { [modele.variableCommande]: cle } : {}) };
}

/* Environnement d'un fournisseur lancé par `claude` : une seule clé, sous
   ANTHROPIC_AUTH_TOKEN, et son propre dossier de réglages. */
export function environnementFournisseur(env, modele, baseAnthropic, nomModele) {
  const propre = environnementSansCles(env);
  propre.ANTHROPIC_BASE_URL = baseAnthropic;
  propre.ANTHROPIC_AUTH_TOKEN = String(env[modele.variableCle] ?? "");
  propre.ANTHROPIC_MODEL = nomModele;
  propre.ANTHROPIC_DEFAULT_OPUS_MODEL = nomModele;
  propre.ANTHROPIC_DEFAULT_SONNET_MODEL = nomModele;
  propre.ANTHROPIC_DEFAULT_HAIKU_MODEL = nomModele;
  propre.CLAUDE_CODE_SUBAGENT_MODEL = nomModele;
  /* Dix essais par défaut : une clé refusée ou un compte vide ne se disait qu'après plusieurs minutes. */
  propre.CLAUDE_CODE_MAX_RETRIES = "2";
  propre.CLAUDE_CONFIG_DIR = join(resolve(env.AGORA_CONFIG_DIR), modele.configDir);
  return propre;
}

/* Réglages Claude Code : interdit de lire ou de changer ces dossiers. */
export function permissionsRefus(dossiers) {
  const refus = dossiers.flatMap((dossier) => {
    /* Claude lit « C:\Users » comme « /c/Users ». */
    const prefixe = `/${resolve(dossier).replace(/\\/g, "/").replace(/^([a-z]):/i, (_, disque) => `/${disque.toLowerCase()}`)}`;
    return ["Read", "Edit"].flatMap((outil) => [`${outil}(${prefixe})`, `${outil}(${prefixe}/**)`]);
  });
  return JSON.stringify({ permissions: { deny: refus } });
}

/* Toute valeur secrète connue de l'environnement d'Agora. Une IA pourrait
   recopier la clé qu'elle reçoit : on la masque avant de la montrer ou de
   l'enregistrer. */
export function masquerResultat(resultat, env = process.env) {
  if (!resultat || typeof resultat !== "object") return resultat;
  const propre = { ...resultat };
  if (typeof propre.texte === "string") propre.texte = masquerSecrets(propre.texte, env);
  if (typeof propre.erreur === "string") propre.erreur = masquerSecrets(propre.erreur, env);
  if (Array.isArray(propre.sousReponses)) {
    propre.sousReponses = propre.sousReponses.map((sous) => ({
      ...sous,
      ...(typeof sous?.reponse === "string" ? { reponse: masquerSecrets(sous.reponse, env) } : {}),
      ...(typeof sous?.erreur === "string" ? { erreur: masquerSecrets(sous.erreur, env) } : {})
    }));
  }
  return propre;
}
