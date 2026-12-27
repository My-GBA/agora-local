# Agora

Plusieurs IA dans une seule page : Claude, Codex, Gemini, DeepSeek, Qwen et OpenRouter. Tu poses ta question, tu choisis qui répond, tu reçois une seule réponse.

Agora tourne sur ton ordinateur, avec tes propres clés. Il n'y a ni compte Agora à créer, ni serveur au milieu.

![La page d'Agora : une discussion avec Claude](docs/discussion.png)

**Gratuite et libre.** Tu peux l'installer, la copier, la changer, la renommer, la partager et même la vendre. [Voir ce que tu peux en faire](#fais-en-ce-que-tu-veux).

| | |
| --- | --- |
| **Installer** | [Mac](#sur-mac) · [Windows](#sur-windows) · [Linux](#sur-linux) · [avec Claude Code ou Codex](#avec-claude-code-ou-codex) |
| **Commencer** | [Première ouverture](#première-ouverture) · [Quelle clé choisir ?](#quelle-clé-choisir-) |
| **En vidéo** | [Installer Agora](#installer-agora-en-vidéo) · [Utiliser Sume](#utiliser-sume-en-vidéo) |
| **Un problème ?** | [Les réponses](#un-problème-) |

> Projet indépendant. Agora n'est pas un produit d'Anthropic, OpenAI, Google, DeepSeek, Alibaba ou OpenRouter, et n'est pas soutenu par eux. Leurs noms servent seulement à dire quelles IA marchent ici.

## Les vidéos

### Installer Agora, en vidéo

Tout, pas à pas : Mac, Windows, Linux, la première clé et la première question. 6 min 30, en français, avec la voix.

https://github.com/user-attachments/assets/0ef0d27c-d535-46f1-9fd7-097fd431726d

[Télécharger en haute qualité](https://github.com/My-GBA/agora-local/releases/download/videos/agora-installer.mp4)

### Utiliser Sume, en vidéo

Créer des images et des vidéos, choisir un modèle, louer une carte graphique, et ce qu'on ne peut pas faire. 5 min 37, en français, avec la voix. La vidéo parle du lien affilié de Sume : l'auteur d'Agora peut toucher une commission.

https://github.com/user-attachments/assets/4001b4db-d592-4d4a-b8e5-a8a52c088445

[Télécharger en haute qualité](https://github.com/My-GBA/agora-local/releases/download/videos/agora-sume.mp4)

## Installer

**Tu as déjà Claude Code ou Codex sur ton ordinateur ?** L'IA peut l'installer à ta place : [prends le raccourci](#avec-claude-code-ou-codex).

Sinon, compte environ dix minutes. Il te faut deux choses gratuites : **Node.js** (le programme qui fait tourner Agora) et **le dossier d'Agora**.

**[Télécharger Agora (ZIP)](https://github.com/My-GBA/agora-local/archive/refs/heads/main.zip)**

Ensuite, lis seulement la partie de ton ordinateur.

### Sur Mac

1. Ouvre <https://nodejs.org/fr/download>. Descends un peu et clique sur **macOS Installateur (.pkg)**.
2. Ouvre le fichier téléchargé et suis les étapes jusqu'à la fin. Ton Mac demande ton mot de passe : c'est normal.
3. Dans **Téléchargements**, ouvre le dossier `agora-local-main`. S'il est encore en ZIP, double-clique dessus.
4. Double-clique sur **Ouvrir Agora.command**.
5. La première fois, ton Mac le bloque. Clique sur **Terminé** (pas sur la corbeille).
6. Ouvre **Réglages Système**, puis **Confidentialité et sécurité**. Descends jusqu'à **Sécurité**, clique sur **Ouvrir quand même** et confirme. Le bouton reste là environ une heure : s'il a disparu, refais l'étape 4.

Une fenêtre de texte s'ouvre : c'est gagné. Passe à la [première ouverture](#première-ouverture).

### Sur Windows

Pour Windows 10 et 11.

1. Ouvre <https://nodejs.org/fr/download>. Descends un peu et clique sur **Windows Installateur (.msi)**.
2. Ouvre le fichier téléchargé. Accepte la licence, clique sur **Next** à chaque étape, puis sur **Install** et **Finish**.
3. Dans **Téléchargements**, fais un clic droit sur `agora-local-main.zip`, puis **Extraire tout**. Ne saute pas cette étape : dans le ZIP, Agora ne s'ouvre pas.
4. Ouvre le dossier extrait, puis le deuxième dossier qui est dedans.
5. Double-clique sur **Ouvrir Agora** (le fichier `.cmd`, avec un engrenage). Les deux autres sont pour Mac et Linux.
6. La première fois, Windows se méfie. Clique sur **Informations complémentaires**, puis **Exécuter quand même**. Si tu vois seulement **Exécuter**, clique dessus.

Une fenêtre de texte s'ouvre : c'est gagné. Passe à la [première ouverture](#première-ouverture).

### Sur Linux

1. Sur Ubuntu, ouvre le **Terminal** et tape :

   ```sh
   sudo snap install node --classic
   ```

   Appuie sur **Entrée**. Il demande ton mot de passe : tape-le, puis encore **Entrée**. Rien ne s'affiche quand tu tapes, c'est normal. Pour un autre Linux, suis <https://nodejs.org/fr/download> (version 22 ou plus récente).
2. Dans **Téléchargements**, fais un clic droit sur `agora-local-main.zip`, puis **Extraire**. Ouvre le dossier.
3. Fais un clic droit sur **Ouvrir Agora.sh**, puis **Exécuter comme un programme**.

Une fenêtre de texte s'ouvre : c'est gagné. Si le menu n'a pas cette ligne, regarde [Un problème ?](#un-problème-).

### Avec Claude Code ou Codex

C'est le raccourci, si tu as déjà l'un des deux sur ton ordinateur. Le site ChatGPT tout seul ne suffit pas : il ne peut rien installer chez toi.

1. Ouvre Claude Code ou Codex et colle cette phrase :

   ```text
   Installe Agora sur mon ordinateur depuis https://github.com/My-GBA/agora-local et explique-moi chaque étape.
   ```

2. L'IA télécharge Agora et vérifie Node.js. Quand elle te demande ton accord, lis avant d'accepter.
3. À la fin, ouvre toi-même **Ouvrir Agora**, dans le dossier qu'elle t'indique. Si ton ordinateur le bloque, regarde les dernières étapes de la partie [Mac](#sur-mac) ou [Windows](#sur-windows). Passe ensuite à la [première ouverture](#première-ouverture).

Ne donne jamais ton mot de passe ni tes clés dans la discussion : tape-les seulement dans Agora.

<details>
<summary>Consignes pour l'IA qui installe</summary>

- Range le dossier dans un endroit durable du dossier personnel, pas dans un dossier temporaire.
- Sans Git, prends le ZIP : `https://github.com/My-GBA/agora-local/archive/refs/heads/main.zip`. N'installe pas Git pour ça.
- Il faut Node.js 22 ou plus récent. S'il manque ou s'il est trop ancien, explique comment l'installer et demande l'accord avant. Il n'y a rien d'autre à installer : pas de `npm install`.
- Ne lance ni les tests ni la démonstration : ils ne servent pas à installer.
- Ne choisis pas le mot de passe et ne demande ni mot de passe ni clé. La première ouverture se fait par la personne, dans une vraie fenêtre de texte.
- Termine avec le chemin du dossier et le fichier à ouvrir : `Ouvrir Agora.command` sur Mac (double-clic), `Ouvrir Agora.cmd` sur Windows (double-clic), `Ouvrir Agora.sh` sur Linux (clic droit, puis **Exécuter comme un programme**).

</details>

## Première ouverture

1. **Choisis un mot de passe**, de 8 caractères au moins, et tape-le deux fois, avec la touche **Entrée** à chaque fois. Rien ne s'affiche quand tu tapes, c'est normal. Garde-le bien : personne ne peut le retrouver.
2. **Agora s'ouvre dans ton navigateur.** Entre ton mot de passe.
3. **Ajoute une clé.** Une clé est un code secret qui te relie à une IA. Pour commencer sans payer, prends Gemini : ouvre <https://aistudio.google.com/apikey>, connecte-toi avec ton compte Google, clique sur **Create API key** et copie la clé.
4. Dans Agora, ouvre **Mes clés**. À côté de Gemini, clique sur **Ajouter ma clé**, colle-la, coche **C'est une clé gratuite, sans facturation**, puis **Enregistrer**. Quand tu lis **Branchée**, c'est prêt.
5. Ouvre une **Nouvelle discussion** et pose ta question.

La fenêtre de texte peut dire que Claude ou Codex n'est pas installé. Ce n'est pas grave : les autres IA marchent quand même.

Laisse cette fenêtre ouverte : c'est elle qui fait tourner Agora. **Pour arrêter**, ferme-la. **Pour rouvrir**, relance « Ouvrir Agora ».

Pour regarder sans clé ni dépense, ferme Agora, [ouvre un terminal dans son dossier](#un-problème-) et tape `node essai/demo.mjs`, puis va sur <http://127.0.0.1:8790> avec le mot de passe `essai`. Les IA y sont fausses.

## Quelle clé choisir ?

| IA | Où prendre la clé | Prix |
| --- | --- | --- |
| Gemini | <https://aistudio.google.com/apikey> | a une offre gratuite |
| OpenRouter | <https://openrouter.ai/settings/keys> | a des modèles gratuits |
| DeepSeek | <https://platform.deepseek.com/api_keys> | payé à l'usage |
| Qwen | <https://modelstudio.console.alibabacloud.com/> | payé à l'usage |
| Claude | <https://platform.claude.com/settings/keys> | payé à l'usage |
| Codex (OpenAI) | <https://platform.openai.com/api-keys> | payé à l'usage |

Il te faut un compte chez l'IA choisie. Pour Qwen, Agora demande aussi l'adresse de ton espace Alibaba Cloud : elle finit par `.maas.aliyuncs.com`.

Chaque fournisseur te facture directement. Fixe une limite de dépense sur ton compte chez lui. Avec une offre gratuite, n'envoie rien de privé.

**Claude et Codex** ont aussi besoin de leur programme. Suis la page officielle : [installer Claude Code](https://code.claude.com/docs/en/setup), [installer Codex](https://developers.openai.com/codex/cli). Tu peux mettre une clé dans « Mes clés », ou te connecter avec ton abonnement : `claude auth login` et `codex login`. Sur Windows, tape ces commandes dans l'**Invite de commandes** : PowerShell les refuse parfois.

## Ce qu'il faut savoir

- **Tes clés restent chez toi.** Elles sont chiffrées avec ton mot de passe, dans le dossier `.agora` de ton dossier personnel (caché sur Mac et Linux). Une clé part seulement chez le service qui l'a créée : c'est obligatoire pour que l'IA réponde.
- **Personne n'entre depuis Internet.** Agora n'est ouverte que sur ton ordinateur.
- **Ce que tu écris part chez l'IA choisie.** Si elle ne répond pas (panne, plus de crédit), une autre peut prendre le relais. Agora te le dit.
- **Les IA discutent, elles ne modifient pas ton ordinateur.** Elles ne voient que les fichiers que tu joins. **Pour faire lire un fichier, choisis Claude.** Codex lit les images et les textes, pas les PDF. Gemini ne reçoit que le nom du fichier. DeepSeek, Qwen et OpenRouter aussi, si Claude Code n'est pas installé.
- **Une page créée par une IA** est montrée sans programme. « Lancer le programme » le fait tourner enfermé, sans accès à Agora. Il pourrait quand même envoyer son propre contenu sur Internet : ne lance que ce que tu attends.

Le détail, avec les limites : [SECURITY.md](SECURITY.md).

## Les autres pages

Tout est vide au départ. Tu ajoutes ce que tu veux. Une page n'est pas dans le menu ? Clique sur **Plus**.

- **Mes business** : tes projets, avec leurs discussions, leurs tâches et leurs liens.
- **Mes connexions** : Canva, Notion et d'autres services, utilisables avec Gemini. Agora te demande ton accord avant un changement.
- **Tableau de bord** : tes dépenses quand le prix est connu, tes tâches et tes publications.
- **Mes skills** : des modes d'emploi pour tes IA. Quatre exemples sont là.
- **Contenu** : tes idées et ton calendrier de publications.
- **Studio Sume** : images, vidéos et cartes graphiques avec ton compte [Sume](https://www.sume.com/a/96jykdc9gz) (lien affilié : l'auteur d'Agora peut toucher une commission). Tu vois le prix avant chaque création, et rien ne part sans ton accord. Une machine s'arrête seule si personne ne s'en sert, et toujours à la durée maximale choisie. [Voir la vidéo](#utiliser-sume-en-vidéo).
- **Studio RunPod** : images et vidéos sur une carte graphique louée. Il te faut une clé RunPod, du crédit, un stockage réseau de 100 Go ou plus, et Maestro installé avec Pinokio. RunPod facture tant que la machine existe : supprime-la quand tu as fini.
- **Google Colab** : du code sur une machine Google. Un bouton installe leur outil (environ 800 Mo, dans le dossier d'Agora), puis tu connectes ton compte. **C'est payant** : Google demande des unités Colab achetées chez lui. Sur Mac et Linux seulement : Google ne propose pas cet outil pour Windows.
- **Terminal** : le vrai terminal de ton ordinateur. Sur Mac et Linux, il a besoin de Python 3. Sur Windows, rien à installer. Les IA n'y ont pas accès.

## Un problème ?

| Ce que tu vois | Ce qu'il faut faire |
| --- | --- |
| **« Il manque Node.js »** | Installe Node.js (étape 1), ferme la fenêtre, recommence. |
| **« Agora a besoin de Node.js 22 »** | Ta version est trop ancienne. Installe celle de <https://nodejs.org/fr/download>. |
| **Mac : pas de bouton « Ouvrir quand même »** | Double-clique d'abord sur **Ouvrir Agora.command** : le bouton n'apparaît qu'après un premier refus. |
| **Windows : « Cannot find module … lancer.mjs »** | Le ZIP n'est pas extrait. Fais **Extraire tout**, puis ouvre le dossier extrait. |
| **Linux : pas de ligne « Exécuter comme un programme »** | Clic droit dans le dossier, **Ouvrir dans un terminal**, puis tape `node lancer.mjs`. |
| **La page ne s'ouvre pas toute seule** | Copie l'adresse écrite dans la fenêtre de texte (`http://127.0.0.1:…`) dans ton navigateur. |
| **« Gemini refuse cette clé »**, **« Google refuse la clé Gemini »**, **« Ceci ne ressemble pas à une clé »** ou **« n'a pas accepté la clé »** | Copie la clé encore une fois, en entier, et remets-la dans **Mes clés**. Si ça continue, crée une nouvelle clé. |
| **Une IA n'a plus de crédit** | Agora montre un lien vers la page de paiement de cette IA. Tu peux aussi en choisir une autre. |

Sur tous les ordinateurs, cette commande ouvre aussi Agora, depuis un terminal ouvert dans son dossier : `node lancer.mjs`

**Ouvrir un terminal dans le dossier d'Agora :**

- **Mac** : ouvre l'application **Terminal**, tape `cd` puis un espace, glisse le dossier d'Agora dans la fenêtre, et appuie sur Entrée.
- **Windows** : ouvre le dossier d'Agora, clique dans la barre d'adresse en haut, tape `cmd` et appuie sur Entrée.
- **Linux** : clic droit dans le dossier, puis **Ouvrir dans un terminal**.

Tu ne trouves pas ? [Ouvre un ticket](https://github.com/My-GBA/agora-local/issues), sans jamais y mettre une clé ni un mot de passe.

## Mot de passe oublié

Personne ne peut le retrouver, et tes clés sont chiffrées avec lui.

1. Ferme Agora.
2. Ouvre ton dossier personnel, puis le dossier `.agora`. Il est caché sur Mac et Linux : pour le voir, appuie sur **Cmd + Maj + point** sur Mac, ou **Ctrl + H** sur Linux. Efface seulement le fichier `mot-de-passe.hash`.
3. Rouvre Agora et choisis un nouveau mot de passe.
4. Si tu avais des clés, ouvre **Mes connexions**. Écris ton nouveau mot de passe dans **Mot de passe Agora**, clique sur **Repartir de zéro**, puis remets tes clés.

Tes discussions restent.

## Tes fichiers

Tout est dans le dossier `.agora` : les discussions, les fichiers joints (`pieces`), les images et les vidéos (`medias`). Agora n'efface rien toute seule. Une discussion mise à la corbeille y reste aussi : pour l'enlever vraiment, efface son fichier.

## Mettre à jour, enlever

Pour mettre à jour : ferme Agora, télécharge la nouvelle version, remplace le dossier. Ton ordinateur peut redemander l'autorisation de la première fois. Tes données sont ailleurs, dans `.agora`.

Pour tout enlever : ferme Agora, puis efface ce dossier et le dossier `.agora` (pour le voir, regarde [Mot de passe oublié](#mot-de-passe-oublié)). Tes discussions sont dedans : elles partent avec.

## Fais-en ce que tu veux

Agora est sous licence [MIT](LICENSE). Tu as le droit, sans demander et sans payer, de :

- l'utiliser pour toi ou pour ton entreprise ;
- la copier et la partager ;
- changer son nom, ses couleurs, ses textes et son code ;
- en faire ton propre produit, et même le vendre.

Une seule règle : garde les fichiers de licence avec ta copie. Ce sont `LICENSE` (Agora), [celui des polices](maquette/polices/LICENCES.txt) et [ceux de xterm.js](maquette/vendor/xterm), le terminal. Les polices ne se vendent pas seules. Si tu modifies Source Serif 4, change aussi son nom : sa licence le demande. Agora est donnée telle quelle, sans garantie.

**Pour faire ta version :** clique sur **Fork**, en haut de cette page. Tu obtiens ta copie sur ton compte GitHub. L'écran est dans le dossier `maquette`, le reste dans `serveur`. Le plan complet est dans [CONTRIBUTING.md](CONTRIBUTING.md).

## Participer

Une idée ou une correction ? Lis [CONTRIBUTING.md](CONTRIBUTING.md). Pour une faille de sécurité, lis d'abord [SECURITY.md](SECURITY.md).
