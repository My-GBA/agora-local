# Participer

Merci de ton aide. Pour un gros changement, ouvre d'abord un ticket.

## Travailler sur Agora

```sh
npm run demo   # fausses IA, aucun appel payant, mot de passe « essai »
npm test       # tous les tests, sans réseau
```

Dans PowerShell, sur Windows, écris `npm.cmd` à la place de `npm`.

Il faut Node.js 22 ou plus récent. Il n'y a rien à installer : Agora n'a aucune dépendance, et doit le rester.

## Où se trouve quoi

| Dossier | Rôle |
| --- | --- |
| `lancer.mjs` | premier mot de passe, port libre, ouverture de la page |
| `serveur/serveur.mjs` | contrôles communs à toutes les demandes |
| `serveur/routes.mjs` | la liste des adresses de l'API |
| `serveur/demande.mjs` | une question, du départ à la réponse |
| `serveur/systeme.mjs` | ce qui change entre Mac, Windows et Linux |
| `serveur/ia/` | modèles, consignes, lancement des IA, équipe et relais |
| `serveur/coffre.mjs` | clés et connexions chiffrées |
| `maquette/` | la page, sans outil de construction |
| `essai/` | démonstration, faux services, test dans Chrome |

## Réglages avancés

Des variables d'environnement, à donner au lancement : `AGORA_DELAI_SECONDES=600 node lancer.mjs`.

| Variable | Rôle |
| --- | --- |
| `AGORA_GEMINI_MODEL`, `AGORA_DEEPSEEK_MODEL`, `AGORA_QWEN_MODEL` | un autre modèle |
| `AGORA_PRIX` | tes prix, en JSON : `{"modele":{"entree":1,"sortie":2}}`, en dollars par million de jetons |
| `AGORA_DELAI_SECONDES` | attente maximum (300). Pour une réponse suivie en direct, seul le silence compte (sauf Gemini) |
| `AGORA_HISTORIQUE_MAX` | caractères de la discussion renvoyés à l'IA (60000) |
| `AGORA_MEDIA_MAX_MO` | taille d'un fichier fabriqué (200) |
| `AGORA_STUDIO_*` | carte, image et disque de RunPod : voir `serveur/studio-gpu.mjs` |

## Règles

- Un défaut corrigé vient avec un test qui échoue sans la correction.
- Un texte venu d'une IA ou d'un service se pose avec `textContent`, jamais avec `innerHTML`.
- Un fichier privé s'écrit avec `serveur/disque.mjs`.
- Aucune clé, aucun nom, aucune vraie discussion dans le code ou les tests.
- Les textes visibles sont en français simple.
