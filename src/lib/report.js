import { analyzeEmployee, summarize, balance, rotativoQuota, ISSUE_LABELS, INFO_LABELS, FRANCO_COMP } from './engine.js';
import { fold } from './text.js';
import { punchesByLegajo } from './store.js';
import { isFullDay } from './personal.js';
import { cronoSchedules, cronoLeaves, adText, parseShift } from './cronograma.js';
import { DAY, keyToTs, dateKey, fmtTime, fmtDate, fmtDuration, WEEKDAYS_SHORT, weekday, eachDay, addDays } from './time.js';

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
  const needle = fold(q.trim());

  // Quien figura en un cronograma tiene como horario sus turnos de cada día (con coberturas y cambios).
  const crono = cronoSchedules(state, from, to);
  const legajos = new Set([...byLeg.keys(), ...Object.values(state.employees).filter((e) => e.scheduleId).map((e) => e.legajo), ...crono.keys()]);
  const out = [];
  for (const l of legajos) {
    const emp = state.employees[l] || { legajo: l, name: '', sector: '', scheduleId: '' };
    if (from && emp.exitDate && emp.exitDate < from) continue; // ya no trabaja en el período
    if (sector && (emp.sector || '') !== sector) continue;
    if (needle && !fold(`${emp.legajo} ${emp.name}`).includes(needle)) continue;
    const all = byLeg.get(l) || [];
    const ests = new Set(all.map((p) => p.e));
    if (estId && !ests.has(estId)) continue;
    const cs = crono.get(l);
    const ficha = schedById[emp.scheduleId] || null;
    // Antes de la vigencia del cronograma se usa el horario de la ficha; desde ese día, el cronograma.
    const V = cs && cs.from && from && cs.from > from ? cs.from : '';
    const cronoSch = cs && { id: `crono-${l}`, _v: ++reportSeq, type: 'cronograma', name: `Cronograma: ${[...cs.crons].join(', ')}`, byDate: cs.byDate };
    const sch = cs ? (V ? { ...cronoSch, name: `${ficha ? ficha.name || 'Horario de la ficha' : 'Sin horario'} hasta el ${fmtDate(addDays(V, -1))} · ${cronoSch.name} desde el ${fmtDate(V)}`, before: ficha, from: V } : cronoSch) : ficha;
    const punches = all.filter((p) => p.t >= lo && p.t < hi);
    const leaves = [...state.leaves.filter((x) => x.legajo === l && leaveCounts(x)), ...cronoLeaves(state, l)];
    const run = (schedule, a, b) => analyzeEmployee({
      punches,
      schedule,
      settings: state.settings,
      holidays,
      leaves,
      from: a,
      to: b,
      isCovered: (dk, est) => (est ? [est] : [...ests]).some((e) => covered(e, dk)),
    });
    let rows = V
      ? [...run(ficha, from, addDays(V, -1)).filter((r) => r.date < V), ...run(cronoSch, V, to).filter((r) => r.date >= V)]
      : run(sch, from, to);
    if (estId) rows = rows.filter((r) => !r.est || r.est === estId);
    // Coberturas, cambios y horas extra del cronograma: se muestran en el turno de ese día.
    const tags = cs?.tags || {};
    // Cada etiqueta va al turno de ese horario (ej. un refuerzo de 22 a 6 en un día que también tiene 8 a 16); si no, al primero del día.
    for (const r of rows) r.tags = [];
    for (const [dk, ts] of Object.entries(tags)) {
      const day = rows.filter((r) => r.date === dk);
      const withInst = day.filter((r) => r.inst);
      for (const t of ts) {
        const st = parseShift(t.t)[0]?.start;
        const r = (st && withInst.find((x) => x.inst.label.startsWith(st))) || withInst[0] || day[0];
        if (r) r.tags.push(t);
      }
    }
    const summary = summarize(rows);
    const rot = V ? ficha?.type === 'rotativo' && ficha : sch?.type === 'rotativo' && sch;
    if (rot) {
      // Rotativos: lo esperado es el cupo mensual (del 1 al anteúltimo menos 6 francos), no turno por turno.
      // Si desde una fecha rige un cronograma, el cupo se cuenta hasta el día anterior y después se suman los turnos del cronograma.
      const pre = V ? rows.filter((r) => r.date < V) : rows;
      const post = V ? summarize(rows.filter((r) => r.date >= V)) : null;
      const quota = rotativoQuota({
        schedule: rot,
        from,
        to,
        isCovered: (dk) => [...ests].some((e) => covered(e, dk)),
        // El franco compensatorio no baja el cupo: el turno que no hizo resta en la diferencia.
        isOff: (dk) => (V && dk >= V) || (emp.hireDate && dk < emp.hireDate) || (emp.exitDate && dk > emp.exitDate) || leaves.some((x) => x.type !== FRANCO_COMP && dk >= x.from && dk <= (x.to || x.from)),
      });
      summary.quota = quota;
      summary.expected = quota.minutes + (post ? post.expected : 0);
      summary.fc = leaves.filter((x) => x.type === FRANCO_COMP).reduce((a, x) => a + [...eachDayIn(x.from, x.to || x.from, from, V ? addDays(V, -1) : to)].length, 0) + (post ? post.fc : 0);
      balance(summary);
      const full = pre.filter((r) => r.inst && r.entry && r.exit);
      // En turno cortado, un día cuenta como turno completo aunque tenga dos tramos.
      summary.daysWorked = rot.split ? new Set(full.map((r) => r.date)).size : full.length;
      summary.nTocan = Math.round((quota.days + (post ? post.nTocan : 0)) * 10) / 10;
      summary.nCompletos = summary.daysWorked + (post ? post.nCompletos : 0);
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
    'Salidas anticipadas', 'Minutos anticipados', 'Turnos que fichó a medias', 'Turnos que no fichó (falta sin aviso)', 'Fuera de horario', 'Horas trabajadas (en horario)', 'Horas esperadas',
    'Turnos que debía fichar', 'Turnos que fichó completos', 'Turnos de más', 'Turnos de más a pagar', 'Francos a favor', 'Francos compensatorios', 'Diferencia (h)',
    'Días con llegada tarde', 'Llegadas tarde (h)', 'Días con salida anticipada', 'Salidas anticipadas (h)', 'Horas no cumplidas (h)',
    'Días con salida extendida', 'Salidas extendidas (h)', 'Días con llegada temprana', 'Llegadas tempranas (h)', 'Horas extra (h)',
    'Horas al 50 (h)', 'Horas al 100 (h)', 'Horas de noche (h)', 'Feriados trabajados', 'Feriados trabajados (h)', 'Francos trabajados', 'Francos trabajados (h)',
  ]];
  const h = (m) => Math.round((m / 60) * 100) / 100;
  for (const { emp, sch, rows, summary: s } of report.list) {
    summary.push([
      Number(emp.legajo), emp.name, emp.sector, sch?.name || 'Sin horario', s.turnos, s.cumplimiento ?? '', s.tarde, s.tardeMin,
      s.anticipada, s.anticipadaMin, s.incompleto, s.ausente, s.fuera, h(s.worked), h(s.expected),
      s.nTocan, s.nCompletos, s.nPagar + s.nFranco + s.nDoble + s.nFuera, s.nPagar + s.nDoble + s.nFuera, s.nFranco, s.fc, sch ? h(s.diferencia) : '',
      s.dTarde, h(s.ncTarde), s.dAnt, h(s.ncAnt), sch ? h(s.noCumplidas) : '',
      s.dExt, h(s.extra), s.dTemp, h(s.temprano), h(s.horasExtra),
      h(s.a50 || 0), h(s.a100 || 0), h(s.aNoche || 0), s.nFer || 0, h(s.aFer || 0), s.nFra || 0, h(s.aFra || 0),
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
  const ad = t.ad?.length ? ` · ${adText(t.ad)}` : '';
  const where = [est, t.t ? `turno ${t.t} h` : ''].filter(Boolean).join(' · ');
  const full = (l) => state.employees[l]?.name || `Leg. ${l}`;
  switch (t.type) {
    case 'cubrio': return { kind: 'cov', text: `🔁 Cubrió a ${shortName(state, t.forL)}${t.cuenta ? ` · ${t.cuenta}` : ''}${ad}`, title: `Cubrió a ${full(t.forL)}${t.motivo ? ` (${t.motivo.toLowerCase()})` : ''}${where ? ` · ${where}` : ''}${t.cuenta ? ` · se cuenta como ${t.cuenta.toLowerCase()}` : ' · era su día de franquero'}${ad}` };
    case 'refuerzo': return { kind: 'cov', text: `➕ Refuerzo en ${t.cron || est}${ad}`, title: `Refuerzo (persona de más) en ${t.cron || est}${t.motivo ? ` (${t.motivo})` : ''}${where ? ` · ${where}` : ''} · se cuenta como ${(t.cuenta || 'horas extra').toLowerCase()}${ad}` };
    case 'cubierto': return { kind: 'cov', text: `🔁 Cubierto por ${shortName(state, t.by)}`, title: `Lo cubrió ${full(t.by)}${t.motivo ? ` (${t.motivo.toLowerCase()})` : ''}${where ? ` · ${where}` : ''}` };
    case 'cambio': return { kind: 'swap', text: `⇄ Cambió turno con ${shortName(state, t.with)}`, title: `Cambio de turno con ${full(t.with)}${where ? ` · ${where}` : ''}` };
    default: return { kind: 'cov', text: `⏱ +${t.h} h extra · ${t.cuenta}${ad}`, title: `${t.h} h extra cargadas en el cronograma${est ? ` · ${est}` : ''} · se cuentan como ${t.cuenta.toLowerCase()}${ad}` };
  }
}

/**
 * Desglose de las cifras del resumen de una persona, para mostrar como tabla.
 * Cada fila: { label, value, muted?, tot? }. Las filas secundarias en cero no se muestran.
 */
export function breakdown(s) {
  const T = (n) => String(n).replace('.', ',');
  const days = (n) => `${n} ${n === 1 ? 'día' : 'días'}`;
  const hm = (m) => fmtDuration(m);
  const deMas = s.nPagar + s.nFranco + s.nDoble + s.nFuera;
  const deMasWhy = [s.nPagar && `${s.nPagar} a pagar`, s.nFranco && `${s.nFranco} franco a favor`, (s.nDoble + (s.nTExtra || 0)) && `${s.nDoble + (s.nTExtra || 0)} turno extra`, s.nOtro && `${s.nOtro} otro turno`, s.nFuera - (s.nOtro || 0) - (s.nTExtra || 0) && `${s.nFuera - (s.nOtro || 0) - (s.nTExtra || 0)} fuera de horario`].filter(Boolean).join(', ');
  const devDif = s.devAplicada - s.ncDev;
  const dif = [
    { label: 'Turnos que debía fichar', value: T(s.nTocan) },
    { label: 'Turnos que fichó completos', value: String(s.nCompletos), hide: !s.nCompletos },
    { label: 'Turnos que fichó a medias (solo entrada o solo salida)', value: String(s.incompleto), hide: !s.incompleto },
    { label: 'Turnos que no fichó (falta sin aviso)', value: String(s.ausente || 0), hide: !!s.quota || !s.ausente },
    { label: `Turnos de más${deMasWhy ? ` (${deMasWhy})` : ' (turnos extra, coberturas)'}`, value: `+${deMas}`, hide: !deMas },
    { label: 'Francos compensatorios (no cuentan)', value: String(s.fc), muted: true, hide: !s.fc },
    { label: 'Coberturas sin compensación', value: String(s.nSin), muted: true, hide: !s.nSin },
    { label: 'Devolución de horas aplicada', value: `+${hm(devDif)}`, hide: devDif <= 0 },
    { label: `${s.nCompletos} fichados + ${deMas} de más − ${T(s.nTocan)} que debía`, value: fmtSigned(s.diferencia), tot: true },
  ];
  const nc = [
    { label: 'Llegadas tarde', value: `${days(s.dTarde)} · ${hm(s.ncTarde)}`, hide: !s.dTarde && !s.ncTarde },
    { label: 'Salidas anticipadas', value: `${days(s.dAnt)} · ${hm(s.ncAnt)}`, hide: !s.dAnt && !s.ncAnt },
    { label: 'Llegó tarde en un turno fichado a medias (ya resta en Diferencia)', value: days(s.dTardeInc), muted: true, hide: !s.dTardeInc },
    { label: 'Devolución de horas', value: `−${hm(s.ncDev)}`, hide: !s.ncDev },
    { label: 'Total', value: hm(s.noCumplidas), tot: true },
  ];
  const ext = [
    { label: 'Salidas extendidas', value: `${days(s.dExt)} · ${hm(s.extra)}`, hide: !s.dExt && !s.extra },
    { label: 'Llegadas tempranas', value: `${days(s.dTemp)} · ${hm(s.temprano)}`, hide: !s.dTemp && !s.temprano },
    { label: 'Cargadas en el cronograma', value: hm(s.extraDm), hide: !s.extraDm },
    { label: 'Turno extra, otro turno o fuera de horario', value: hm(s.fueraExtra), hide: !s.fueraExtra },
    { label: 'Turno extra → diferencia', value: `−${hm(s.extraShift)}`, muted: true, hide: !s.extraShift },
    { label: 'Total', value: hm(s.horasExtra), tot: true },
  ];
  const trab = [
    { label: 'Debía trabajar', value: hm(s.expected), hide: !s.expected },
    { label: 'Cupo del mes', value: s.quota ? `${T(s.quota.days)} × ${hm(s.quota.shiftMin)} h` : '', muted: true, hide: !s.quota },
  ];
  const ad = [
    { label: 'Horas al 50', value: hm(s.a50 || 0), hide: !s.a50 },
    { label: 'Horas al 100', value: hm(s.a100 || 0), hide: !s.a100 },
    { label: 'Horas de noche', value: hm(s.aNoche || 0), hide: !s.aNoche },
    { label: 'Feriados trabajados', value: `${days(s.nFer || 0)} · ${hm(s.aFer || 0)}`, hide: !s.aFer },
    { label: 'Francos trabajados', value: `${s.nFra || 0} · ${hm(s.aFra || 0)}`, hide: !s.aFra },
  ];
  // Las filas en 0 no se muestran; el total solo si queda algo que sumar.
  const clean = (a) => { const r = a.filter((x) => !x.hide); return r.some((x) => !x.tot) ? r : []; };
  return { dif: clean(dif), nc: clean(nc), ext: clean(ext), trab: clean(trab), ad: clean(ad) };
}

/** Desglose en una línea (planilla impresa): «Turnos que debía fichar 23 · Turnos que fichó completos 19 · …». */
export const breakdownLine = (rows) => rows.filter((r) => !r.tot).map((r) => `${r.label}: ${r.value}`).join(' · ');
