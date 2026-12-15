import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Eye, EyeOff, Plus, RefreshCw, Search,Shield, Trash2,Users, } from "lucide-react";
import { usersService } from "../servicesLayer";
import { canMutateUser, isCurrentUser, userErrorMessage, validateUserForm, } from "../utils/userValidation";
import { isAdmin } from "../auth";

const emptyForm = () => ({
  username: "",
  password: "",
  confirmPassword: "",
  role: "USER",
});
const roleLabel = (role) =>
  role === "ADMIN" ? "Administrateur" : "Lecture seule";

function CreateUserDialog({ onClose, onCreated }) {
  const [form, setForm] = useState(emptyForm);
  const [visible, setVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const dialogRef = useRef(null);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  useEffect(() => {
    const previousFocus = document.activeElement;
    dialogRef.current?.querySelector("input")?.focus();
    return () => previousFocus?.focus?.();
  }, []);
  const errors = validateUserForm(form);

  const close = () => { if (!submitting) { setForm(emptyForm()); onClose(); } };
  
  const submit = async (event) => {
    event.preventDefault();
    setSubmitted(true);
    setError("");
    if (Object.keys(errors).length || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await usersService.create({
        username: form.username,
        password: form.password,
        role: form.role,
      });
      setForm(emptyForm());
      onCreated();
    } catch (cause) {
      setError(userErrorMessage(cause));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };
  const fieldError = (key) => (submitted ? errors[key] : "");
  return (
    <div className="users-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <section ref={dialogRef} className="users-dialog"
        role="dialog" aria-modal="true" aria-labelledby="create-user-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") close();
          if (event.key === "Tab") {
            const controls = [
              ...(dialogRef.current?.querySelectorAll(
                "button:not(:disabled),input:not(:disabled),select:not(:disabled)",
              ) ?? []),
            ];
            const first = controls[0],
              last = controls.at(-1);
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <header>
          <div>
            <span className="eyebrow">NOUVEAU COMPTE</span>
            <h2 id="create-user-title">Ajouter un utilisateur</h2>
            <p>Créez un accès à votre espace de travail.</p>
          </div>
          <button type="button" className="icon-button" aria-label="Fermer" onClick={close}>×</button>
        </header>
        <form onSubmit={submit} noValidate>
          {error && ( <div className="users-inline-error" role="alert"><AlertTriangle size={17}/>{error}</div>)}
          <label className="users-field">
            Nom d’utilisateur
            <input autoFocus autoComplete="username" value={form.username} onBlur={() => setSubmitted(true)}
              aria-invalid={Boolean(fieldError("username"))}
              aria-describedby={ fieldError("username") ? "username-error" : "username-hint"}
              onChange={(event) =>setForm((value) => ({ ...value, username: event.target.value }))}
            />
            <small className={fieldError("username") ? "users-error-text" : ""}
              id={fieldError("username") ? "username-error" : "username-hint"}>
              {fieldError("username") || "3 à 50 caractères : lettres, chiffres, points, tirets ou soulignés."}
            </small>
          </label>
          <label className="users-field">
            Mot de passe
            <span className="users-password">
              <input
                type={visible ? "text" : "password"}
                autoComplete="new-password"
                value={form.password}
                onBlur={() => setSubmitted(true)}
                aria-invalid={Boolean(fieldError("password"))}
                aria-describedby={
                  fieldError("password") ? "password-error" : "password-hint"
                }
                onChange={(event) =>
                  setForm((value) => ({
                    ...value,
                    password: event.target.value,
                  }))
                }
              />
              <button
                type="button"
                aria-label={
                  visible
                    ? "Masquer le mot de passe"
                    : "Afficher le mot de passe"
                }
                onClick={() => setVisible((value) => !value)}
              >
                {visible ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </span>
            <small
              className={fieldError("password") ? "users-error-text" : ""}
              id={fieldError("password") ? "password-error" : "password-hint"}
            >
              {fieldError("password") ||
                "12 à 72 caractères ; jusqu’à 72 octets UTF‑8. Les espaces sont conservés."}
            </small>
          </label>
          <label className="users-field">
            Confirmer le mot de passe
            <input
              type={visible ? "text" : "password"}
              autoComplete="new-password"
              value={form.confirmPassword}
              onBlur={() => setSubmitted(true)}
              aria-invalid={Boolean(fieldError("confirmPassword"))}
              aria-describedby={
                fieldError("confirmPassword") ? "confirm-error" : undefined
              }
              onChange={(event) =>
                setForm((value) => ({
                  ...value,
                  confirmPassword: event.target.value,
                }))
              }
            />
            {fieldError("confirmPassword") && (
              <small id="confirm-error" className="users-error-text">
                {fieldError("confirmPassword")}
              </small>
            )}
          </label>
          <label className="users-field">
            Rôle
            <select
              value={form.role}
              onChange={(event) =>
                setForm((value) => ({ ...value, role: event.target.value }))
              }
            >
              <option value="USER">Lecture seule</option>
              <option value="ADMIN">Administrateur</option>
            </select>
          </label>
          <footer>
            <button className="button secondary" type="button" onClick={close}>
              Annuler
            </button>
            <button
              className="button primary"
              disabled={submitting || Object.keys(errors).length > 0}
              type="submit"
            >
              <Plus size={16} />
              {submitting ? "Création…" : "Créer"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default function UsersPage({ session }) {
  const [users, setUsers] = useState([]),
    [loading, setLoading] = useState(true),
    [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [query, setQuery] = useState(""),
    [role, setRole] = useState("all"),
    [status, setStatus] = useState("all");
  const [creating, setCreating] = useState(false),
    [deleting, setDeleting] = useState(null),
    [busy, setBusy] = useState({});
  const busyRef = useRef(new Set());
  const deleteDialogRef = useRef(null);
  const load = useCallback(async () => {
    try {
      setUsers(await usersService.list());
      setError("");
    } catch (cause) {
      setError(userErrorMessage(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    const startupTimer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(startupTimer);
  }, [load]);
  useEffect(() => {
    if (!deleting) return undefined;
    const previousFocus = document.activeElement;
    deleteDialogRef.current?.querySelector("button")?.focus();
    return () => previousFocus?.focus?.();
  }, [deleting]);
  const filtered = useMemo(
    () =>
      users.filter(
        (user) =>
          user.username.toLowerCase().includes(query.trim().toLowerCase()) &&
          (role === "all" || user.role === role) &&
          (status === "all" || String(user.enabled) === status),
      ),
    [users, query, role, status],
  );
  const counts = useMemo(
    () => ({
      total: users.length,
      admins: users.filter((user) => user.role === "ADMIN").length,
      enabled: users.filter((user) => user.enabled).length,
      disabled: users.filter((user) => !user.enabled).length,
    }),
    [users],
  );
  const act = async (user, kind, operation, success) => {
    if (!isAdmin(session)) {
      setError("Action réservée à l’administrateur");
      return;
    }
    if (!canMutateUser(session, user, kind, operation.value)) {
      setError("Vous ne pouvez pas effectuer cette action sur ce compte.");
      return;
    }
    if (busyRef.current.has(user.id)) return;
    busyRef.current.add(user.id);
    setBusy((value) => ({ ...value, [user.id]: true }));
    setError("");
    setNotice("");
    try {
      await operation.run();
      await load();
      setNotice(success);
    } catch (cause) {
      setError(userErrorMessage(cause));
    } finally {
      busyRef.current.delete(user.id);
      setBusy((value) => ({ ...value, [user.id]: false }));
    }
  };
  const createDone = async () => {
    setCreating(false);
    await load();
    setNotice("Utilisateur créé avec succès.");
  };
  const confirmDelete = async () => {
    const user = deleting;
    if (!user) return;
    setDeleting(null);
    await act(
      user,
      "delete",
      { run: () => usersService.remove(user.id) },
      `Le compte ${user.username} a été supprimé.`,
    );
  };
  return (
    <div className="users-page">
      <div className="page-title">
        <div>
          <div className="eyebrow">ADMINISTRATION</div>
          <h1>Utilisateurs</h1>
          <p>Gérez les accès et les rôles de votre espace de travail.</p>
        </div>
        <button
          className="button primary users-add"
          onClick={() => setCreating(true)}
        >
          <Plus size={17} />
          Ajouter un utilisateur
        </button>
      </div>
      {notice && (
        <div className="users-notice" role="status">
          {notice}
          <button aria-label="Fermer le message" onClick={() => setNotice("")}>
            ×
          </button>
        </div>
      )}
      {error && (
        <div className="users-error" role="alert">
          <AlertTriangle size={18} />
          <span>{error}</span>
          <button
            className="button secondary"
            onClick={() => {
              setRefreshing(true);
              void load();
            }}
          >
            <RefreshCw size={15} />
            Réessayer
          </button>
        </div>
      )}
      <div className="users-stats">
        {[
          ["Total utilisateurs", counts.total, Users],
          ["Administrateurs", counts.admins, Shield],
          ["Comptes actifs", counts.enabled, null],
          ["Comptes inactifs", counts.disabled, null],
        ].map(([title, value, Icon]) => (
          <article className="users-stat" key={title}>
            {Icon && <Icon size={18} />}
            <span>{title}</span>
            <strong>{value}</strong>
          </article>
        ))}
      </div>
      <section className="card users-card">
        <div className="users-card-head">
          <div>
            <h2>Comptes</h2>
            <p>
              {filtered.length} résultat{filtered.length === 1 ? "" : "s"}
            </p>
          </div>
          <button
            className="button secondary"
            onClick={() => {
              setRefreshing(true);
              void load();
            }}
            disabled={refreshing}
          >
            <RefreshCw size={15} className={refreshing ? "spin" : ""} />
            Actualiser
          </button>
        </div>
        <div className="users-filters">
          <label className="users-search">
            <Search size={17} />
            <span className="sr-only">Rechercher un nom d’utilisateur</span>
            <input
              placeholder="Rechercher un utilisateur…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label>
            <span className="sr-only">Filtrer par rôle</span>
            <select
              value={role}
              onChange={(event) => setRole(event.target.value)}
            >
              <option value="all">Tous les rôles</option>
              <option value="ADMIN">Administrateur</option>
              <option value="USER">Lecture seule</option>
            </select>
          </label>
          <label>
            <span className="sr-only">Filtrer par état</span>
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="all">Tous les états</option>
              <option value="true">Actif</option>
              <option value="false">Inactif</option>
            </select>
          </label>
          <button
            className="users-reset"
            onClick={() => {
              setQuery("");
              setRole("all");
              setStatus("all");
            }}
          >
            Réinitialiser
          </button>
        </div>
        {loading ? (
          <div className="users-state">
            <RefreshCw className="spin" />
            Chargement des utilisateurs…
          </div>
        ) : !error && !filtered.length ? (
          <div className="users-state">
            <Users size={28} />
            <strong>
              {users.length ? "Aucun résultat" : "Aucun utilisateur"}
            </strong>
            <span>
              {users.length
                ? "Modifiez les filtres pour afficher des comptes."
                : "Ajoutez le premier utilisateur à cet espace."}
            </span>
          </div>
        ) : (
          <div className="users-table-wrap">
            <table className="users-table">
              <thead>
                <tr>
                  <th scope="col">Utilisateur</th>
                  <th scope="col">Rôle</th>
                  <th scope="col">État du compte</th>
                  <th scope="col">Créé le</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((user) => {
                  const self = isCurrentUser(user, session);
                  const disabled = Boolean(busy[user.id]);
                  return (
                    <tr key={user.id}>
                      <th scope="row">
                        <span className="users-avatar">
                          {user.username.slice(0, 2).toUpperCase()}
                        </span>
                        <span className="users-identity">
                          {user.username}
                          {self && <small>Compte actuel</small>}
                        </span>
                      </th>
                      <td>
                        <select
                          aria-label={`Rôle de ${user.username}`}
                          value={user.role}
                          disabled={disabled || (self && user.role === "ADMIN")}
                          onChange={(event) => {
                            const value = event.target.value;
                            if (
                              window.confirm(
                                `Confirmer le changement du rôle de ${user.username} vers ${roleLabel(value)} ?`,
                              )
                            )
                              void act(
                                user,
                                "role",
                                {
                                  value,
                                  run: () =>
                                    usersService.setRole(user.id, value),
                                },
                                "Rôle modifié avec succès.",
                              );
                            event.target.value = user.role;
                          }}
                        >
                          <option value="ADMIN">Administrateur</option>
                          <option value="USER">Lecture seule</option>
                        </select>
                      </td>
                      <td>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={user.enabled}
                          aria-label={`${user.enabled ? "Désactiver" : "Activer"} le compte ${user.username}`}
                          className={`users-switch ${user.enabled ? "on" : ""}`}
                          disabled={disabled || (self && user.enabled)}
                          onClick={() => {
                            const value = !user.enabled;
                            if (
                              !value &&
                              !window.confirm(
                                `Désactiver le compte ${user.username} ?`,
                              )
                            )
                              return;
                            void act(
                              user,
                              "enabled",
                              {
                                value,
                                run: () =>
                                  usersService.setEnabled(user.id, value),
                              },
                              value ? "Compte activé." : "Compte désactivé.",
                            );
                          }}
                        >
                          <i />
                          {user.enabled ? "Actif" : "Inactif"}
                        </button>
                      </td>
                      <td>
                        {user.createdAt
                          ? new Date(user.createdAt).toLocaleDateString(
                              "fr-FR",
                              { dateStyle: "medium" },
                            )
                          : "—"}
                      </td>
                      <td>
                        <button
                          className="users-delete"
                          aria-label={`Supprimer ${user.username}`}
                          disabled={disabled || self}
                          onClick={() => setDeleting(user)}
                        >
                          <Trash2 size={16} />
                          <span>Supprimer</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {creating && (
        <CreateUserDialog
          onClose={() => setCreating(false)}
          onCreated={createDone}
        />
      )}
      {deleting && (
        <div className="users-dialog-backdrop">
          <section
            ref={deleteDialogRef}
            className="users-dialog users-confirm"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-user-title"
            onKeyDown={(event) => {
              if (event.key === "Escape") setDeleting(null);
              if (event.key === "Tab") {
                const controls = [
                  ...(deleteDialogRef.current?.querySelectorAll(
                    "button:not(:disabled)",
                  ) ?? []),
                ];
                const first = controls[0],
                  last = controls.at(-1);
                if (event.shiftKey && document.activeElement === first) {
                  event.preventDefault();
                  last?.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                  event.preventDefault();
                  first?.focus();
                }
              }
            }}
          >
            <header>
              <div>
                <span className="eyebrow">SUPPRESSION</span>
                <h2 id="delete-user-title">Supprimer cet utilisateur ?</h2>
              </div>
            </header>
            <p>
              Le compte <strong>{deleting.username}</strong> sera définitivement
              supprimé. Cette action est irréversible.
            </p>
            <footer>
              <button
                className="button secondary"
                autoFocus
                onClick={() => setDeleting(null)}
              >
                Annuler
              </button>
              <button className="button danger" onClick={confirmDelete}>
                <Trash2 size={16} />
                Supprimer
              </button>
            </footer>
          </section>
        </div>
      )}
    </div>
  );
}
