import { MIN, DAY, dateKey, keyToTs, addDays, weekday, hmToMin, eachDay, fmtTime, altWeekOn } from './time.js';

export const FRANCO_COMP = 'Franco compensatorio';
const FULL_SHIFT = 480; // a partir de cuántos minutos de más se cuenta como un turno completo

export const DEFAULT_SETTINGS = {
  tolIn: 10, // minutos de tolerancia para el ingreso
  tolOut: 10, // minutos de tolerancia para el egreso
  windowMin: 180, // ventana de búsqueda alrededor del horario esperado
  dedupeMin: 10, // fichadas repetidas dentro de estos minutos se consideran una sola
  maxFreeHours: 16, // máximo de horas entre ingreso y egreso cuando no hay horario
  extraMin: 30, // a partir de cuántos minutos antes del ingreso / después del egreso se marca con etiqueta
};

export const ISSUE_LABELS = {
  tarde: 'Llegada tarde',
  anticipada: 'Salida anticipada',
  sin_ingreso: 'Sin ingreso',
  sin_egreso: 'Sin egreso',
  ausente: 'Ausente',
  fuera: 'Fuera de horario',
};
export const INFO_LABELS = {
  feriado: 'Feriado',
  licencia: 'Licencia',
  temprana: 'Llegada temprana',
  extra: 'Horas extra',
  doble: 'Turno extra',
  otro_turno: 'Otro turno',
  turno_extra: 'Turno extra',
  sin_horario: 'Sin horario asignado',
  manual: 'Fichada manual',
};

/**
 * Días después del ingreso en que termina el bloque: 0 = mismo día, 1 = día siguiente, 2 = a los dos días.
 * Si el egreso es antes o igual que el ingreso, como mínimo es 1 (22:00 → 06:00).
 * `endDays` permite estirarlo (ej. guardia de 48 h: 22:00 → 22:00 con endDays 2).
 */
export function endOffset(b) {
  const s = hmToMin(b.start);
  const e = hmToMin(b.end);
  const base = e > s ? 0 : 1;
  return Math.min(2, Math.max(base, Number(b.endDays) || 0));
}

/** Duración en minutos de un bloque (soporta cruce de medianoche: 22:00 → 06:00 = 480, y guardias de 48 h). */
export function blockDuration(b) {
  const s = hmToMin(b.start);
  const e = hmToMin(b.end);
  if (s == null || e == null) return 0;
  return e - s + 1440 * endOffset(b);
}

function blockLabel(b) {
  const off = endOffset(b);
  return `${b.start}–${b.end}${off > 1 ? ` (+${off})` : ''}`;
}

/** Turnos esperados (instancias) que "rodean" a un instante: dos días antes (guardias de 48 h), día anterior, mismo día y siguiente. */
function instancesAround(schedule, ts) {
  const out = [];
  const base = dateKey(ts);
  for (const dk of [addDays(base, -2), addDays(base, -1), base, addDays(base, 1)]) {
    out.push(...instancesForDay(schedule, dk));
  }
  return out;
}

const dayCache = new Map();
function instancesForDay(schedule, dk) {
  const ck = `${schedule.id}|${schedule._v || ''}|${dk}`;
  if (dayCache.has(ck)) return dayCache.get(ck);
  const wd = weekday(dk);
  const res = [];
  // Horario por cronograma: los turnos cambian día a día (byDate); el resto usa días de la semana.
  const blocks = schedule.type === 'cronograma' ? schedule.byDate?.[dk] || [] : schedule.blocks || [];
  blocks.forEach((b, idx) => {
    const days = schedule.type === 'rotativo' || schedule.type === 'cronograma' ? [0, 1, 2, 3, 4, 5, 6] : b.days || [];
    if (!days.includes(wd)) return;
    if (b.every === 2 && b.from && !altWeekOn(dk, b.from)) return; // cada 15 días: semana por medio
    const sMin = hmToMin(b.start);
    const dur = blockDuration(b);
    if (sMin == null || !dur) return;
    const start = keyToTs(dk) + sMin * MIN;
    res.push({
      key: `${dk}#${idx}`,
      date: dk,
      start,
      end: start + dur * MIN,
      dur: dur * MIN,
      est: b.est || '',
      label: blockLabel(b),
      overnight: endOffset(b) > 0,
      // Partes del turno que son «de más» (coberturas u horas extra cargadas en el cronograma): { min, cuenta }.
      dm: b.dm || [],
      // Adicionales marcados en el cronograma (al 50, al 100, noche, feriado, franco trabajado): { min, ad: [...], n }.
      ad: b.ad || [],
    });
  });
  if (dayCache.size > 20000) dayCache.clear();
  dayCache.set(ck, res);
  return res;
}

