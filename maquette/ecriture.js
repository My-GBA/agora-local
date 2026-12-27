/* Saisie : la zone grandit avec le texte (1 ligne au départ, 40 % de l'écran au plus)
   et la discussion garde la hauteur visible, même quand le clavier du téléphone est ouvert. */
(() => {
  const champ = document.getElementById('ask');
  const formulaire = document.getElementById('composer');
  const barre = document.getElementById('bar');
  if (!champ || !formulaire) return;
  const racine = document.documentElement.style;
  function ajuster() {
    const viewport = window.visualViewport;
    const hauteur = viewport?.height || window.innerHeight;
    const hautBarre = barre ? barre.getBoundingClientRect().height : 52;
    racine.setProperty('--barre-h', `${hautBarre}px`);
    racine.setProperty('--vue-h', `${Math.max(320, hauteur - hautBarre)}px`);
    const max = Math.max(48, hauteur * .4);
    racine.setProperty('--ecriture-max', `${max}px`);
    champ.style.height = 'auto';
    champ.style.height = `${Math.min(champ.scrollHeight, max)}px`;
  }
  champ.addEventListener('input', ajuster);
  champ.addEventListener('keydown', evenement => {
    if (evenement.key === 'Enter' && !evenement.shiftKey && !evenement.isComposing) {
      evenement.preventDefault();
      formulaire.requestSubmit();
    }
  });
  formulaire.addEventListener('submit', () => requestAnimationFrame(ajuster));
  window.addEventListener('resize', ajuster);
  window.visualViewport?.addEventListener('resize', ajuster);
  ajuster();
})();
