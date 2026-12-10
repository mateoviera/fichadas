import { useSyncExternalStore } from 'react';
import { DEFAULT_SETTINGS } from './engine.js';
import { dateKey } from './time.js';
import * as remote from './remote.js';

/** true si la app guarda en Supabase (hay variables de entorno); false = solo en el navegador. */
export const CLOUD = remote.enabled;

const KEY = 'fichadas:v1';
const uid = () => Math.random().toString(36).slice(2, 10);

/* ---------------- Última modificación ---------------- */
// Cada alta o cambio de persona, horario, solicitud o grupo guarda cuándo y quién lo hizo.
let actor = CLOUD ? '' : 'Este equipo';
export function setActor(name) {
  actor = name || actor;
}
const stamp = () => ({ updatedAt: Date.now(), updatedBy: actor });

/** "MUÑOZ CRISTIAN" o "muñoz cristian" → "Muñoz Cristian": mayúscula solo en la primera letra de cada palabra. */
export function properName(s) {
  return String(s || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('es')
    .replace(/(^|[\s\-'’])(\p{L})/gu, (_, sep, ch) => sep + ch.toLocaleUpperCase('es'));
}

/** "Apellido Nombre" a partir de los campos separados. */
export function fullName(e) {
  if (!e) return '';
  if (e.lastName || e.firstName) return `${e.lastName || ''} ${e.firstName || ''}`.trim();
  return e.name || '';
}

const NAME_FIELDS = ['name', 'lastName', 'firstName'];
function withProperNames(patch) {
  const out = { ...patch };
  NAME_FIELDS.forEach((k) => { if (typeof out[k] === 'string') out[k] = properName(out[k]); });
  return out;
}

export const DEFAULT_SCHEDULES = [
  {
    id: 'enf-rot',
    name: 'Enfermería · rotativo 8 h',
    type: 'rotativo',
    blocks: [
      { start: '06:00', end: '14:00', est: '' },
      { start: '14:00', end: '22:00', est: '' },
      { start: '22:00', end: '06:00', est: '' },
    ],
  },
  {
    id: 'adm-lv',
    name: 'Lunes a viernes 08–16',
    type: 'fijo',
    blocks: [{ days: [1, 2, 3, 4, 5], start: '08:00', end: '16:00', est: '' }],
  },
];

const empty = () => ({
  version: 1,
  establishments: {}, // id -> { id, name, device, format, firmware }
  files: [], // { id, estId, name, loadedAt, count, from, to, format }
  punches: [], // { e, l, t, f, m?, id? }
  employees: {}, // legajo -> { legajo, name, lastName, firstName, sector, scheduleId, position, hireDate, exitDate, birthDate, dni, cuil, phone, email, notes, vacGroup, updatedAt, updatedBy }
  schedules: DEFAULT_SCHEDULES,
  holidays: [], // { date, name }
  leaves: [], // solicitudes: { id, legajo, from, to, type, status: 'aprobada'|'pendiente'|'rechazada', exception, note, startTime?, endTime?, createdAt, updatedAt, updatedBy }
  vacGroups: [], // { id, name, max (0 = sin control), note, updatedAt, updatedBy }
  cronos: [], // cronogramas por establecimiento: { id, name, est, weeks: {1: rows, 2: rows}, updatedAt, updatedBy }
  cronoNov: [], // novedades del cronograma: { id, cron, date, key, type, t, who, forL, motivo, cuenta, h, nota, a, b, createdAt, updatedBy }
  tasks: [], // tareas y recordatorios: { id, legajo ('' = propia), text, due, note, done, doneAt, createdAt, updatedAt, updatedBy }
  settings: { ...DEFAULT_SETTINGS },
});

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...empty(), ...JSON.parse(raw) };
  } catch {
    /* almacenamiento no disponible */
  }
  // Datos iniciales opcionales (se usa solo en la demo publicada).
  if (typeof window !== 'undefined' && window.__FICHADAS_SEED__) return { ...empty(), ...window.__FICHADAS_SEED__ };
  return empty();
}

// En modo nube el estado arranca vacío y se completa con loadFromCloud() después del login.
let state = CLOUD ? { ...empty(), schedules: [] } : load();
const listeners = new Set();
let saveTimer = null;

/** Trae todos los datos desde Supabase y los pone en pantalla (sin volver a enviarlos). */
export async function loadFromCloud() {
  const next = await remote.loadAll({ ...empty(), schedules: [] });
  state = next;
  listeners.forEach((l) => l());
}

/**
 * Vuelve a traer los datos (por ejemplo, al volver a abrir la app en el celular).
 * No pisa nada: si hay cambios esperando para guardarse, o si se tocó algo mientras cargaba, no aplica la recarga.
 */
export async function refreshFromCloud() {
  if (!CLOUD || remote.getSyncStatus().pending) return false;
  const before = state;
  const next = await remote.loadAll({ ...empty(), schedules: [] });
  if (state !== before || remote.getSyncStatus().pending) return false;
  state = next;
  listeners.forEach((l) => l());
  return true;
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('No se pudo guardar en el navegador', e);
    }
  }, 150);
}