/** Une fichadas repetidas (mismo reloj, pocos minutos de diferencia). */
export function dedupe(punches, seconds) {
  const out = [];
  const lastByEst = new Map();
  for (const p of punches) {
    const last = lastByEst.get(p.e);
    if (last && p.t - last.t <= seconds) {
      last.dups.push(p);
      continue;
    }
    const item = { ...p, dups: [] };
    out.push(item);
    lastByEst.set(p.e, item);
  }
  return out;
}

function rangeOk(dk, from, to) {
  return (!from || dk >= from) && (!to || dk <= to);
}

function leaveFor(leaves, dk) {
  return leaves.find((l) => dk >= l.from && dk <= (l.to || l.from));
}

/**
 * Analiza las fichadas de un empleado contra su horario.
 * punches: [{e: establecimientoId, t: ts, m?: notaManual}] de ese legajo (cualquier orden)
 * schedule: { id, type: 'fijo'|'rotativo', blocks: [{days, start, end, est}] } o null
 */
export function analyzeEmployee({ punches, schedule, settings = DEFAULT_SETTINGS, holidays = new Map(), leaves = [], from, to, isCovered = () => true }) {
  const S = { ...DEFAULT_SETTINGS, ...settings };
  const W = S.windowMin * MIN;
  const sorted = [...punches].sort((a, b) => a.t - b.t);
  const P = dedupe(sorted, S.dedupeMin * MIN);
  const used = new Array(P.length).fill(false);
  const matched = new Set();
  let rows = [];

  const hasBlocks = schedule && (schedule.type === 'cronograma' ? Object.values(schedule.byDate || {}).some((bs) => bs.length) : (schedule.blocks || []).some((b) => blockDuration(b) > 0));

  if (!hasBlocks) {
    // Sin horario: se empareja cada ingreso con la siguiente fichada del mismo establecimiento.
    for (let i = 0; i < P.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      const p = P[i];
      let exit = null;
      for (let j = i + 1; j < P.length; j++) {
        if (used[j] || P[j].e !== p.e) continue;
        if (P[j].t - p.t <= S.maxFreeHours * 3600) {
          exit = P[j];
          used[j] = true;
        }
        break;
      }
      rows.push(makeRow({ inst: null, entry: p, exit, mids: [], S, holidays, leaves, noSchedule: true }));
    }
    return finish(rows, from, to);
  }

  // El establecimiento del bloque es una preferencia, no un requisito: si la persona fichó en otro
  // lugar, la fichada cuenta igual para ese turno. Solo desempata entre turnos igual de cercanos.
  const estPenalty = (inst, p) => (inst.est && inst.est !== p.e ? 1 : 0);

  const bestStart = (p, exclude) => {
    let best = null;
    let bestD = Infinity;
    let bestRank = Infinity;
    for (const inst of instancesAround(schedule, p.t)) {
      if (matched.has(inst.key) || inst.key === exclude) continue;
      const d = p.t - inst.start;
      if (d < -W || d > Math.min(W, inst.dur / 2)) continue;
      const rank = Math.abs(d) + estPenalty(inst, p);
      if (rank < bestRank) {
        bestRank = rank;
        bestD = Math.abs(d);
        best = inst;
      }
    }
    return best ? { inst: best, diff: bestD } : null;
  };

  const bestEnd = (p) => {
    let best = null;
    let bestD = Infinity;
    let bestRank = Infinity;
    for (const inst of instancesAround(schedule, p.t)) {
      if (matched.has(inst.key)) continue;
      const d = p.t - inst.end;
      if (d < -Math.min(W, inst.dur / 2) || d > W) continue;
      const rank = Math.abs(d) + estPenalty(inst, p);
      if (rank < bestRank) {
        bestRank = rank;
        bestD = Math.abs(d);
        best = inst;
      }
    }
    return best ? { inst: best, diff: bestD } : null;
  };

  // Busca el egreso de un turno iniciado en P[i].
  const findExit = (i, inst) => {
    const p = P[i];
    const cands = [];
    for (let j = i + 1; j < P.length && P[j].t <= inst.end + W; j++) {
      if (!used[j] && P[j].e === p.e) cands.push(j);
    }
    const endFrom = Math.max(inst.end - W, inst.start + inst.dur / 2);
    const endish = cands.filter((j) => {
      const c = P[j];
      if (c.t < endFrom) return false;
      // si esta fichada encaja mejor como inicio de OTRO turno, no es egreso
      const other = bestStart(c, inst.key);
      return !(other && other.diff < Math.abs(c.t - inst.end));
    });
    let exitIdx = endish.length ? endish[endish.length - 1] : -1;
    if (exitIdx < 0) {
      const early = cands.filter((j) => P[j].t >= p.t + 30 * MIN && P[j].t < endFrom && !bestStart(P[j], inst.key));
      if (early.length) exitIdx = early[early.length - 1];
    }
    const mids = exitIdx < 0 ? [] : cands.filter((j) => j < exitIdx);
    return { exitIdx, mids };
  };

  for (let i = 0; i < P.length; i++) {
    if (used[i]) continue;
    const p = P[i];
    const asStart = bestStart(p);
    const asEnd = bestEnd(p);

    if (asStart) {
      const { exitIdx, mids } = findExit(i, asStart.inst);
      if (exitIdx >= 0 || !asEnd || asStart.diff <= asEnd.diff) {
        used[i] = true;
        matched.add(asStart.inst.key);
        if (exitIdx >= 0) used[exitIdx] = true;
        mids.forEach((j) => (used[j] = true));
        rows.push(makeRow({ inst: asStart.inst, entry: p, exit: exitIdx >= 0 ? P[exitIdx] : null, mids: mids.map((j) => P[j]), S, holidays, leaves }));
        continue;
      }
    }
    if (asEnd) {
      used[i] = true;
      matched.add(asEnd.inst.key);
      rows.push(makeRow({ inst: asEnd.inst, entry: null, exit: p, mids: [], S, holidays, leaves }));
      continue;
    }
    // Fichada fuera de cualquier turno programado: se intenta emparejar con la siguiente.
    used[i] = true;
    let exit = null;
    for (let j = i + 1; j < P.length; j++) {
      if (used[j] || P[j].e !== p.e) continue;
      if (P[j].t - p.t <= S.maxFreeHours * 3600 && !bestStart(P[j]) && !bestEnd(P[j])) {
        exit = P[j];
        used[j] = true;
      }
      break;
    }
    rows.push(makeRow({ inst: null, entry: p, exit, mids: [], S, holidays, leaves, outside: true }));
  }

  // Turno incompleto + fichadas sueltas del mismo día: aunque estén lejos del horario,
  // la más temprana es el ingreso y la más tardía el egreso (ej.: turno 08–13, fichó 10:32 y 12:56
  // → ingreso 10:32 tarde, egreso 12:56; y no "sin ingreso" + "fuera de horario").
  const merged = new Set();
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k];
    if (!r.inst || merged.has(r) || (r.entry && r.exit) || (!r.entry && !r.exit)) continue;
    const own = r.entry || r.exit;
    // Si es el único turno del día, vale todo el día; si hay varios (cortado/rotativo), solo la ventana del turno.
    const single = instancesForDay(schedule, r.inst.date).length === 1;
    const dayStart = keyToTs(r.inst.date);
    const lo = single ? Math.min(r.inst.start - W, dayStart) : r.inst.start - W;
    const hi = single ? Math.max(r.inst.end + W, dayStart + DAY) : r.inst.end + W;
    const strays = rows.filter((o) => o !== r && !merged.has(o) && !o.inst && o.issues.includes('fuera') &&
      [o.entry, o.exit].every((p) => !p || (p.t >= lo && p.t < hi && p.e === own.e)));
    if (!strays.length) continue;
    const all = [r.entry, ...r.mids, r.exit, ...strays.flatMap((o) => [o.entry, ...o.mids, o.exit])].filter(Boolean).sort((a, b) => a.t - b.t);
    strays.forEach((o) => merged.add(o));
    rows[k] = makeRow({ inst: r.inst, entry: all[0], exit: all[all.length - 1], mids: all.slice(1, -1), S, holidays, leaves });
  }
  if (merged.size) rows = rows.filter((r) => !merged.has(r));

  // Doble turno (16 h): entró al inicio de un turno y la fichada siguiente cae ~16 h después, cuando
  // empieza el turno subsiguiente (ej. 06:00 y 22:00). Esa segunda fichada no es un ingreso al turno
  // noche sino la salida: se toma como un solo turno con 8 h extra.
  rows.sort((a, b) => sortTs(a) - sortTs(b));
  const doubled = new Set();
  for (let k = 0; k < rows.length - 1; k++) {
    const a = rows[k];
    if (!a.inst || !a.entry || a.exit || doubled.has(a)) continue;
    const b = rows.slice(k + 1).find((o) => o.entry || o.exit);
    const p = b && (b.entry || b.exit);
    if (!b || !p || p === a.entry) continue;
    const gap = p.t - a.entry.t;
    const bIsStart = b.entry && !b.exit && (!b.inst || Math.abs(b.entry.t - b.inst.start) <= W);
    if (gap < 14 * 3600 || gap > 18 * 3600 || !bIsStart || p.e !== a.entry.e) continue;
    rows[k] = makeRow({ inst: a.inst, entry: a.entry, exit: p, mids: [...a.mids, ...b.mids], S, holidays, leaves });
    rows[k].info.push('doble');
    if (b.inst) { const again = b.inst; matched.delete(again.key); }
    doubled.add(b);
  }
  if (doubled.size) rows = rows.filter((r) => !doubled.has(r));

  // Turno de más pegado al suyo (ej. 22 a 6 y siguió hasta las 14): son dos turnos distintos. Queda su turno
  // (hasta el fin del horario) y aparte un «Turno extra» (desde ahí), que suma un turno de más.
  rows = rows.flatMap((r) => {
    if (!r.inst || !r.entry || !r.exit || !r.bal?.nDoble) return [r];
    const after = r.exit.t - r.inst.end, before = r.inst.start - r.entry.t;
    const cut = (t) => ({ e: r.entry.e, t, v: true }); // fichada virtual en el corte entre los dos turnos
    const opt = { mids: [], S, holidays, leaves };
    if (after >= before) {
      return [makeRow({ ...opt, inst: r.inst, entry: r.entry, exit: cut(r.inst.end) }), makeRow({ ...opt, inst: null, entry: cut(r.inst.end), exit: r.exit, outside: true, otro: 'extra' })];
    }
    return [makeRow({ ...opt, inst: null, entry: r.entry, exit: cut(r.inst.start), outside: true, otro: 'extra' }), makeRow({ ...opt, inst: r.inst, entry: cut(r.inst.start), exit: r.exit })];
  });

  // Turno completo fichado en otro horario (sin cargar en el cronograma): queda como «Otro turno» (un turno de más,
  // sin llegada tarde ni salida anticipada) y su propio turno queda sin hacer.
  rows = rows.map((r) => {
    if (!r.info.includes('otro_horario')) return r;
    matched.delete(r.inst.key);
    return makeRow({ inst: null, entry: r.entry, exit: r.exit, mids: r.mids, S, holidays, leaves, outside: true, otro: true });
  });

  // Ausencias (solo horarios fijos: en rotativos no se sabe qué días le tocaba).
  // isCovered(dk, est) indica si hay archivos cargados que cubran ese día (evita falsas ausencias).
  if (schedule.type !== 'rotativo' && from && to) {
    for (const dk of eachDay(from, to)) {
      for (const inst of instancesForDay(schedule, dk)) {
        if (matched.has(inst.key) || !isCovered(dk, inst.est)) continue;
        rows.push(makeRow({ inst, entry: null, exit: null, mids: [], S, holidays, leaves, absent: true }));
      }
    }
  }

  return finish(rows, from, to);
}

