import { analyzeEmployee, summarize, balance, rotativoQuota, ISSUE_LABELS, INFO_LABELS, FRANCO_COMP } from './engine.js';
import { punchesByLegajo } from './store.js';
import { isFullDay } from './personal.js';
import { cronoSchedules, cronoLeaves } from './cronograma.js';
import { DAY, keyToTs, dateKey, fmtTime, fmtDate, fmtDuration, WEEKDAYS_SHORT, weekday, eachDay } from './time.js';

const eachDayIn = (a, b, from, to) => (a > to || b < from ? [] : eachDay(a < from ? from : a, b > to ? to : b));

export const STATUS_FILTERS = [
  { id: 'todos', label: 'Todos' },
  { id: 'incidencias', label: 'Con incidencias' },
  { id: 'tarde', label: 'Llegadas tarde' },
  { id: 'anticipada', label: 'Salidas anticipadas' },
  { id: 'incompleto', label: 'Incompletos' },
  { id: 'ausente', label: 'Ausencias' },
  { id: 'fuera', label: 'Fuera de horario' },
  { id: 'cobertura', label: 'Coberturas y cambios' },
  { id: 'ok', label: 'Cumplidos' },
];

/** Solicitudes que excusan días en Fichadas: las aprobadas de días completos (los permisos por horas no). */
export const leaveCounts = (l) => (!l.status || l.status === 'aprobada') && isFullDay(l);

function rowMatches(r, status) {
  switch (status) {
    case 'todos': return true;
    case 'incidencias': return r.issues.length > 0;
    case 'incompleto': return r.issues.includes('sin_ingreso') || r.issues.includes('sin_egreso');
    case 'ok': return r.issues.length === 0 && (r.entry || r.exit);
    case 'cobertura': return r.tags.length > 0;
    default: return r.issues.includes(status);
  }
}

let reportSeq = 0; // invalida la caché de turnos del motor en cada cálculo (los cronogramas cambian seguido)

