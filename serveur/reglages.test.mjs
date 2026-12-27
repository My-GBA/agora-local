/* La page Réglages : l'IA par défaut, les appareils connectés, jamais de secret. */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { hashEssai, MOT_DE_PASSE, ouvrirAgora } from "../essai/agora-essai.mjs";
import { decrireNavigateur } from "./reglages.mjs";

const page = createRequire(import.meta.url)("../maquette/pages/reglages.js");

const UA_CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const UA_FIREFOX_ANDROID =
  "Mozilla/5.0 (Android 13; Mobile; rv:120.0) Gecko/120.0 Firefox/120.0";
const UA_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const UA_SAMSUNG =
  "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36";
const UA_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0";

function memoireStockage() {
  const donnees = new Map();
  return {
    getItem: (cle) => (donnees.has(cle) ? donnees.get(cle) : null),
    setItem: (cle, valeur) => donnees.set(cle, String(valeur)),
    removeItem: (cle) => donnees.delete(cle)
  };
}

test("le navigateur approximatif est déduit sans garder l'User-Agent", () => {
  assert.equal(decrireNavigateur(UA_CHROME), "Chrome sur Linux");
  assert.equal(decrireNavigateur(UA_FIREFOX_ANDROID), "Firefox sur Android");
  assert.equal(decrireNavigateur(UA_IPHONE), "Safari sur iOS");
  assert.equal(decrireNavigateur(UA_SAMSUNG), "Samsung Internet sur Android");
  assert.equal(decrireNavigateur(UA_EDGE), "Edge sur Windows");
  assert.equal(decrireNavigateur(undefined), null);
  assert.equal(decrireNavigateur(""), null);
  assert.equal(decrireNavigateur("curl/8.5.0"), "Navigateur inconnu");
});

test("l'IA par défaut est retenue dans le navigateur", () => {
  const stockage = memoireStockage();
  assert.equal(page.lireIAStockee(stockage), "claude");
  assert.equal(page.ecrireIAStockee(stockage, "qwen"), true);
  assert.deepEqual(JSON.parse(stockage.getItem(page.CLE_IA)), ["qwen"]);
  assert.equal(page.lireIAStockee(stockage), "qwen");
  assert.equal(page.ecrireIAStockee(stockage, "inconnue"), false);
  assert.equal(page.lireIAStockee(stockage), "qwen");
  stockage.setItem(page.CLE_IA, "pas du JSON");
  assert.equal(page.lireIAStockee(stockage), "claude");
  stockage.setItem(page.CLE_IA, JSON.stringify(["inconnue", "codex"]));
  assert.equal(page.lireIAStockee(stockage), "codex");
});

test("les valeurs inconnues s'affichent « - »", () => {
  assert.equal(page.formaterDate(null), "-");
  assert.equal(page.formaterDate("pas une date"), "-");
  assert.match(page.formaterDate("2026-11-13T12:00:00.000Z"), /2026/);
  assert.equal(page.nomIA("qwen"), "Qwen");
  assert.equal(page.nomIA("inconnue"), "-");
});

test("les appareils sont listés sans secret, et déconnecter les autres garde le mien", async (t) => {
  const agora = await ouvrirAgora(t, { env: { DEEPSEEK_API_KEY: "cle-a-ne-jamais-afficher" }, version: "1.2.3" });
  const entrer = async (ua) => {
    const r = await agora.appeler("POST", "/api/connexion", { motDePasse: MOT_DE_PASSE }, { "user-agent": ua });
    return { cookie: r.entetes.getSetCookie()[0].split(";")[0], "x-agora-jeton": r.corps.jeton };
  };
  const a = await entrer(UA_CHROME);
  const b = await entrer(UA_FIREFOX_ANDROID);
  const { corps, texte } = await agora.appeler("GET", "/api/reglages", undefined, a);
  assert.equal(corps.agora.version, "1.2.3");
  assert.deepEqual(corps.securite.appareils.map((x) => [x.navigateur, x.actuel]), [["Chrome sur Linux", true], ["Firefox sur Android", false]]);
  for (const secret of [hashEssai(), a["x-agora-jeton"], a.cookie.split("=")[1], "cle-a-ne-jamais-afficher", UA_CHROME]) assert.ok(!texte.includes(secret));
  assert.equal((await agora.appeler("POST", "/api/reglages/deconnecter-autres", {}, a)).corps.deconnectes, 1);
  assert.equal((await agora.appeler("GET", "/api/reglages", undefined, a)).code, 200);
  assert.equal((await agora.appeler("GET", "/api/reglages", undefined, b)).code, 401);
  assert.equal((await agora.appeler("GET", "/api/reglages/deconnecter-autres", undefined, a)).code, 405);
});