/** Ingreso y egreso que cubren casi un turno entero (de 6 h o más) pero en otro horario: se pisan con el turno menos de la mitad. */
function moved(inst, entry, exit) {
  if (!inst || !entry || !exit) return false;
  const dur = inst.end - inst.start, span = exit.t - entry.t;
  const ov = Math.max(0, Math.min(exit.t, inst.end) - Math.max(entry.t, inst.start));
  // Solo turnos largos (enfermería, cuidadores…): en los de pocas horas importa controlar la tardanza.
  return dur >= 6 * 3600 && ov < dur / 2 && span >= dur * 0.75 && span <= dur * 1.5;
}

function makeRow({ inst, entry, exit, mids, S, holidays, leaves, noSchedule, outside, absent, otro }) {
  // Fuera de horario con un turno completo (6 h o más, ej. una cobertura sin cargar): es «Otro turno», no un error.
  if (outside && !otro && entry && exit && exit.t - entry.t >= 6 * 3600) otro = true;
  const date = inst ? inst.date : dateKey((entry || exit).t);
  const issues = [];
  const info = [];
  let lateMin = 0;
  let earlyMin = 0;
  let extraMin = 0;
  let earlyArrMin = 0;
  let rawEarly = 0, rawExtra = 0; // minutos reales antes / después (sin descontar la tolerancia)

  const holiday = holidays.get ? holidays.get(date) : null;
  const leave = leaveFor(leaves, date);

  if (absent) {
    if (holiday) info.push('feriado');
    else if (leave) info.push('licencia');
    else issues.push('ausente');
  } else if (noSchedule) {
    info.push('sin_horario');
    if (!exit) issues.push('sin_egreso');
  } else if (outside) {
    if (otro) { info.push(otro === 'extra' ? 'turno_extra' : 'otro_turno'); if (holiday) info.push('feriado'); } else issues.push('fuera');
  } else if (moved(inst, entry, exit)) {
    // Hizo el turno completo en otro horario (ej. le tocaba 22 a 6 y fichó 13:50 y 22:14): cuenta como su turno,
    // sin llegada tarde, salida anticipada, temprana ni extra (no se sabe con qué horario comparar).
    info.push('otro_horario');
    if (holiday) info.push('feriado');
    if (leave) info.push('licencia');
  } else {
    if (!entry) issues.push('sin_ingreso');
    if (!exit) issues.push('sin_egreso');
    if (entry) {
      const d = Math.round((entry.t - inst.start) / MIN);
      if (d > S.tolIn) {
        issues.push('tarde');
        lateMin = d;
      } else if (-d > S.tolIn && exit) {
        // Llegada temprana: suma solo lo que pasa la tolerancia (con 10 min, 15 antes suman 5).
        rawEarly = -d;
        earlyArrMin = -d - S.tolIn;
        if (rawEarly >= S.extraMin) info.push('temprana');
      }
    }
    if (exit) {
      const d = Math.round((inst.end - exit.t) / MIN);
      if (d > S.tolOut) {
        issues.push('anticipada');
        earlyMin = d;
      } else if (-d > S.tolOut && entry) {
        // Salida extendida: suma solo lo que pasa la tolerancia (con 10 min, 15 después suman 5).
        rawExtra = -d;
        extraMin = -d - S.tolOut;
        if (rawExtra >= S.extraMin) info.push('extra');
      }
    }
    if (holiday) info.push('feriado');
    if (leave) info.push('licencia');
  }
  if ((entry && entry.m) || (exit && exit.m)) info.push('manual');

  // Solo cuentan como trabajadas las horas con ingreso Y egreso fichados.
  // Con turno programado, se cuentan solo las horas dentro del horario: lo anterior al ingreso
  // va a "llegada temprana" (earlyArrMin) y lo posterior al egreso a "horas extra" (extraMin).
  // Dentro de la tolerancia (ingreso hasta tolIn min tarde, egreso hasta tolOut min antes) se cuenta el turno completo.
  let workedMin = 0;
  if (entry && exit) {
    workedMin = inst && !outside && info.includes('otro_horario')
      ? Math.min(Math.round((exit.t - entry.t) / MIN), Math.round((inst.end - inst.start) / MIN))
      : inst && !outside
      ? Math.max(0, Math.round(((issues.includes('anticipada') ? Math.min(exit.t, inst.end) : inst.end) - (issues.includes('tarde') ? Math.max(entry.t, inst.start) : inst.start)) / MIN))
      : Math.round((exit.t - entry.t) / MIN);
  }
  // Si falta una de las dos fichadas de un turno programado, las horas del turno
  // van a "sin fichada" (no se suman a las trabajadas).
  const missingMin = inst && !absent && (!entry || !exit) ? Math.round(inst.dur / MIN) : 0;

  // Diferencia por turnos completos: el turno propio cuenta entero si tiene ingreso y egreso (las tardanzas
  // van aparte a «horas no cumplidas»); las partes «de más» del cronograma se reparten según cómo se cuentan.
  const durMin = inst ? Math.round(inst.dur / MIN) : 0;
  const dm = (inst && inst.dm) || [];
  const dmMin = Math.min(durMin, dm.reduce((a, x) => a + x.min, 0));
  const ownMin = durMin - dmMin;
  const complete = !!(entry && exit);
  // El franco compensatorio no es falta, pero descuenta el turno que no se trabajó (devuelve un franco a favor).
  const fc = !!(leave && leave.type === FRANCO_COMP);
  const excused = absent && (holiday || (leave && !fc));
  const bal = { credit: 0, pagar: 0, franco: 0, dev: 0, sinComp: 0, extraDm: 0, nPagar: 0, nFranco: 0, nDev: 0, nSin: 0, extraShift: 0, nDoble: 0, fc: absent && fc && !holiday ? 1 : 0, fueraMin: 0, nFuera: 0, nOtro: 0, nTExtra: 0, fueraExtra: 0, a50: 0, a100: 0, aNoche: 0, aFer: 0, aFra: 0, nFra: 0 };
  if (outside) {
    // Trabajó fuera de su horario (ej. una cobertura sin cargar): cada 8 h son un turno de más; el resto, horas extra.
    bal.nFuera = Math.floor(workedMin / FULL_SHIFT);
    if (otro) bal.nFuera = Math.max(1, bal.nFuera); // un turno completo en otro horario es un turno de más
    bal.fueraMin = bal.nFuera * FULL_SHIFT;
    bal.fueraExtra = otro ? Math.max(0, workedMin - bal.fueraMin - S.tolOut) : workedMin - bal.fueraMin;
    if (otro === 'extra') bal.nTExtra = bal.nFuera; else if (otro) bal.nOtro = bal.nFuera;
  } else if (!inst) bal.credit = workedMin;
  else if (complete) {
    bal.credit = ownMin;
    for (const x of dm) {
      const c = x.cuenta || 'Horas extra';
      const n = x.n ?? 1; // un turno cortado de más viene en dos tramos: cuenta una vez
      if (c === 'Sin compensación') { bal.sinComp += x.min; bal.nSin += n; }
      else if (c === 'Devolución de horas') { bal.dev += x.min; bal.nDev += n; }
      else if (!x.full) bal.extraDm += x.min; // parcial: no llega a un turno, va a horas extra
      else if (c === 'Franco trabajado') { bal.franco += x.min; bal.nFranco += n; }
      else { bal.pagar += x.min; bal.nPagar += n; }
    }
    // Un turno completo de más sin cargar (ej. se quedó 8 h después del egreso) va a la diferencia.
    const shift = ownMin || durMin;
    // Para detectar un turno doble sin cargar se usan los minutos reales.
    const loose = rawExtra + rawEarly;
    if (shift >= FULL_SHIFT && loose >= shift) {
      bal.nDoble = Math.floor(loose / shift); bal.extraShift = bal.nDoble * shift;
      // Lo que sobra después del turno doble suma a horas extra solo en lo que pasa la tolerancia.
      const cnt = Math.max(0, loose - bal.extraShift - S.tolOut);
      earlyArrMin = Math.min(Math.max(0, earlyArrMin), cnt);
      extraMin = bal.extraShift + cnt - earlyArrMin;
      if (!earlyArrMin) { const i = info.indexOf('temprana'); if (i >= 0) info.splice(i, 1); }
    }
    // Adicionales cargados en el cronograma: se informan aparte (no cambian la diferencia).
    for (const a of inst.ad || []) {
      const m = Math.min(a.min, workedMin || a.min);
      if (a.ad.includes('50')) bal.a50 += m;
      if (a.ad.includes('100')) bal.a100 += m;
      if (a.ad.includes('noche')) bal.aNoche += m;
      if (a.ad.includes('feriado') && !holiday) bal.aFer += m;
      if (a.ad.includes('franco')) { bal.aFra += m; bal.nFra += a.n ?? 1; }
    }
  }
  // Feriado trabajado: si fichó un día feriado cuenta solo, aunque no se haya cargado en el cronograma.
  if (holiday && complete) bal.aFer += workedMin;
  return {
    key: inst ? inst.key : `x${(entry || exit).t}`,
    date,
    inst,
    entry,
    exit,
    mids,
    est: (entry || exit || {}).e || (inst && inst.est) || '',
    issues,
    info,
    lateMin,
    earlyMin,
    extraMin,
    earlyArrMin,
    workedMin,
    missingMin,
    expectedMin: inst && !excused ? ownMin : 0,
    bal,
    holidayName: holiday || '',
    leaveType: leave ? leave.type : '',
    nextDayExit: !!(exit && dateKey(exit.t) !== date),
  };
}

