/* Le lien à montrer sous une IA qui n'a plus de crédit, dont la limite est
   atteinte ou dont la clé est refusée. Les adresses sont écrites ici : jamais
   prises dans une réponse d'IA ni dans une erreur. */
(() => {
  "use strict";
  const PAGES = {
    deepseek: ["DeepSeek", "https://platform.deepseek.com/top_up"],
    "deepseek-v4-pro": ["DeepSeek", "https://platform.deepseek.com/top_up"],
    qwen: ["Qwen", "https://billing-cost.console.alibabacloud.com/"],
    openrouter: ["OpenRouter", "https://openrouter.ai/settings/credits", "https://openrouter.ai/settings/keys"],
    gemini: ["Gemini", "https://aistudio.google.com/billing", "https://aistudio.google.com/usage"],
    claude: ["Claude", "https://claude.ai/settings/usage"],
    codex: ["Codex", "https://chatgpt.com/#settings/Usage"],
    /* Les mêmes, avec la clé de la personne. */
    anthropic: ["Claude", "https://platform.claude.com/settings/billing", "https://platform.claude.com/settings/limits"],
    openai: ["OpenAI", "https://platform.openai.com/settings/organization/billing/overview", "https://platform.openai.com/settings/organization/limits"]
  };

  /* aide : { type: "credit" | "limite" | "cle", ia }. Rend un lien, ou rien. */
  window.AgoraPaiement = function lienPaiement(aide) {
    if (!aide || !Object.hasOwn(PAGES, aide.ia)) return null;
    const [nom, payer, usage] = PAGES[aide.ia];
    const a = document.createElement("a");
    a.className = "btn btn-quiet lien-paiement";
    if (aide.type === "cle") {
      a.href = "#/cles";
      a.textContent = `${["claude", "codex"].includes(aide.ia) ? "Mettre" : "Changer"} la clé ${aide.ia === "codex" ? "OpenAI" : nom}`;
      return a;
    }
    if (aide.type !== "credit" && aide.type !== "limite") return null;
    a.href = aide.type === "limite" ? usage ?? payer : payer;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = aide.type === "limite" ? `Voir ma limite ${nom}` : `Ajouter du crédit ${nom}`;
    return a;
  };
})();
