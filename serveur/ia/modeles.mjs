/* Les IA qu'Agora sait appeler, et comment chacune se lance. */
import { analyserClaude, analyserCodex } from "./analyse.mjs";

/* Arguments communs à la commande `claude`. Les fournisseurs passent par elle,
   comme Claude : mêmes outils, mêmes droits. La demande part par l'entrée standard. */
/* Codex n'a aucune commande : une commande pourrait lire la clé d'un programme
   qui tourne. Ces droits restent en plus, si une version de Codex en gardait une :
   son dossier temporaire et le minimum du système, jamais le dossier des clés. */
export function droitsCodex(interdits = []) {
  const refus = interdits.map((chemin) => `,${JSON.stringify(chemin)}="deny"`).join("");
  return `permissions.agora.filesystem={":minimal"="read",":workspace_roots"={"."="read"}${refus}}`;
}

const ARGUMENTS_CLAUDE_LIMITE = [
  "-p",
  "--restricted",
  "--tools",
  "",
  "--no-session-persistence",
  "--output-format",
  "json",
  "--strict-mcp-config",
  "--setting-sources",
  ""
];

/* Un fournisseur par modèle. La clé et le nom du modèle restent dans des variables
   d'environnement : rien de secret dans le code ni dans Git.
   Chaque fournisseur est lancé par la commande `claude`, branchée sur son adresse
   Anthropic et sa clé. Le repli par API simple reste disponible si `claude`
   ne démarre pas. */
export const MODELES = {
  deepseek: {
    nom: "DeepSeek Flash",
    fournisseur: true,
    commande: "claude",
    base: "https://api.deepseek.com",
    baseAnthropic: "https://api.deepseek.com/anthropic",
    variableCle: "DEEPSEEK_API_KEY",
    variableModele: "AGORA_DEEPSEEK_MODEL",
    modeleParDefaut: "deepseek-flash",
    configDir: "claude-deepseek",
    arguments: ARGUMENTS_CLAUDE_LIMITE
  },
  "deepseek-v4-pro": {
    nom: "DeepSeek V4 Pro",
    fournisseur: true,
    commande: "claude",
    base: "https://api.deepseek.com",
    baseAnthropic: "https://api.deepseek.com/anthropic",
    variableCle: "DEEPSEEK_API_KEY",
    variableModele: "AGORA_DEEPSEEK_V4_MODEL",
    modeleParDefaut: "deepseek-v4-pro",
    configDir: "claude-deepseek-v4-pro",
    arguments: ARGUMENTS_CLAUDE_LIMITE
  },
  /* Qwen : l'adresse Anthropic se déduit de l'espace Alibaba Cloud donné dans
     AGORA_QWEN_BASE. La clé est obligatoire, le modèle a un défaut. */
  qwen: {
    nom: "Qwen",
    fournisseur: true,
    commande: "claude",
    base: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    variableBase: "AGORA_QWEN_BASE",
    variableCle: "QWEN_API_KEY",
    variableModele: "AGORA_QWEN_MODEL",
    modeleParDefaut: "qwen3.7-plus",
    configDir: "claude-qwen",
    arguments: ARGUMENTS_CLAUDE_LIMITE,
    messageSansCle: "Qwen n'est pas encore configuré (clé Alibaba Cloud manquante).",
    messageBaseManquante:
      "Il manque l'adresse de ton espace Alibaba Cloud. Remets ta clé Qwen dans « Mes clés »."
  },
  /* OpenRouter : une seule clé pour beaucoup de modèles. L'adresse Anthropic
     est https://openrouter.ai/api/v1/messages ; Claude Code ajoute lui-même
     « /v1/messages », d'où la base sans « /v1 ». Le modèle se choisit avec
     AGORA_OPENROUTER_MODEL (par défaut le routeur gratuit d'OpenRouter). */
  openrouter: {
    nom: "OpenRouter",
    fournisseur: true,
    commande: "claude",
    base: "https://openrouter.ai/api/v1",
    baseAnthropic: "https://openrouter.ai/api",
    variableCle: "OPENROUTER_API_KEY",
    variableModele: "AGORA_OPENROUTER_MODEL",
    modeleParDefaut: "openrouter/free",
    configDir: "claude-openrouter",
    arguments: ARGUMENTS_CLAUDE_LIMITE,
    messageSansCle: "OpenRouter n'est pas encore configuré (clé OpenRouter manquante)."
  }
};

