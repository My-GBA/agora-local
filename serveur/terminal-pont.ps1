# Pont entre Agora et un vrai terminal de Windows (pseudo-console).
# Lance par serveur/terminal.mjs, jamais a la main. Meme langage que
# terminal-pont.py : trames "type (1 octet) + longueur (4 octets) + contenu",
# "d" = texte tape, "r" = nouvelle taille.
# Le shell est range dans un groupe qui disparait avec ce programme : rien ne
# reste ouvert, meme si Agora est tuee de force.
# Ce fichier reste sans accent : l'ancien PowerShell les lirait de travers.
param([int]$Colonnes = 100, [int]$Lignes = 30)
$ErrorActionPreference = 'Stop'
Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using Microsoft.Win32.SafeHandles;

public static class PontAgora
{
    [StructLayout(LayoutKind.Sequential)]
    struct Taille { public short X; public short Y; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Depart
    {
        public int cb; public string reserve; public string bureau; public string titre;
        public int x; public int y; public int largeur; public int hauteur;
        public int colonnes; public int lignes; public int couleur; public int options;
        public short montrer; public short reserve2; public IntPtr reserve3;
        public IntPtr entree; public IntPtr sortie; public IntPtr erreur;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct DepartComplet { public Depart depart; public IntPtr liste; }

    [StructLayout(LayoutKind.Sequential)]
    struct Programme { public IntPtr processus; public IntPtr fil; public int pid; public int tid; }

    [StructLayout(LayoutKind.Sequential)]
    struct LimitesBase
    {
        public long temps1; public long temps2; public uint options; public UIntPtr min; public UIntPtr max;
        public uint nombre; public UIntPtr affinite; public uint priorite; public uint classe;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Limites
    {
        public LimitesBase simple; public ulong a; public ulong b; public ulong c; public ulong d; public ulong e; public ulong f;
        public UIntPtr m1; public UIntPtr m2; public UIntPtr m3; public UIntPtr m4;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CreatePipe(out SafeFileHandle lire, out SafeFileHandle ecrire, IntPtr securite, int taille);
    [DllImport("kernel32.dll")]
    static extern int CreatePseudoConsole(Taille taille, SafeFileHandle entree, SafeFileHandle sortie, uint options, out IntPtr console);
    [DllImport("kernel32.dll")]
    static extern int ResizePseudoConsole(IntPtr console, Taille taille);
    [DllImport("kernel32.dll")]
    static extern void ClosePseudoConsole(IntPtr console);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr liste, int nombre, int options, ref IntPtr taille);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool UpdateProcThreadAttribute(IntPtr liste, uint options, IntPtr attribut, IntPtr valeur, IntPtr taille, IntPtr ancienne, IntPtr rendu);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessW(string programme, System.Text.StringBuilder commande, IntPtr s1, IntPtr s2, bool heriter, uint options, IntPtr env, string dossier, ref DepartComplet depart, out Programme rendu);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObjectW(IntPtr securite, string nom);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr groupe, int genre, ref Limites limites, int taille);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr groupe, IntPtr processus);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint ResumeThread(IntPtr fil);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr objet, uint delai);

    static void Exiger(bool bien) { if (!bien) throw new Win32Exception(); }

    static Taille Borner(int colonnes, int lignes)
    {
        Taille t = new Taille();
        t.X = (short)Math.Max(10, Math.Min(500, colonnes));
        t.Y = (short)Math.Max(4, Math.Min(200, lignes));
        return t;
    }

    static bool LireTout(Stream flux, byte[] bloc)
    {
        int lu = 0;
        while (lu < bloc.Length)
        {
            int n = flux.Read(bloc, lu, bloc.Length - lu);
            if (n <= 0) return false;
            lu += n;
        }
        return true;
    }