function finish(rows, from, to) {
  return rows
    .filter((r) => rangeOk(r.date, from, to))
    .sort((a, b) => a.date.localeCompare(b.date) || sortTs(a) - sortTs(b));
}

function sortTs(r) {
  return r.inst ? r.inst.start : (r.entry || r.exit).t;
}

export function summarize(rows) {
  const s = { turnos: 0, ok: 0, tarde: 0, tardeMin: 0, anticipada: 0, anticipadaMin: 0, incompleto: 0, ausente: 0, fuera: 0, worked: 0, sinFichada: 0, expected: 0, extra: 0, temprano: 0, evaluables: 0, ncTarde: 0, ncAnt: 0, nTocan: 0, nCompletos: 0, dTarde: 0, dAnt: 0, dTardeInc: 0, dExt: 0, dTemp: 0 };
  for (const k of BAL_KEYS) s[k] = 0;
  for (const r of rows) {
    // Las tardanzas de un turno sin fichada completa no suman: ese turno ya resta entero en la diferencia.
    if (r.entry && r.exit) { s.ncTarde += r.lateMin; s.ncAnt += r.earlyMin; if (r.lateMin) s.dTarde++; if (r.earlyMin) s.dAnt++; }
    else if (r.lateMin) s.dTardeInc++;
    if (r.extraMin) s.dExt++;
    if (r.earlyArrMin) s.dTemp++;
    // Turnos propios que le tocaban (sin feriados ni licencias) y cuántos hizo completos.
    if (r.expectedMin > 0) { s.nTocan++; if (r.entry && r.exit) s.nCompletos++; }
    const isAbsentExcused = !r.entry && !r.exit;
    if (!isAbsentExcused) s.turnos++;
    s.worked += r.workedMin;
    s.sinFichada += r.missingMin || 0;
    s.expected += r.expectedMin;
    s.extra += r.extraMin;
    s.temprano += r.earlyArrMin || 0;
    if (r.issues.includes('tarde')) { s.tarde++; s.tardeMin += r.lateMin; }
    if (r.issues.includes('anticipada')) { s.anticipada++; s.anticipadaMin += r.earlyMin; }
    if (r.issues.includes('sin_ingreso') || r.issues.includes('sin_egreso')) s.incompleto++;
    if (r.issues.includes('ausente')) s.ausente++;
    if (r.issues.includes('fuera')) s.fuera++;
    const evaluable = r.inst && !r.info.includes('sin_horario') && !(isAbsentExcused && !r.issues.length);
    if (evaluable) {
      s.evaluables++;
      if (!r.issues.length) s.ok++;
    }
    if (r.bal) for (const k of BAL_KEYS) s[k] += r.bal[k];
  }
  // Feriados trabajados: días distintos (un turno cortado son dos filas del mismo día).
  s.nFer = new Set(rows.filter((r) => r.bal?.aFer > 0).map((r) => r.date)).size;
  s.cumplimiento = s.evaluables ? Math.round((s.ok / s.evaluables) * 100) : null;
  return balance(s);
}