export function getState() {
  return state;
}

export function setState(fn) {
  const prev = state;
  state = typeof fn === 'function' ? fn(state) : fn;
  if (CLOUD) remote.push(prev, state);
  else persist();
  listeners.forEach((l) => l());
}

export function useStore(selector = (s) => s) {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => selector(state),
  );
}

/* ---------------- Acciones ---------------- */

export function importParsed(parsed, { estId, newEstName }) {
  let addedCount = 0;
  setState((s) => {
    let id = estId;
    const establishments = { ...s.establishments };
    if (!id) {
      id = uid();
      establishments[id] = {
        id,
        name: newEstName || parsed.meta.fileName.replace(/\.[^.]+$/, ''),
        device: parsed.meta.device,
        format: parsed.meta.format,
        firmware: parsed.meta.firmware,
      };
    }
    const fileId = uid();
    const seen = new Set(s.punches.map((p) => `${p.e}|${p.l}|${p.t}`));
    const added = [];
    // Legajos mal cargados en algún reloj (ej. 281 → 284): se guardan con el legajo real.
    const alias = s.settings.legajoAlias || {};
    const records = parsed.records.map((r) => (alias[r.legajo] ? { ...r, legajo: alias[r.legajo], name: '' } : r));
    for (const r of records) {
      const k = `${id}|${r.legajo}|${r.ts}`;
      if (seen.has(k)) continue;
      seen.add(k);
      added.push({ e: id, l: r.legajo, t: r.ts, f: fileId });
    }
    addedCount = added.length;
    const employees = { ...s.employees };
    for (const r of records) {
      const cur = employees[r.legajo];
      if (!cur) employees[r.legajo] = { legajo: r.legajo, name: properName(r.name), sector: '', scheduleId: '' };
      else if (!cur.name && r.name) employees[r.legajo] = { ...cur, name: properName(r.name) };
    }
    return {
      ...s,
      establishments,
      employees,
      punches: s.punches.concat(added),
      files: !added.length ? s.files : s.files.concat({
        id: fileId,
        estId: id,
        name: parsed.meta.fileName,
        loadedAt: Date.now(),
        count: added.length,
        total: parsed.records.length,
        from: parsed.summary.from,
        to: parsed.summary.to,
        format: parsed.meta.format,
      }),
    };
  });
  return addedCount;
}

export function removeFile(fileId) {
  setState((s) => {
    const files = s.files.filter((f) => f.id !== fileId);
    const estIds = new Set(files.map((f) => f.estId));
    const establishments = Object.fromEntries(Object.entries(s.establishments).filter(([id]) => estIds.has(id)));
    return { ...s, files, establishments, punches: s.punches.filter((p) => p.f !== fileId) };
  });
}

export function renameEstablishment(id, name) {
  setState((s) => ({ ...s, establishments: { ...s.establishments, [id]: { ...s.establishments[id], name } } }));
}

export function upsertEmployee(legajo, patch) {
  setState((s) => {
    const next = { legajo, name: '', sector: '', scheduleId: '', ...s.employees[legajo], ...withProperNames(patch), ...stamp() };
    if ('lastName' in patch || 'firstName' in patch) next.name = fullName(next);
    return { ...s, employees: { ...s.employees, [legajo]: next } };
  });
}

export function bulkAssign(legajos, patch) {
  setState((s) => {
    const employees = { ...s.employees };
    legajos.forEach((l) => (employees[l] = { ...employees[l], ...patch, ...stamp() }));
    return { ...s, employees };
  });
}

/** Borra a la persona, sus solicitudes y sus tareas. Las fichadas del reloj se conservan. */
export function deleteEmployee(legajo) {
  setState((s) => {
    const employees = { ...s.employees };
    delete employees[legajo];
    return { ...s, employees, leaves: s.leaves.filter((l) => l.legajo !== legajo), tasks: (s.tasks || []).filter((t) => t.legajo !== legajo) };
  });
}

