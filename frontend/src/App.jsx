/* eslint-disable react-hooks/set-state-in-effect */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {BrowserRouter, NavLink,Route, Routes,useLocation, Navigate,} from "react-router-dom";
import { Activity,AlertTriangle, BarChart3, Bell, ChevronLeft, ChevronRight,CircleHelp,Cloud,Database,Download,Edit2,LayoutDashboard,MapPin, Menu,Plus, RefreshCw, Search,Server,SlidersHorizontal,Users,Wifi,WifiOff,X,} from "lucide-react";
import {Area,AreaChart,CartesianGrid,Cell,Pie,PieChart,ReferenceDot,ResponsiveContainer,Tooltip,XAxis,YAxis, } from "recharts";
import { API_BASE_URL, devicesService, measurementsService, alertsService, apiErrorMessage, } from "./servicesLayer";
import { createAutoRefreshController } from "./utils/autoRefreshController";
import { buildChartPoints, findAlertMarkers, normalizeMeasurementTypes, paginateRows, sampleChartPoints, toLocalDateTimeInput } from "./utils/measurementData";
import { useSession, clearSession, isAdmin, requireAdmin } from "./auth";
import Login from "./Login";
import { validateSensor } from "./utils/sensorValidation";
import { createMeasurementsCsv, swaggerUrl } from "./utils/csvExport";
import AlertThresholds from "./components/AlertThresholds";
import "./App.css";

const UsersPage = lazy(() => import("./pages/UsersPage"));
const DeviceCommandsDialog = lazy(() => import("./components/DeviceCommandsDialog"));

const labels = {
  temperature: "Température", 
  humidity: "Humidité",
  pressure: "Pression",
  co2: "CO₂",
  water_volume: "Volume d’eau",
  presence: "Présence",
};
const nav = [
  ["/dashboard", "Vue d’ensemble", LayoutDashboard],
  ["/capteurs", "Capteurs", Activity],
  ["/appareils", "Appareils", Server],
  ["/alertes", "Alertes", Bell],
  ["/donnees", "Données", BarChart3],
];
const stamp = (s) => s ? new Date(s).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short",}) : "—";

function latestMeasurements(devices) {
  return devices.flatMap((device) => (device.lastMeasurements || []).map((measurement) => ({
    ...measurement,
    deviceId: device.deviceId,
    measuredAt: measurement.measuredAt || measurement.timestamp || device.lastSeenAt,
  }))).filter((measurement) => measurement.measuredAt);
}

function mergeMeasurements(existing, incoming) {
  const merged = new Map(existing.map((measurement) => [
    `${measurement.deviceId}\u0000${measurement.type}\u0000${measurement.measuredAt || measurement.timestamp}`,
    measurement,
  ]));
  incoming.forEach((measurement) => merged.set(
    `${measurement.deviceId}\u0000${measurement.type}\u0000${measurement.measuredAt || measurement.timestamp}`,
    measurement,
  ));
  return [...merged.values()].sort((a, b) =>
    (a.measuredAt || a.timestamp || "").localeCompare(b.measuredAt || b.timestamp || ""),
  );
}

function sameAlertRecords(current, incoming) {
  if (current === incoming) return true;
  if (!Array.isArray(incoming) || current.length !== incoming.length) return false;
  const fields = ["id", "deviceId", "deviceName", "type", "value", "unit", "severity", "triggeredAt"];
  return current.every((alert, index) => fields.every((field) => alert[field] === incoming[index]?.[field]));
}