export function computeReport(state, { from, to, estId = '', sector = '', q = '', status = 'todos' }) {
  const byLeg = punchesByLegajo(state.punches);
  const holidays = new Map(state.holidays.map((h) => [h.date, h.name]));
  const schedById = Object.fromEntries(state.schedules.map((s) => [s.id, s]));
  const coverage = {};
  for (const f of state.files) {
    if (!f.from) continue;
    (coverage[f.estId] ||= []).push([f.from, f.to]);
  }
  const covered = (e, dk) => (coverage[e] || []).some(([a, b]) => dk >= a && dk <= b);
  const lo = from ? keyToTs(from) - DAY : -Infinity;
  const hi = to ? keyToTs(to) + 2 * DAY : Infinity;
  const needle = q.trim().toLowerCase();

  // Quien figura en un cronograma tiene como horario sus turnos de cada día (con coberturas y cambios).
  const crono = cronoSchedules(state, from, to);
  const legajos = new Set([...byLeg.keys(), ...Object.values(state.employees).filter((e) => e.scheduleId).map((e) => e.legajo), ...crono.keys()]);
  const out = [];
  for (const l of legajos) {
    const emp = state.employees[l] || { legajo: l, name: '', sector: '', scheduleId: '' };
    if (from && emp.exitDate && emp.exitDate < from) continue; // ya no trabaja en el período
    if (sector && (emp.sector || '') !== sector) continue;
    if (needle && !`${emp.legajo} ${emp.name}`.toLowerCase().includes(needle)) continue;
    const all = byLeg.get(l) || [];
    const ests = new Set(all.map((p) => p.e));
    if (estId && !ests.has(estId)) continue;
    const cs = crono.get(l);
    const sch = cs ? { id: `crono-${l}`, _v: ++reportSeq, type: 'cronograma', name: `Cronograma: ${[...cs.crons].join(', ')}`, byDate: cs.byDate } : schedById[emp.scheduleId] || null;
    const punches = all.filter((p) => p.t >= lo && p.t < hi);
    const leaves = [...state.leaves.filter((x) => x.legajo === l && leaveCounts(x)), ...cronoLeaves(state, l)];
    let rows = analyzeEmployee({
      punches,
      schedule: sch,
      settings: state.settings,
      holidays,
      leaves,
      from,
      to,
      isCovered: (dk, est) => (est ? [est] : [...ests]).some((e) => covered(e, dk)),
    });
    if (estId) rows = rows.filter((r) => !r.est || r.est === estId);
    // Coberturas, cambios y horas extra del cronograma: se muestran en el turno de ese día.
    const tags = cs?.tags || {};
    const tagged = new Set();
    for (const r of rows) {
      r.tags = [];
      if (!tags[r.date] || tagged.has(r.date) || !r.inst) continue;
      r.tags = tags[r.date];
      tagged.add(r.date);
    }
    for (const r of rows) if (!r.inst && tags[r.date] && !tagged.has(r.date)) { r.tags = tags[r.date]; tagged.add(r.date); }
    const summary = summarize(rows);
    if (sch?.type === 'rotativo') {
      // Rotativos: lo esperado es el cupo mensual (del 1 al anteúltimo menos 6 francos), no turno por turno.
      const quota = rotativoQuota({
        schedule: sch,
        from,
        to,
        isCovered: (dk) => [...ests].some((e) => covered(e, dk)),
        // El franco compensatorio no baja el cupo: el turno que no hizo resta en la diferencia.
        isOff: (dk) => (emp.hireDate && dk < emp.hireDate) || (emp.exitDate && dk > emp.exitDate) || leaves.some((x) => x.type !== FRANCO_COMP && dk >= x.from && dk <= (x.to || x.from)),
      });
      summary.quota = quota;
      summary.expected = quota.minutes;
      summary.fc = leaves.filter((x) => x.type === FRANCO_COMP).reduce((a, x) => a + [...eachDayIn(x.from, x.to || x.from, from, to)].length, 0);
      balance(summary);
      const full = rows.filter((r) => r.inst && r.entry && r.exit);
      // En turno cortado, un día cuenta como turno completo aunque tenga dos tramos.
      summary.daysWorked = sch.split ? new Set(full.map((r) => r.date)).size : full.length;
    }
    const shown = rows.filter((r) => rowMatches(r, status));
    if ((!rows.length && !summary.quota?.minutes) || (status !== 'todos' && !shown.length)) continue;
    out.push({ emp, sch, rows: shown, allRows: rows, summary, ests: [...ests] });
  }
  out.sort((a, b) => (a.emp.name || '~').localeCompare(b.emp.name || '~', 'es') || Number(a.emp.legajo) - Number(b.emp.legajo));
  const total = summarize(out.flatMap((x) => x.allRows));
  total.expected = out.reduce((a, x) => a + x.summary.expected, 0);
  for (const k of ['diferencia', 'noCumplidas', 'horasExtra']) total[k] = out.reduce((a, x) => a + x.summary[k], 0);
  total.saldo = total.diferencia;
  return { list: out, total };
}

export function statusText(r) {
  const parts = r.issues.map((i) => ISSUE_LABELS[i]);
  if (r.issues.includes('tarde')) parts[r.issues.indexOf('tarde')] += ` (${r.lateMin} min)`;
  if (r.issues.includes('anticipada')) parts[r.issues.indexOf('anticipada')] += ` (${r.earlyMin} min)`;
  if (!parts.length) parts.push(r.entry || r.exit ? 'Cumplido' : '');
  return parts.filter(Boolean).join(' · ');
}

const GENERIC_NOTES = new Set(['Manual', 'Fichada manual', 'Salida completada desde el reporte', 'Ingreso completado desde el reporte']);

/** Observaciones de un día: feriado, licencia, extra, fichadas manuales e intermedias. */
export function rowObs(r) {
  return [
    ...r.info.filter((i) => i !== 'sin_horario').map((i) => (i === 'feriado' ? `Feriado: ${r.holidayName}` : i === 'licencia' ? `Licencia: ${r.leaveType}` : i === 'extra' ? `Extra +${r.extraMin} min` : i === 'temprana' ? `Llegada temprana +${r.earlyArrMin} min` : INFO_LABELS[i])),
    r.entry?.m && !GENERIC_NOTES.has(r.entry.m) ? `Ingreso manual: ${r.entry.m}` : '',
    r.exit?.m && !GENERIC_NOTES.has(r.exit.m) ? `Egreso manual: ${r.exit.m}` : '',
    r.mids.length ? `Fichadas intermedias: ${r.mids.map((m) => fmtTime(m.t)).join(', ')}` : '',
  ].filter(Boolean).join(' · ');
}

