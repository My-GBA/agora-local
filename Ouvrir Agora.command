#!/bin/bash
# Double-clic : ouvre Agora sur ce Mac.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Il manque Node.js. Télécharge-le sur https://nodejs.org, installe-le, puis recommence."
  read -r -p "Appuie sur Entrée pour fermer."
  exit 1
fi
node lancer.mjs || read -r -p "Appuie sur Entrée pour fermer."
