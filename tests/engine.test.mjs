// Ejecutar con: npm test   (usa el runner nativo de Node, sin dependencias)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseClockFile } from '../src/lib/parser.js';
import { analyzeEmployee, summarize, rowToText } from '../src/lib/engine.js';

const load = (f) => parseClockFile(readFileSync(new URL(`../src/samples/${f}`, import.meta.url), 'latin1'), f);

const NURSE = { id: 'enf', type: 'rotativo', blocks: [
  { start: '06:00', end: '14:00' }, { start: '14:00', end: '22:00' }, { start: '22:00', end: '06:00' },
] };

const punchesOf = (file, legajo) => file.records.filter((r) => r.legajo === legajo).map((r) => ({ e: 'A', t: r.ts }));

test('lee formato AllGLog con nombres', () => {
  const f = load('AllGLog001.txt');
  assert.equal(f.meta.format, 'AllGLog');
  assert.equal(f.records.length, 203);
  assert.equal(f.records[0].name, 'Ana');
  assert.equal(f.records[0].legajo, '61');
  assert.equal(f.errors.length, 0);
});

test('lee formato UDISKLOG v2 sin nombres', () => {
  const f = load('114.txt');
  assert.equal(f.meta.format, 'UDISKLOG v2');
  assert.equal(f.meta.firmware, 'F254HS10s_Psf_v138');
  assert.equal(f.records.length, 175);
  assert.equal(f.records[0].legajo, '174');
  assert.equal(f.records[0].name, '');
});

test('enfermería: turno nocturno 22→06 queda en el día de ingreso', () => {
  const f = load('AllGLog001.txt');
  const rows = analyzeEmployee({ punches: punchesOf(f, '61'), schedule: NURSE, from: '2026-10-01', to: '2026-10-31' });
  const night = rows.find((r) => r.date === '2026-10-02');
  assert.equal(night.inst.label, '22:00–06:00');
  assert.ok(night.nextDayExit);
  assert.deepEqual(night.issues, []);
  // 10/05 13:39 → 21:58 es turno tarde
  const tarde = rows.find((r) => r.date === '2026-10-05');
  assert.equal(tarde.inst.label, '14:00–22:00');
  assert.ok(tarde.exit);
});

test('fichadas dobles y salidas intermedias no rompen el turno', () => {
  const f = load('AllGLog001.txt');
  const rows = analyzeEmployee({ punches: punchesOf(f, '149'), schedule: NURSE, from: '2026-10-01', to: '2026-10-31' });
  const r23 = rows.find((r) => r.date === '2026-10-23');
  assert.equal(r23.inst.label, '06:00–14:00');
  assert.equal(r23.mids.length, 1); // 07:30
  assert.ok(r23.exit);
  const g = analyzeEmployee({ punches: punchesOf(f, '332'), schedule: NURSE, from: '2026-10-01', to: '2026-10-31' });
  const g25 = g.filter((r) => r.date === '2026-10-25');
  assert.equal(g25.length, 1, g25.map(rowToText).join('\n'));
});

test('horario fijo: tardanzas, ausencias y feriados', () => {
  const f = load('114.txt');
  const sch = { id: 'adm', type: 'fijo', blocks: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '17:30' }] };
  const holidays = new Map([['2026-08-17', 'Paso a la Inmortalidad de San Martín']]);
  const rows = analyzeEmployee({ punches: punchesOf(f, '36'), schedule: sch, holidays, from: '2026-08-03', to: '2026-08-31' });
  assert.ok(rows.find((r) => r.date === '2026-08-17').info.includes('feriado'));
  assert.ok(summarize(rows).evaluables > 15);
  const sch2 = { id: 'tarde', type: 'fijo', blocks: [{ days: [1, 2, 3, 4, 5], start: '13:00', end: '18:00' }] };
  const r47 = analyzeEmployee({ punches: punchesOf(f, '47'), schedule: sch2, holidays, from: '2026-08-03', to: '2026-08-31' });
  assert.ok(r47.find((r) => r.date === '2026-08-31').issues.includes('ausente'));
  assert.ok(r47.find((r) => r.date === '2026-08-05').issues.includes('tarde')); // 13:18
});

test('imprime resumen de ejemplo', () => {
  const f = load('AllGLog001.txt');
  for (const leg of ['61', '149', '332']) {
    const rows = analyzeEmployee({ punches: punchesOf(f, leg), schedule: NURSE, from: '2026-10-01', to: '2026-10-31' });
    const odd = rows.filter((r) => r.issues.length);
    console.log(`\n# ${leg}: ${rows.length} turnos, ${odd.length} con incidencias`);
    odd.forEach((r) => console.log('  ' + rowToText(r)));
  }
});

