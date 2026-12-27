#!/bin/bash
# Double-clic, puis « Exécuter comme un programme » : ouvre Agora sur Linux.
if [ ! -t 0 ] && [ -z "$AGORA_FENETRE" ] && command -v x-terminal-emulator >/dev/null 2>&1; then
  AGORA_FENETRE=1 exec x-terminal-emulator -e "$(readlink -f "$0")"
fi
cd "$(dirname "$(readlink -f "$0")")" || exit 1
# Un double-clic ne voit pas tout ce que voit un terminal (nvm, fnm, claude…) : on le lui demande.
if command -v setsid >/dev/null 2>&1; then
  TROUVE=$(mktemp)
  setsid -w timeout -k 1 5 "${SHELL:-/bin/bash}" -ic 'printf "\n%s" "$PATH"' </dev/null >"$TROUVE" 2>/dev/null
  CHEMINS=$(tail -n 1 "$TROUVE")
  rm -f "$TROUVE"
  case "$CHEMINS" in */*) export PATH="$CHEMINS:$PATH" ;; esac
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Il manque Node.js, version 22 ou plus récente. Installe-le depuis https://nodejs.org, puis recommence."
  read -r -p "Appuie sur Entrée pour fermer."
  exit 1
fi
node lancer.mjs || read -r -p "Appuie sur Entrée pour fermer."
