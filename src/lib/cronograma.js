// Cronogramas por establecimiento: ciclo de Semana 1 / Semana 2, turnos fijos, franqueros que cubren francos
// (también en otros establecimientos) y novedades del día (coberturas, cambios, ausencias, horas extra, notas).
// Código puro: lo usan la sección Cronogramas, Fichadas (como horario de cada persona) y los tests.
import { addDays, weekday, keyToTs, DAY, eachDay, altWeekOn } from './time.js';
import { isFullDay } from './personal.js';
import { fold } from './text.js';

/**
 * Grupo de reemplazo según el puesto: enfermería, cuidadores, mucamos, cocina y limpieza se reemplazan entre sí;
 * el resto (psicología, psiquiatría, médico, cada tipo de tallerista…) solo con gente de su mismo puesto.
 * null = sin puesto cargado (puede con todos).
 */
export function grupoDe(state, l) {
  const e = state.employees?.[l];
  const p = fold((e?.position || e?.sector || '').trim());
  if (!p) return null;
  if (/enfermer|cuidador|mucam|cocina|limpieza/.test(p)) return 'asistencial';
  return p;
}
/** Psicólogos y psiquiatras no se reemplazan: su ausencia solo se marca. */
export const sinReemplazo = (state, l) => /^(psicolog(ia|o|a)|psiquiatr(a|ia))$/.test(grupoDe(state, l) || '');
/** Grupos de las personas de un cronograma (para sumar a alguien a un turno). */
export function cronGrupos(state, cron) {
  const g = new Set();
  Object.values(cron?.weeks || {}).flat().forEach((r) => r.c.forEach((c) => { const x = isObj(c) && c.l && grupoDe(state, c.l); if (x) g.add(x); }));
  return g;
}
/** ¿Puede `l` reemplazar en un puesto del grupo `grupos` (Set o grupo suelto)? Sin grupo de un lado, sí. */
export function mismoGrupo(state, l, grupos) {
  const g = grupoDe(state, l);
  if (!g || !grupos) return true;
  if (typeof grupos === 'string') return g === grupos;
  return !grupos.size || grupos.has(g);
}

export const DEFAULT_CYCLE_START = '2026-11-30'; // lunes de una Semana 1 (se puede cambiar en Ajustes del cronograma)
export const SHIFTS = ['6 a 14', '14 a 22', '22 a 6', '9 a 13 y 17 a 21', '8 a 16'];
export const MOTIVOS = ['Enfermedad', 'Falta con aviso', 'Falta sin aviso', 'Trámite', 'Día particular', 'Otro'];
export const CUENTA = ['Horas extra', 'Franco trabajado', 'Devolución de horas', 'Sin compensación'];
/** Adicionales de una cobertura, horas extra o refuerzo: se pueden marcar varios juntos. */
export const ADICIONALES = [['50', 'Hora al 50'], ['100', 'Hora al 100'], ['noche', 'Noche'], ['feriado', 'Feriado trabajado'], ['franco', 'Franco trabajado']];
const AD_SHORT = { 50: 'al 50', 100: 'al 100', noche: 'noche', feriado: 'feriado trabajado', franco: 'franco trabajado' };
/** Compensación: una sola. `cuenta` es cómo la toma Fichadas en la diferencia. */
export const COMP = [['paga', 'Se paga', 'Horas extra'], ['dev', 'Devolución de horas', 'Devolución de horas'], ['sin', 'Sin compensación', 'Sin compensación']];
/** Cómo se cuenta una novedad en la diferencia (las viejas guardaban `cuenta`; las nuevas, `comp`). */
export const novCuenta = (n) => (n?.comp ? COMP.find((c) => c[0] === n.comp)?.[2] : n?.cuenta) || 'Horas extra';
export const compLabel = (n) => (n?.comp ? COMP.find((c) => c[0] === n.comp)?.[1] : n?.cuenta) || 'Se paga';
/** «al 100 · noche · feriado trabajado» (en el orden de ADICIONALES). */
export const adText = (ad) => ADICIONALES.map(([k]) => k).filter((k) => (ad || []).includes(k)).map((k) => AD_SHORT[k]).join(' · ');
/** Adicionales que se sugieren solos (nunca al 50 ni al 100): noche si el turno es de 22 a 6, feriado y franco trabajado. */
export function adSugeridos(state, dk, t, who) {
  const out = [];
  if (/\b22\s*a\s*0?6\b/.test(t || '')) out.push('noche');
  if ((state.holidays || []).some((h) => h.date === dk)) out.push('feriado');
  if (who && francosAll(state, dk).some((f) => f.l === who)) out.push('franco');
  return out;
}
export const PATTERNS = [['Sáb y dom', [5, 6]], ['Dom y lun', [6, 0]], ['Lun y mar', [0, 1]], ['Mar y mié', [1, 2]], ['Mié y jue', [2, 3]], ['Jue y vie', [3, 4]], ['Vie y sáb', [4, 5]], ['Solo dom', [6]]];
const TORDER = ['6 a 14', '8 a 16', '9 a 13 y 17 a 21', '14 a 22', '22 a 6'];

