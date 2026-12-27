#!/usr/bin/env bash
# Relance les services de la machine Studio : Pinokio (interface), Maestro
# (génération) et un relevé d'état. Appelé par Agora via ssh, jamais seul.
# Sous-commandes : pinokio | maestro | etat

set -u

DOSSIER=/workspace/agora-studio
PINOKIO_DEB="$DOSSIER/pinokio.deb"
CONFIG_PINOKIO="$DOSSIER/pinokio-config"
MAESTRO_ENV="$DOSSIER/maestro.env"
JOURNAL="$DOSSIER/maestro.log"

ecoute() {
  ss -ltn 2>/dev/null | awk -v p=":$1\$" '$4 ~ p { vu = 1 } END { exit !vu }'
}

lancer_pinokio() {
  # Dépendances système, installées une seule fois (le paquet reste en cache).
  if ! command -v Xvfb >/dev/null 2>&1; then
    apt-get update -qq >/dev/null 2>&1
    apt-get install -y -qq xvfb pciutils dmidecode wget curl \
      libgtk-3-0 libnss3 libasound2t64 libgbm1 >/dev/null 2>&1 || true
  fi

  # Paquet Pinokio : déjà rangé, sinon dernière version de GitHub.
  if [ ! -f "$PINOKIO_DEB" ]; then
    URL_DEB=$(curl -fsSL https://api.github.com/repos/pinokiocomputer/pinokio/releases/latest 2>/dev/null \
      | grep -o 'https://[^"]*amd64\.deb' | head -1)
    if [ -n "${URL_DEB:-}" ]; then
      curl -fL --retry 3 -o "$PINOKIO_DEB" "$URL_DEB" 2>/dev/null || rm -f "$PINOKIO_DEB"
    fi
  fi
  if [ -f "$PINOKIO_DEB" ]; then
    dpkg -i "$PINOKIO_DEB" >/dev/null 2>&1 || apt-get install -y -qq -f >/dev/null 2>&1 || true
  fi

  # Réglage Pinokio restauré s'il a été rangé sur le stockage réseau.
  if [ -d "$CONFIG_PINOKIO" ]; then
    mkdir -p /root/.config
    cp -a "$CONFIG_PINOKIO" /root/.config/Pinokio 2>/dev/null || true
  fi

  # Affichage X virtuel, puis Pinokio en tâche de fond.
  if ! pgrep -x Xvfb >/dev/null 2>&1; then
    setsid nohup Xvfb :1 -screen 0 1600x900x24 >/dev/null 2>&1 &
    sleep 2
  fi
  if ! ecoute 42000; then
    DISPLAY=:1 setsid nohup pinokio --no-sandbox --disable-dev-shm-usage >/dev/null 2>&1 &
  fi

  # Attend un peu, puis vérifie le port 42000.
  for _ in $(seq 1 30); do
    if ecoute 42000; then
      # Une fois lancé, on range le réglage sur le stockage s'il n'y est pas
      # encore. On ne fabrique aucun contenu : on copie ce qui existe.
      if [ ! -e "$CONFIG_PINOKIO" ] && [ -d /root/.config/Pinokio ]; then
        mkdir -p "$DOSSIER"
        cp -a /root/.config/Pinokio "$CONFIG_PINOKIO" 2>/dev/null || true
      fi
      return 0
    fi
    sleep 2
  done
  return 1
}

lancer_maestro() {
  # Déjà en route : on ne relance pas.
  if ecoute 42003; then
    return 0
  fi

  # Pas encore installé : on ne crée rien, Pinokio doit trouver la place vide.
  if [ ! -f /workspace/pinokio/api/Maestro.git/app/launch.py ]; then
    return 3
  fi

  # Charge l'environnement relevé sur la machine qui marche, ligne par ligne,
  # en respectant les espaces dans les valeurs.
  if [ -f "$MAESTRO_ENV" ]; then
    while IFS= read -r ligne; do
      case "$ligne" in
        ""|\#*) continue ;;
        *=*) export "$ligne" ;;
      esac
    done < "$MAESTRO_ENV"
  fi

  # Nécessaire pour que le lien https RunPod atteigne le service.
  export PINOKIO_SHARE_LOCAL=true
  export DISPLAY=:1

  # Dossier des sorties non copié sur le stockage : on le recrée s'il manque.
  mkdir -p /workspace/pinokio/api/Maestro.git/app/outputs

  # Modèles : si app/ckpts est absent ou vide et que /workspace manque de
  # place, on les met sur le disque de la machine pour ne jamais remplir
  # /workspace au-delà de 95 %.
  CKPTS=/workspace/pinokio/api/Maestro.git/app/ckpts
  if { [ ! -e "$CKPTS" ] || [ -z "$(ls -A "$CKPTS" 2>/dev/null)" ]; } ; then
    LIBRE_OCTETS=$(df -P -B1 /workspace 2>/dev/null | awk 'NR==2 {print $4}')
    LIBRE_GO=$(awk -v o="${LIBRE_OCTETS:-0}" 'BEGIN { printf "%d", o / 1024 / 1024 / 1024 }')
    if [ "${LIBRE_GO:-0}" -lt 60 ]; then
      mkdir -p /root/maestro-ckpts
      rm -rf "$CKPTS"
      ln -s /root/maestro-ckpts "$CKPTS"
    fi
  fi

  cd /workspace/pinokio/api/Maestro.git/app || return 1
  setsid nohup python launch.py >> "$JOURNAL" 2>&1 &
  return 0
}

relever() {
  # Place libre de /workspace, en Go avec une décimale.
  LIBRE=$(df -P -B1 /workspace 2>/dev/null | awk 'NR==2 {print $4}')
  if [ -n "${LIBRE:-}" ]; then
    PLACE=$(awk -v o="$LIBRE" 'BEGIN { printf "%.1f", o / 1024 / 1024 / 1024 }')
  else
    PLACE="inconnu"
  fi

  # Usage GPU : pourcentage d'utilisation, première valeur de nvidia-smi.
  GPU=$(nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader,nounits 2>/dev/null | head -1 | tr -d ' ')

  # Fichier le plus récent du dossier outputs (nom + heure epoch).
  SORTIE=""
  if [ -d /workspace/pinokio/api/Maestro.git/app/outputs ]; then
    SORTIE=$(find /workspace/pinokio/api/Maestro.git/app/outputs -type f -printf '%T@ %f\n' 2>/dev/null \
      | sort -rn | head -1 | cut -d' ' -f2-)
  fi

  P42003=false
  P42000=false
  ecoute 42003 && P42003=true
  ecoute 42000 && P42000=true

  # Taille réelle des modèles, en octets (le lien symbolique est suivi).
  TAILLE_MODELES=0
  CKPTS=/workspace/pinokio/api/Maestro.git/app/ckpts
  if [ -e "$CKPTS" ] || [ -L "$CKPTS" ]; then
    TAILLE_MODELES=$(du -s -L -B1 "$CKPTS" 2>/dev/null | awk '{print $1}')
  fi
  TAILLE_MODELES=${TAILLE_MODELES:-0}

  printf '{"placeLibre":"%s","gpuUtilisation":%s,"derniereSortie":"%s","port42000":%s,"port42003":%s,"tailleModeles":%s}\n' \
    "$PLACE" "${GPU:-0}" "$SORTIE" "$P42000" "$P42003" "$TAILLE_MODELES"
}

case "${1:-}" in
  pinokio) lancer_pinokio ;;
  maestro) lancer_maestro ;;
  etat) relever ;;
  *) echo "Usage : relancer.sh pinokio|maestro|etat" >&2; exit 2 ;;
esac
