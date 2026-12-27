# Agora

Plusieurs IA dans une seule page : Claude, Codex, Gemini, DeepSeek, Qwen et OpenRouter. Tu poses ta question, tu choisis qui répond, tu reçois une seule réponse.

Agora tourne sur ton ordinateur, avec tes propres clés. Il n'y a ni compte à créer, ni serveur au milieu.

![La page d'Agora : une discussion avec Claude](docs/discussion.png)

> Projet indépendant. Agora n'est pas un produit d'Anthropic, OpenAI, Google, DeepSeek, Alibaba ou OpenRouter, et n'est pas soutenu par eux. Leurs noms servent seulement à dire quelles IA marchent ici.

## Installer

Agora marche sur **Mac**, **Windows** (10 ou 11) et **Linux**.

1. Installe Node.js, version 22 ou plus récente : <https://nodejs.org>
2. Télécharge Agora : bouton vert **Code**, puis **Download ZIP**. Ouvre le fichier et range le dossier où tu veux. Sur Windows : clic droit sur le fichier, puis **Extraire tout**.
3. Ouvre Agora :

   | Ton ordinateur | Double-clique sur | S'il refuse la première fois |
   | --- | --- | --- |
   | Mac | **Ouvrir Agora.command** | Réglages Système, Confidentialité et sécurité, **Ouvrir quand même** |
   | Windows | **Ouvrir Agora.cmd** | **Informations complémentaires**, puis **Exécuter quand même** |
   | Linux | **Ouvrir Agora.sh** | clic droit, **Exécuter comme un programme** |

   Partout, cette commande marche aussi, dans le dossier d'Agora : `node lancer.mjs`
4. Choisis ton mot de passe. La page s'ouvre toute seule.
5. Dans **Mes clés**, ajoute au moins une clé. Agora la vérifie tout de suite.

Laisse la fenêtre qui s'est ouverte tant que tu te sers d'Agora. Pour arrêter Agora, ferme-la.

Pour regarder sans clé ni dépense : `node essai/demo.mjs`, puis <http://127.0.0.1:8790> avec le mot de passe `essai`. Les IA y sont fausses.

## Quelle clé choisir ?

| IA | Où prendre la clé | Prix |
| --- | --- | --- |
| Gemini | <https://aistudio.google.com/apikey> | a une offre gratuite |
| OpenRouter | <https://openrouter.ai/settings/keys> | a des modèles gratuits |
| DeepSeek | <https://platform.deepseek.com/api_keys> | payé à l'usage |
| Qwen | Alibaba Cloud Model Studio | payé à l'usage |
| Claude | <https://platform.claude.com/settings/keys> | payé à l'usage |
| Codex (OpenAI) | <https://platform.openai.com/api-keys> | payé à l'usage |

Chaque fournisseur te facture directement. Fixe une limite de dépense sur ton compte chez lui. Avec une offre gratuite, n'envoie rien de privé.

**Claude et Codex** ont aussi besoin de leur programme. Suis la page officielle : [installer Claude Code](https://code.claude.com/docs/en/setup), [installer Codex](https://developers.openai.com/codex/cli). Tu peux mettre une clé dans « Mes clés », ou te connecter avec ton abonnement : `claude auth login` et `codex login`. Sur Windows, tape ces commandes dans l'**Invite de commandes** : PowerShell les refuse parfois.

## Ce qu'il faut savoir

- **Tes clés restent chez toi.** Elles sont chiffrées avec ton mot de passe, dans le dossier `.agora` de ton dossier personnel (caché sur Mac et Linux). Une clé part seulement chez le service qui l'a créée : c'est obligatoire pour que l'IA réponde.
- **Personne n'entre depuis Internet.** Agora n'est ouverte que sur ton ordinateur.
- **Ce que tu écris part chez l'IA choisie.** Si elle ne répond pas (panne, plus de crédit), une autre peut prendre le relais. Agora te le dit.
- **Les IA discutent, elles ne modifient pas ton ordinateur.** Elles reçoivent seulement les fichiers que tu joins. Pour un PDF, choisis Claude.
- **Une page créée par une IA** est montrée sans programme. « Lancer le programme » le fait tourner enfermé, sans accès à Agora. Il pourrait quand même envoyer son propre contenu sur Internet : ne lance que ce que tu attends.

Le détail, avec les limites : [SECURITY.md](SECURITY.md).

## Les autres pages

Tout est vide au départ. Tu ajoutes ce que tu veux.

- **Mes business** : tes projets, avec leurs discussions, leurs tâches et leurs liens.
- **Mes connexions** : Canva, Notion et d'autres services, utilisables avec Gemini. Agora te demande ton accord avant un changement.
- **Tableau de bord** : tes dépenses quand le prix est connu, tes tâches et tes publications.
- **Mes skills** : des modes d'emploi pour tes IA. Quatre exemples sont là.
- **Contenu** : tes idées et ton calendrier de publications.
- **Studio RunPod** : images et vidéos sur une carte graphique louée. Il te faut une clé RunPod, du crédit, un stockage réseau de 100 Go ou plus, et Maestro installé avec Pinokio. RunPod facture tant que la machine existe : supprime-la quand tu as fini.
- **Google Colab** : du code sur une machine Google. Un bouton installe leur outil (environ 800 Mo, dans le dossier d'Agora), puis tu connectes ton compte. **C'est payant** : Google demande des unités Colab achetées chez lui. Sur Mac et Linux seulement : Google ne propose pas cet outil pour Windows.
- **Terminal** : le vrai terminal de ton ordinateur. Sur Mac et Linux, il a besoin de Python 3. Sur Windows, rien à installer. Les IA n'y ont pas accès.

## Mot de passe oublié

Personne ne peut le retrouver, et tes clés sont chiffrées avec lui.

1. Ferme Agora.
2. Efface le fichier `.agora/mot-de-passe.hash` de ton dossier personnel.
3. Rouvre Agora et choisis un nouveau mot de passe.
4. Dans **Mes connexions**, clique sur **Repartir de zéro**, puis remets tes clés.

Tes discussions restent.

## Tes fichiers

Tout est dans le dossier `.agora` : les discussions, les fichiers joints (`pieces`), les images et les vidéos (`medias`). Agora n'efface rien toute seule. Une discussion mise à la corbeille y reste aussi : pour l'enlever vraiment, efface son fichier.

## Mettre à jour, enlever

Pour mettre à jour : ferme Agora, télécharge la nouvelle version, remplace le dossier. Tes données sont ailleurs, dans `.agora`.

Pour tout enlever : ferme Agora, puis efface ce dossier et le dossier `.agora`.

## Participer

Lis [CONTRIBUTING.md](CONTRIBUTING.md). Pour une faille de sécurité, lis d'abord [SECURITY.md](SECURITY.md).

Licence [MIT](LICENSE). Les polices Inter et Source Serif 4 ont [leur licence](maquette/polices/LICENCES.txt), et [xterm.js](maquette/vendor/README.md) la sienne.