/** Lunes=0 … Domingo=6 */
export const dow = (dk) => (weekday(dk) + 6) % 7;
export const mondayOf = (dk) => addDays(dk, -dow(dk));
/** 1 o 2 según el ciclo de dos semanas. */
export function weekNo(dk, start = DEFAULT_CYCLE_START) {
  const weeks = Math.floor(Math.round((keyToTs(mondayOf(dk)) - keyToTs(mondayOf(start))) / DAY) / 7);
  return (((weeks % 2) + 2) % 2) + 1;
}
/** Lunes en que empezó la Semana 1 de ese cronograma (cada establecimiento tiene el suyo). */
export const cronStart = (state, cron) => cron?.start || state?.settings?.cronoStart || DEFAULT_CYCLE_START;
/** Cronograma de horario fijo (profesionales, talleristas): una sola semana que se repite, sin Semana 1 y 2. */
export const isWeekly = (state, cron) => !!state?.settings?.cronoSemanal?.[cron?.id];
/** Semana 1 o 2 de ese cronograma en una fecha (los semanales siempre usan la 1). */
export const cronWeek = (state, cron, dk) => (isWeekly(state, cron) ? 1 : weekNo(dk, cronStart(state, cron)));
/** Desde qué día Fichadas usa ese cronograma ('' = siempre). Antes, cada persona se controla con el horario de su ficha. */
export const cronFrom = (state, cron) => state?.settings?.cronoVigencia?.[cron?.id] || '';
/** 'no' = el cronograma no se usa en Fichadas (cada persona sigue con el horario de su ficha). */
const vigente = (state, cron, dk) => { const f = cronFrom(state, cron); return f !== 'no' && (!f || dk >= f); };
export const tLabel = (t) => (t ? `${t.replace(/\b22 a 6\b/, '22 a 06')} h` : 'Horario a confirmar');
export const tRank = (t) => { const i = TORDER.indexOf(t); return i < 0 ? 99 : i; };

/** «6 a 14» → [{start:'06:00', end:'14:00'}]; «9 a 13 y 17 a 21» → dos tramos; «22 a 6» termina al día siguiente. */
export function parseShift(t) {
  if (!t) return [];
  const out = [];
  const re = /(\d{1,2})(?::(\d{2}))?\s*a\s*(\d{1,2})(?::(\d{2}))?/g;
  let m;
  const hm = (h, mi) => `${String(Number(h) % 24).padStart(2, '0')}:${mi || '00'}`;
  while ((m = re.exec(t))) out.push({ start: hm(m[1], m[2]), end: hm(m[3], m[4]) });
  return out;
}
export const shiftMinutes = (t) => parseShift(t).reduce((a, b) => {
  const s = Number(b.start.slice(0, 2)) * 60 + Number(b.start.slice(3));
  let e = Number(b.end.slice(0, 2)) * 60 + Number(b.end.slice(3));
  if (e <= s) e += 1440;
  return a + e - s;
}, 0);

