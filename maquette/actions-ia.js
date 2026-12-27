(() => {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";

  function element(tag, classe, texte) {
    const node = document.createElement(tag);
    if (classe) node.className = classe;
    if (texte !== undefined) node.textContent = texte;
    return node;
  }

  function ajouterStyle() {
    if (document.getElementById("agora-actions-style")) return;
    const style = document.createElement("style");
    style.id = "agora-actions-style";
    style.textContent = `
.actions-ia {
  margin: 10px 0 0;
  border: 1px solid var(--rule);
  border-radius: 14px;
  background: var(--creux);
  max-width: 100%;
}
.actions-ia > summary {
  padding: 10px 14px;
  cursor: pointer;
  color: var(--accent);
  font-size: 14px;
  font-weight: 500;
  min-height: 44px;
  display: flex;
  align-items: center;
  box-sizing: border-box;
}
.actions-liste {
  list-style: none;
  margin: 0;
  padding: 4px 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.action {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  gap: 10px;
  color: var(--text);
  font-size: 14px;
}
.action > svg {
  color: var(--accent);
  margin-top: 2px;
}
.action-corps { min-width: 0; }
.action small {
  color: var(--faint);
  margin-left: 8px;
}
.action .echec { color: var(--negative); }
.action details { margin-top: 4px; }
.action details summary {
  width: fit-content;
  min-height: 44px;
  display: flex;
  align-items: center;
  cursor: pointer;
  color: var(--faint);
  font-size: 13px;
}
.action pre {
  margin: 6px 0 0;
  padding: 10px;
  background: #00000066;
  border-radius: 8px;
  overflow-x: auto;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12.5px;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 260px;
  overflow-y: auto;
  max-width: 100%;
  box-sizing: border-box;
  color: var(--text);
}
.actions-ia summary:focus-visible,
.actions-ia pre:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
`;
    (document.head || document.documentElement).appendChild(style);
  }

  function formatDuree(ms) {
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return "";
    if (ms < 60000) {
      const secondes = Math.round(ms / 100) / 10;
      if (secondes < 60) {
        return `${secondes.toFixed(1).replace(".", ",")} s`;
      }
    }
    const total = Math.round(ms / 1000);
    const minutes = Math.floor(total / 60);
    const secondes = String(total % 60).padStart(2, "0");
    return `${minutes} min ${secondes} s`;
  }

  function icone(nom) {
    let formes;
    if (nom === "utiliser_service") {
      formes = [["path", { d: "M8 12l4-4M7 9.5L5 11.5a2.500 2.500 0 0 0 3.500 3.500M13 10.500l2-2" }]];
    } else {
      formes = [["circle", { cx: "12", cy: "12", r: "8" }]];
    }

    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("width", "18");
    svg.setAttribute("height", "18");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");

    formes.forEach(([tag, attributs]) => {
      const forme = document.createElementNS(NS, tag);
      Object.entries(attributs).forEach(([cle, valeur]) => {
        forme.setAttribute(cle, valeur);
      });
      svg.appendChild(forme);
    });
    return svg;
  }

  function bloc(actions) {
    if (!Array.isArray(actions) || actions.length === 0) return null;
    ajouterStyle();

    const details = element("details", "actions-ia");
    const soucis = actions.filter((action) => action && action.ok === false).length;
    let resume = `Ce que l'IA a fait (${actions.length})`;
    if (soucis > 0) {
      resume += ` · ${soucis} souci${soucis > 1 ? "s" : ""}`;
    }
    details.appendChild(element("summary", "", resume));

    const liste = element("ol", "actions-liste");
    actions.forEach((action) => {
      const data = action && typeof action === "object" ? action : {};
      const nom = typeof data.nom === "string" ? data.nom : "";
      const titre = typeof data.titre === "string" && data.titre
        ? data.titre
        : "Action";
      const detail = typeof data.detail === "string" ? data.detail : "";
      const echec = data.ok === false;
      const duree = formatDuree(data.dureeMs);

      const item = element("li", "action");
      const corps = element("div", "action-corps");
      item.appendChild(icone(nom));
      corps.appendChild(element("strong", "", titre));

      if (duree || echec) {
        const small = element("small");
        if (duree) small.appendChild(document.createTextNode(duree));
        if (echec) {
          if (duree) small.appendChild(document.createTextNode(" · "));
          small.appendChild(element("span", "echec", "Échec"));
        }
        corps.appendChild(small);
      }

      if (detail.trim() !== "") {
        const sousDetails = element("details");
        const pre = element("pre");
        pre.textContent = detail;
        pre.tabIndex = 0;
        sousDetails.appendChild(element("summary", "", "Voir le détail"));
        sousDetails.appendChild(pre);
        corps.appendChild(sousDetails);
      }

      item.appendChild(corps);
      liste.appendChild(item);
    });

    details.appendChild(liste);
    return details;
  }

  window.AgoraActions = { bloc };
})();