const BAL_KEYS = ['credit', 'pagar', 'franco', 'dev', 'sinComp', 'extraDm', 'nPagar', 'nFranco', 'nDev', 'nSin', 'extraShift', 'nDoble', 'fc', 'fueraMin', 'nFuera', 'nOtro', 'nTExtra', 'fueraExtra', 'a50', 'a100', 'aNoche', 'aFer', 'aFra', 'nFra'];

/**
 * Las tres cifras del resumen (se recalculan si cambia lo esperado, como en los rotativos):
 * - diferencia: turnos completos. Suman los turnos de más (a pagar, franco trabajado, dobles, fuera de horario); restan las
 *   faltas sin aviso, los turnos sin fichada completa y los francos compensatorios tomados.
 * - noCumplidas: minutos de llegadas tarde + salidas anticipadas (fuera de la tolerancia).
 * - horasExtra: llegadas tempranas + salidas extendidas + horas de más que no llegan a un turno (cargadas o fuera de horario).
 * Lo hecho como «devolución de horas» salda primero las no cumplidas y después una diferencia negativa.
 */
export function balance(s) {
  for (const k of [...BAL_KEYS, 'ncTarde', 'ncAnt']) s[k] ||= 0;
  const nc = s.ncTarde + s.ncAnt;
  const devNc = Math.min(s.dev, nc);
  let d = s.credit - s.expected + s.pagar + s.franco + s.extraShift + s.fueraMin;
  const devD = d < 0 ? Math.min(s.dev - devNc, -d) : 0;
  d += devD;
  s.ncDev = devNc;
  s.devAplicada = devNc + devD;
  s.devSobrante = s.dev - s.devAplicada;
  s.noCumplidas = nc - devNc;
  s.horasExtra = s.extra + s.temprano + s.extraDm - s.extraShift + s.fueraExtra;
  s.diferencia = d;
  s.saldo = d;
  return s;
}