const isObj = (c) => c && typeof c === 'object';
export const isFq = (r) => r.k !== 'fijo';
/** Legajo que más aparece en la fila (el «dueño» del turno). */
export function rowOwner(r) {
  const n = {};
  r.c.forEach((c) => { if (isObj(c)) n[c.l] = (n[c.l] || 0) + 1; });
  return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || '';
}
/** Tramos de un horario en minutos desde las 0 h del día ([inicio, fin), fin puede pasar de 1440). */
const spans = (t) => parseShift(t).map((b) => { const a = +b.start.slice(0, 2) * 60 + +b.start.slice(3); let e = +b.end.slice(0, 2) * 60 + +b.end.slice(3); if (e <= a) e += 1440; return [a, e]; });
/** ¿Se pisan dos horarios del mismo día? Sin horario se toma como que sí (no se sabe). */
export const overlaps = (t1, t2) => { const a = spans(t1), b = spans(t2); if (!a.length || !b.length) return true; return a.some(([x, y]) => b.some(([u, v]) => x < v && u < y)); };
/** Horas de la fila en la semana, según el horario de cada día (8 h si no tiene horario). */
export const rowHours = (r) => Math.round(r.c.reduce((a, c) => a + (!c || c === 'F' ? 0 : shiftMinutes((c && c.t) || r.t) || 480), 0) / 6) / 10;

/* ---------------- Armado de un día ---------------- */

const gone = (state, l, dk) => { const e = state.employees[l]; return !e || (e.exitDate && e.exitDate <= dk); };
const leaveOf = (state, l, dk) => state.leaves.find((x) => x.legajo === l && (!x.status || x.status === 'aprobada') && isFullDay(x) && dk >= x.from && dk <= (x.to || x.from));
const same = (n, cron, date, key) => n.cron === cron && n.date === date && n.key === key;

function baseDay(state, cron, dk) {
  const wk = cronWeek(state, cron, dk), d = dow(dk);
  const rows = cron.weeks?.[wk] || [];
  const people = [], needs = [];
  let covers = [];
  for (const r of rows) {
    const c = r.c[d];
    if (!c) continue;
    if (isObj(c) && c.alt && !altWeekOn(dk, c.alt)) continue; // cada 15 días: esta semana no le toca
    const owner = rowOwner(r);
    if (!isFq(r)) {
      if (c === 'F') { if (owner && !gone(state, owner, dk)) needs.push({ key: r.id, t: r.t, forL: owner, why: 'franco' }); continue; }
      if (!c.l) continue; // fila sin persona asignada
      if (gone(state, c.l, dk)) { needs.push({ key: r.id, t: r.t, forL: c.l, why: 'baja' }); continue; }
      if (c.to && c.to !== cron.id) { needs.push({ key: r.id, t: r.t, forL: c.l, why: 'away', to: c.to }); continue; }
      people.push({ key: r.id, l: c.l, t: c.t || r.t, kind: 'fijo' }); // el día puede tener su propio horario
    } else if (c !== 'F' && !(c.to && c.to !== cron.id) && !gone(state, c.l, dk)) {
      covers.push({ key: r.id, l: c.l, t: c.t || null, kind: r.k, from: null, for: c.for || null });
    }
  }
  // Franqueros de otros establecimientos que ese día vienen a este (verde)
  for (const o of state.cronos || []) {
    if (o.id === cron.id) continue;
    for (const r of o.weeks?.[cronWeek(state, o, dk)] || []) {
      const c = r.c[d];
      if (isObj(c) && c.to === cron.id && !gone(state, c.l, dk)) covers.push({ key: `${o.id}/${r.id}`, l: c.l, t: c.t || (isFq(r) ? null : r.t), kind: 'in', from: o.id, for: c.for || null });
    }
  }
  const byL = new Map();
  for (const c of covers) {
    const e = byL.get(c.l);
    if (!e) byL.set(c.l, c);
    else { e.from = e.from || c.from; e.t = e.t || c.t; e.for = e.for || c.for; }
  }
  covers = [...byL.values()];
  // Un franco queda cubierto solo si se asignó a alguien (for). Si no, queda sin cubrir:
  // la app recomienda (recommendFor) pero no asigna sola.
  for (const n of needs) {
    const c = covers.find((x) => !x.covers && x.for && x.for === n.forL);
    if (c) { c.covers = n; c.t = c.t || n.t; n.by = c; }
  }
  return { people, needs, covers };
}

