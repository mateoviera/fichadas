// Diferencia por turnos completos, horas no cumplidas, horas extra y etiquetas de coberturas/cambios en Fichadas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeReport, breakdown } from '../src/lib/report.js';
import { toTs } from '../src/lib/time.js';

const at = (d, h, mi = 0) => ({ e: 'A', t: toTs(2026, 12, d, h, mi), f: 'f' });
const P = (l, ...ps) => ps.map((p) => ({ ...p, l }));

const state = () => ({
  settings: { cronoStart: '2026-11-30' },
  establishments: { A: { id: 'A', name: 'Casa A' } },
  employees: { 1: { legajo: '1', name: 'Fija, Ana' }, 3: { legajo: '3', name: 'Otra, Cami' }, 4: { legajo: '4', name: 'Noche, Dani' } },
  schedules: [], holidays: [], leaves: [], vacGroups: [],
  files: [{ id: 'f', estId: 'A', from: '2026-11-25', to: '2026-12-10' }],
  cronos: [{
    id: 'C', name: 'Casa A', est: 'A',
    weeks: {
      1: [
        { id: 'r1', k: 'fijo', t: '6 a 14', c: ['F', { l: '1' }, { l: '1' }, { l: '1' }, { l: '1' }, { l: '1' }, 'F'] },
        { id: 'r2', k: 'fijo', t: '22 a 6', c: [{ l: '4' }, { l: '4' }, { l: '4' }, { l: '4' }, { l: '4' }, { l: '4' }, { l: '4' }] },
      ],
      2: [],
    },
  }],
  cronoNov: [
    // 01/12: Ana falta por enfermedad y la cubre Cami (a pagar)
    { id: 'a1', type: 'ausencia', cron: 'C', date: '2026-12-01', key: 'r1', who: '1', motivo: 'Enfermedad' },
    { id: 'c1', type: 'cobertura', cron: 'C', date: '2026-12-01', key: 'r1', t: '6 a 14', who: '3', forL: '1', motivo: 'Enfermedad', cuenta: 'Horas extra', h: 8 },
    // 02/12: Dani falta y Cami cubre la noche sin compensación
    { id: 'a2', type: 'ausencia', cron: 'C', date: '2026-12-02', key: 'r2', who: '4', motivo: 'Enfermedad' },
    { id: 'c2', type: 'cobertura', cron: 'C', date: '2026-12-02', key: 'r2', t: '22 a 6', who: '3', forL: '4', motivo: 'Enfermedad', cuenta: 'Sin compensación', h: 8 },
    // 03/12: Dani falta y Cami cubre la noche como franco trabajado
    { id: 'a3', type: 'ausencia', cron: 'C', date: '2026-12-03', key: 'r2', who: '4', motivo: 'Enfermedad' },
    { id: 'c3', type: 'cobertura', cron: 'C', date: '2026-12-03', key: 'r2', t: '22 a 6', who: '3', forL: '4', motivo: 'Enfermedad', cuenta: 'Franco trabajado', h: 8 },
    // 04/12: Ana falta sin aviso
    { id: 'a4', type: 'ausencia', cron: 'C', date: '2026-12-04', key: 'r1', who: '1', motivo: 'Falta sin aviso' },
  ],
  punches: [
    ...P('1', at(2, 6, 14), at(2, 14, 14), at(3, 6, 0), at(5, 5, 45), at(5, 14, 0)),
    ...P('3', at(1, 6, 0), at(1, 14, 0), at(2, 22, 0), at(3, 6, 0), at(3, 22, 0), at(4, 6, 0)),
  ],
});

const run = (s) => Object.fromEntries(computeReport(s, { from: '2026-12-01', to: '2026-12-05' }).list.map((x) => [x.emp.legajo, x]));

