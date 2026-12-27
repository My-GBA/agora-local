"""Pont entre Agora et un vrai terminal (pseudo-terminal).

Lancé par serveur/terminal.mjs, jamais à la main. Il ouvre le shell
de la personne dans un pseudo-terminal, puis :
  - recopie tout ce que le terminal écrit sur sa sortie standard ;
  - lit sur son entrée standard des trames « type (1 octet) + longueur
    (4 octets) + contenu » : « d » = texte tapé, « r » = nouvelle taille.

Quand l'entrée se ferme ou qu'un signal arrive, tout le groupe du shell
reçoit SIGHUP, puis SIGKILL s'il traîne. Aucune clé n'est lue ici :
l'environnement est déjà nettoyé par Agora.
"""
import errno
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios
import time


def regler_taille(fd, colonnes, lignes):
    colonnes = max(10, min(500, colonnes))
    lignes = max(4, min(200, lignes))
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", lignes, colonnes, 0, 0))


def ecrire_tout(fd, donnees):
    while donnees:
        try:
            n = os.write(fd, donnees)
        except OSError as erreur:
            if erreur.errno in (errno.EAGAIN, errno.EINTR):
                time.sleep(0.01)
                continue
            raise
        donnees = donnees[n:]


def arreter(pid):
    for sig in (signal.SIGHUP, signal.SIGTERM):
        try:
            os.killpg(pid, sig)
        except OSError:
            return
        for _ in range(20):
            try:
                fini, _ = os.waitpid(pid, os.WNOHANG)
            except ChildProcessError:
                return
            if fini:
                return
            time.sleep(0.05)
    try:
        os.killpg(pid, signal.SIGKILL)
        os.waitpid(pid, 0)
    except OSError:
        pass


class Fin(Exception):
    pass


def main():
    colonnes = int(sys.argv[1]) if len(sys.argv) > 1 else 100
    lignes = int(sys.argv[2]) if len(sys.argv) > 2 else 30

    # Un arrêt demandé pendant le démarrage attend que le shell soit surveillé :
    # sinon il resterait ouvert tout seul et bloquerait le terminal suivant.
    arrets = {signal.SIGTERM, signal.SIGHUP, signal.SIGINT}
    signal.pthread_sigmask(signal.SIG_BLOCK, arrets)
    pid, fd = pty.fork()
    if pid == 0:
        signal.pthread_sigmask(signal.SIG_UNBLOCK, arrets)
        try:
            os.chdir(os.environ.get("HOME") or "/")
        except OSError:
            os.chdir("/")
        shell = os.environ.get("SHELL") or "/bin/bash"
        os.execvp(shell, [os.path.basename(shell), "-l"])

    def sur_signal(_sig, _cadre):
        raise Fin()

    for arret in arrets:
        signal.signal(arret, sur_signal)

    tampon = b""
    try:
        signal.pthread_sigmask(signal.SIG_UNBLOCK, arrets)
        regler_taille(fd, colonnes, lignes)
        while True:
            try:
                prets, _, _ = select.select([fd, 0], [], [])
            except InterruptedError:
                continue
            if fd in prets:
                try:
                    donnees = os.read(fd, 65536)
                except OSError:
                    break
                if not donnees:
                    break
                ecrire_tout(1, donnees)
            if 0 in prets:
                morceau = os.read(0, 65536)
                if not morceau:
                    break
                tampon += morceau
                while len(tampon) >= 5:
                    genre = tampon[0:1]
                    longueur = struct.unpack(">I", tampon[1:5])[0]
                    if longueur > 1_000_000:
                        raise Fin()
                    if len(tampon) < 5 + longueur:
                        break
                    contenu = tampon[5:5 + longueur]
                    tampon = tampon[5 + longueur:]
                    if genre == b"d":
                        ecrire_tout(fd, contenu)
                    elif genre == b"r" and len(contenu) == 4:
                        c, l = struct.unpack(">HH", contenu)
                        regler_taille(fd, c, l)
    except (Fin, BrokenPipeError):
        pass
    finally:
        # Un deuxième signal ne doit pas couper le ménage en plein milieu.
        for arret in arrets:
            signal.signal(arret, signal.SIG_IGN)
        arreter(pid)
        try:
            os.close(fd)
        except OSError:
            pass


if __name__ == "__main__":
    main()
