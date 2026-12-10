// Sincronización con Supabase.
// Si VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY no están definidas, la app funciona
// como siempre: todo en el navegador (localStorage) y este módulo no hace nada.
//
// Estrategia: la app sigue trabajando con el mismo estado en memoria. Después de cada
// cambio se compara el estado anterior con el nuevo y solo se envían a la base las filas
// que cambiaron (alta/modificación → upsert, baja → delete), en orden y en lotes.
import { createClient } from '@supabase/supabase-js';
import { settingsPatch, applySettingsPatch } from './settingsPatch.js';

const ENV = import.meta.env || {}; // fuera de Vite (pruebas con Node) no hay variables
const URL = ENV.VITE_SUPABASE_URL;
const KEY = ENV.VITE_SUPABASE_ANON_KEY;

export const enabled = !!(URL && KEY);
export const supabase = enabled ? createClient(URL, KEY) : null;

const punchKey = (p) => p.id || `${p.e}|${p.l}|${p.t}`;

/** Cómo se guarda cada colección del estado en su tabla. */
const COLLECTIONS = [
  {
    name: 'establishments',
    list: (s) => Object.values(s.establishments),
    key: (x) => x.id,
    toRow: (x) => ({ id: x.id, name: x.name || '', device: x.device || '', format: x.format || '', firmware: x.firmware || '' }),
    fromRows: (rows) => Object.fromEntries(rows.map((r) => [r.id, { id: r.id, name: r.name, device: r.device, format: r.format, firmware: r.firmware }])),
  },
  {
    name: 'files',
    list: (s) => s.files,
    key: (x) => x.id,
    toRow: (x) => ({ id: x.id, est_id: x.estId, name: x.name || '', loaded_at: x.loadedAt || null, count: x.count || 0, total: x.total || 0, date_from: x.from || null, date_to: x.to || null, format: x.format || '' }),
    fromRows: (rows) => rows.map((r) => ({ id: r.id, estId: r.est_id, name: r.name, loadedAt: Number(r.loaded_at) || null, count: r.count, total: r.total, from: r.date_from, to: r.date_to, format: r.format })),
  },
  {
    name: 'punches',
    list: (s) => s.punches,
    key: punchKey,
    toRow: (p) => ({ id: punchKey(p), est_id: p.e, legajo: p.l, ts: p.t, file_id: p.f, note: p.m || null }),
    fromRows: (rows) => rows.map((r) => {
      const p = { e: r.est_id, l: r.legajo, t: Number(r.ts), f: r.file_id };
      if (r.file_id === 'manual') { p.id = r.id; p.m = r.note || 'Manual'; }
      return p;
    }),
  },
  {
    name: 'employees',
    list: (s) => Object.values(s.employees),
    key: (x) => x.legajo,
    toRow: (x) => ({
      legajo: x.legajo, name: x.name || '', sector: x.sector || '', schedule_id: x.scheduleId || '',
      position: x.position || '', hire_date: x.hireDate || null, exit_date: x.exitDate || null, birth_date: x.birthDate || null,
      dni: x.dni || '', cuil: x.cuil || '', vac_group: x.vacGroup || '',
      first_name: x.firstName || '', last_name: x.lastName || '', phone: x.phone || '', email: x.email || '', notes: x.notes || '',
      updated_at: x.updatedAt || null, updated_by: x.updatedBy || '',
    }),
    fromRows: (rows) => Object.fromEntries(rows.map((r) => [r.legajo, {
      legajo: r.legajo, name: r.name, sector: r.sector, scheduleId: r.schedule_id,
      position: r.position || '', hireDate: r.hire_date || '', exitDate: r.exit_date || '', birthDate: r.birth_date || '',
      dni: r.dni || '', cuil: r.cuil || '', vacGroup: r.vac_group || '',
      firstName: r.first_name || '', lastName: r.last_name || '', phone: r.phone || '', email: r.email || '', notes: r.notes || '',
      updatedAt: Number(r.updated_at) || null, updatedBy: r.updated_by || '',
    }])),
    pk: 'legajo',
  },
  {
    name: 'schedules',
    list: (s) => s.schedules,
    key: (x) => x.id,
    toRow: (x) => ({ id: x.id, name: x.name || '', type: x.type, split: !!x.split, blocks: x.blocks || [], v: x._v || '', updated_at: x.updatedAt || null, updated_by: x.updatedBy || '' }),
    fromRows: (rows) => rows.map((r) => ({ id: r.id, name: r.name, type: r.type, split: !!r.split, blocks: r.blocks, _v: r.v || '', updatedAt: Number(r.updated_at) || null, updatedBy: r.updated_by || '' })),
  },
  {
    name: 'holidays',
    list: (s) => s.holidays,
    key: (x) => x.date,
    toRow: (x) => ({ date: x.date, name: x.name || '' }),
    fromRows: (rows) => rows.map((r) => ({ date: r.date, name: r.name })).sort((a, b) => a.date.localeCompare(b.date)),
    pk: 'date',
  },
  {
    name: 'leaves',
    list: (s) => s.leaves,
    key: (x) => x.id,
    toRow: (x) => ({
      id: x.id, legajo: x.legajo, date_from: x.from, date_to: x.to || x.from, type: x.type || '', status: x.status || 'aprobada', exception: !!x.exception, note: x.note || '',
      start_time: x.startTime || '', end_time: x.endTime || '', created_at: x.createdAt || null, updated_at: x.updatedAt || null, updated_by: x.updatedBy || '',
    }),
    fromRows: (rows) => rows.map((r) => ({
      id: r.id, legajo: r.legajo, from: r.date_from, to: r.date_to, type: r.type, status: r.status || 'aprobada', exception: !!r.exception, note: r.note || '',
      startTime: r.start_time || '', endTime: r.end_time || '', createdAt: Number(r.created_at) || null, updatedAt: Number(r.updated_at) || null, updatedBy: r.updated_by || '',
    })),
  },
  {
    name: 'vacGroups',
    table: 'vac_groups',
    list: (s) => s.vacGroups || [],
    key: (x) => x.id,
    toRow: (x) => ({ id: x.id, name: x.name || '', max_concurrent: Number(x.max) || 0, note: x.note || '', updated_at: x.updatedAt || null, updated_by: x.updatedBy || '' }),
    fromRows: (rows) => rows.map((r) => ({ id: r.id, name: r.name, max: r.max_concurrent || 0, note: r.note || '', updatedAt: Number(r.updated_at) || null, updatedBy: r.updated_by || '' })).sort((a, b) => a.name.localeCompare(b.name, 'es')),
  },
  {
    name: 'cronos',
    table: 'cronogramas',
    optional: true,
    list: (s) => s.cronos || [],
    key: (x) => x.id,
    // La categoría (Enfermería, HDD…) y el inicio de la Semana 1 viajan dentro de weeks como «_cat» y «_start», así no hace falta otra columna.
    toRow: (x) => ({ id: x.id, name: x.name || '', est_id: x.est || '', weeks: { ...(x.weeks || {}), ...(x.cat ? { _cat: x.cat } : {}), ...(x.start ? { _start: x.start } : {}) }, updated_at: x.updatedAt || null, updated_by: x.updatedBy || '' }),
    fromRows: (rows) => rows.map((r) => { const { _cat, _start, ...weeks } = r.weeks || {}; return { id: r.id, name: r.name, est: r.est_id || '', cat: _cat || '', start: _start || '', weeks, updatedAt: Number(r.updated_at) || null, updatedBy: r.updated_by || '' }; }).sort((a, b) => a.name.localeCompare(b.name, 'es')),
  },
  {
    name: 'cronoNov',
    table: 'crono_novedades',
    optional: true,
    list: (s) => s.cronoNov || [],
    key: (x) => x.id,
    toRow: (x) => {
      const { id, cron, date, createdAt, updatedAt, updatedBy, ...data } = x;
      return { id, cron_id: cron || '', date: date || (x.a && x.a.date) || null, data, created_at: createdAt || null, updated_by: updatedBy || '' };
    },
    fromRows: (rows) => rows.map((r) => ({ ...(r.data || {}), id: r.id, cron: r.cron_id, date: r.date || '', createdAt: Number(r.created_at) || null, updatedBy: r.updated_by || '' })),
  },
  {
    name: 'tasks',
    list: (s) => s.tasks || [],
    key: (x) => x.id,
    toRow: (x) => ({
      id: x.id, legajo: x.legajo || '', text: x.text || '', due: x.due || null, note: x.note || '', done: !!x.done, done_at: x.doneAt || null,
      created_at: x.createdAt || null, updated_at: x.updatedAt || null, updated_by: x.updatedBy || '',
    }),
    fromRows: (rows) => rows.map((r) => ({
      id: r.id, legajo: r.legajo || '', text: r.text || '', due: r.due || '', note: r.note || '', done: !!r.done, doneAt: Number(r.done_at) || null,
      createdAt: Number(r.created_at) || null, updatedAt: Number(r.updated_at) || null, updatedBy: r.updated_by || '',
    })),
  },
];