    public static void Lancer(string shell, string arguments, string dossier, int colonnes, int lignes)
    {
        IntPtr groupe = CreateJobObjectW(IntPtr.Zero, null);
        Exiger(groupe != IntPtr.Zero);
        Limites limites = new Limites();
        limites.simple.options = 0x2000; // tout s'arrete quand ce programme s'arrete
        Exiger(SetInformationJobObject(groupe, 9, ref limites, Marshal.SizeOf(typeof(Limites))));

        SafeFileHandle entreeLire, entreeEcrire, sortieLire, sortieEcrire;
        Exiger(CreatePipe(out entreeLire, out entreeEcrire, IntPtr.Zero, 0));
        Exiger(CreatePipe(out sortieLire, out sortieEcrire, IntPtr.Zero, 0));
        IntPtr console;
        int retour = CreatePseudoConsole(Borner(colonnes, lignes), entreeLire, sortieEcrire, 0, out console);
        if (retour != 0) throw new Win32Exception(retour);
        entreeLire.Dispose();
        sortieEcrire.Dispose();

        IntPtr place = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref place);
        DepartComplet depart = new DepartComplet();
        depart.liste = Marshal.AllocHGlobal(place);
        Exiger(InitializeProcThreadAttributeList(depart.liste, 1, 0, ref place));
        Exiger(UpdateProcThreadAttribute(depart.liste, 0, (IntPtr)0x20016, console, (IntPtr)IntPtr.Size, IntPtr.Zero, IntPtr.Zero));
        depart.depart.cb = Marshal.SizeOf(typeof(DepartComplet));
        depart.depart.options = 0x100; // sans quoi le shell ecrirait dans la sortie de ce pont
        Programme lance;
        System.Text.StringBuilder commande = new System.Text.StringBuilder("\"" + shell + "\" " + arguments);
        Exiger(CreateProcessW(shell, commande, IntPtr.Zero, IntPtr.Zero, false, 0x00080000 | 0x4, IntPtr.Zero, dossier, ref depart, out lance));
        Exiger(AssignProcessToJobObject(groupe, lance.processus));
        ResumeThread(lance.fil);

        Thread affichage = new Thread(delegate()
        {
            try
            {
                Stream sortie = Console.OpenStandardOutput();
                FileStream lire = new FileStream(sortieLire, FileAccess.Read, 1, false);
                byte[] bloc = new byte[65536];
                int n;
                while ((n = lire.Read(bloc, 0, bloc.Length)) > 0) { sortie.Write(bloc, 0, n); sortie.Flush(); }
            }
            catch (IOException) { }
        });
        affichage.IsBackground = true;
        affichage.Start();

        object verrou = new object();
        bool fermee = false;
        Thread attente = new Thread(delegate()
        {
            WaitForSingleObject(lance.processus, 0xFFFFFFFF);
            lock (verrou) { fermee = true; }
            Thread fermeture = new Thread(delegate() { ClosePseudoConsole(console); });
            fermeture.IsBackground = true;
            fermeture.Start();
            affichage.Join(2000);
            Environment.Exit(0);
        });
        attente.IsBackground = true;
        attente.Start();

        try
        {
            Stream entree = Console.OpenStandardInput();
            FileStream ecrire = new FileStream(entreeEcrire, FileAccess.Write, 1, false);
            byte[] tete = new byte[5];
            while (LireTout(entree, tete))
            {
                long longueur = ((long)tete[1] << 24) | ((long)tete[2] << 16) | ((long)tete[3] << 8) | (long)tete[4];
                if (longueur > 1000000) break;
                byte[] contenu = new byte[longueur];
                if (!LireTout(entree, contenu)) break;
                if (tete[0] == (byte)'d') { ecrire.Write(contenu, 0, contenu.Length); ecrire.Flush(); }
                else if (tete[0] == (byte)'r' && longueur == 4)
                {
                    lock (verrou)
                    {
                        if (!fermee) ResizePseudoConsole(console, Borner((contenu[0] << 8) | contenu[1], (contenu[2] << 8) | contenu[3]));
                    }
                }
            }
        }
        catch (IOException) { }
        Environment.Exit(0);
    }
}
'@
$shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
[PontAgora]::Lancer($shell, '-NoLogo', $env:USERPROFILE, $Colonnes, $Lignes)