/** Francos por semana de los rotativos: semana 1 (días 1–7), 2 (8–14), 3 (15–21) y 4 (22 al anteúltimo). */
export const ROT_FRANCOS = [1, 2, 1, 2];

/** Duración de turno más frecuente de un horario (en minutos). Ej.: rotativo de enfermería = 480. */
export function shiftMinutes(schedule) {
  // Turno cortado: cada día hace todos los tramos (ej. 08:30–12:30 y 16:30–20:30 = 8 h).
  if (schedule?.split) return (schedule.blocks || []).reduce((a, b) => a + blockDuration(b), 0);
  const count = new Map();
  for (const b of schedule?.blocks || []) {
    const d = blockDuration(b);
    if (d > 0) count.set(d, (count.get(d) || 0) + 1);
  }
  let best = 0;
  let n = 0;
  for (const [d, c] of count) if (c > n || (c === n && d > best)) [best, n] = [d, c];
  return best;
}

/**
 * Horas esperadas de un rotativo en un período.
 * Cada mes se trabaja del día 1 al anteúltimo menos 6 francos (1, 2, 1 y 2 por semana).
 * Solo cuentan los días con archivos cargados (isCovered) y sin licencia (isOff); si el período
 * no cubre una semana completa, se prorratea.
 * Devuelve { shiftMin, days, minutes, weeks: [{ from, to, len, francos, counted, days }] }.
 */
