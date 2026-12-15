export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,50}$/;

export function validateUserForm(form) {
  const errors = {};
  if (!form.username) errors.username = "Le nom d’utilisateur est obligatoire.";
  else if (!USERNAME_PATTERN.test(form.username)) errors.username = "3 à 50 caractères : lettres, chiffres, points, tirets et soulignés uniquement.";
  if (!form.password) errors.password = "Le mot de passe est obligatoire.";
  else if (form.password.length < 12 || form.password.length > 72 || new TextEncoder().encode(form.password).length > 72) {
    errors.password = "Le mot de passe doit contenir 12 à 72 caractères et au maximum 72 octets UTF‑8.";
  }
  if (form.confirmPassword !== form.password) errors.confirmPassword = "La confirmation ne correspond pas au mot de passe.";
  if (!['ADMIN', 'USER'].includes(form.role)) errors.role = "Sélectionnez un rôle valide.";
  return errors;
}

export function isCurrentUser(user, session) {
  return Boolean(user?.username && session?.username && user.username === session.username);
}

export function canMutateUser(session, user, action, nextValue) {
  if (session?.role !== 'ADMIN') return false;
  if (!isCurrentUser(user, session)) return true;
  if (action === 'delete' || (action === 'enabled' && nextValue === false) || (action === 'role' && nextValue === 'USER')) return false;
  return true;
}

export function userErrorMessage(error) {
  const status = error?.response?.status ?? error?.status;
  if (status === 400) return "Les données sont invalides ou cette action n’est pas autorisée pour ce compte.";
  if (status === 401) return "Votre session a expiré. Veuillez vous reconnecter.";
  if (status === 403) return "Action réservée à l’administrateur";
  if (status === 404) return "Cet utilisateur est introuvable.";
  if (status === 409) return "Ce nom d’utilisateur est déjà utilisé.";
  if (status >= 500) return "Une erreur serveur empêche cette opération. Réessayez plus tard.";
  return error?.code === 'ECONNABORTED' ? "Le serveur met trop de temps à répondre." : "Impossible de joindre le serveur. Vérifiez votre connexion.";
}