/** Crea un horario propio para la persona (copiando el que tenga) y se lo asigna. */
export function createOwnSchedule(legajo) {
  const s = state;
  const emp = s.employees[legajo] || { legajo };
  const base = s.schedules.find((x) => x.id === emp.scheduleId);
  let id = `prof-${legajo}`;
  if (s.schedules.some((x) => x.id === id)) id = `prof-${legajo}-${uid()}`;
  const sch = {
    id,
    name: `${fullName(emp) || 'Legajo ' + legajo} (leg. ${legajo})`,
    type: base?.type || 'fijo',
    blocks: base ? base.blocks.map((b) => ({ ...b })) : [{ days: [1, 2, 3, 4, 5], start: '08:00', end: '16:00', est: '' }],
  };
  saveSchedule(sch);
  upsertEmployee(legajo, { scheduleId: id });
  return id;
}

export function saveSchedule(sch) {
  setState((s) => {
    const exists = s.schedules.some((x) => x.id === sch.id);
    const next = { ...sch, _v: uid(), ...stamp() };
    return { ...s, schedules: exists ? s.schedules.map((x) => (x.id === sch.id ? next : x)) : s.schedules.concat(next) };
  });
}

export function newSchedule(type = 'fijo') {
  const sch = {
    id: uid(),
    name: type === 'rotativo' ? 'Nuevo rotativo' : 'Nuevo horario',
    type,
    blocks: type === 'rotativo' ? [{ start: '06:00', end: '14:00', est: '' }] : [{ days: [1, 2, 3, 4, 5], start: '08:00', end: '16:00', est: '' }],
  };
  saveSchedule(sch);
  return sch.id;
}

export function deleteSchedule(id) {
  setState((s) => ({
    ...s,
    schedules: s.schedules.filter((x) => x.id !== id),
    employees: Object.fromEntries(Object.entries(s.employees).map(([k, e]) => [k, e.scheduleId === id ? { ...e, scheduleId: '' } : e])),
  }));
}