/** Minutos con signo: +1:30 / -8:00 */
export function fmtSigned(min) {
  if (!min) return '0:00';
  return (min > 0 ? '+' : '') + fmtDuration(min);
}

export function buildExportSheets(report, state) {
  const estName = (id) => state.establishments[id]?.name || '';
  const detail = [[
    'Legajo', 'Nombre', 'Sector', 'Horario', 'Establecimiento', 'Fecha', 'Día', 'Turno esperado', 'Ingreso', 'Egreso',
    'Fecha egreso', 'Horas trabajadas (en horario)', 'Horas sin fichada', 'Horas esperadas', 'Tarde (min)', 'Salida anticipada (min)', 'Llegada temprana (min)', 'Extra (min)', 'Estado', 'Observaciones',
  ]];
  const summary = [[
    'Legajo', 'Nombre', 'Sector', 'Horario', 'Turnos', 'Cumplimiento %', 'Llegadas tarde', 'Minutos tarde',
    'Salidas anticipadas', 'Minutos anticipados', 'Sin fichada completa', 'Faltas sin aviso', 'Fuera de horario', 'Horas trabajadas (en horario)', 'Horas esperadas',
    'Diferencia (h)', 'Turnos de más a pagar', 'Francos a favor', 'Francos compensatorios', 'Horas no cumplidas (h)', 'Horas extra (h)', 'Llegadas tempranas (h)', 'Salidas extendidas (h)', 'Días esperados (rotativo)', 'Turnos completos (rotativo)',
  ]];
  const h = (m) => Math.round((m / 60) * 100) / 100;
  for (const { emp, sch, rows, summary: s } of report.list) {
    summary.push([
      Number(emp.legajo), emp.name, emp.sector, sch?.name || 'Sin horario', s.turnos, s.cumplimiento ?? '', s.tarde, s.tardeMin,
      s.anticipada, s.anticipadaMin, s.incompleto, s.ausente, s.fuera, h(s.worked), h(s.expected),
      sch ? h(s.diferencia) : '', s.nPagar + s.nDoble + s.nFuera, s.nFranco, s.fc, sch ? h(s.noCumplidas) : '', h(s.horasExtra), h(s.temprano), h(s.extra), s.quota ? s.quota.days : '', s.quota ? s.daysWorked : '',
    ]);
    for (const r of rows) {
      const obs = [...(r.tags || []).map((t) => tagText(t, state).text.replace(/^\S+ /, '')), rowObs(r)].filter(Boolean).join(' · ');
      detail.push([
        Number(emp.legajo), emp.name, emp.sector, sch?.name || 'Sin horario', estName(r.est), fmtDate(r.date), WEEKDAYS_SHORT[weekday(r.date)],
        r.inst ? r.inst.label : '', r.entry ? fmtTime(r.entry.t) : '', r.exit ? fmtTime(r.exit.t) : '',
        r.exit ? fmtDate(dateKey(r.exit.t)) : '', r.workedMin ? h(r.workedMin) : '', r.missingMin ? h(r.missingMin) : '', r.expectedMin ? h(r.expectedMin) : '',
        r.lateMin || '', r.earlyMin || '', r.earlyArrMin || '', r.extraMin || '', statusText(r), obs,
      ]);
    }
  }
  return [{ name: 'Resumen', rows: summary }, { name: 'Detalle', rows: detail }];
}

/** Nombre corto para las etiquetas: el apellido si el nombre viene como «Apellido, Nombre». */
const shortName = (state, l) => { const n = state.employees[l]?.name || `Leg. ${l}`; return n.includes(',') ? n.split(',')[0].trim() : n; };

/**
 * Texto de una etiqueta de cobertura / cambio / horas extra del cronograma.
 * Devuelve { kind: 'cov'|'swap', text, title }.
 */
