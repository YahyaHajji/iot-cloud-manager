import axios from "axios";
import { mockDevices, mockMeasurements, mockAlerts, mockThresholds, mockUsers, mockDeviceCommands, measurementCatalog } from "./data/mockData";
import {
  createDevicesService,
  createDeviceCommandsService,
  apiErrorMessage,
} from "./utils/devicesServiceCore";
import { compareMeasurementTime, normalizeMeasurement, unwrapRows } from "./utils/measurementData";

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8080";
export const dataMode = import.meta.env.VITE_DATA_MODE === "mock" ? "mock" : "api";

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  headers: { "Content-Type": "application/json" },
});
export const devicesService = createDevicesService({
  mode: dataMode, api, seed: mockDevices,
});
export const deviceCommandsService = createDeviceCommandsService({
  mode: dataMode, api,
  seed: mockDeviceCommands,
  onMockAcknowledged: (id, type, params) => devicesService.applyMockCommand(id, type, params),
});
const mode = dataMode;

let mockUserRows = mockUsers.map(user => ({ ...user }));
let nextMockUserId = Math.max(0, ...mockUserRows.map(user => user.id)) + 1;
const copyUser = user => ({ id: user.id, username: user.username, role: user.role, enabled: user.enabled, createdAt: user.createdAt });
const findMockUser = id => {
  const user = mockUserRows.find(row => String(row.id) === String(id));
  if (!user) throw Object.assign(new Error('Utilisateur introuvable.'), { status: 404 });
  return user;
};
const protectLastMockAdmin = user => {
  if (user.role === 'ADMIN' && user.enabled && mockUserRows.filter(row => row.id !== user.id && row.role === 'ADMIN' && row.enabled).length === 0) {
    throw Object.assign(new Error('Impossible de retirer le dernier administrateur actif.'), { status: 400 });
  }
};
export const usersService = {
  mode,
  async list({ signal } = {}) {
    if (mode === 'mock') return mockUserRows.map(copyUser);
    const { data } = await api.get('/api/users', { signal });
    return (Array.isArray(data) ? data : data.content ?? []).map(copyUser);
  },
  async create({ username, password, role }) {
    const payload = { username, password, role };
    if (mode === 'api') return copyUser((await api.post('/api/users', payload)).data);
    const normalizedUsername = username.trim().toLowerCase();
    if (mockUserRows.some(user => user.username.toLowerCase() === normalizedUsername)) throw Object.assign(new Error('Nom déjà utilisé'), { status: 409 });
    const user = { id: nextMockUserId++, username: normalizedUsername, role, enabled: true, createdAt: new Date().toISOString() };
    mockUserRows = [...mockUserRows, user];
    return copyUser(user);
  },
  async setRole(id, role) {
    if (mode === 'api') return copyUser((await api.patch(`/api/users/${encodeURIComponent(id)}/role`, { role })).data);
    const user = findMockUser(id); if (role !== 'ADMIN') protectLastMockAdmin(user); user.role = role; return copyUser(user);
  },
  async setEnabled(id, enabled) {
    if (mode === 'api') return copyUser((await api.patch(`/api/users/${encodeURIComponent(id)}/enabled`, { enabled })).data);
    const user = findMockUser(id); if (!enabled) protectLastMockAdmin(user); user.enabled = enabled; return copyUser(user);
  },
  async remove(id) {
    if (mode === 'api') { await api.delete(`/api/users/${encodeURIComponent(id)}`); return; }
    const user = findMockUser(id); protectLastMockAdmin(user);
    mockUserRows = mockUserRows.filter(user => String(user.id) !== String(id));
  },
};

const mockAlertRows = mockAlerts.map(alert => ({
  id: alert.id,
  deviceId: alert.deviceId,
  deviceName: mockDevices.find(device => device.deviceId === alert.deviceId)?.name ?? alert.deviceId,
  type: alert.type,
  value: alert.value,
  unit: alert.unit,
  severity: alert.severity || "WARNING",
  triggeredAt: alert.triggeredAt,
}));

export const alertsService = {
  mode,
  async list({ signal } = {}) {
    if (mode === "mock") return mockAlertRows;
    const { data } = await api.get('/api/alerts', { signal });
    return Array.isArray(data) ? data : data.content ?? data.alerts ?? [];
  },
  async byDevice(deviceId, { signal } = {}) {
    if (mode === "mock") return mockAlertRows.filter(alert => alert.deviceId === deviceId);
    const { data } = await api.get(`/api/alerts/device/${encodeURIComponent(deviceId)}`, { signal });
    return Array.isArray(data) ? data : data.content ?? data.alerts ?? [];
  },
};