export function rotativoQuota({ schedule, from, to, isOff = () => false, isCovered = () => true }) {
  const shiftMin = shiftMinutes(schedule);
  const weeks = [];
  let days = 0;
  if (!from || !to || !shiftMin) return { shiftMin, days: 0, minutes: 0, weeks };
  let month = from.slice(0, 7);
  while (month <= to.slice(0, 7)) {
    const [y, m] = month.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const segs = [[1, 7], [8, 14], [15, 21], [22, last - 1]];
    segs.forEach(([a, b], i) => {
      const wFrom = `${month}-${String(a).padStart(2, '0')}`;
      const wTo = `${month}-${String(b).padStart(2, '0')}`;
      const len = b - a + 1;
      let counted = 0;
      for (const dk of eachDay(wFrom, wTo)) {
        if (dk < from || dk > to || !isCovered(dk) || isOff(dk)) continue;
        counted++;
      }
      const d = (counted * Math.max(0, len - ROT_FRANCOS[i])) / len;
      days += d;
      weeks.push({ from: wFrom, to: wTo, len, francos: ROT_FRANCOS[i], counted, days: Math.round(d * 100) / 100 });
    });
    month = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  }
  // Se cuentan turnos enteros (todos de 8 h): el reparto de francos por semana se redondea al total más cercano.
  days = Math.round(days);
  return { shiftMin, days, minutes: days * shiftMin, weeks };
}

/** Texto corto para depurar / exportar. */
export function rowToText(r) {
  const i = r.entry ? fmtTime(r.entry.t) : '--:--';
  const o = r.exit ? fmtTime(r.exit.t) + (r.nextDayExit ? '(+1)' : '') : '--:--';
  return `${r.date} ${r.inst ? r.inst.label : 'libre'} ${i}→${o} ${[...r.issues, ...r.info].join(',')}`;
}

export { DAY };