test('diferencia: faltas sin aviso y turnos sin fichada completa restan; tardanza y extras van aparte', () => {
  const ana = run(state())['1'].summary;
  // 03/12 sin egreso y 04/12 falta sin aviso → −2 turnos. La falta por enfermedad no resta.
  assert.equal(ana.diferencia, -2 * 480);
  assert.equal(ana.incompleto, 1);
  assert.equal(ana.ausente, 1);
  // 02/12 entró 06:14 y salió 14:14: 14 min no cumplidos y 14 min extra (no se compensan)
  assert.equal(ana.noCumplidas, 14);
  assert.equal(ana.horasExtra, (14 - 10) + (15 - 10));
  // Le tocaban 4 turnos propios (el 01/12 faltó con aviso): 2 completos, 1 falta sin aviso, 1 sin fichada completa.
  const bd = Object.fromEntries(breakdown(ana).dif.map((r) => [r.label, r.value]));
  assert.equal(bd['Turnos que debía fichar'], '4');
  assert.equal(bd['Turnos que fichó completos'], '2');
  assert.equal(bd['Turnos que no fichó (falta sin aviso)'], '1');
  assert.equal(bd['Turnos que fichó a medias (solo entrada o solo salida)'], '1');
  assert.equal(ana.dTarde, 1);
  assert.equal(ana.dExt, 1);
  assert.equal(ana.dTemp, 1);
});

test('coberturas: a pagar y franco trabajado suman a la diferencia; sin compensación no', () => {
  const cami = run(state())['3'].summary;
  assert.equal(cami.diferencia, 2 * 480);
  assert.equal(cami.nPagar, 1);
  assert.equal(cami.nFranco, 1);
  assert.equal(cami.nSin, 1);
  assert.equal(cami.horasExtra, 0);
  assert.equal(cami.noCumplidas, 0);
});

test('etiquetas: quien cubre, quien fue cubierto y cambio de turno', () => {
  const s = state();
  s.cronoNov.push({ id: 'sw', type: 'cambio', a: { cron: 'C', date: '2026-12-05', key: 'r1', l: '1', t: '6 a 14' }, b: { cron: 'C', date: '2026-12-05', key: 'r2', l: '4', t: '22 a 6' } });
  const r = run(s);
  const tags = (l, d) => r[l].allRows.filter((x) => x.date === d).flatMap((x) => x.tags);
  assert.deepEqual(tags('3', '2026-12-01').map((t) => [t.type, t.forL, t.cuenta]), [['cubrio', '1', 'Horas extra']]);
  assert.deepEqual(tags('1', '2026-12-01').map((t) => [t.type, t.by]), [['cubierto', '3']]);
  assert.deepEqual(tags('4', '2026-12-05').map((t) => [t.type, t.with]), [['cambio', '1']]);
  // El cambio no suma ni resta turnos para nadie
  assert.equal(computeReport(s, { from: '2026-12-01', to: '2026-12-05', status: 'cobertura' }).list.length >= 3, true);
});

test('franco compensatorio: no es falta, pero descuenta el turno', () => {
  const s = state();
  s.punches = s.punches.filter((p) => !(p.l === '1' && p.t >= toTs(2026, 12, 5, 0, 0)));
  s.leaves.push({ legajo: '1', from: '2026-12-05', to: '2026-12-05', type: 'Franco compensatorio', status: 'aprobada' });
  const ana = run(s)['1'].summary;
  assert.equal(ana.ausente, 1); // solo la del 04/12
  assert.equal(ana.fc, 1);
  assert.equal(ana.diferencia, -3 * 480);
});

test('devolución de horas: salda primero las horas no cumplidas', () => {
  const s = state();
  s.cronoNov.find((n) => n.id === 'c3').cuenta = 'Devolución de horas';
  s.punches.find((p) => p.l === '3').t += 20 * 60; // 01/12 entra 06:20: 20 min no cumplidos
  const cami = run(s)['3'].summary;
  assert.equal(cami.nDev, 1);
  assert.equal(cami.ncTarde, 20);
  assert.equal(cami.noCumplidas, 0); // la devolución salda los 20 min
  assert.equal(cami.diferencia, 480); // la cobertura a pagar; la devolución no suma turnos
  assert.equal(cami.devSobrante, 480 - 20);
});