export const thresholdsService = {
  mode,
  async list(deviceId, { signal } = {}) {
    if (mode === "mock") return mockThresholds.filter(row => row.deviceId === deviceId).map(row => ({ ...row }));
    const { data } = await api.get(`/api/alerts/thresholds/${encodeURIComponent(deviceId)}`, { signal });
    return Array.isArray(data) ? data : data.content ?? data.thresholds ?? [];
  },
  async create(payload) {
    if (mode === "mock") {
      const row = { ...payload, id: Math.max(0, ...mockThresholds.map(item => item.id)) + 1, deviceName: mockDevices.find(device => device.deviceId === payload.deviceId)?.name ?? payload.deviceId };
      mockThresholds.push(row);
      return { ...row };
    }
    const { data } = await api.post('/api/alerts/thresholds', payload);
    return data;
  },
  async update(id, payload) {
    if (mode === "mock") {
      const index = mockThresholds.findIndex(row => row.id === id);
      if (index < 0) throw Object.assign(new Error('Seuil introuvable'), { status: 404 });
      mockThresholds[index] = { ...mockThresholds[index], ...payload };
      return { ...mockThresholds[index] };
    }
    const { data } = await api.put(`/api/alerts/thresholds/${encodeURIComponent(id)}`, payload);
    return data;
  },
  async remove(id) {
    if (mode === "mock") {
      const index = mockThresholds.findIndex(row => row.id === id);
      if (index < 0) throw Object.assign(new Error('Seuil introuvable'), { status: 404 });
      mockThresholds.splice(index, 1);
      return;
    }
    await api.delete(`/api/alerts/thresholds/${encodeURIComponent(id)}`);
  },
};

export const measurementsService = {
  mode,
  async types({ signal } = {}) {
    if (mode === "mock") return Object.entries(measurementCatalog).map(([type, values]) => ({
      type, unit: values.unit, minValue: values.min, maxValue: values.max, enabled: true,
    }));
    const { data } = await api.get('/api/measurement-types', { signal });
    return unwrapRows(data, ['content', 'types', 'data']);
  },
  async byDevice(deviceId, { signal } = {}) {
    if (mode === "mock") return mockMeasurements.flatMap((row, rowIndex) => row.deviceId === deviceId ? row.measurements.map((measurement, index) => normalizeMeasurement({
      id: rowIndex * 10 + index + 1,
      messageId: row.messageId,
      type: measurement.type,
      value: measurement.value,
      unit: measurement.unit,
      measuredAt: row.timestamp,
      receivedAt: row.timestamp,
    }, deviceId)) : []).sort(compareMeasurementTime);
    const { data } = await api.get(`/api/measurements/device/${encodeURIComponent(deviceId)}`, { signal });
    return unwrapRows(data).map(row => normalizeMeasurement(row, deviceId));
  },
  async query(deviceId, { type, start, end, signal } = {}) {
    let rows;
    if (mode === 'mock') {
      rows = await this.byDevice(deviceId);
      if (start) rows = rows.filter(m => new Date(m.measuredAt).getTime() >= new Date(start).getTime());
      if (end) rows = rows.filter(m => new Date(m.measuredAt).getTime() <= new Date(end).getTime());
    } else if (start || end) {
      if (!start || !end) throw new Error('Renseignez les deux dates pour filtrer par période.');
      const { data } = await api.get(`/api/measurements/device/${encodeURIComponent(deviceId)}/period`, { params: { start, end }, signal });
      rows = unwrapRows(data).map(row => normalizeMeasurement(row, deviceId));
    } else if (type) {
      const { data } = await api.get(`/api/measurements/device/${encodeURIComponent(deviceId)}/type/${encodeURIComponent(type)}`, { signal });
      rows = unwrapRows(data).map(row => normalizeMeasurement(row, deviceId));
    } else rows = await this.byDevice(deviceId, { signal });
    return rows.filter(m => m && (!type || m.type === type))
      .map(m => ({ ...m, deviceId: m.deviceId || deviceId, measuredAt: m.measuredAt ?? m.timestamp ?? null }))
      .sort(compareMeasurementTime);
  },
  async exportCsv(deviceId, { type, start, end, signal } = {}) {
    if (mode === 'mock') return this.query(deviceId, { type, start, end, signal });
    const { data } = await api.get(`/api/measurements/device/${encodeURIComponent(deviceId)}/export`, {
      params: { type, start, end }, signal, responseType: 'text',
    });
    return data;
  },
};
export { apiErrorMessage };