export function tagText(t, state) {
  const est = state.establishments[t.est]?.name || '';
  const where = [est, t.t ? `turno ${t.t} h` : ''].filter(Boolean).join(' · ');
  const full = (l) => state.employees[l]?.name || `Leg. ${l}`;
  switch (t.type) {
    case 'cubrio': return { kind: 'cov', text: `🔁 Cubrió a ${shortName(state, t.forL)}${t.cuenta ? ` · ${t.cuenta}` : ''}`, title: `Cubrió a ${full(t.forL)}${t.motivo ? ` (${t.motivo.toLowerCase()})` : ''}${where ? ` · ${where}` : ''}${t.cuenta ? ` · se cuenta como ${t.cuenta.toLowerCase()}` : ' · era su día de franquero'}` };
    case 'cubierto': return { kind: 'cov', text: `🔁 Cubierto por ${shortName(state, t.by)}`, title: `Lo cubrió ${full(t.by)}${t.motivo ? ` (${t.motivo.toLowerCase()})` : ''}${where ? ` · ${where}` : ''}` };
    case 'cambio': return { kind: 'swap', text: `⇄ Cambió turno con ${shortName(state, t.with)}`, title: `Cambio de turno con ${full(t.with)}${where ? ` · ${where}` : ''}` };
    default: return { kind: 'cov', text: `⏱ +${t.h} h extra · ${t.cuenta}`, title: `${t.h} h extra cargadas en el cronograma${est ? ` · ${est}` : ''} · se cuentan como ${t.cuenta.toLowerCase()}` };
  }
}

/** Detalle de la diferencia: «+1 a pagar · −2 sin fichada completa…». */
export function diffParts(s) {
  const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  return [
    s.nPagar > 0 && `+${n(s.nPagar, 'turno a pagar', 'turnos a pagar')}`,
    s.nFranco > 0 && `+${n(s.nFranco, 'franco a favor', 'francos a favor')}`,
    s.nDoble > 0 && `+${n(s.nDoble, 'turno doble', 'turnos dobles')}`,
    s.nFuera > 0 && `+${n(s.nFuera, 'turno fuera de horario', 'turnos fuera de horario')}`,
    s.quota && `${s.daysWorked} de ${Math.round(s.quota.days)} turnos`,
    !s.quota && s.ausente > 0 && `−${n(s.ausente, 'falta sin aviso', 'faltas sin aviso')}`,
    // En los rotativos ya están descontados en «X de Y turnos»: se aclara que no cuentan.
    s.incompleto > 0 && (s.quota ? `${s.incompleto} sin fichada completa (no cuentan)` : `−${n(s.incompleto, 'sin fichada completa', 'sin fichada completa')}`),
    s.fc > 0 && `−${n(s.fc, 'franco compensatorio', 'francos compensatorios')}`,
    s.devAplicada > s.ncDev && `+${fmtDuration(s.devAplicada - s.ncDev)} h devueltas`,
  ].filter(Boolean);
}

/** Detalle de las horas no cumplidas: «llegadas tarde 14′» (sin las partes en cero). */
export function ncParts(s) {
  const parts = [s.ncTarde > 0 && `llegadas tarde ${s.ncTarde}′`, s.ncAnt > 0 && `salidas anticipadas ${s.ncAnt}′`, s.ncDev > 0 && `−${fmtDuration(s.ncDev)} h devueltas`].filter(Boolean);
  return parts.length ? parts : ['sin llegadas tarde ni salidas anticipadas'];
}

/** Detalle de las horas extra: «salidas extendidas 0:27 · llegadas tempranas 0:14» (sin las partes en cero). */
export function extraParts(s) {
  const parts = [s.extra > 0 && `salidas extendidas ${fmtDuration(s.extra)}`, s.temprano > 0 && `llegadas tempranas ${fmtDuration(s.temprano)}`, s.extraDm > 0 && `cargadas en el cronograma ${fmtDuration(s.extraDm)}`, s.fueraExtra > 0 && `fuera de horario ${fmtDuration(s.fueraExtra)}`, s.extraShift > 0 && `−${fmtDuration(s.extraShift)} pasan a la diferencia`].filter(Boolean);
  return parts.length ? parts : ['sin horas extra'];
}
