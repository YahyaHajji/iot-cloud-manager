/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {BrowserRouter, NavLink,Route, Routes,useLocation, Navigate,} from "react-router-dom";
import { Activity,AlertTriangle, BarChart3, Bell, ChevronLeft, ChevronRight,CircleHelp,Cloud,Database,Edit2,LayoutDashboard,MapPin, Menu,Plus, RefreshCw, Search,Server,SlidersHorizontal,Wifi,WifiOff,X,} from "lucide-react";
import {Area,AreaChart,CartesianGrid,Cell,Pie,PieChart,ResponsiveContainer,Tooltip,XAxis,YAxis, } from "recharts";
import { devicesService, measurementsService, alertsService, apiErrorMessage, } from "./servicesLayer";
import { createAutoRefreshController } from "./utils/autoRefreshController";
import { useSession, clearSession, isAdmin, requireAdmin } from "./auth";
import Login from "./Login";
import { validateSensor } from "./utils/sensorValidation";
import AlertThresholds from "./components/AlertThresholds";
import "./App.css";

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

function Layout({ children, alertCount }) {
  const loc = useLocation(),
    [open, setOpen] = useState(false),
    session = useSession();
  const active = nav.find((n) => n[0] === loc.pathname);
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
          {nav.map(([to, title, Icon]) => (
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
          <a className="nav-link help"> <CircleHelp size={18} /> Centre d’aide </a>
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
function Sensors({ devices, reload, error, refreshing }) {
  const session = useSession();
  const canManage = isAdmin(session);
  const [query, setQuery] = useState(""),
    [status, setStatus] = useState("all"),
    [place, setPlace] = useState("all"),
    [page, setPage] = useState(1),
    [editing, setEditing] = useState(null),
    [adding, setAdding] = useState(false),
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
                <th></th>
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
                      {canManage && <>
                      <button
                        className="edit-button"
                        aria-label={`Modifier ${d.name}`}
                        onClick={() => { requireAdmin(session); setEditing(d); }}
                      >
                        <Edit2 size={16} />
                      </button>
                      <button
                        className="edit-button"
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
                        {d.enabled ? "Désactiver" : "Activer"}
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
                      </>}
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
      {admin && <div className="alert-tabs" role="tablist" aria-label="Sections des alertes">
        <button role="tab" aria-selected={tab === "history"} className={tab === "history" ? "selected" : ""} onClick={() => setTab("history")}>Historique</button>
        <button role="tab" aria-selected={tab === "thresholds"} className={tab === "thresholds" ? "selected" : ""} onClick={() => setTab("thresholds")}>Seuils d’alerte</button>
      </div>}
      {admin && tab === "thresholds" ? <AlertThresholds devices={devices} types={types} typesError={typesError} onRetryTypes={onRefresh} /> : <section className="card inventory">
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
function DataPage({ devices, types }) {
  const [type, setType] = useState(""),
    [device, setDevice] = useState("all"),
    [start, setStart] = useState(""),
    [end, setEnd] = useState(""),
    [rows, setRows] = useState([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const availableTypes = useMemo(
    () => types.map((x) => (typeof x === "string" ? x : x.type || x.name)).filter(Boolean),
    [types],
  );
  useEffect(() => {
    if (!type && availableTypes.length) setType(availableTypes[0]);
  }, [availableTypes, type]);
  const deviceIds = devices.map((d) => d.deviceId).join("\u0000");
  useEffect(() => {
    if (!deviceIds || !type) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    if (start && end && start > end) {
      setError("Start date must be before end date.");
      setRows([]);
      setLoading(false);
      return;
    }
    const allDeviceIds = deviceIds.split("\u0000").filter(Boolean);
    const selected = device === "all" ? allDeviceIds : allDeviceIds.filter((id) => id === device);
    Promise.allSettled(
      selected.map((deviceId) =>
        measurementsService.query(deviceId, {
          type,
          start: start ? start.replace(" ", "T") + ":00" : undefined,
          end: end ? end.replace(" ", "T") + ":59" : undefined,
        }),
      ),
    ).then((results) => {
      if (!active) return;
      const failed = results.filter((r) => r.status === "rejected");
      setRows(
        results
          .flatMap((r) => (r.status === "fulfilled" ? r.value : []))
          .sort((a, b) =>
            (a.measuredAt || "").localeCompare(b.measuredAt || ""),
          ),
      );
      if (failed.length)
        setError(
          failed.length === selected.length
            ? "Unable to load measurements."
            : "Some device measurements could not be loaded.",
        );
      else setError("");
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [deviceIds, device, type, start, end]);
  const points = useMemo(() => {
    const grouped = new Map();
    rows.forEach((m) => {
      const time = m.measuredAt || m.timestamp;
      if (!time) return;
      const point = grouped.get(time) || { time };
      point[m.deviceId] = m.value;
      grouped.set(time, point);
    });
    return [...grouped.values()].sort((a, b) => a.time.localeCompare(b.time));
  }, [rows]);
  const series =
    device === "all" ? devices : devices.filter((d) => d.deviceId === device);
  return (
    <>
      <PageTitle
        eyebrow="TELEMETRY"
        title="Data"
        description="Explore measurement history."
      />
      <section className="card data-card">
        <div className="filters data-filters">
          <label>
            Measurement type
            <select value={type} onChange={(e) => setType(e.target.value)}> {types.map((t) => (
              <option key={t} value={t}> {labels[t] || t}</option> ))}
            </select>
          </label>
          <label>
            Device
            <select value={device} onChange={(e) => setDevice(e.target.value)}>
              <option value="all">All devices</option>
              {devices.map((d) => ( <option key={d.deviceId} value={d.deviceId}> {d.name} </option> ))}
            </select>
          </label>
          <label> Start
            <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label> End
            <input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
        </div>
        {error && <div className="form-error">{error}</div>}
        {loading ? (
          <div className="load-state">Loading measurements...</div>
        ) : (
          <>
            <h2>Evolution - {labels[type] || type}</h2>
            <ResponsiveContainer width="100%" height={300}>
              <AreaChart data={points}>
                <CartesianGrid stroke="#edf1f6" vertical={false} />
                <XAxis dataKey="time" tickFormatter={stamp} />
                <YAxis />
                <Tooltip
                  labelFormatter={(v) => v}
                  formatter={(v) => [
                    v + (rows.find((m) => m.type === type)?.unit || ""),
                  ]}
                />
                {series.map((d, i) => (
                  <Area
                    key={d.deviceId}
                    type="monotone"
                    dataKey={d.deviceId}
                    name={d.name}
                    connectNulls
                    stroke={["#3478ed", "#10b981", "#f59e0b", "#8b5cf6"][i % 4]}
                    fill="none"
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
            <h2>Measurement history</h2>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Device</th>
                    <th>Type</th>
                    <th>Value</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((m, i) => (
                    <tr key={m.deviceId + m.measuredAt + i}>
                      <td>{m.measuredAt || m.timestamp}</td>
                      <td>{m.deviceId}</td>
                      <td>{labels[m.type] || m.type}</td>
                      <td>
                        {m.value} {m.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && (
                <div className="empty">No measurements for these filters.</div>
              )}
            </div>
          </>
        )}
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
        setAlerts(alertResult.value);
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
              <Sensors devices={devices} reload={reload} error={[errors.devices, errors.history].filter(Boolean).join(" ")} refreshing={refreshing} />
            )
          }
        />
        <Route path="/appareils" element={<Devices devices={devices} />} />
        <Route path="/alertes" element={<Alerts devices={devices} alerts={alerts} error={errors.alerts} loading={loading} refreshing={refreshing} onRefresh={reload} session={session} types={types} typesError={errors.types} />} />
        <Route path="/donnees" element={<DataPage devices={devices} types={types} />} />
        <Route path="/utilisateurs" element={isAdmin(session) ? <NotFound /> : <Navigate to="/dashboard" replace />} />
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