/**
 * Candidatos para cubrir un franco (need) de `cron` en la fecha, mejores primero:
 * franqueros sin nadie asignado ese día, con el mismo horario, del mismo establecimiento.
 * Devuelve [{ cron, wk, row, l, t, for, score, why }].
 */
export function recommendFor(state, cron, dk, need) {
  const d = dow(dk), out = [];
  for (const k of state.cronos || []) {
    const wk = cronWeek(state, k, dk);
    for (const r of k.weeks?.[wk] || []) {
      if (!isFq(r)) continue;
      const z = r.c[d], l = isObj(z) ? z.l : rowOwner(r);
      if (!l || z === 'F' || gone(state, l, dk) || leaveOf(state, l, dk)) continue;
      if (!mismoGrupo(state, l, grupoDe(state, need.forL))) continue; // otro puesto (ej. un enfermero no cubre a un psicólogo)
      const cell = isObj(z) ? z : {};
      if (cell.for === need.forL && (cell.to || k.id) === cron.id) continue; // ya es quien lo cubre
      const busy = !!cell.for, away = cell.to && cell.to !== cron.id, sameT = cell.t ? cell.t === need.t : null;
      let score = 0, why = [];
      if (!busy) { score += 4; why.push(isObj(z) ? 'ese día no cubre a nadie' : 'ese día no tiene turno'); } else why.push('ya cubre a otra persona');
      if (sameT === true) { score += 3; why.push(`ya trabaja ${tLabel(need.t)}, el mismo horario`); } else if (sameT === null) score += 1; else why.push(`ese día trabaja ${tLabel(cell.t)}`);
      if (k.id === cron.id) score += 2;
      out.push({ cron: k, wk, row: r, l, t: cell.t || null, for: cell.for || null, score, why: why.join(' · ') });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/**
 * Turnos de un día en un cronograma, con licencias aprobadas, bajas y novedades aplicadas.
 * Cada item: { key, t, l (titular), worker (quien trabaja), state: ok|hueco|cub, absent, kind, from, covering, swap, cover, extras, notes }.
 */
export function cronDay(state, cron, dk) {
  const b = baseDay(state, cron, dk), items = [];
  const nov = (state.cronoNov || []).filter((n) => n.cron === cron.id);
  const nv = (key) => nov.filter((n) => n.type !== 'cambio' && same(n, cron.id, dk, key));
  const swapOf = (key, l) => {
    for (const n of state.cronoNov || []) {
      if (n.type !== 'cambio') continue;
      if (same(n.a, cron.id, dk, key)) return { l: n.b.l, n };
      if (same(n.b, cron.id, dk, key)) return { l: n.a.l, n };
    }
    return { l, n: null };
  };
  const person = (key, l0, t, extra) => {
    const sw = swapOf(key, l0), l = sw.l;
    const leave = leaveOf(state, l, dk);
    const ns = nv(key);
    const aus = ns.find((n) => n.type === 'ausencia');
    const cover = ns.find((n) => n.type === 'cobertura');
    const absent = leave ? leave.type : aus ? aus.motivo : '';
    items.push({ key, t, l, worker: absent ? cover?.who || null : l, state: absent ? (cover ? 'cub' : sinReemplazo(state, l) ? 'aus' : 'hueco') : 'ok', absent, swap: sw.n, cover, extras: ns.filter((n) => n.type === 'extra'), notes: ns.filter((n) => n.type === 'nota'), ...extra });
  };
  b.people.forEach((x) => person(x.key, x.l, x.t, { kind: 'fijo' }));
  b.covers.forEach((x) => person(x.key, x.l, x.t, { kind: x.kind, from: x.from, covering: x.covers }));
  b.needs.filter((n) => !n.by).forEach((n) => {
    const ns = nv(n.key), cover = ns.find((x) => x.type === 'cobertura');
    items.push({ key: n.key, t: n.t, l: n.forL, worker: cover?.who || null, state: cover ? 'cub' : 'hueco', absent: n.why === 'franco' ? 'Franco' : n.why === 'baja' ? 'De baja' : 'En otro establecimiento', why: n.why, cover, extras: [], notes: ns.filter((x) => x.type === 'nota'), kind: 'need' });
  });
  // Refuerzos: alguien de más en un turno (no reemplaza a nadie).
  nov.filter((n) => n.type === 'refuerzo' && n.date === dk).forEach((n) => {
    items.push({ key: `ref:${n.id}`, t: n.t, l: n.who, worker: n.who, state: 'ok', absent: '', kind: 'refuerzo', ref: n, extras: [], notes: [] });
  });
  items.sort((x, y) => tRank(x.t) - tRank(y.t) || (x.kind === 'refuerzo') - (y.kind === 'refuerzo'));
  const wk = cronWeek(state, cron, dk), d = dow(dk);
  const francos = [...new Set([
    ...b.needs.filter((n) => n.why === 'franco').map((n) => n.forL),
    ...(cron.weeks?.[wk] || []).filter((r) => isFq(r) && r.c[d] === 'F').map(rowOwner).filter((l) => l && !gone(state, l, dk)),
  ])];
  return { items, needs: b.needs, francos };
}

/** Cobertura del cronograma base (sin licencias ni novedades) para un día: quién cubre cada franco. */
export const baseCoverage = (state, cron, dk) => baseDay(state, cron, dk);

export const huecos = (state, cron, dk) => cronDay(state, cron, dk).items.filter((x) => x.state === 'hueco').length;

/** Personas de baja que todavía figuran en el cronograma. */
export function bajasEn(state, cron, dk) {
  const ls = new Set();
  Object.values(cron.weeks || {}).flat().forEach((r) => r.c.forEach((c) => { if (isObj(c) && c.l && gone(state, c.l, dk)) ls.add(c.l); }));
  return [...ls];
}

/**
 * Turnos de cada persona un día (y los de la noche anterior que terminan ese día), según los cronogramas con novedades.
 * Map(legajo → [{ t, cron, off }]); off = -1440 para los turnos del día anterior. `skip` = { cron, key } no se cuenta
 * (el turno que se está editando, así quien ya lo cubre no figura ocupado por ese mismo turno).
 */
export function workMap(state, dk, skip) {
  const m = new Map();
  for (const [d, off] of [[addDays(dk, -1), -1440], [dk, 0]]) for (const c of state.cronos || []) for (const x of cronDay(state, c, d).items) {
    if (!x.worker) continue;
    if (skip && off === 0 && c.id === skip.cron && x.key === skip.key) continue;
    if (!m.has(x.worker)) m.set(x.worker, []);
    m.get(x.worker).push({ t: x.t, cron: c, off, key: x.key });
  }
  return m;
}
/** Por qué esa persona no puede trabajar ese día: licencia aprobada (vacaciones, licencia médica…) o ausencia marcada. '' si está disponible. */
export function noDisponible(state, l, dk) {
  const lv = leaveOf(state, l, dk);
  if (lv) return lv.type || 'De licencia';
  const a = (state.cronoNov || []).find((n) => n.type === 'ausencia' && n.who === l && n.date === dk);
  return a ? `Ausente (${(a.motivo || '').toLowerCase()})` : '';
}
/** Horario de horas extra que empiezan al terminar el turno `t` y duran `h` horas (ej. «14 a 18»). */
export function extraShift(t, h) {
  const b = parseShift(t); if (!b.length || !h) return '';
  const end = b[b.length - 1].end, m = +end.slice(0, 2) * 60 + +end.slice(3) + h * 60;
  const f = (x) => { const hh = Math.floor((x % 1440) / 60), mm = x % 60; return `${hh}${mm ? ':' + String(mm).padStart(2, '0') : ''}`; };
  return `${f(+end.slice(0, 2) * 60 + +end.slice(3))} a ${f(m)}`;
}
/** El turno que ya tiene esa persona y se pisa con el horario `t` de ese día (null si no se pisa). */
export function clashIn(list, t) {
  const b = spans(t);
  if (!b.length || !list) return null;
  // Un franquero libre (sin horario ese día) no está ocupado.
  return list.find((w) => { const a = spans(w.t); return a.some(([x, y]) => b.some(([u, v]) => x + w.off < v && u < y + w.off)); }) || null;
}

/** Quién trabaja (en cualquier cronograma) un día dado. */
export function busyOn(state, dk) {
  const s = new Set();
  for (const c of state.cronos || []) cronDay(state, c, dk).items.forEach((x) => x.worker && s.add(x.worker));
  return s;
}
/**
 * Dónde figura una persona un día según los cronogramas, sin novedades: una entrada por celda.
 * `at` es el cronograma donde trabaja (el destino si la celda dice «va a otro»).
 * Más de una entrada = la persona está cargada dos veces ese día.
 */
export function placesOn(state, l, dk) {
  const out = [], d = dow(dk);
  if (!l) return out;
  for (const c of state.cronos || []) {
    const wk = cronWeek(state, c, dk);
    for (const r of c.weeks?.[wk] || []) {
      const x = r.c[d];
      if (isObj(x) && x.l === l) out.push({ cron: c, wk, row: r, d, t: x.t || (isFq(r) ? null : r.t), at: x.to && x.to !== c.id ? x.to : c.id, cell: x });
    }
  }
  return out;
}

export const francosAll =(state, dk) => (state.cronos || []).flatMap((c) => cronDay(state, c, dk).francos.map((l) => ({ l, cron: c.id })));
export const franqueros = (state) => [...new Set((state.cronos || []).flatMap((c) => Object.values(c.weeks || {}).flat().filter(isFq).flatMap((r) => r.c.filter(isObj).map((x) => x.l))))];
/** Legajos que figuran en algún cronograma. */
export const cronoPeople = (state) => new Set((state.cronos || []).flatMap((c) => Object.values(c.weeks || {}).flat().flatMap((r) => r.c.filter(isObj).map((x) => x.l))));

/** Horas de cada persona en una semana (lunes `mon`), según los cronogramas con novedades. */
export function weekHours(state, mon) {
  const h = new Map();
  for (const c of state.cronos || []) for (let i = 0; i < 7; i++) {
    for (const x of cronDay(state, c, addDays(mon, i)).items) {
      if (x.worker) h.set(x.worker, (h.get(x.worker) || 0) + (shiftMinutes(x.t) || 480) / 60);
      for (const e of x.extras) h.set(e.who, (h.get(e.who) || 0) + e.h);
    }
  }
  return h;
}

/* ---------------- Horario esperado para Fichadas ---------------- */

/**
 * Turnos esperados de cada persona entre dos fechas según los cronogramas (con coberturas, cambios y horas extra).
 * Devuelve Map(legajo → { byDate: {AAAA-MM-DD: [{start,end,est,label}]}, tags, crons: Set(nombre), from }).
 * Los días anteriores a la vigencia de cada cronograma (cronFrom) no se incluyen.
 * Los tramos contiguos del mismo día se unen (ej. turno + 8 h extra = un turno de 16 h).
 */
export function cronoSchedules(state, from, to) {
  const out = new Map();
  if (!from || !to || !(state.cronos || []).length) return out;
  const toMin = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
  const span = (b) => { const s = toMin(b.start); let e = toMin(b.end); if (e <= s) e += 1440; return e - s; };
  const get = (l, name) => {
    if (!out.has(l)) out.set(l, { byDate: {}, tags: {}, crons: new Set() });
    const o = out.get(l);
    if (name) o.crons.add(name);
    return o;
  };
  // cuenta: si el turno es «de más» (cobertura u horas extra), cómo se cuenta; full: si es un turno completo.
  // ad: adicionales marcados (al 50, al 100, noche, feriado, franco trabajado), se informan aparte en Fichadas.
  const add = (l, dk, blocks, est, name, more, ad) => {
    if (!l || !blocks.length) return;
    const o = get(l, name);
    (o.byDate[dk] ||= []).push(...blocks.map((b, i) => ({ ...b, est: est || '', dm: more ? [{ min: span(b), cuenta: more.cuenta, full: more.full, n: i ? 0 : 1 }] : [], ad: ad?.length ? [{ min: span(b), ad, n: i ? 0 : 1 }] : [] })));
  };
  const tag = (l, dk, t) => { if (l) (get(l).tags[dk] ||= []).push(t); };
  for (const dk of eachDay(addDays(from, -1), to)) {
    const days = state.cronos.filter((c) => vigente(state, c, dk)).map((c) => [c, cronDay(state, c, dk).items]);
    // Franqueros libres ese día (sin turno asignado): si cubren a alguien, es su día de trabajo, no un turno de más.
    const free = new Set(days.flatMap(([, items]) => items.filter((x) => x.worker && x.worker === x.l && !parseShift(x.t).length).map((x) => x.l)));
    for (const [c, items] of days) for (const x of items) {
      const blocks = parseShift(x.t);
      if (!blocks.length) continue;
      const est = c.est;
      if (x.kind === 'refuerzo') {
        const cuenta = novCuenta(x.ref);
        add(x.worker, dk, blocks, est, c.name, { cuenta, full: true }, x.ref.ad);
        tag(x.worker, dk, { type: 'refuerzo', cron: c.name, ad: x.ref.ad || [], cuenta, motivo: x.ref.motivo || '', est, t: x.t });
        continue;
      }
      // El titular conserva su turno aunque falte: Fichadas lo muestra como licencia o ausencia.
      if (x.kind !== 'need') add(x.l, dk, blocks, est, c.name);
      if (x.swap) tag(x.l, dk, { type: 'cambio', with: x.swap.a.l === x.l ? x.swap.b.l : x.swap.a.l, est, t: x.t });
      if (x.worker && x.worker !== x.l) {
        const regular = free.has(x.worker);
        const cuenta = regular ? '' : novCuenta(x.cover);
        const ad = x.cover?.ad || [];
        add(x.worker, dk, blocks, est, c.name, regular ? null : { cuenta, full: true }, ad);
        tag(x.worker, dk, { type: 'cubrio', forL: x.l, cuenta, ad, motivo: x.absent, est, t: x.t });
        if (x.kind !== 'need') tag(x.l, dk, { type: 'cubierto', by: x.worker, motivo: x.absent, est, t: x.t });
      }
      for (const e of x.extras) {
        const last = blocks[blocks.length - 1];
        const endH = Number(last.end.slice(0, 2)), endM = last.end.slice(3);
        const cuenta = novCuenta(e);
        add(e.who, dk, [{ start: last.end, end: `${String((endH + e.h) % 24).padStart(2, '0')}:${endM}` }], est, c.name, { cuenta, full: e.h * 60 >= 480 }, e.ad);
        tag(e.who, dk, { type: 'extra', h: e.h, cuenta, ad: e.ad || [], est, t: x.t });
      }
    }
  }
  for (const o of out.values()) {
    // Desde cuándo rige el cronograma para esa persona: la vigencia más temprana de los cronogramas donde figura.
    const fs = state.cronos.filter((c) => o.crons.has(c.name)).map((c) => cronFrom(state, c));
    o.from = fs.includes('') || !fs.length ? '' : fs.sort()[0];
    for (const [dk, bs] of Object.entries(o.byDate)) {
      const norm = bs.map((b) => { const s = toMin(b.start); let e = toMin(b.end); if (e <= s) e += 1440; return { ...b, s, e }; }).sort((a, b) => a.s - b.s);
      const merged = [];
      for (const b of norm) {
        const last = merged[merged.length - 1];
        if (last && b.s <= last.e) {
          // Turnos superpuestos (ej. figura dos veces el mismo): solo se suma la parte que no se pisa.
          const extra = Math.max(0, b.e - last.e);
          if (extra) last.dm = [...last.dm, ...b.dm.map((x) => ({ ...x, min: Math.min(x.min, extra) }))];
          if (extra) last.ad = [...(last.ad || []), ...(b.ad || []).map((x) => ({ ...x, min: Math.min(x.min, extra) }))];
          last.e = Math.max(last.e, b.e);
          continue;
        }
        merged.push({ ...b });
      }
      o.byDate[dk] = merged.map((b) => ({ start: b.start, end: `${String(Math.floor((b.e % 1440) / 60)).padStart(2, '0')}:${String(b.e % 60).padStart(2, '0')}`, endDays: b.e > 1440 ? Math.floor(b.e / 1440) || 1 : 0, est: b.est, dm: b.dm, ad: b.ad || [] }));
    }
  }
  return out;
}

/** Ausencias marcadas en el cronograma que justifican el día en Fichadas (todas menos «Falta sin aviso»). */
export function cronoLeaves(state, legajo) {
  return (state.cronoNov || []).filter((n) => n.type === 'ausencia' && n.who === legajo && n.motivo !== 'Falta sin aviso').map((n) => ({ legajo, from: n.date, to: n.date, type: n.motivo, status: 'aprobada' }));
}

/* ---------------- Armado automático de franqueros ---------------- */

/** Cada franquero cubre los francos de su establecimiento; los que sobran se cubren con franqueros libres de otros (verde). */
export function autoPlan(cronos) {
  const plan = JSON.parse(JSON.stringify(cronos)), left = [], moves = [], idle = [];
  let covered = 0;
  plan.forEach((cr) => [1, 2].forEach((wk) => {
    const rows = cr.weeks?.[wk] || [];
    rows.forEach((r) => { if (isFq(r)) r.c = r.c.map((c) => (isObj(c) && c.visit ? null : c)); });
    const fq = rows.filter((r) => r.k === 'franquero' && r.c.some(isObj));
    for (let d = 0; d < 7; d++) {
      const needs = rows.filter((r) => !isFq(r) && r.c[d] === 'F' && rowOwner(r)).map((r) => ({ t: r.t, forL: rowOwner(r) }));
      const avail = fq.filter((r) => r.c[d] && r.c[d] !== 'F');
      avail.forEach((r, i) => {
        const nd = needs[i];
        r.c[d] = nd ? { l: rowOwner(r), t: nd.t, for: nd.forL } : { l: rowOwner(r), t: null };
        if (nd) covered++; else idle.push({ cron: cr.id, wk, d, r });
      });
      needs.slice(avail.length).forEach((nd) => left.push({ cron: cr.id, wk, d, ...nd }));
    }
  }));
  for (const l of [...left]) {
    const i = idle.findIndex((x) => x.wk === l.wk && x.d === l.d && x.cron !== l.cron);
    if (i < 0) continue;
    const x = idle.splice(i, 1)[0];
    x.r.c[l.d] = { l: rowOwner(x.r), t: l.t, to: l.cron, for: l.forL };
    moves.push({ ...l, who: rowOwner(x.r), fromCron: x.cron });
    left.splice(left.indexOf(l), 1);
    covered++;
  }
  return { plan, covered, left, moves };
}

/* ---------------- Constancias ---------------- */

export function novLine(n, name, cronName) {
  const t = n.t ? `${cronName(n.cron)} · ${tLabel(n.t)}` : cronName(n.cron);
  switch (n.type) {
    case 'cambio': return `Cambio de turno en ${cronName(n.a.cron)}: ${name(n.a.l)} (${n.a.date.slice(8)}/${n.a.date.slice(5, 7)}, ${tLabel(n.a.t)}) ⇄ ${name(n.b.l)} (${n.b.date.slice(8)}/${n.b.date.slice(5, 7)}, ${tLabel(n.b.t)})`;
    case 'cobertura': return `${t}: cubrió ${name(n.who)} por ${name(n.forL)} (${(n.motivo || '').toLowerCase()}), ${n.h} h${n.comp || n.cuenta ? ` · ${compLabel(n).toLowerCase()}` : ''}${n.ad?.length ? ` · ${adText(n.ad)}` : ''}`;
    case 'refuerzo': return `${t}: refuerzo de ${name(n.who)}${n.motivo ? ` (${n.motivo})` : ''}, ${n.h} h${n.comp ? ` · ${compLabel(n).toLowerCase()}` : ''}${n.ad?.length ? ` · ${adText(n.ad)}` : ''}`;
    case 'ausencia': return `${t}: faltó ${name(n.who)} (${(n.motivo || '').toLowerCase()})`;
    case 'extra': return `${t}: ${name(n.who)} hizo ${n.h} h extra · ${compLabel(n).toLowerCase()}${n.ad?.length ? ` · ${adText(n.ad)}` : ''}`;
    default: return `${t}: ${n.nota}`;
  }
}
export const novDate = (n) => (n.type === 'cambio' ? n.a.date : n.date);