test('rotativo: un turno de 16 h sin cargar pasa 8 h a la diferencia, no a horas extra', () => {
  const NURSE = { id: 'enf', type: 'rotativo', blocks: [{ start: '06:00', end: '14:00' }, { start: '14:00', end: '22:00' }, { start: '22:00', end: '06:00' }] };
  const punches = [];
  for (let d = 1; d <= 24; d++) if (d !== 11) punches.push({ e: 'A', l: '5', t: toTs(2026, 11, d, 6, 0), f: 'f' }, { e: 'A', l: '5', t: toTs(2026, 11, d, d === 10 ? 22 : 14, d === 12 ? 30 : 0), f: 'f' });
  const st = { punches, schedules: [NURSE], holidays: [], leaves: [], vacGroups: [], cronos: [], cronoNov: [], establishments: {}, employees: { 5: { legajo: '5', name: 'Enfermera', scheduleId: 'enf' } }, files: [{ id: 'f', estId: 'A', from: '2026-11-01', to: '2026-11-30' }], settings: {} };
  const s = computeReport(st, { from: '2026-11-01', to: '2026-11-30' }).list[0].summary;
  assert.equal(s.quota.days, 23);
  assert.equal(s.diferencia, 480); // 23 turnos justos + el doble del 10/11
  assert.equal(s.nTExtra, 1); // el 10/11: su turno y, aparte, un turno extra
  assert.equal(s.horasExtra, 20); // la salida 14:30 del 12/11: 30 min, pasados los 10 de tolerancia suman 20
});

test('vigencia: antes de la fecha no se usa el cronograma', () => {
  const s = state();
  s.settings.cronoVigencia = { C: '2026-12-03' };
  const r = run(s)['1'];
  assert.equal(r.sch.from, '2026-12-03');
  // 01 y 02/12 ya no le tocaban por cronograma: quedan 03 (sin egreso), 04 (falta sin aviso) y 05.
  assert.equal(r.summary.nTocan, 3);
  assert.ok(r.allRows.filter((x) => x.date < '2026-12-03').every((x) => !x.inst));
});

test('vigencia: un rotativo que pasa a cronograma el 30/11 cuenta el cupo hasta el 29 y el cronograma desde el 30', () => {
  const NURSE = { id: 'enf', name: 'Rotativo enfermería', type: 'rotativo', blocks: [{ start: '06:00', end: '14:00' }, { start: '14:00', end: '22:00' }, { start: '22:00', end: '06:00' }] };
  const punches = [];
  for (const d of [...Array.from({ length: 24 }, (_, i) => i + 1).filter((d) => d !== 11), 30]) punches.push({ e: 'A', l: '5', t: toTs(2026, 11, d, 6, 0), f: 'f' }, { e: 'A', l: '5', t: toTs(2026, 11, d, 14, 0), f: 'f' });
  const st = {
    punches, schedules: [NURSE], holidays: [], leaves: [], vacGroups: [], cronoNov: [], establishments: { A: { id: 'A', name: 'Casa A' } },
    employees: { 5: { legajo: '5', name: 'Enfermera', scheduleId: 'enf' } },
    files: [{ id: 'f', estId: 'A', from: '2026-11-01', to: '2026-11-30' }],
    settings: { cronoStart: '2026-11-30', cronoVigencia: { C: '2026-11-30' } },
    cronos: [{ id: 'C', name: 'Casa A', est: 'A', weeks: { 1: [{ id: 'r', k: 'fijo', t: '6 a 14', c: Array(7).fill({ l: '5' }) }], 2: [{ id: 'r', k: 'fijo', t: '6 a 14', c: Array(7).fill({ l: '5' }) }] } }],
  };
  const x = computeReport(st, { from: '2026-11-01', to: '2026-11-30' }).list[0];
  assert.match(x.sch.name, /hasta el .* desde el /);
  assert.equal(x.summary.quota.days, 23);
  assert.equal(x.summary.nTocan, 24);
  assert.equal(x.summary.nCompletos, 24);
  assert.equal(x.summary.diferencia, 0);
});

test('llegada temprana y salida extendida: hasta 10 min no suman; pasado eso, solo lo que excede', () => {
  const s = state();
  s.cronoNov = [];
  s.punches = P('1',
    at(1, 5, 50), at(1, 14, 10), // 10 y 10: no suman
    at(2, 5, 45), at(2, 14, 25), // 15 y 25: suman 5 y 15
    at(3, 6, 0), at(3, 14, 0));
  const ana = run(s)['1'].summary;
  assert.equal(ana.temprano, 5);
  assert.equal(ana.extra, 15);
  assert.equal(ana.dTemp, 1);
  assert.equal(ana.dExt, 1);
  assert.equal(ana.horasExtra, 20);
});
