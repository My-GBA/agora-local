/* Règles communes de masquage des secrets d'Agora. Toute variable *_API_KEY, *_TOKEN ou *_SECRET
   de l'environnement, quelques secrets fixes et les accès gardés dans le coffre
   sont remplacés par « [masqué] » avant de sortir du serveur. */

/* Les secrets qui ne suivent pas le suffixe habituel. */
const SECRETS_FIXES = new Set([
  "AGORA_MOT_DE_PASSE_HASH"
]);

/* Toute valeur secrète connue de l'environnement d'Agora. Une IA pourrait
   recopier la clé qu'elle reçoit : on la masque avant de la montrer ou de
   l'enregistrer. */
function secretsConnus(env, autres) {
  const valeurs = new Set(autres);
  for (const [nom, valeur] of Object.entries(env)) {
    if (typeof valeur !== "string" || !valeur) continue;
    const majuscules = nom.toUpperCase();
    if (
      SECRETS_FIXES.has(majuscules)
      || majuscules.endsWith("_API_KEY")
      || majuscules.endsWith("_TOKEN")
      || majuscules.endsWith("_SECRET")
    ) {
      if (valeur.length >= 4) valeurs.add(valeur);
    }
  }
  /* Les valeurs les plus longues d'abord : une clé qui contient une autre clé
     est masquée en entier. */
  return [...valeurs].sort((a, b) => b.length - a.length);
}

export function masquerSecrets(texte, env = process.env, autres = []) {
  if (typeof texte !== "string" || !texte) return texte;
  let sortie = texte;
  for (const secret of secretsConnus(env, autres)) sortie = sortie.split(secret).join("[masqué]");
  return sortie;
}