test('día sin egreso: no suma a trabajadas, va a horas sin fichada', () => {
  const sch = { id: 'ocho', type: 'fijo', blocks: [{ days: [1, 2, 3, 4, 5], start: '08:00', end: '16:00' }] };
  const at = (d, h) => Date.UTC(2026, 9, d, h) / 1000; // 2026-10-d (lunes 5 a viernes 9)
  const punches = [];
  for (const d of [5, 6, 7, 8, 9]) {
    punches.push({ e: 'A', t: at(d, 8) });
    if (d !== 7) punches.push({ e: 'A', t: at(d, 16) }); // el miércoles 7 no fichó la salida
  }
  const rows = analyzeEmployee({ punches, schedule: sch, from: '2026-10-05', to: '2026-10-09' });
  const r7 = rows.find((r) => r.date === '2026-10-07');
  assert.ok(r7.issues.includes('sin_egreso'));
  assert.equal(r7.workedMin, 0);
  assert.equal(r7.missingMin, 480);
  const s = summarize(rows);
  assert.equal(s.worked, 4 * 480);
  assert.equal(s.sinFichada, 480);
});

test('fichada en otro establecimiento que el del horario: cuenta igual para el turno', () => {
  const sch = { id: 'cort', type: 'fijo', blocks: [{ days: [1, 2, 3, 4, 5], start: '08:30', end: '12:30', est: 'B' }] };
  const at = (h, m) => Date.UTC(2026, 9, 5, h, m) / 1000; // lunes 05/10/2026
  const rows = analyzeEmployee({ punches: [{ e: 'A', t: at(8, 36) }, { e: 'A', t: at(12, 19) }], schedule: sch, from: '2026-10-05', to: '2026-10-05' });
  assert.equal(rows.length, 1, rows.map(rowToText).join('\n'));
  assert.ok(rows[0].inst, 'debe asociarse al turno');
  assert.ok(!rows[0].issues.includes('fuera'));
  assert.equal(rows[0].est, 'A');
});

test('turno incompleto + fichada suelta del mismo día: primera = ingreso, última = egreso', () => {
  const sch = { id: 'man', type: 'fijo', blocks: [{ days: [1, 2, 3, 4, 5], start: '08:00', end: '13:00' }] };
  const at = (h, m) => Date.UTC(2026, 7, 20, h, m) / 1000; // jueves 20/08/2026
  const rows = analyzeEmployee({ punches: [{ e: 'A', t: at(10, 32) }, { e: 'A', t: at(12, 56) }], schedule: sch, from: '2026-08-20', to: '2026-08-20' });
  assert.equal(rows.length, 1, rows.map(rowToText).join('\n'));
  const r = rows[0];
  assert.equal(r.entry.t, at(10, 32));
  assert.equal(r.exit.t, at(12, 56));
  assert.ok(r.issues.includes('tarde'));
  assert.equal(r.lateMin, 152);
  assert.ok(!r.issues.includes('sin_ingreso'));
  assert.equal(r.workedMin, 148); // salió 4 min antes, dentro de la tolerancia: cuenta hasta las 13:00
  assert.equal(r.missingMin, 0);
});

test('llegada temprana y horas extra van aparte de las horas trabajadas', () => {
  const sch = { id: 'ocho2', type: 'fijo', blocks: [{ days: [1, 2, 3, 4, 5], start: '08:00', end: '16:00' }] };
  const at = (d, h, m = 0) => Date.UTC(2026, 9, d, h, m) / 1000; // lunes 5 y martes 6/10/2026
  const punches = [
    { e: 'A', t: at(5, 7, 40) }, { e: 'A', t: at(5, 16, 15) }, // 20′ antes, 15′ después
    { e: 'A', t: at(6, 7, 0) }, { e: 'A', t: at(6, 17, 0) }, // 1 h antes, 1 h después
  ];
  const rows = analyzeEmployee({ punches, schedule: sch, from: '2026-10-05', to: '2026-10-06' });
  const [a, b] = rows;
  assert.equal(a.workedMin, 480);
  // Solo suma lo que pasa los 10 min de tolerancia.
  assert.equal(a.earlyArrMin, 10);
  assert.equal(a.extraMin, 5);
  assert.ok(!a.info.includes('extra') && !a.info.includes('temprana'));
  assert.equal(b.workedMin, 480);
  assert.equal(b.earlyArrMin, 50);
  assert.equal(b.extraMin, 50);
  assert.ok(b.info.includes('extra') && b.info.includes('temprana'));
  const s = summarize(rows);
  assert.equal(s.worked, 960);
  assert.equal(s.temprano, 60);
  assert.equal(s.extra, 55);
  assert.equal(s.saldo, 0);
});

test('rotativo cortado: el turno del día suma los dos tramos (4 h + 4 h = 8 h)', async () => {
  const { shiftMinutes, rotativoQuota } = await import('../src/lib/engine.js');
  const sch = { id: 'cort', type: 'rotativo', split: true, blocks: [{ start: '08:30', end: '12:30' }, { start: '16:30', end: '20:30' }] };
  assert.equal(shiftMinutes(sch), 480);
  assert.equal(shiftMinutes({ ...sch, split: false }), 240);
  const q = rotativoQuota({ schedule: sch, from: '2026-11-01', to: '2026-11-30' });
  assert.equal(q.minutes, q.days * 480);
});