/* ---------------- Estado de la sincronización (para mostrar en pantalla) ---------------- */

let status = { pending: 0, error: '' };
const statusListeners = new Set();
function setStatus(patch) {
  status = { ...status, ...patch };
  statusListeners.forEach((l) => l());
}
export const getSyncStatus = () => status;
export const subscribeSync = (l) => (statusListeners.add(l), () => statusListeners.delete(l));

/* ---------------- Lectura ---------------- */

const MIGRATION_HINT = (e) =>
  /does not exist|schema cache|column/i.test(e?.message || '')
    ? '. Falta actualizar la base: en Supabase → SQL Editor corré supabase/migrations/20261202000000_cronogramas.sql (y antes las migraciones anteriores si no las corriste).'
    : '';

const PAGE = 1000; // máximo de filas por pedido que permite Supabase por defecto

async function fetchAll(table) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from(table).select('*').order(table === 'employees' ? 'legajo' : table === 'holidays' ? 'date' : 'id').range(from, from + PAGE - 1);
    if (error) throw new Error(`No se pudo leer ${table}: ${error.message}${MIGRATION_HINT(error)}`);
    out.push(...data);
    if (data.length < PAGE) return out;
  }
}

/** Trae todos los datos de la base y los devuelve con la forma del estado de la app. */
export async function loadAll(base) {
  // Las tablas nuevas son opcionales: si todavía no se corrió su migración, la app abre igual y avisa.
  const missing = [];
  const fetchSafe = (c) => fetchAll(c.table || c.name).catch((e) => {
    if (c.optional && /does not exist|schema cache|permission denied/i.test(e.message)) { missing.push(c.table || c.name); return []; }
    throw e;
  });
  const results = await Promise.all([...COLLECTIONS.map(fetchSafe), supabase.from('settings').select('data').eq('id', 1).maybeSingle()]);
  if (missing.length) setStatus({ error: `Falta actualizar la base para ${missing.join(', ')}: en Supabase → SQL Editor corré supabase/migrations/20261202000000_cronogramas.sql.` });
  const next = { ...base };
  COLLECTIONS.forEach((c, i) => (next[c.name] = c.fromRows(results[i])));
  const settingsRes = results[COLLECTIONS.length];
  if (settingsRes.error) throw new Error(`No se pudo leer settings: ${settingsRes.error.message}`);
  next.settings = { ...base.settings, ...(settingsRes.data?.data || {}) };
  return next;
}

