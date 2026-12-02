import { analyzeEmployee, summarize, rotativoQuota, ISSUE_LABELS, INFO_LABELS } from './engine.js';
import { punchesByLegajo } from './store.js';
import { isFullDay } from './personal.js';
import { cronoSchedules, cronoLeaves } from './cronograma.js';
import { DAY, keyToTs, dateKey, fmtTime, fmtDate, fmtDuration, WEEKDAYS_SHORT, weekday } from './time.js';

export const STATUS_FILTERS = [
  { id: 'todos', label: 'Todos' },
  { id: 'incidencias', label: 'Con incidencias' },
  { id: 'tarde', label: 'Llegadas tarde' },
  { id: 'anticipada', label: 'Salidas anticipadas' },
  { id: 'incompleto', label: 'Incompletos' },
  { id: 'ausente', label: 'Ausencias' },
  { id: 'fuera', label: 'Fuera de horario' },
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
    const summary = summarize(rows);
    if (sch?.type === 'rotativo') {
      // Rotativos: lo esperado es el cupo mensual (del 1 al anteúltimo menos 6 francos), no turno por turno.
      const quota = rotativoQuota({
        schedule: sch,
        from,
        to,
        isCovered: (dk) => [...ests].some((e) => covered(e, dk)),
        isOff: (dk) => (emp.hireDate && dk < emp.hireDate) || (emp.exitDate && dk > emp.exitDate) || leaves.some((x) => dk >= x.from && dk <= (x.to || x.from)),
      });
      summary.quota = quota;
      summary.expected = quota.minutes;
      summary.saldo = summary.worked - quota.minutes;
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
  total.saldo = total.worked - total.expected;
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
    'Salidas anticipadas', 'Minutos anticipados', 'Incompletos', 'Ausencias', 'Fuera de horario', 'Horas trabajadas (en horario)', 'Horas sin fichada', 'Horas esperadas', 'Saldo (h)', 'Llegadas tempranas (h)', 'Horas extra', 'Días esperados (rotativo)', 'Turnos completos (rotativo)',
  ]];
  const h = (m) => Math.round((m / 60) * 100) / 100;
  for (const { emp, sch, rows, summary: s } of report.list) {
    summary.push([
      Number(emp.legajo), emp.name, emp.sector, sch?.name || 'Sin horario', s.turnos, s.cumplimiento ?? '', s.tarde, s.tardeMin,
      s.anticipada, s.anticipadaMin, s.incompleto, s.ausente, s.fuera, h(s.worked), h(s.sinFichada), h(s.expected), s.expected ? h(s.saldo) : '', h(s.temprano), h(s.extra), s.quota ? s.quota.days : '', s.quota ? s.daysWorked : '',
    ]);
    for (const r of rows) {
      const obs = rowObs(r);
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