export const ANALYSE_CLAUDE = {
  analyser: analyserClaude,
  connexion:
    /failed to authenticate|not logged in|not authenticated|please log in|login required|authentication_error|invalid api key|invalid_api_key|incorrect api key|API Error:? *\(?401\b|"?(?:status|code)"?\s*[:=]\s*"?401\b|\b401 unauthorized|unauthorized/i
};

for (const modele of Object.values(MODELES)) Object.assign(modele, ANALYSE_CLAUDE);

/* Modèles qui passent par les outils en ligne de commande du Mac, pas par une clé API.
   Les arguments sont fixes et la demande part seulement par l'entrée standard. */
export const MODELES_CLI = {
  claude: {
    nom: "Claude",
    commande: "claude",
    cleAgora: "AGORA_CLAUDE_API_KEY",
    variableCommande: "ANTHROPIC_API_KEY",
    arguments: ARGUMENTS_CLAUDE_LIMITE,
    analyser: analyserClaude,
    connexion: /failed to authenticate|not logged in|not authenticated|please log in|login required/i,
    nonConnecte: "Claude n'est pas connecté sur cet ordinateur. Mets ta clé dans « Mes clés », ou lance `claude auth login` dans le Terminal.",
    absent: "Claude n'est pas installé sur cet ordinateur. Le fichier README explique comment faire."
  },
  codex: {
    nom: "Codex",
    commande: "codex",
    cleAgora: "AGORA_OPENAI_API_KEY",
    variableCommande: "CODEX_API_KEY",
    arguments: [
      "exec",
      "--strict-config",
      "-c",
      'default_permissions="agora"',
      "-c",
      droitsCodex(),
      "-c",
      "permissions.agora.network={enabled=false}",
      "-c",
      'shell_environment_policy.inherit="core"',
      "--skip-git-repo-check",
      "--ephemeral",
      "--json",
      "--ignore-user-config",
      ...["shell_tool", "unified_exec", "code_mode_host", "view_image", "browser_use", "computer_use", "multi_agent", "hooks", "apps"]
        .flatMap((nom) => ["--disable", nom]),
      "--disable",
      "plugins",
      "-c",
      "web_search=disabled",
      "-"
    ],
    analyser: analyserCodex,
    connexion: /failed to authenticate|not logged in|not authenticated|please log in|login required/i,
    nonConnecte: "Codex n'est pas connecté sur cet ordinateur. Mets ta clé OpenAI dans « Mes clés », ou lance `codex login` dans le Terminal.",
    absent: "Codex n'est pas installé sur cet ordinateur. Le fichier README explique comment faire."
  }
};

/* Google Gemini : API directe de Google. */
export const MODELES_DIRECTS = {
  gemini: { nom: "Gemini" }
};

export function nomAfficheModele(id) {
  return MODELES_CLI[id]?.nom ?? MODELES[id]?.nom ?? MODELES_DIRECTS[id]?.nom ?? id;
}

export function modeleDemandeConnu(id) {
  return Object.prototype.hasOwnProperty.call(MODELES_CLI, id)
    || Object.prototype.hasOwnProperty.call(MODELES, id)
    || Object.prototype.hasOwnProperty.call(MODELES_DIRECTS, id);
}

export function nomModeleDemande(modele, env) {
  return String(env[modele.variableModele] ?? "").trim() || modele.modeleParDefaut || "";
}

/* Adresse Anthropic d'un fournisseur. Pour Qwen, l'espace alibaba est déduit
   de AGORA_QWEN_BASE : https://<espace>.ap-southeast-1.maas.aliyuncs.com/apps/anthropic. */
export function baseAnthropicModele(modele, env) {
  if (modele.baseAnthropic) return modele.baseAnthropic;
  const brut = String(env[modele.variableBase] ?? "").trim();
  if (!brut) return null;
  try {
    const url = new URL(brut);
    /* L'adresse Anthropic de Qwen n'existe que pour un espace Alibaba Cloud
       (…maas.aliyuncs.com). Une autre base donne une erreur de configuration. */
    if (!url.host.endsWith(".maas.aliyuncs.com")) return null;
    return `${url.protocol}//${url.host}/apps/anthropic`;
  } catch {
    return null;
  }
}

/* Le prix relevé d'un modèle OpenRouter : zéro s'il est gratuit ou inconnu. */
export function prixOpenRouter(env, modele) {
  try {
    const prix = JSON.parse(env.AGORA_OPENROUTER_PRIX || "{}")[modele];
    return Math.max(Number(prix?.entree) || 0, Number(prix?.sortie) || 0);
  } catch {
    return 0;
  }
}