/* ---------------- Escritura ---------------- */

const CHUNK_UPSERT = 500;
const CHUNK_DELETE = 100;
let queue = Promise.resolve();

function diff(c, prev, next) {
  const a = c.list(prev);
  const b = c.list(next);
  if (a === b) return null;
  const before = new Map(a.map((x) => [c.key(x), x]));
  const upserts = [];
  const seen = new Set();
  for (const x of b) {
    const k = c.key(x);
    seen.add(k);
    if (before.get(k) !== x) upserts.push(c.toRow(x)); // nuevo o modificado (los cambios crean objetos nuevos)
  }
  const deletes = [...before.keys()].filter((k) => !seen.has(k));
  return upserts.length || deletes.length ? { upserts, deletes } : null;
}

async function run(table, pk, { upserts, deletes, settings }) {
  if (settings) {
    // Se lee la configuración actual y se le aplican solo los cambios de esta pantalla.
    if (!settings.length) return;
    const cur = await supabase.from('settings').select('data').eq('id', 1).maybeSingle();
    if (cur.error) throw new Error(`settings: ${cur.error.message}`);
    const { error } = await supabase.from('settings').upsert([{ id: 1, data: applySettingsPatch(cur.data?.data || {}, settings) }], { onConflict: 'id' });
    if (error) throw new Error(`settings: ${error.message}`);
    setStatus({ pending: Math.max(0, status.pending - 1) });
    return;
  }
  for (let i = 0; i < upserts.length; i += CHUNK_UPSERT) {
    const { error } = await supabase.from(table).upsert(upserts.slice(i, i + CHUNK_UPSERT), { onConflict: pk });
    if (error) throw new Error(`${table}: ${error.message}${MIGRATION_HINT(error)}`);
    setStatus({ pending: Math.max(0, status.pending - Math.min(CHUNK_UPSERT, upserts.length - i)) });
  }
  for (let i = 0; i < deletes.length; i += CHUNK_DELETE) {
    const { error } = await supabase.from(table).delete().in(pk, deletes.slice(i, i + CHUNK_DELETE));
    if (error) throw new Error(`${table}: ${error.message}`);
    setStatus({ pending: Math.max(0, status.pending - Math.min(CHUNK_DELETE, deletes.length - i)) });
  }
}

/** Envía a la base las diferencias entre dos estados. Las escrituras se hacen en orden. */
export function push(prev, next) {
  const jobs = [];
  for (const c of COLLECTIONS) {
    const d = diff(c, prev, next);
    if (d) jobs.push([c.table || c.name, c.pk || 'id', d]);
  }
  if (prev.settings !== next.settings) jobs.push(['settings', 'id', { settings: settingsPatch(prev.settings, next.settings), upserts: [], deletes: [] }]);
  if (!jobs.length) return;
  const count = jobs.reduce((n, [, , d]) => n + d.upserts.length + d.deletes.length + (d.settings ? 1 : 0), 0);
  setStatus({ pending: status.pending + count });
  queue = queue
    .then(async () => {
      for (const [table, pk, d] of jobs) await run(table, pk, d);
    })
    .then(() => status.error && setStatus({ error: '' }))
    .catch((e) => {
      console.error(e);
      setStatus({ pending: 0, error: `No se pudieron guardar cambios en la base (${e.message}). Recargá la página para ver los datos guardados.` });
    });
}