export function setSettings(patch) {
  setState((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
}

export function addHolidays(list) {
  setState((s) => {
    const map = new Map(s.holidays.map((h) => [h.date, h]));
    list.forEach((h) => map.set(h.date, h));
    return { ...s, holidays: [...map.values()].sort((a, b) => a.date.localeCompare(b.date)) };
  });
}

export function removeHoliday(date) {
  setState((s) => ({ ...s, holidays: s.holidays.filter((h) => h.date !== date) }));
}

export function addLeave(leave) {
  const id = uid();
  setState((s) => ({ ...s, leaves: s.leaves.concat({ id, status: 'aprobada', exception: false, note: '', createdAt: Date.now(), ...leave, ...stamp() }) }));
  return id;
}

export function updateLeave(id, patch) {
  setState((s) => ({ ...s, leaves: s.leaves.map((l) => (l.id === id ? { ...l, ...patch, ...stamp() } : l)) }));
}

export function saveVacGroup(group) {
  setState((s) => {
    const list = s.vacGroups || [];
    const g = { id: group.id || uid(), name: '', max: 1, note: '', ...group, ...stamp() };
    return { ...s, vacGroups: list.some((x) => x.id === g.id) ? list.map((x) => (x.id === g.id ? g : x)) : list.concat(g) };
  });
}

export function deleteVacGroup(id) {
  setState((s) => ({
    ...s,
    vacGroups: (s.vacGroups || []).filter((g) => g.id !== id),
    employees: Object.fromEntries(Object.entries(s.employees).map(([k, e]) => [k, e.vacGroup === id ? { ...e, vacGroup: '' } : e])),
  }));
}

export function removeLeave(id) {
  setState((s) => ({ ...s, leaves: s.leaves.filter((l) => l.id !== id) }));
}

/* ---------------- Cronogramas ---------------- */

export function saveCrono(cron) {
  setState((s) => {
    const list = s.cronos || [];
    const c = { id: cron.id || uid(), name: '', est: '', weeks: { 1: [], 2: [] }, ...cron, ...stamp() };
    return { ...s, cronos: list.some((x) => x.id === c.id) ? list.map((x) => (x.id === c.id ? c : x)) : list.concat(c) };
  });
}

/** Reemplaza varios cronogramas a la vez (armado automático, eliminar uno y limpiar referencias). */
export function setCronos(cronos) {
  const st = stamp();
  setState((s) => {
    const prev = new Map((s.cronos || []).map((c) => [c.id, c]));
    return { ...s, cronos: cronos.map((c) => (JSON.stringify(prev.get(c.id)) === JSON.stringify(c) ? prev.get(c.id) : { ...c, ...st })) };
  });
}

export function addCronoNov(n) {
  setState((s) => ({ ...s, cronoNov: (s.cronoNov || []).concat({ id: uid(), createdAt: Date.now(), ...n, ...stamp() }) }));
}

export function removeCronoNov(pred) {
  setState((s) => ({ ...s, cronoNov: (s.cronoNov || []).filter((n) => !pred(n)) }));
}

export const newId = uid;

/* ---------------- Tareas y recordatorios ---------------- */

export function addTask(task) {
  const id = uid();
  setState((s) => ({ ...s, tasks: (s.tasks || []).concat({ id, legajo: '', text: '', due: '', note: '', done: false, doneAt: null, createdAt: Date.now(), ...task, ...stamp() }) }));
  return id;
}

export function updateTask(id, patch) {
  setState((s) => ({ ...s, tasks: (s.tasks || []).map((t) => (t.id === id ? { ...t, ...patch, ...stamp() } : t)) }));
}

export function toggleTask(id) {
  const t = (state.tasks || []).find((x) => x.id === id);
  if (t) updateTask(id, { done: !t.done, doneAt: t.done ? null : Date.now() });
}

export function removeTask(id) {
  setState((s) => ({ ...s, tasks: (s.tasks || []).filter((t) => t.id !== id) }));
}

export function addManualPunch({ legajo, estId, ts, note }) {
  setState((s) => ({ ...s, punches: s.punches.concat({ id: uid(), e: estId, l: legajo, t: ts, f: 'manual', m: note || 'Manual' }) }));
}

export function removeManualPunch(id) {
  setState((s) => ({ ...s, punches: s.punches.filter((p) => p.id !== id) }));
}

/**
 * Une un legajo mal cargado en el reloj con el de la persona real: pasa sus fichadas al legajo
 * correcto, borra la ficha sobrante y recuerda la equivalencia para los próximos archivos.
 */
export function mergeLegajo(from, to) {
  if (!from || !to || from === to) return 0;
  let moved = 0;
  setState((s) => {
    const have = new Set(s.punches.filter((p) => p.l === to).map((p) => `${p.e}|${p.t}`));
    const punches = [];
    for (const p of s.punches) {
      if (p.l !== from) { punches.push(p); continue; }
      if (have.has(`${p.e}|${p.t}`)) continue; // ya estaba con el legajo correcto
      punches.push({ ...p, l: to });
      moved++;
    }
    const employees = { ...s.employees };
    delete employees[from];
    const leaves = s.leaves.map((l) => (l.legajo === from ? { ...l, legajo: to } : l));
    const tasks = (s.tasks || []).map((t) => (t.legajo === from ? { ...t, legajo: to } : t));
    const settings = { ...s.settings, legajoAlias: { ...(s.settings.legajoAlias || {}), [from]: to } };
    return { ...s, punches, employees, leaves, tasks, settings };
  });
  return moved;
}

/** Pasa a "Apellido Nombre" los nombres escritos todo en mayúsculas o minúsculas. Devuelve cuántos cambió. */
export function normalizeNames() {
  let n = 0;
  setState((s) => {
    const employees = { ...s.employees };
    for (const [k, e] of Object.entries(employees)) {
      const fixed = withProperNames(Object.fromEntries(NAME_FIELDS.filter((f) => e[f]).map((f) => [f, e[f]])));
      if (NAME_FIELDS.some((f) => fixed[f] !== undefined && fixed[f] !== e[f])) {
        employees[k] = { ...e, ...fixed };
        n++;
      }
    }
    return n ? { ...s, employees } : s;
  });
  return n;
}

export function restoreBackup(obj) {
  if (!obj || !Array.isArray(obj.punches) || typeof obj.employees !== 'object') throw new Error('El archivo no es una copia de seguridad válida.');
  // En modo nube esto sube todo a la base (sirve para migrar los datos de una PC).
  setState({ ...empty(), ...obj });
}

export function resetAll() {
  setState(empty());
}

/* ---------------- Derivados ---------------- */

export function punchesByLegajo(punches) {
  const m = new Map();
  for (const p of punches) {
    if (!m.has(p.l)) m.set(p.l, []);
    m.get(p.l).push(p);
  }
  return m;
}

/** Meses presentes en los datos: [{key:'2026-10', from, to}] del más nuevo al más viejo */
export function monthsInData(punches) {
  const set = new Set(punches.map((p) => dateKey(p.t).slice(0, 7)));
  return [...set].sort().reverse();
}
