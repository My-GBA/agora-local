# Sécurité

## Signaler une faille

N'ouvre pas de ticket public. Utilise l'onglet **Security** du dépôt, puis **Report a vulnerability** : le message reste privé. Explique comment refaire le problème. N'envoie jamais une vraie clé.

## Ce qu'Agora protège

- **Accès.** Agora n'écoute que sur ton ordinateur (127.0.0.1). Il faut le mot de passe à chaque ouverture. La session tient en deux morceaux, un cookie et un jeton, et disparaît quand Agora s'arrête.
- **Clés et connexions.** Les clés de « Mes clés » et les accès de « Mes connexions » sont chiffrés dans `~/.agora/coffre/agora.coffre` avec ton mot de passe (scrypt, AES-256-GCM). La page ne les reçoit jamais.
- **Un fournisseur, une clé.** Chaque IA reçoit seulement sa propre clé. Une clé connue qui revient dans une réponse ou un message d'erreur est masquée.
- **Les IA n'agissent pas sur ton ordinateur.** Claude et Codex tournent dans un dossier vide et temporaire, avec seulement les fichiers que tu joins. Un texte piégé ne peut pas leur faire lire un autre fichier.
- **Pages créées par une IA.** Elles sont montrées sans programme. « Lancer le programme » les fait tourner enfermées, sans accès à Agora, à tes clés ou à tes discussions.
- **Services (« Mes connexions »).** Agora demande ton accord avant chaque action qui change quelque chose.

## Ce qu'Agora ne protège pas

- Un programme malveillant déjà installé dans ta session d'ordinateur peut lire ce que tu tapes. Aucune page locale ne peut l'empêcher.
- Sur Windows, Agora compte sur les droits de ton dossier personnel, fermé aux autres comptes de l'ordinateur.
- Tes discussions, tes fichiers joints et tes images ne sont pas chiffrés dans `~/.agora`. Seul ton compte d'ordinateur peut les ouvrir. Active le chiffrement de ton disque.
- Ce que tu écris part chez l'IA choisie, selon ses propres conditions.
- **Terminal.** C'est le vrai terminal de ton ordinateur, avec tous tes droits. Il s'ouvre avec ta session Agora, sans redemander le mot de passe. Ferme Agora si tu laisses ton ordinateur à quelqu'un.
- **Programme lancé dans un aperçu.** Il peut encore envoyer son propre contenu sur Internet (WebRTC, préchargement du navigateur).
- **Google Colab et la clé SSH du Studio.** L'outil de Google garde ton accès sans chiffrement dans `~/.agora/colab`, et la clé qui ouvre ta machine RunPod n'a pas de mot de passe. Seul ton compte d'ordinateur peut les lire.
- **Studio RunPod.** Les adresses de Pinokio et de Maestro sont publiques : toute personne qui les a peut se servir de ta machine. Ne les partage pas et supprime la machine quand tu as fini.
- **Codex** lit aussi tes consignes personnelles (`~/.codex/AGENTS.md`), si tu en as. C'est son fonctionnement normal.

## Versions suivies

Seule la dernière version reçoit des corrections.
