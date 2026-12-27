import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { StockageConversations } from "./conversations.mjs";

test("espaces business : cachés de la liste générale, visibles dans leur espace et dans la corbeille", async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), "agora-conv-"));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const stock = new StockageConversations({ dossier });
  const espace = "a".repeat(32);
  const generale = stock.creer({ titre: "Générale" });
  const business = stock.creer({ titre: "Prospect", espace });
  const ids = (liste) => liste.map((c) => c.id);
  assert.deepEqual(ids(stock.lister()), [generale.id]);
  assert.deepEqual(ids(stock.lister({ espace })), [business.id]);
  assert.equal(stock.mettreCorbeille(business.id), true);
  assert.deepEqual(ids(stock.listerCorbeille()), [business.id]);
});