function Layout({ children, alertCount }) {
  const loc = useLocation(),
    [open, setOpen] = useState(false),
    session = useSession();
  const visibleNav = isAdmin(session) ? [...nav, ["/utilisateurs", "Utilisateurs", Users]] : nav;
  const active = visibleNav.find((n) => n[0] === loc.pathname);
  return (
    <div className="shell">
      <aside className={`sidebar ${open ? "sidebar-open" : ""}`}>
        <div className="brand">
          <span className="brand-icon"> <Cloud size={21} /></span>
          <span> iot<span className="brand-light">cloud</span> <small>MANAGER</small> </span>
          <button className="icon-button close-nav" onClick={() => setOpen(false)}> <X /> </button>
        </div>
        <div className="workspace-label">ESPACE DE TRAVAIL</div>
        <nav>
          {visibleNav.map(([to, title, Icon]) => (
            <NavLink key={to} to={to} onClick={() => setOpen(false)} className={({ isActive }) => `nav-link ${isActive ? "selected" : ""}`}>
              <Icon size={18}/> <span>{title}</span> {title === "Alertes" && <b className="nav-count">{alertCount}</b>}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="connection">
            <i /> Mode {devicesService.mode === "api" ? "API" : "démonstration"}
            <span>{devicesService.mode === "api" ? "Spring Boot" : "Local"} </span>
          </div>
          <a className="nav-link help" href={swaggerUrl(API_BASE_URL, window.location.origin)} target="_blank" rel="noopener noreferrer"> <CircleHelp size={18} /> Documentation API (Swagger) </a>
          <div className="user">
            <div className="avatar"> {(session?.username || "U").slice(0, 2).toUpperCase()} </div>
            <div> {session?.username} <small>{session?.role === "ADMIN" ? "Administrateur" : session?.role === "USER" ? "Lecture seule" : "Accès limité"}</small></div>
            <button
              className="more"
              onClick={() => {
                clearSession();
                window.location.assign("/login");
              }}
            >
              Déconnexion
            </button>
          </div>
        </div>
      </aside>
      {open && (
        <button
          aria-label="Fermer le menu"
          className="scrim"
          onClick={() => setOpen(false)}
        />
      )}
      
      <main className="main">
        <header className="topbar">
          <button
            className="icon-button menu-button"
            onClick={() => setOpen(true)}
          >
            <Menu />
          </button>
          <div className="breadcrumbs">
            Espace de travail <span>/</span>{" "}
            <strong>{active?.[1] || "Page introuvable"}</strong>
          </div>
          <div className="top-actions">
            <span className="live-dot" />
            Système opérationnel
            <button className="icon-button" aria-label="Notifications">
              <Bell size={18} />
              <i className="notification-dot" />
            </button>
            <div className="avatar top-avatar">
              {(session?.username || "U").slice(0, 2).toUpperCase()}
            </div>
          </div>
        </header>
        <div className="content">{children}</div>
      </main>
    </div>
  );
}
function PageTitle({ eyebrow, title, description, action }) {
  return (
    <div className="page-title">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}
function Card({ title, meta, children, className = "" }) {
  return (
    <section className={`card ${className}`}>
      <div className="card-head">
        <h2>{title}</h2>
        {meta && <span>{meta}</span>}
      </div>
      {children}
    </section>
  );
}
function Badge({ status }) {
  const key = String(status ?? "").toLowerCase();
  const text =
    {
      online: "En ligne",
      offline: "Hors ligne",
      active: "Active",
      resolved: "Résolue",
      warning: "Avertissement",
      critical: "Critique",
      danger: "Critique",
      info: "Information",
      unknown: "Inconnu",
    }[key] ||
    status ||
    "Inconnu";
  return (
    <span className={`badge ${key}`}>
      <i />
      {text}
    </span>
  );
}
function Chart({ rows, devices, type, unit, height = 260 }) {
  const matching = useMemo(
    () =>
      rows
        .filter(
          (row) =>
            row.type === type &&
            row.unit === unit &&
            row.measuredAt &&
            Number.isFinite(Number(row.value)),
        )
        .sort((a, b) => a.measuredAt.localeCompare(b.measuredAt)),
    [rows, type, unit],
  );
  const series = useMemo(
    () => [...new Set(matching.map((row) => row.deviceId))],
    [matching],
  );
  const points = useMemo(() => {
    const byTime = new Map();
    matching.forEach((row) => {
      const point = byTime.get(row.measuredAt) || { time: row.measuredAt };
      point[row.deviceId] = Number(row.value);
      byTime.set(row.measuredAt, point);
    });
    return [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time));
  }, [matching]);
  const colors = [
    "#3478ed",
    "#10b981",
    "#f59e0b",
    "#8b5cf6",
    "#e35b51",
    "#06b6d4",
  ];
  return (
    <>
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart
          data={points}
          margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
        >
          <CartesianGrid stroke="#edf1f6" vertical={false} />
          <XAxis
            dataKey="time"
            tickFormatter={(v) =>
              new Date(v).toLocaleTimeString("fr-FR", { hour: "2-digit" })
            }
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 11, fill: "#94a3b8" }}
          />
          <YAxis
            domain={["auto", "auto"]}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 11, fill: "#94a3b8" }}
          />
          <Tooltip
            labelFormatter={(v) => stamp(v)}
            formatter={(v, name) => [
              `${v} ${unit}`,
              devices.find((d) => d.deviceId === name)?.name || name,
            ]}
          />
          {series.map((deviceId, index) => (
            <Area
              key={deviceId}
              type="monotone"
              dataKey={deviceId}
              name={deviceId}
              stroke={colors[index % colors.length]}
              strokeWidth={2}
              fill="none"
              connectNulls
              activeDot={{ r: 4 }}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
      <div className="legend">
        {series.map((deviceId, index) => (
          <span key={deviceId}>
            <i style={{ background: colors[index % colors.length] }} />
            {devices.find((d) => d.deviceId === deviceId)?.name || deviceId}
          </span>
        ))}
      </div>
    </>
  );
}
function Dashboard({
  devices,
  alerts,
  history,
  types,
  loading,
  error,
  onRefresh,
  refreshing,
  updatedAt,
}) {
  const online = devices.filter((d) => d.status === "online").length,
    offline = devices.filter((d) => d.status === "offline").length,
    unknown = devices.filter(
      (d) => !["online", "offline"].includes(d.status),
    ).length;
  const knownTypes = types
    .map((item) => (typeof item === "string" ? item : item.type || item.name))
    .filter(Boolean);
  const [selectedType, setSelectedType] = useState("");
  const type = knownTypes.includes(selectedType)
    ? selectedType
    : knownTypes[0] || "";
  const compatibleUnits = [
    ...new Set(
      history
        .filter((row) => row.type === type && row.unit)
        .map((row) => row.unit),
    ),
  ];
  const [selectedUnit, setSelectedUnit] = useState("");
  const unit = compatibleUnits.includes(selectedUnit)
    ? selectedUnit
    : compatibleUnits[0] || "";
  const chartRows = history.filter(
    (row) => row.type === type && row.unit === unit,
  );
  const average = chartRows.length
    ? chartRows.reduce((sum, row) => sum + Number(row.value || 0), 0) /
      chartRows.length
    : null;
  const pie = [
    { name: "En ligne", value: online, color: "#10b981" },
    { name: "Hors ligne", value: offline, color: "#cbd5e1" },
    { name: "Inconnu", value: unknown, color: "#94a3b8" },
  ];
  const latest = devices
    .flatMap((device) =>
      (device.lastMeasurements || []).map((measurement) => ({
        ...measurement,
        deviceId: device.deviceId,
        deviceName: device.name,
        measuredAt: measurement.measuredAt || measurement.timestamp,
      })),
    )
    .sort((a, b) => (b.measuredAt || "").localeCompare(a.measuredAt || ""));
  const recentAlerts = [...alerts]
    .sort((a, b) => (b.triggeredAt || "").localeCompare(a.triggeredAt || ""))
    .slice(0, 4);
  return (
    <>
      <PageTitle
        eyebrow="VOTRE INFRASTRUCTURE"
        title="Vue d’ensemble"
        description="Suivez l’activité de votre parc IoT en temps réel."
        action={
          <button className="button secondary refresh" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw size={14} />{" "}
            {updatedAt ? `Actualisé ${stamp(updatedAt)}` : "Actualiser"}
          </button>
        }
      />
      {error && (
        <div className="error-state">
          <AlertTriangle />
          {error}
          <button className="button secondary" onClick={onRefresh}>
            Réessayer
          </button>
        </div>
      )}
      {loading && !devices.length ? (
        <div className="load-state">
          <RefreshCw className="spin" />
          Chargement du tableau de bord…
        </div>
      ) : (
        <>
          <div className="stats-grid">
            {[
              [
                "Capteurs enregistrés",
                devices.length,
                "Sur l’ensemble du parc",
                Server,
                "blue",
              ],
              [
                "Capteurs en ligne",
                online,
                `${devices.length ? Math.round((online / devices.length) * 100) : 0}% du parc connecté`,
                Wifi,
                "green",
              ],
              [
                "Capteurs hors ligne",
                offline,
                "État de connexion",
                WifiOff,
                "slate",
              ],
              ["Statut inconnu", unknown, "À vérifier", Database, "slate"],
              [
                "Alertes enregistrées",
                alerts.length,
                "Historique du Backend",
                AlertTriangle,
                "amber",
              ],
            ].map(([title, value, caption, Icon, color]) => (
              <div className="stat-card" key={title}>
                <div className={`stat-icon ${color}`}>
                  <Icon size={19} />
                </div>
                <span>{title}</span>
                <strong>{value}</strong>
                <small>{caption}</small>
              </div>
            ))}
          </div>
          <div className="dashboard-grid">
            <Card
              title="Historique des mesures"
              meta={type ? labels[type] || type : "Mesures historiques"}
            >
              <div className="chart-summary">
                <strong>
                  {average === null ? "—" : `${average.toFixed(1)} ${unit}`}
                </strong>
                <span className="trend">
                  {type ? labels[type] || type : "Aucune mesure"}
                </span>
                <select
                  aria-label="Type de mesure du graphique"
                  value={type}
                  onChange={(e) => setSelectedType(e.target.value)}
                >
                  {knownTypes.map((t) => (
                    <option key={t} value={t}>
                      {labels[t] || t}
                    </option>
                  ))}
                </select>
                {compatibleUnits.length > 1 && (
                  <select
                    aria-label="Unité du graphique"
                    value={unit}
                    onChange={(e) => setSelectedUnit(e.target.value)}
                  >
                    {compatibleUnits.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {chartRows.length ? (
                <Chart
                  rows={history}
                  devices={devices}
                  type={type}
                  unit={unit}
                />
              ) : (
                <div className="empty">
                  <BarChart3 size={28} />
                  <b>Aucune mesure historique</b>
                  <span>
                    Les mesures apparaîtront après réception par le Backend.
                  </span>
                </div>
              )}
            </Card>
            <Card title="État des capteurs" meta="En temps réel">
              <div className="donut-wrap">
                <ResponsiveContainer width="100%" height={175}>
                  <PieChart>
                    <Pie
                      data={pie}
                      dataKey="value"
                      innerRadius={56}
                      outerRadius={76}
                      paddingAngle={4}
                      stroke="none"
                    >
                      {pie.map((p) => (
                        <Cell key={p.name} fill={p.color} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
                <div className="donut-center">
                  <strong>{devices.length}</strong>
                  <span>capteurs</span>
                </div>
              </div>
              <div className="legend">
                <span>
                  <i className="lg-green" />
                  En ligne <b>{online}</b>
                </span>
                <span>
                  <i className="lg-grey" />
                  Hors ligne <b>{offline}</b>
                </span>
                <span>
                  <i style={{ background: "#94a3b8" }} />
                  Inconnu <b>{unknown}</b>
                </span>
              </div>
            </Card>
            <Card
              title="Alertes récentes"
              meta="Historique"
              className="table-card"
            >
              <div className="simple-list">
                {recentAlerts.map((alert, index) => (
                  <div
                    className="simple-row"
                    key={
                      alert.id ??
                      `${alert.deviceId}-${alert.triggeredAt}-${index}`
                    }
                  >
                    <div
                      className={`alert-icon ${(alert.severity || "WARNING").toLowerCase()}`}
                    >
                      <AlertTriangle size={16} />
                    </div>
                    <div className="grow">
                      <b>
                        {labels[alert.type] || alert.type || "Alerte"} ·{" "}
                        {alert.value ?? "—"} {alert.unit || ""}
                      </b>
                      <small>
                        {alert.deviceName || alert.deviceId} ·{" "}
                        {stamp(alert.triggeredAt)}
                      </small>
                    </div>
                    <Badge status={alert.severity || "WARNING"} />
                  </div>
                ))}
              </div>
              {!recentAlerts.length && !loading && (
                <div className="empty">
                  <Bell size={24} />
                  <b>Aucune alerte enregistrée</b>
                </div>
              )}
            </Card>
            <Card
              title="Dernières mesures"
              meta="Par capteur"
              className="table-card"
            >
              <div className="simple-list">
                {latest.map((measurement, index) => (
                  <div
                    className="simple-row"
                    key={`${measurement.deviceId}-${measurement.type}-${index}`}
                  >
                    <div className="measure-icon">
                      <Activity size={16} />
                    </div>
                    <div className="grow">
                      <b>{labels[measurement.type] || measurement.type}</b>
                      <small>
                        {measurement.deviceName || measurement.deviceId} ·{" "}
                        {stamp(measurement.measuredAt)}
                      </small>
                    </div>
                    <strong className="reading">
                      {measurement.value ?? "—"} {measurement.unit || ""}
                    </strong>
                  </div>
                ))}
              </div>
              {!latest.length && !loading && (
                <div className="empty">
                  <Activity size={24} />
                  <b>Aucune dernière mesure disponible</b>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
function SensorForm({ initial, onClose, onSave, devices }) {
  const editing = !!initial;
  const [form, setForm] = useState(
    initial
      ? { ...initial, measurementTypes: initial.measurementTypes || [] }
      : {
          deviceId: "",
          name: "",
          location: "",
          description: "",
          intervalSec: 5,
          enabled: true,
          measurementTypes: [],
        },
  );
  const [errors, setErrors] = useState({}),
    [saving, setSaving] = useState(false),
    [serverError, setServerError] = useState("");
  const change = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: "" }));
  };
  const submit = async (e) => {
    e.preventDefault();
    const next = validateSensor(form, devices, editing);
    if (Object.keys(next).length) {
      setErrors(next);
      return;
    }
    setSaving(true);
    setServerError("");
    try {
      await onSave({ ...form, intervalSec: Number(form.intervalSec) });
      onClose();
    } catch (err) {
      setServerError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="form-title"
      >
        <div className="modal-head">
          <div>
            <div className="eyebrow">GESTION DU PARC</div>
            <h2 id="form-title">
              {editing ? "Modifier le capteur" : "Ajouter un capteur"}
            </h2>
            <p>Renseignez les informations de votre appareil.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Fermer">
            <X />
          </button>
        </div>
        <form onSubmit={submit} noValidate>
          <div className="form-grid">
            <label className="field full">
              Identifiant du capteur <span>*</span>
              <input
                value={form.deviceId}
                disabled={editing}
                placeholder="ex. sensor-room-13"
                onChange={(e) => change("deviceId", e.target.value)}
              />
              {errors.deviceId && (
                <small className="field-error">{errors.deviceId}</small>
              )}
            </label>
            <label className="field">
              Nom du capteur <span>*</span>
              <input
                value={form.name}
                placeholder="ex. Salle serveur"
                onChange={(e) => change("name", e.target.value)}
              />
              {errors.name && (
                <small className="field-error">{errors.name}</small>
              )}
            </label>
            <label className="field">
              Emplacement
              <input
                value={form.location || ""}
                placeholder="ex. Bâtiment A"
                onChange={(e) => change("location", e.target.value)}
              />
            </label>
            <label className="field full">
              Description
              <textarea
                value={form.description || ""}
                rows="2"
                placeholder="Informations complémentaires"
                onChange={(e) => change("description", e.target.value)}
              />
            </label>
            <label className="field">
              Intervalle (secondes) <span>*</span>
              <input
                type="number"
                min="1"
                max="3600"
                step="1"
                value={form.intervalSec}
                onChange={(e) => change("intervalSec", e.target.value)}
              />
              {errors.intervalSec && (
                <small className="field-error">{errors.intervalSec}</small>
              )}
            </label>
            <label className="toggle-field">
              <span>
                <b>Capteur activé</b>
                <small>Autoriser l’envoi de mesures</small>
              </span>
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => change("enabled", e.target.checked)}
              />
            </label>
          </div>
          {serverError && (
            <div className="form-error">
              <AlertTriangle size={17} />
              {serverError}
            </div>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="button secondary"
              onClick={onClose}
            >
              Annuler
            </button>
            <button className="button primary" disabled={saving}>
              {saving
                ? "Enregistrement…"
                : editing
                  ? "Enregistrer les modifications"
                  : "Ajouter le capteur"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
function Sensors({ devices, reload, error, refreshing, onDeviceRefresh }) {
  const session = useSession();
  const canManage = isAdmin(session);
  const [query, setQuery] = useState(""),
    [status, setStatus] = useState("all"),
    [place, setPlace] = useState("all"),
    [page, setPage] = useState(1),
    [editing, setEditing] = useState(null),
    [adding, setAdding] = useState(false),
    [commandDevice, setCommandDevice] = useState(null),
    [notice, setNotice] = useState("");
  const pageSize = 8;
  const places = [...new Set(devices.map((d) => d.location).filter(Boolean))];
  const filtered = devices.filter(
    (d) =>
      `${d.deviceId} ${d.name} ${d.location}`
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (status === "all" || d.status === status) &&
      (place === "all" || d.location === place),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
  const save = async (form) => {
    requireAdmin(session);
    if (editing) await devicesService.update(editing.id, form);
    else await devicesService.create(form);
    await reload();
    setNotice(
      editing ? "Capteur modifié avec succès." : "Capteur ajouté avec succès.",
    );
    setTimeout(() => setNotice(""), 4000);
  };
  return (
    <>
      <PageTitle
        eyebrow="GESTION DU PARC"
        title="Capteurs"
        description="Gérez vos capteurs et suivez leur état de connexion."
        action={canManage && (
          <button className="button primary" onClick={() => setAdding(true)}>
            <Plus size={17} /> Ajouter un capteur
          </button>
        )}
      />
      {error && <div className="error-state"><AlertTriangle />{error}<button className="button secondary" onClick={reload} disabled={refreshing}>Réessayer</button></div>}
      {notice && <div className="success-banner">{notice}</div>}
      <section className="card inventory">
        <div className="inventory-head">
          <div>
            <h2>Inventaire des capteurs</h2>
            <p>
              {filtered.length} appareil{filtered.length > 1 ? "s" : ""} dans
              votre parc
            </p>
          </div>
          <button className="button secondary refresh" onClick={reload} disabled={refreshing}>
            <RefreshCw size={15} /> Actualiser
          </button>
        </div>
        <div className="filters">
          <label className="search">
            <Search size={17} />
            <input
              value={query}
              placeholder="Rechercher un capteur…"
              onChange={(e) => {
                setPage(1);
                setQuery(e.target.value);
              }}
            />
          </label>
          <select
            aria-label="Filtrer par statut"
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value);
            }}
          >
            <option value="all">Tous les statuts</option>
            <option value="online">En ligne</option>
            <option value="offline">Hors ligne</option>
          </select>
          <select
            aria-label="Filtrer par emplacement"
            value={place}
            onChange={(e) => {
              setPage(1);
              setPlace(e.target.value);
            }}
          >
            <option value="all">Tous les emplacements</option>
            {places.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <SlidersHorizontal size={17} className="filter-icon" />
        </div>
        <div className="table-scroll">
          <table className="sensor-table">
            <thead>
              <tr>
                <th>CAPTEUR</th>
                <th>EMPLACEMENT</th>
                <th>MESURES</th>
                <th>DERNIÈRE MESURE</th>
                <th>STATUT</th>
                <th>ACTIVÉ</th>
                <th>DERNIÈRE COMMUNICATION</th>
                <th>COMMANDES ET ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((d) => {
                return (
                  <tr key={d.deviceId}>
                    <td>
                      <div className="device-name">
                        <span className="device-mini">
                          <Activity size={16} />
                        </span>
                        <span>
                          <b>{d.name}</b>
                          <small>{d.deviceId}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className="location">
                        <MapPin size={14} />
                        {d.location || "—"}
                      </span>
                    </td>
                    <td>
                      <div className="type-list">
                        {d.measurementTypes?.map((t) => (
                          <span key={t}>{labels[t]}</span>
                        ))}
                      </div>
                    </td>
                    <td>
                      <div className="measurement-list">
                        {(d.lastMeasurements || []).map((m, i) => (
                          <span key={m.type + i}>
                            {labels[m.type] || m.type}: {m.value} {m.unit} ·{" "}
                            {m.timestamp}
                          </span>
                        ))}
                      </div>
                      {!d.lastMeasurements?.length ? "—" : null}
                    </td>
                    <td>
                      <Badge status={d.status} />
                    </td>
                    <td>
                      <span className={`enabled ${d.enabled ? "yes" : ""}`}>
                        <i />
                        {d.enabled ? "Activé" : "Désactivé"}
                      </span>
                    </td>
                    <td className="date-cell">{stamp(d.lastSeenAt)}</td>
                    <td>
                      {canManage && <div className="sensor-actions">
                      <button
                        className="edit-button"
                        aria-label={`Modifier ${d.name}`}
                        onClick={() => { requireAdmin(session); setEditing(d); }}
                      >
                        <Edit2 size={16} />
                      </button>
                      <button
                        className="edit-button"
                        onClick={() => { try { requireAdmin(session); setCommandDevice(d); } catch (e) { setNotice(apiErrorMessage(e)); } }}
                      >
                        Commandes
                      </button>
                      <button
                        className="edit-button"
                        aria-label={`${d.enabled ? "Désactiver" : "Activer"} administrativement ${d.name}`}
                        onClick={async () => {
                          try { requireAdmin(session); } catch (e) { setNotice(apiErrorMessage(e)); return; }
                          try {
                            await devicesService.setEnabled(d.id, !d.enabled);
                            await reload();
                          } catch (e) {
                            setNotice(apiErrorMessage(e));
                          }
                        }}
                      >
                        {d.enabled ? "Désactiver (admin)" : "Activer (admin)"}
                      </button>
                      <button
                        className="edit-button"
                        aria-label={`Supprimer ${d.name}`}
                        onClick={async () => {
                          try { requireAdmin(session); } catch (e) { setNotice(apiErrorMessage(e)); return; }
                          if (window.confirm(`Supprimer ${d.name} ?`)) {
                            try {
                              await devicesService.remove(d.id);
                              await reload();
                            } catch (e) {
                              setNotice(apiErrorMessage(e));
                            }
                          }
                        }}
                      >
                        Supprimer
                      </button>
                      </div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!filtered.length && (
            <div className="empty">
              <Database size={28} />
              <b>Aucun capteur trouvé</b>
              <span>Modifiez vos filtres ou ajoutez un nouveau capteur.</span>
            </div>
          )}
        </div>
        <div className="pagination">
          <span>
            Affichage de {filtered.length ? (page - 1) * pageSize + 1 : 0} à{" "}
            {Math.min(page * pageSize, filtered.length)} sur {filtered.length}{" "}
            capteurs
          </span>
          <div>
            <button
              disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}
              aria-label="Page précédente"
            >
              <ChevronLeft size={16} />
            </button>
            <b>{page}</b>
            <span>sur {pages}</span>
            <button
              disabled={page === pages}
              onClick={() => setPage((p) => p + 1)}
              aria-label="Page suivante"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </section>
      {canManage && (adding || editing) && (
        <SensorForm
          initial={editing}
          devices={devices}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          onSave={save}
        />
      )}
      {canManage && commandDevice && <Suspense fallback={<div className="load-state" role="status"><RefreshCw className="spin" />Chargement des commandes…</div>}><DeviceCommandsDialog device={devices.find(device => device.id === commandDevice.id) || commandDevice} session={session} onClose={() => setCommandDevice(null)} onDeviceRefresh={onDeviceRefresh} /></Suspense>}
    </>
  );
}
function Devices({ devices }) {
  return (
    <>
      <PageTitle
        eyebrow="GESTION DU PARC"
        title="Appareils"
        description="Inventaire technique de vos appareils connectés."
      />
      <div className="stats-grid compact-stats">
        <div className="stat-card">
          <span>Appareils recensés</span>
          <strong>{devices.length}</strong>
          <small>Réutilise le parc des capteurs</small>
        </div>
        <div className="stat-card">
          <span>Firmware simulé</span>
          <strong className="stat-word">sim-1.0.0</strong>
          <small>Version observée</small>
        </div>
        <div className="stat-card">
          <span>Activés</span>
          <strong>{devices.filter((d) => d.enabled).length}</strong>
          <small>Indépendant du statut réseau</small>
        </div>
      </div>
      <section className="card inventory">
        <div className="inventory-head">
          <div>
            <h2>Parc des appareils</h2>
            <p>Informations techniques et état</p>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>APPAREIL</th>
                <th>IDENTIFIANT</th>
                <th>FIRMWARE</th>
                <th>INTERVALLE</th>
                <th>STATUT</th>
                <th>ACTIVÉ</th>
                <th>DERNIÈRE COMMUNICATION</th>
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.deviceId}>
                  <td>
                    <b>{d.name}</b>
                  </td>
                  <td>
                    <code>{d.deviceId}</code>
                  </td>
                  <td>{d.firmware}</td>
                  <td>{d.intervalSec} s</td>
                  <td>
                    <Badge status={d.status} />
                  </td>
                  <td>{d.enabled ? "Oui" : "Non"}</td>
                  <td className="date-cell">{stamp(d.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
function Alerts({ devices, alerts, error, loading, refreshing, onRefresh, session, types, typesError }) {
  const [device, setDevice] = useState("all"),
    [severity, setSeverity] = useState("all"),
    [tab, setTab] = useState("history");
  const admin = isAdmin(session);
  const handleTabKeyDown = (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextTab = event.key === "Home" ? "history" : event.key === "End" ? "thresholds" : tab === "history" ? "thresholds" : "history";
    setTab(nextTab);
    requestAnimationFrame(() => document.getElementById(`alerts-tab-${nextTab}`)?.focus());
  };
  const normalizedAlerts = alerts.map((a) => ({ ...a, severity: a.severity || "WARNING" }));
  const deviceAlerts = device === "all"
    ? normalizedAlerts
    : normalizedAlerts.filter((alert) => alert.deviceId === device);
  const visible = deviceAlerts.filter(
      (a) =>
        severity === "all" || String(a.severity).toUpperCase() === severity,
    ),
    severities = [
      ...new Set(
        deviceAlerts.map((a) => String(a.severity || "WARNING").toUpperCase()),
      ),
    ];
  return (
    <>
      <PageTitle
        eyebrow="SURVEILLANCE"
        title="Alertes"
        description="Consultez les alertes déclenchées par les mesures des capteurs."
      />
      {admin && <div className="alert-tabs" role="tablist" aria-label="Sections des alertes" onKeyDown={handleTabKeyDown}>
        <button id="alerts-tab-history" role="tab" aria-controls="alerts-panel-history" tabIndex={tab === "history" ? 0 : -1} aria-selected={tab === "history"} className={tab === "history" ? "selected" : ""} onClick={() => setTab("history")}>Historique</button>
        <button id="alerts-tab-thresholds" role="tab" aria-controls="alerts-panel-thresholds" tabIndex={tab === "thresholds" ? 0 : -1} aria-selected={tab === "thresholds"} className={tab === "thresholds" ? "selected" : ""} onClick={() => setTab("thresholds")}>Seuils d’alerte</button>
      </div>}
      {admin && tab === "thresholds" ? <div id="alerts-panel-thresholds" role="tabpanel" aria-labelledby="alerts-tab-thresholds" tabIndex={0}><AlertThresholds devices={devices} types={types} typesError={typesError} onRetryTypes={onRefresh} /></div> : <section id={admin ? "alerts-panel-history" : undefined} role={admin ? "tabpanel" : undefined} aria-labelledby={admin ? "alerts-tab-history" : undefined} tabIndex={admin ? 0 : undefined} className="card inventory">
        <div className="inventory-head">
          <div>
            <h2>Historique des alertes</h2>
            <p>
              {visible.length} alerte{visible.length === 1 ? "" : "s"} dans
              l’historique
            </p>
          </div>
          <button className="button secondary refresh" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw size={15} /> Actualiser
          </button>
        </div>
        <div className="filters">
          <select
            aria-label="Filtrer par capteur"
            value={device}
            onChange={(e) => setDevice(e.target.value)}
          >
            <option value="all">Tous les capteurs</option>
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filtrer par gravité"
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
          >
            <option value="all">Toutes les gravités</option>
            {severities.map((s) => (
              <option key={s} value={s}>
                {{
                  WARNING: "Avertissement",
                  CRITICAL: "Critique",
                  INFO: "Information",
                }[s] || s}
              </option>
            ))}
          </select>
          <SlidersHorizontal size={17} className="filter-icon" />
        </div>
        {error && (
          <div className="error-state">
            <AlertTriangle />
            {error}
            <button className="button secondary" onClick={onRefresh} disabled={refreshing}>
              Réessayer
            </button>
          </div>
        )}
        {loading && !deviceAlerts.length ? (
          <div className="load-state">
            <RefreshCw className="spin" />
            Chargement des alertes…
          </div>
        ) : (
          <div className="table-scroll">
            <table className="alert-table">
              <thead>
                <tr>
                  <th>TYPE</th>
                  <th>CAPTEUR</th>
                  <th>VALEUR</th>
                  <th>GRAVITÉ</th>
                  <th>DÉCLENCHÉE LE</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((a, i) => (
                  <tr key={a.id ?? `${a.deviceId}-${a.triggeredAt}-${i}`}>
                    <td>
                      <b>{labels[a.type] || a.type || "—"}</b>
                    </td>
                    <td>
                      <span>{a.deviceName || a.deviceId}</span>
                      <small>{a.deviceId}</small>
                    </td>
                    <td>
                      {a.value ?? "—"} {a.unit || ""}
                    </td>
                    <td>
                      <Badge status={a.severity || "WARNING"} />
                    </td>
                    <td className="date-cell">{stamp(a.triggeredAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!visible.length && (
              <div className="empty">
                <Bell size={28} />
                <b>Aucune alerte trouvée</b>
                <span>
                {deviceAlerts.length
                    ? "Modifiez le filtre de gravité."
                    : "Aucune alerte dans l’historique."}
                </span>
              </div>
            )}
          </div>
        )}
      </section>
      }
    </>
  );
}
function DataPage({ devices, types, alerts, typesError, typesLoading, onRetryTypes }) {
  const typeOptions = useMemo(() => normalizeMeasurementTypes(types), [types]);
  const availableDevices = Array.isArray(devices) ? devices.filter((item) => item?.deviceId) : [];
  const [type, setType] = useState("");
  const [device, setDevice] = useState("all");
  const [end, setEnd] = useState(() => toLocalDateTimeInput(new Date()));
  const [start, setStart] = useState(() => toLocalDateTimeInput(new Date(Date.now() - 24 * 60 * 60 * 1000)));
  const [rows, setRows] = useState([]);
  const [loadedFilterKey, setLoadedFilterKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryVersion, setRetryVersion] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [exportEmpty, setExportEmpty] = useState(false);
  const deviceIds = availableDevices.map((item) => item.deviceId).join("\u0000");
  const filterKey = `${device}\u0000${type}\u0000${start}\u0000${end}`;

  useEffect(() => {
    if (!type && typeOptions.length) setType(typeOptions[0].type);
  }, [type, typeOptions]);

  useEffect(() => {
    if (!type) {
      setLoading(Boolean(typesLoading));
      return undefined;
    }
    if (!deviceIds) {
      setLoading(false);
      setError("");
      setRows([]);
      return undefined;
    }
    if (!start || !end) {
      setLoading(false);
      setError("Renseignez les deux dates pour consulter une période.");
      return undefined;
    }
    if (start > end) {
      setLoading(false);
      setError("La date de début doit précéder la date de fin.");
      return undefined;
    }

    const aborter = new AbortController();
    let active = true;
    setLoading(true);
    setError("");
    const allDeviceIds = deviceIds.split("\u0000").filter(Boolean);
    const selected = device === "all" ? allDeviceIds : allDeviceIds.filter((id) => id === device);
    const requestStart = `${start}:00`;
    const requestEnd = `${end}:59`;
    Promise.allSettled(selected.map((deviceId) => measurementsService.query(deviceId, {
      type,
      start: requestStart,
      end: requestEnd,
      signal: aborter.signal,
    }))).then((results) => {
      if (!active) return;
      const failed = results.filter((result) => result.status === "rejected");
      const succeeded = results.filter((result) => result.status === "fulfilled");
      const nextRows = succeeded.flatMap((result) => Array.isArray(result.value) ? result.value : []);
      if (succeeded.length) {
        nextRows.sort((left, right) => String(left.measuredAt ?? "").localeCompare(String(right.measuredAt ?? "")));
        setRows(nextRows);
        setLoadedFilterKey(filterKey);
      }
      if (failed.length) {
        const details = [...new Set(failed.map((result) => apiErrorMessage(result.reason)))];
        setError(failed.length === selected.length
          ? `Impossible de charger les mesures : ${details.join(" ")}`
          : `Certaines mesures n’ont pas pu être chargées : ${details.join(" ")}`);
      } else setError("");
      setLoading(false);
    });
    return () => { active = false; aborter.abort(); };
  }, [deviceIds, device, type, start, end, filterKey, retryVersion, typesLoading]);

  const series = device === "all" ? availableDevices : availableDevices.filter((item) => item.deviceId === device);
  const chartData = useMemo(() => {
    const keys = device === "all"
      ? [...new Set(rows.map((row) => row.deviceId).filter(Boolean))]
      : device ? [device] : [];
    const completePoints = buildChartPoints(rows);
    return { points: completePoints, sampledPoints: sampleChartPoints(completePoints, keys) };
  }, [rows, device]);
  const { points, sampledPoints: chartPoints } = chartData;
  const safeAlerts = useMemo(() => Array.isArray(alerts) ? alerts : [], [alerts]);
  const alertMarkers = useMemo(() => findAlertMarkers(rows, safeAlerts, type), [rows, type, safeAlerts]);
  const pageData = useMemo(() => paginateRows(rows, page, pageSize), [rows, page, pageSize]);
  const typeUnit = typeOptions.find((item) => item.type === type)?.unit || rows.find((item) => item.type === type)?.unit || "";
  const deviceNames = new Map(availableDevices.map((item) => [item.deviceId, item.name || item.deviceId]));
  const staleResults = loadedFilterKey !== "" && loadedFilterKey !== filterKey;
  const retry = () => setRetryVersion((value) => value + 1);
  const exportCsv = async () => {
    if (loading || exporting || error || staleResults || !rows.length) return;
    const selectedIds = device === "all" ? availableDevices.map(item => item.deviceId) : [device];
    setExporting(true);
    setExportError("");
    setExportEmpty(false);
    try {
      const results = await Promise.all(selectedIds.map(deviceId => measurementsService.exportCsv(deviceId, {
        type, start: `${start}:00`, end: `${end}:59`,
      })));
      const csv = createMeasurementsCsv(results);
      if (csv === createMeasurementsCsv([])) { setExportEmpty(true); return; }
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `mesures-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setExportError(`Impossible d’exporter les mesures : ${apiErrorMessage(cause)}`);
    } finally { setExporting(false); }
  };
  const colors = ["#3478ed", "#0f8b68", "#d08308", "#7351c8", "#c3473d", "#087f9c", "#a33f78", "#54872e", "#59677e", "#b26427"];

  return (
    <>
      <PageTitle eyebrow="TÉLÉMÉTRIE" title="Données" description="Consultez et comparez l’historique des mesures de vos capteurs." />
      <section className="card data-card" aria-busy={loading}>
        <div className="filters data-filters">
          <label htmlFor="data-type">Type de mesure
            <select id="data-type" value={type} disabled={typeOptions.length === 0} onChange={(event) => { setType(event.target.value); setPage(1); }}>
              {typeOptions.map((item) => <option key={item.type} value={item.type}>{labels[item.type] || item.type}{item.unit ? ` (${item.unit})` : ""}</option>)}
            </select>
          </label>
          <label htmlFor="data-device">Capteur
            <select id="data-device" value={device} onChange={(event) => { setDevice(event.target.value); setPage(1); }}>
              <option value="all">Tous les capteurs</option>
              {availableDevices.map((item) => <option key={item.deviceId} value={item.deviceId}>{item.name || item.deviceId}</option>)}
            </select>
          </label>
          <label htmlFor="data-start">Depuis
            <input id="data-start" type="datetime-local" value={start} max={end || undefined} onChange={(event) => { setStart(event.target.value); setPage(1); }} />
          </label>
          <label htmlFor="data-end">Jusqu’au
            <input id="data-end" type="datetime-local" value={end} min={start || undefined} onChange={(event) => { setEnd(event.target.value); setPage(1); }} />
          </label>
        </div>

        {typesError && <div className="data-page-error" role="alert">{typesError} <button className="button secondary" onClick={onRetryTypes}>Recharger les types</button></div>}
        {!typesError && typeOptions.length === 0 && (typesLoading
          ? <div className="load-state" role="status">Chargement des types de mesure…</div>
          : <div className="empty" role="status">Aucun type de mesure n’est disponible.</div>)}
        {error && <div className="data-page-error" role="alert"><AlertTriangle size={17} aria-hidden="true"/> <span>{error}</span><button className="button secondary" onClick={retry} disabled={loading}>Réessayer</button></div>}
        {loading && rows.length > 0 && <p className="data-refreshing" role="status"><RefreshCw size={15} className="spin" aria-hidden="true"/> Actualisation des résultats ; les données précédentes restent visibles.</p>}
        {loading && rows.length === 0 && !typesError && typeOptions.length > 0 && <div className="load-state" role="status">Chargement des mesures…</div>}
        {staleResults && !loading && <p className="data-refreshing" role="status">Les résultats affichés correspondent aux derniers filtres chargés.</p>}

        {typeOptions.length > 0 && <>
          <section className="data-chart-section" aria-labelledby="data-chart-title">
            <div className="data-chart-title"><h2 id="data-chart-title">Évolution · {labels[type] || type}{typeUnit ? ` (${typeUnit})` : ""}</h2><p>{points.length === chartPoints.length ? `${points.length} points` : `${chartPoints.length} points affichés sur ${points.length} · pics et creux conservés`}</p></div>
            {chartPoints.length === 0 ? <div className="data-chart-empty">Aucune mesure numérique datée ne correspond à ces filtres.</div> : <>
              <div className="data-chart-frame">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartPoints} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                    <CartesianGrid stroke="#edf1f6" vertical={false}/>
                    <XAxis dataKey="time" tickFormatter={stamp} minTickGap={28} tick={{ fontSize: 11, fill: "#64748b" }}/>
                    <YAxis tick={{ fontSize: 11, fill: "#64748b" }} width={52}/>
                    <Tooltip labelFormatter={(value) => stamp(value)} formatter={(value, name) => [`${value} ${typeUnit}`, deviceNames.get(name) || name]}/>
                    {series.map((item, index) => <Area key={item.deviceId} type="linear" dataKey={item.deviceId} name={item.name || item.deviceId} connectNulls stroke={colors[index % colors.length]} strokeWidth={2} fill="none" isAnimationActive={false}/>) }
                    {alertMarkers.map((marker) => <ReferenceDot key={marker.alertId ?? `${marker.deviceId}-${marker.time}-${marker.value}`} x={marker.time} y={marker.value} r={4} fill="#c3473d" stroke="#fff" strokeWidth={2} isFront/>) }
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div className="measurement-legend" aria-label="Légende des capteurs">{series.map((item, index) => <span key={item.deviceId}><i style={{ background: colors[index % colors.length] }} aria-hidden="true"/>{item.name || item.deviceId}</span>)}</div>
              {alertMarkers.length > 0 && <p className="data-alert-marker-note">Point rouge : mesure correspondant à une alerte existante ({alertMarkers.length}{alertMarkers.length === 100 ? ' dernières' : ''}).</p>}
              {chartPoints.length < points.length && <p className="data-sampling-note">La courbe est échantillonnée pour rester fluide ; les extrêmes locaux restent inclus. Le tableau conserve toutes les mesures.</p>}
            </>}
          </section>

          <section aria-labelledby="data-table-title">
            <div className="data-table-heading"><div><h2 id="data-table-title">Historique des mesures</h2><p>{rows.length.toLocaleString("fr-FR")} résultat{rows.length === 1 ? "" : "s"} pour la période sélectionnée</p></div><button type="button" className="button secondary" onClick={exportCsv} disabled={loading || exporting || Boolean(error) || staleResults || !rows.length} aria-busy={exporting}><Download size={15}/>{exporting ? "Export en cours…" : "Exporter CSV"}</button></div>
            {exportEmpty && <p className="data-refreshing" role="status">Aucune mesure à exporter pour ces filtres.</p>}
            {exportError && <div className="data-page-error" role="alert">{exportError}<button className="button secondary" onClick={exportCsv} disabled={exporting}>Réessayer</button></div>}
            {rows.length === 0 && !loading ? <div className="empty" role="status">Aucune mesure pour ces filtres. Élargissez la période ou choisissez un autre type.</div> : <>
              <div className="data-table-wrap">
                <table className="data-table">
                  <caption className="sr-only">Historique paginé des mesures filtrées</caption>
                  <thead><tr><th scope="col">Date et heure</th><th scope="col">Capteur</th><th scope="col">Type</th><th scope="col">Valeur</th></tr></thead>
                  <tbody>{pageData.rows.map((measurement, index) => <tr key={measurement.id ?? `${measurement.deviceId}-${measurement.measuredAt}-${index}`}>
                    <td>{measurement.measuredAt ? stamp(measurement.measuredAt) : "Date inconnue"}</td>
                    <td><span>{deviceNames.get(measurement.deviceId) || measurement.deviceId || "Capteur inconnu"}</span><small>{measurement.deviceId}</small></td>
                    <td>{labels[measurement.type] || measurement.type || "Type inconnu"}</td>
                    <td>{measurement.value ?? "—"} {measurement.unit || ""}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              {rows.length > 0 && <nav className="data-pagination" aria-label="Pagination de l’historique des mesures">
                <span>Affichage de {pageData.start + 1} à {pageData.end} sur {rows.length.toLocaleString("fr-FR")} mesures</span>
                <div className="data-pagination-controls"><label htmlFor="data-page-size">Lignes par page</label><select id="data-page-size" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select><button type="button" aria-label="Page précédente" disabled={pageData.page <= 1} onClick={() => setPage(Math.max(1, pageData.page - 1))}><ChevronLeft size={18}/></button><span>Page {pageData.page} sur {pageData.pageCount}</span><button type="button" aria-label="Page suivante" disabled={pageData.page >= pageData.pageCount} onClick={() => setPage(Math.min(pageData.pageCount, pageData.page + 1))}><ChevronRight size={18}/></button></div>
              </nav>}
            </>}
          </section>
        </>}
      </section>
    </>
  );
}
function NotFound() {
  return (
    <div className="not-found">
      <div className="eyebrow">ERREUR 404</div>
      <h1>Page introuvable</h1>
      <p>Cette page n’existe pas ou a été déplacée.</p>
      <a className="button primary" href="/dashboard">
        Retour au tableau de bord
      </a>
    </div>
  );
}
function AppContent() {
  const session = useSession();
  const [devices, setDevices] = useState([]),
    [alerts, setAlerts] = useState([]),
    [history, setHistory] = useState([]),
    [types, setTypes] = useState([]),
    [loading, setLoading] = useState(true),
    [errors, setErrors] = useState({}),
    [refreshing, setRefreshing] = useState(false),
    [updatedAt, setUpdatedAt] = useState(null);
  const refreshingRef = useRef(false),
    mounted = useRef(false),
    controller = useRef(null),
    requestAborter = useRef(null),
    typesRequest = useRef(null),
    typesLoaded = useRef(false),
    typesAttempted = useRef(false),
    loadedHistoryDevices = useRef(new Set()),
    pendingHistoryDevices = useRef(new Set()),
    devicesRef = useRef(devices),
    historyRef = useRef(history),
    errorsRef = useRef(errors);

  const refreshDashboard = useCallback(async ({ retryStatic = false } = {}) => {
    if (!mounted.current || refreshingRef.current) return false;
    refreshingRef.current = true;
    setRefreshing(true);
    const aborter = new AbortController();
    requestAborter.current = aborter;
    const updateError = (resource, message) => {
      if ((errorsRef.current[resource] || "") === message) return;
      const next = { ...errorsRef.current };
      if (message) next[resource] = message;
      else delete next[resource];
      errorsRef.current = next;
      setErrors(next);
    };
    try {
      const shouldLoadTypes = !typesLoaded.current && (retryStatic || !typesAttempted.current);
      if (shouldLoadTypes) {
        typesAttempted.current = true;
        typesRequest.current ??= Promise.resolve().then(() => measurementsService.types({ signal: aborter.signal }));
      }
      const typePromise = typesRequest.current ?? Promise.resolve(undefined);
      const [deviceResult, alertResult, typeResult] = await Promise.allSettled([
        Promise.resolve().then(() => devicesService.list({ signal: aborter.signal })),
        Promise.resolve().then(() => alertsService.list({ signal: aborter.signal })),
        typePromise,
      ]);
      if (!mounted.current) return false;
      let nextDevices = devicesRef.current;
      if (deviceResult.status === "fulfilled") {
        nextDevices = deviceResult.value;
        devicesRef.current = nextDevices;
        setDevices(nextDevices);
        const currentIds = new Set(nextDevices.map((device) => device.deviceId));
        for (const deviceId of pendingHistoryDevices.current) {
          if (!currentIds.has(deviceId)) pendingHistoryDevices.current.delete(deviceId);
        }
        for (const deviceId of currentIds) {
          if (!loadedHistoryDevices.current.has(deviceId)) pendingHistoryDevices.current.add(deviceId);
        }
        updateError("devices", "");
      } else updateError("devices", `Capteurs : ${apiErrorMessage(deviceResult.reason)}`);
      if (alertResult.status === "fulfilled") {
        setAlerts((current) => sameAlertRecords(current, alertResult.value) ? current : alertResult.value);
        updateError("alerts", "");
      } else updateError("alerts", `Alertes : ${apiErrorMessage(alertResult.reason)}`);
      if (typeResult.status === "fulfilled" && typesRequest.current) {
        if (Array.isArray(typeResult.value)) {
          setTypes(typeResult.value);
          typesLoaded.current = true;
        }
        typesRequest.current = null;
        updateError("types", "");
      } else if (typeResult.status === "rejected") {
        typesRequest.current = null;
        updateError("types", `Types de mesure : ${apiErrorMessage(typeResult.reason)}`);
      }

      let historyFailed = false;
      if (deviceResult.status === "fulfilled") {
        const deviceIds = [...pendingHistoryDevices.current];
        const results = await Promise.allSettled(
          deviceIds.map((deviceId) =>
            Promise.resolve().then(() => measurementsService.byDevice(deviceId, { signal: aborter.signal })),
          ),
        );
        if (!mounted.current) return false;
        for (let index = 0; index < results.length; index += 1) {
          const result = results[index];
          const deviceId = deviceIds[index];
          if (result.status === "fulfilled") {
            historyRef.current = mergeMeasurements(historyRef.current, result.value);
            loadedHistoryDevices.current.add(deviceId);
            pendingHistoryDevices.current.delete(deviceId);
          } else historyFailed = true;
        }
      }
      if (!mounted.current) return false;
      if (deviceResult.status === "fulfilled") {
        historyRef.current = mergeMeasurements(historyRef.current, latestMeasurements(nextDevices));
        setHistory(historyRef.current);
        updateError(
          "history",
          historyFailed ? "Certains historiques de mesure sont indisponibles." : "",
        );
      }
      if (deviceResult.status === "fulfilled" && alertResult.status === "fulfilled") {
        setUpdatedAt(new Date().toISOString());
      }
      return deviceResult.status === "fulfilled" && alertResult.status === "fulfilled";
    } finally {
      refreshingRef.current = false;
      if (requestAborter.current === aborter) requestAborter.current = null;
      if (mounted.current) {
        setRefreshing(false);
        setLoading(false);
      }
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    const polling = createAutoRefreshController({ refresh: refreshDashboard });
    controller.current = polling;
    const startupTimer = setTimeout(() => polling.start(), 0);
    return () => {
      mounted.current = false;
      clearTimeout(startupTimer);
      requestAborter.current?.abort();
      polling.stop();
      if (controller.current === polling) controller.current = null;
    };
  }, [refreshDashboard]);
  const reload = useCallback(() => controller.current?.refreshNow({ retryStatic: true }), []);
  const refreshDevice = useCallback(async () => {
    const current = await devicesService.list();
    if (!mounted.current) return;
    devicesRef.current = current;
    setDevices(current);
  }, []);
  const error = Object.values(errors).filter(Boolean).join(" ");
  return (
    <Layout alertCount={alerts.length}>
      <Routes>
        <Route
          path="/"
          element={
            <Dashboard
              devices={devices}
              alerts={alerts}
              history={history}
              types={types}
              loading={loading}
              error={error}
              onRefresh={reload}
              refreshing={refreshing}
              updatedAt={updatedAt}
            />
          }
        />
        <Route
          path="/dashboard"
          element={
            <Dashboard
              devices={devices}
              alerts={alerts}
              history={history}
              types={types}
              loading={loading}
              error={error}
              onRefresh={reload}
              refreshing={refreshing}
              updatedAt={updatedAt}
            />
          }
        />
        <Route
          path="/capteurs"
          element={
            loading && !devices.length ? (
              <div className="load-state">
                <RefreshCw className="spin" />
                Chargement des capteurs…
              </div>
            ) : error && !devices.length ? (
              <div className="error-state">
                <AlertTriangle />
                {error}
                <button className="button secondary" onClick={reload}>
                  Réessayer
                </button>
              </div>
            ) : (
              <Sensors devices={devices} reload={reload} error={[errors.devices, errors.history].filter(Boolean).join(" ")} refreshing={refreshing} onDeviceRefresh={refreshDevice} />
            )
          }
        />
        <Route path="/appareils" element={<Devices devices={devices} />} />
        <Route path="/alertes" element={<Alerts devices={devices} alerts={alerts} error={errors.alerts} loading={loading} refreshing={refreshing} onRefresh={reload} session={session} types={types} typesError={errors.types} />} />
        <Route path="/donnees" element={<DataPage devices={devices} types={types} alerts={alerts} typesError={errors.types} typesLoading={loading && !types.length} onRetryTypes={reload} />} />
        <Route path="/utilisateurs" element={isAdmin(session) ? <Suspense fallback={<div className="load-state"><RefreshCw className="spin" />Chargement de la gestion des utilisateurs…</div>}><UsersPage session={session} /></Suspense> : <Navigate to="/dashboard" replace />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Layout>
  );
}
function AuthGate() {
  const session = useSession(),
    location = useLocation();
  if (location.pathname === "/login")
    return session ? <Navigate to="/dashboard" replace /> : <Login />;
  return session ? <AppContent /> : <Navigate to="/login" replace />;
}
export default function App() {
  return (
    <BrowserRouter>
      <AuthGate />
    </BrowserRouter>
  );
}
