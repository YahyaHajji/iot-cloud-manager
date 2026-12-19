import { test } from 'vitest'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createMeasurementsCsv, swaggerUrl } from '../src/utils/csvExport.js'
import { createServer } from 'vite'

test('CSV aggregates every sensor response, escapes quotes and embedded newlines, and adds an Excel UTF-8 BOM', () => {
  const csv = createMeasurementsCsv([
    'measuredAt,deviceId,type,value,unit\r\n2026-01-01T10:00,"sensor-1","temperature",22,"°C"\r\n',
    'measuredAt,deviceId,type,value,unit\r\n2026-01-01T11:00,"sensor-2","temp, inside",23,"line 1\nline ""2"""\r\n',
  ])
  assert.ok(csv.startsWith('\uFEFF"measuredAt","deviceId","type","value","unit"\r\n'))
  assert.match(csv, /"sensor-1"/)
  assert.match(csv, /"temp, inside"/)
  assert.match(csv, /"line 1\nline ""2"""/)
})

test('CSV includes headers when every sensor has no measurements', () => {
  assert.equal(createMeasurementsCsv(['measuredAt,deviceId,type,value,unit\r\n']), '\uFEFF"measuredAt","deviceId","type","value","unit"\r\n')
})

test('mock data is serialized safely against spreadsheet formula injection', () => {
  const csv = createMeasurementsCsv([[{ measuredAt: '2026-01-01', deviceId: '=1+1', type: 'temperature', value: 2, unit: '°C' }]])
  assert.match(csv, /"'=1\+1"/)
})

test('Swagger URL follows explicit API host and same-origin Docker proxy configuration', () => {
  assert.equal(swaggerUrl('http://localhost:8080', 'http://localhost:5173'), 'http://localhost:8080/swagger-ui.html')
  assert.equal(swaggerUrl('', 'https://iot.example'), 'https://iot.example/swagger-ui.html')
})

test('Swagger interface link opens a new tab with opener protection', async () => {
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8')
  assert.match(app, /href=\{swaggerUrl\(API_BASE_URL, window\.location\.origin\)\} target="_blank" rel="noopener noreferrer"/)
  assert.match(app, /Documentation API \(Swagger\)/)
})

test('measurement export calls the existing backend endpoint with all active filters and reports network errors', async () => {
  const vite = await createServer({ mode: 'api', logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' })
  try {
    const { measurementsService, api } = await vite.ssrLoadModule('/src/servicesLayer.js')
    let request
    api.defaults.adapter = async config => {
      request = config
      return { data: 'measuredAt,deviceId,type,value,unit\r\n', status: 200, statusText: 'OK', headers: {}, config }
    }
    const start = '2026-12-18T10:00:00'
    const end = '2026-12-18T11:59:59'
    assert.equal(await measurementsService.exportCsv('sensor/01', { type: 'temperature', start, end }), 'measuredAt,deviceId,type,value,unit\r\n')
    assert.equal(request.url, '/api/measurements/device/sensor%2F01/export')
    assert.deepEqual(request.params, { type: 'temperature', start, end })
    assert.equal(request.responseType, 'text')
    api.defaults.adapter = async config => { throw Object.assign(new Error('offline'), { config, code: 'ERR_NETWORK' }) }
    await assert.rejects(measurementsService.exportCsv('sensor/01', { type: 'temperature', start, end }), /offline/)
  } finally { await vite.close() }
})
