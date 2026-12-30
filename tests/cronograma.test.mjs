import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekNo, parseShift, cronDay, cronoSchedules, autoPlan, baseCoverage, recommendFor, overlaps, rowHours } from '../src/lib/cronograma.js';
import { analyzeEmployee, summarize } from '../src/lib/engine.js';
import { toTs } from '../src/lib/time.js';

const emp = (legajo, name) => [legajo, { legajo, name }];
const base = () => ({
  settings: { cronoStart: '2026-11-30' },
  employees: Object.fromEntries([emp('1', 'Fija Ana'), emp('2', 'Franquera Bea'), emp('3', 'Otra Cami'), emp('4', 'Noche Dani')]),
  leaves: [],
  cronoNov: [],
  cronos: [{
    id: 'A', name: 'Casa A', est: '',
    weeks: {
      1: [
        { id: 'r1', k: 'fijo', t: '6 a 14', c: ['F', { l: '1' }, { l: '1' }, { l: '1' }, { l: '1' }, { l: '1' }, 'F'] },
        { id: 'r2', k: 'fijo', t: '22 a 6', c: [{ l: '4' }, { l: '4' }, { l: '4' }, { l: '4' }, { l: '4' }, { l: '4' }, { l: '4' }] },
        { id: 'f1', k: 'franquero', label: 'Franquero', c: [{ l: '2', t: '6 a 14', for: '1' }, 'F', 'F', null, null, null, { l: '2', t: '6 a 14', for: '1' }] },
      ],
      2: [],
    },
  }],
});

test('cronograma: ciclo de dos semanas y horarios', () => {
  assert.equal(weekNo('2026-11-30'), 1);
  assert.equal(weekNo('2026-12-06'), 1);
  assert.equal(weekNo('2026-12-07'), 2);
  assert.equal(weekNo('2026-12-14'), 1);
  assert.deepEqual(parseShift('9 a 13 y 17 a 21'), [{ start: '09:00', end: '13:00' }, { start: '17:00', end: '21:00' }]);
  assert.deepEqual(parseShift('22 a 6'), [{ start: '22:00', end: '06:00' }]);
});

test('cronograma: el franquero cubre el franco; licencia y cobertura cambian quién trabaja', () => {
  const s = base();
  const lun = cronDay(s, s.cronos[0], '2026-11-30').items;
  const fq = lun.find((x) => x.key === 'f1');
  assert.equal(fq.worker, '2');
  assert.equal(fq.covering.forL, '1');
  assert.ok(!lun.some((x) => x.state === 'hueco'));
  // Licencia de la fija el martes: queda sin cubrir hasta cargar una cobertura
  s.leaves.push({ legajo: '1', from: '2026-12-01', to: '2026-12-01', type: 'Vacaciones', status: 'aprobada' });
  let mar = cronDay(s, s.cronos[0], '2026-12-01').items.find((x) => x.key === 'r1');
  assert.equal(mar.state, 'hueco');
  s.cronoNov.push({ id: 'n1', type: 'cobertura', cron: 'A', date: '2026-12-01', key: 'r1', t: '6 a 14', who: '3', forL: '1', h: 8 });
  mar = cronDay(s, s.cronos[0], '2026-12-01').items.find((x) => x.key === 'r1');
  assert.equal(mar.state, 'cub');
  assert.equal(mar.worker, '3');
  const sch = cronoSchedules(s, '2026-12-01', '2026-12-01');
  assert.deepEqual(sch.get('3').byDate['2026-12-01'].map((b) => [b.start, b.end]), [['06:00', '14:00']]);
});

test('cronograma: un franco sin nadie asignado queda sin cubrir, aunque haya un franquero con ese horario', () => {
  const s = base();
  s.cronos[0].weeks[1][2].c[0] = { l: '2', t: '6 a 14' }; // sin «for»
  const cov = baseCoverage(s, s.cronos[0], '2026-11-30');
  assert.equal(cov.needs.find((n) => n.key === 'r1').by, undefined);
  assert.ok(cronDay(s, s.cronos[0], '2026-11-30').items.some((x) => x.key === 'r1' && x.state === 'hueco'));
  // pero se recomienda a la franquera libre con ese horario
  const rec = recommendFor(s, s.cronos[0], '2026-11-30', { forL: '1', t: '6 a 14' });
  assert.equal(rec[0].l, '2');
});

test('cronograma: turno + 8 h extra se une en un turno de 16 h y Fichadas lo toma completo', () => {
  const s = base();
  s.cronoNov.push({ id: 'x', type: 'extra', cron: 'A', date: '2026-12-02', key: 'r1', t: '6 a 14', who: '1', h: 8 });
  const sch = cronoSchedules(s, '2026-12-02', '2026-12-02');
  const blocks = sch.get('1').byDate['2026-12-02'];
  assert.deepEqual(blocks.map((b) => [b.start, b.end]), [['06:00', '22:00']]);
  const rows = analyzeEmployee({
    punches: [{ e: 'x', t: toTs(2026, 12, 2, 6, 0) }, { e: 'x', t: toTs(2026, 12, 2, 22, 0) }],
    schedule: { id: 'c1', type: 'cronograma', byDate: sch.get('1').byDate },
    from: '2026-12-02', to: '2026-12-02',
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].workedMin, 16 * 60);
  assert.deepEqual(rows[0].issues, []);
});

test('fichadas: entrada 06 y salida 22 en un rotativo = su turno + un turno extra, no dos ingresos', () => {
  const rows = analyzeEmployee({
    punches: [{ e: 'x', t: toTs(2026, 11, 10, 6, 1) }, { e: 'x', t: toTs(2026, 11, 10, 22, 2) }, { e: 'x', t: toTs(2026, 11, 12, 6, 0) }, { e: 'x', t: toTs(2026, 11, 12, 14, 0) }],
    schedule: { id: 'rot', type: 'rotativo', blocks: [{ start: '06:00', end: '14:00' }, { start: '14:00', end: '22:00' }, { start: '22:00', end: '06:00' }] },
    from: '2026-11-10', to: '2026-11-12',
  });
  const d10 = rows.filter((r) => r.date === '2026-11-10');
  assert.equal(d10.length, 2); // dos turnos distintos: 06 a 14 y el turno extra de 14 a 22
  assert.ok(d10[0].inst && d10[0].entry && d10[0].exit);
  assert.ok(d10[1].info.includes('turno_extra') && d10[1].bal.nFuera === 1);
  assert.equal(rows.filter((r) => r.date === '2026-11-12').length, 1);
});

test('armado automático: el franquero se asigna al franco y lo que sobra queda listado', () => {
  const s = base();
  s.cronos[0].weeks[1][2].c = [{ l: '2' }, { l: '2' }, 'F', 'F', null, null, { l: '2' }];
  const r = autoPlan(s.cronos);
  const fq = r.plan[0].weeks[1][2].c;
  assert.deepEqual(fq[0], { l: '2', t: '6 a 14', for: '1' }); // lunes: franco de Ana
  assert.deepEqual(fq[6], { l: '2', t: '6 a 14', for: '1' }); // domingo: franco de Ana
  assert.equal(fq[1].t, null); // martes sin francos: a disposición
});

test('cronograma: horario a elección por día, horas reales y superposición', () => {
  const s = base();
  s.cronos[0].weeks[1][0].c[1] = { l: '1', t: '8:30 a 12:30 y 16 a 18' };
  const sch = cronoSchedules(s, '2026-12-01', '2026-12-01');
  assert.deepEqual(sch.get('1').byDate['2026-12-01'].map((b) => [b.start, b.end]), [['08:30', '12:30'], ['16:00', '18:00']]);
  assert.equal(rowHours(s.cronos[0].weeks[1][0]), 4 * 8 + 6);
  assert.equal(overlaps('8 a 12', '13 a 17'), false);
  assert.equal(overlaps('8 a 12', '11:30 a 14'), true);
  assert.equal(overlaps('22 a 6', '5 a 9'), false); // la noche termina al otro día
  // no usar en Fichadas
  s.settings.cronoVigencia = { A: 'no' };
  assert.equal(cronoSchedules(s, '2026-12-01', '2026-12-01').size, 0);
});

test('cronograma semanal: siempre usa la misma semana', () => {
  const s = base();
  s.cronos[0].weeks[2] = [];
  s.settings.cronoSemanal = { A: true };
  // 07/12 sería Semana 2 (vacía); al ser semanal usa la única semana cargada
  assert.ok(cronDay(s, s.cronos[0], '2026-12-08').items.some((x) => x.worker === '1'));
});

test('cada 15 días: guardia de fin de semana por medio (ficha y cronograma)', async () => {
  const { altWeekOn } = await import('../src/lib/time.js');
  assert.equal(altWeekOn('2026-12-11', '2026-12-11'), true);
  assert.equal(altWeekOn('2026-12-18', '2026-12-11'), false);
  assert.equal(altWeekOn('2026-12-25', '2026-12-11'), true);
  assert.equal(altWeekOn('2026-12-04', '2026-12-11'), false);
  // Cronograma semanal: Behotas el viernes 22 a 22 semana por medio, Pérez la otra.
  const s = base();
  s.cronos = [{ id: 'G', name: 'Guardia', est: '', weeks: { 1: [
    { id: 'g1', k: 'fijo', t: '22 a 22', c: [null, null, null, null, { l: '1', alt: '2026-12-11' }, null, null] },
    { id: 'g2', k: 'fijo', t: '22 a 22', c: [null, null, null, null, { l: '3', alt: '2026-12-18' }, null, null] },
  ], 2: [] } }];
  s.settings.cronoSemanal = { G: true };
  const who = (dk) => cronDay(s, s.cronos[0], dk).items.map((x) => x.worker);
  assert.deepEqual(who('2026-12-11'), ['1']);
  assert.deepEqual(who('2026-12-18'), ['3']);
  assert.deepEqual(who('2026-12-25'), ['1']);
  // Ficha: bloque cada 15 días.
  const sch = { id: 'x', type: 'fijo', blocks: [{ days: [5], start: '22:00', end: '22:00', endDays: 1, every: 2, from: '2026-12-11' }] };
  const res = analyzeEmployee({ punches: [], schedule: sch, from: '2026-12-07', to: '2026-12-27' });
  const rows = Array.isArray(res) ? res : res.rows;
  const shifts = rows.filter((x) => x.inst).map((x) => x.date);
  assert.deepEqual(shifts, ['2026-12-11', '2026-12-25']);
});

test('refuerzo: persona de más en un turno, con adicionales que Fichadas informa aparte', () => {
  const s = base();
  s.holidays = [{ date: '2026-12-01', name: 'Inmaculada Concepción' }];
  s.cronoNov.push({ id: 'rf', type: 'refuerzo', cron: 'A', date: '2026-12-01', key: '', t: '22 a 6', who: '3', motivo: 'Paciente con contención', comp: 'paga', ad: ['100', 'noche', 'feriado'], h: 8 });
  const day = cronDay(s, s.cronos[0], '2026-12-01');
  const ref = day.items.find((x) => x.kind === 'refuerzo');
  assert.equal(ref.worker, '3');
  assert.equal(day.items.find((x) => x.key === 'r2').worker, '4'); // no reemplaza a nadie
  const sch = cronoSchedules(s, '2026-12-01', '2026-12-01');
  const o = sch.get('3');
  assert.equal(o.tags['2026-12-01'][0].type, 'refuerzo');
  const rows = analyzeEmployee({
    punches: [{ e: 'x', t: toTs(2026, 12, 1, 22, 0) }, { e: 'x', t: toTs(2026, 12, 2, 6, 0) }],
    schedule: { id: 'c2', type: 'cronograma', byDate: o.byDate },
    holidays: new Map([['2026-12-01', 'Inmaculada Concepción']]),
    from: '2026-12-01', to: '2026-12-01',
  });
  const sum = summarize(rows);
  assert.equal(sum.nPagar, 1); // turno de más, se paga
  assert.equal(sum.a100, 480);
  assert.equal(sum.aNoche, 480);
  assert.equal(sum.nFer, 1);
  assert.equal(sum.aFer, 480);
  assert.equal(sum.a50, 0);
});

test('feriado trabajado: cuenta solo si fichó un feriado, aunque no esté cargado en el cronograma', () => {
  const s = base();
  const sch = cronoSchedules(s, '2026-12-01', '2026-12-01');
  const rows = analyzeEmployee({
    punches: [{ e: 'x', t: toTs(2026, 12, 1, 6, 0) }, { e: 'x', t: toTs(2026, 12, 1, 14, 0) }],
    schedule: { id: 'c3', type: 'cronograma', byDate: sch.get('1').byDate },
    holidays: new Map([['2026-12-01', 'Feriado']]),
    from: '2026-12-01', to: '2026-12-01',
  });
  const sum = summarize(rows);
  assert.equal(sum.nFer, 1);
  assert.equal(sum.aFer, 480);
  assert.equal(sum.a100, 0); // al 50 / al 100 nunca se ponen solos
});

test('cobertura con varios adicionales y compensación', () => {
  const s = base();
  s.cronoNov.push({ id: 'a', type: 'ausencia', cron: 'A', date: '2026-12-02', key: 'r1', t: '6 a 14', who: '1', motivo: 'Enfermedad' });
  s.cronoNov.push({ id: 'c', type: 'cobertura', cron: 'A', date: '2026-12-02', key: 'r1', t: '6 a 14', who: '3', forL: '1', motivo: 'Enfermedad', comp: 'dev', ad: ['50', 'franco'], h: 8 });
  const o = cronoSchedules(s, '2026-12-02', '2026-12-02').get('3');
  const b = o.byDate['2026-12-02'][0];
  assert.equal(b.dm[0].cuenta, 'Devolución de horas');
  assert.deepEqual(b.ad[0].ad, ['50', 'franco']);
  const rows = analyzeEmployee({
    punches: [{ e: 'x', t: toTs(2026, 12, 2, 6, 0) }, { e: 'x', t: toTs(2026, 12, 2, 14, 0) }],
    schedule: { id: 'c4', type: 'cronograma', byDate: o.byDate },
    from: '2026-12-02', to: '2026-12-02',
  });
  const sum = summarize(rows);
  assert.equal(sum.a50, 480);
  assert.equal(sum.nFra, 1);
  assert.equal(sum.aFra, 480);
});

test('cubrir: quien ya trabaja en un horario que se pisa no puede cubrir', async () => {
  const { workMap, clashIn } = await import('../src/lib/cronograma.js');
  const s = base();
  const wm = workMap(s, '2026-12-01'); // martes, Semana 1
  assert.ok(clashIn(wm.get('4'), '22 a 6')); // Noche Dani ya hace 22 a 6
  assert.equal(clashIn(wm.get('4'), '14 a 22'), null); // otro horario: doble turno, se puede
  assert.ok(clashIn(wm.get('1'), '9 a 13')); // Fija Ana hace 6 a 14
  assert.ok(clashIn(workMap(s, '2026-12-02').get('4'), '6 a 14') === null); // la noche anterior termina a las 6
  assert.ok(clashIn(workMap(s, '2026-12-02').get('4'), '5 a 13')); // se pisa con el final de la noche anterior
  // El turno que se edita no cuenta: quien ya lo cubre no figura ocupado por ese mismo turno.
  s.cronoNov.push({ id: 'a', type: 'ausencia', cron: 'A', date: '2026-12-01', key: 'r2', who: '4', motivo: 'Enfermedad' });
  s.cronoNov.push({ id: 'c', type: 'cobertura', cron: 'A', date: '2026-12-01', key: 'r2', t: '22 a 6', who: '3', forL: '4', comp: 'paga', h: 8 });
  assert.ok(clashIn(workMap(s, '2026-12-01').get('3'), '22 a 6'));
  assert.equal(clashIn(workMap(s, '2026-12-01', { cron: 'A', key: 'r2' }).get('3'), '22 a 6'), null);
});

test('no disponible: licencia aprobada o ausencia marcada; horario de horas extra', async () => {
  const { noDisponible, extraShift } = await import('../src/lib/cronograma.js');
  const s = base();
  s.leaves.push({ legajo: '3', from: '2026-11-30', to: '2026-12-06', type: 'Vacaciones', status: 'aprobada' });
  s.cronoNov.push({ id: 'a', type: 'ausencia', cron: 'A', date: '2026-12-01', key: 'r1', who: '1', motivo: 'Enfermedad' });
  assert.equal(noDisponible(s, '3', '2026-12-01'), 'Vacaciones');
  assert.equal(noDisponible(s, '3', '2026-12-07'), '');
  assert.equal(noDisponible(s, '1', '2026-12-01'), 'Ausente (enfermedad)');
  assert.equal(noDisponible(s, '2', '2026-12-01'), '');
  assert.equal(extraShift('6 a 14', 4), '14 a 18');
  assert.equal(extraShift('22 a 6', 2), '6 a 8');
});

test('grupos de reemplazo por puesto y psicólogos/psiquiatras sin reemplazo', async () => {
  const { grupoDe, mismoGrupo, sinReemplazo } = await import('../src/lib/cronograma.js');
  const st = { employees: {
    e: { legajo: 'e', position: 'Enfermeria' }, c: { legajo: 'c', position: 'Cuidador Pte Menor' }, m: { legajo: 'm', position: 'Mucamo' },
    k: { legajo: 'k', position: 'Cocina y Limpieza' }, p: { legajo: 'p', position: 'Psicologia' }, q: { legajo: 'q', position: 'Psiquiatra' },
    t: { legajo: 't', position: 'Profesor de Teatro' }, u: { legajo: 'u', position: 'Profesor de Musica' }, x: { legajo: 'x' },
  } };
  assert.ok(mismoGrupo(st, 'e', grupoDe(st, 'c')) && mismoGrupo(st, 'm', grupoDe(st, 'k')));
  assert.ok(!mismoGrupo(st, 'e', grupoDe(st, 'p')) && !mismoGrupo(st, 'p', grupoDe(st, 'q')));
  assert.ok(!mismoGrupo(st, 't', grupoDe(st, 'u')) && mismoGrupo(st, 'x', grupoDe(st, 'p')));
  assert.ok(sinReemplazo(st, 'p') && sinReemplazo(st, 'q') && !sinReemplazo(st, 'e') && !sinReemplazo(st, 't'));
  // Ausencia de un psicólogo: queda «ausente», no «sin cubrir».
  const s = base();
  s.employees['1'].position = 'Psicologia';
  s.cronoNov = [{ id: 'z', type: 'ausencia', cron: 'A', date: '2026-12-01', key: s.cronos[0].weeks[1][0].id, who: '1', motivo: 'Enfermedad' }];
  const it = cronDay(s, s.cronos[0], '2026-12-01').items.find((y) => y.l === '1');
  assert.equal(it.state, 'aus');
});

test('turno completo en otro horario: «Otro turno» (+1) y su turno queda sin hacer (−1); sin doble ni salida anticipada', () => {
  const sch = { id: 'n', type: 'fijo', blocks: [{ days: [0, 1, 2, 3, 4, 5, 6], start: '22:00', end: '06:00' }] };
  const at = (d, h, m = 0) => Date.UTC(2026, 11, d, h, m) / 1000;
  const punches = [
    { e: 'A', t: at(21, 13, 50) }, { e: 'A', t: at(21, 22, 14) }, // le tocaba 22 a 6 y fichó 13:50 y 22:14
    { e: 'A', t: at(23, 21, 48) }, { e: 'A', t: at(24, 13, 52) }, // su turno de 22 a 6 y siguió hasta las 14: turno extra
  ];
  const rows = analyzeEmployee({ punches, schedule: sch, from: '2026-12-21', to: '2026-12-24', isCovered: (dk) => dk !== '2026-12-22' && dk !== '2026-12-24' });
  const otro = rows.find((r) => r.info.includes('otro_turno'));
  assert.ok(otro && !otro.inst);
  assert.deepEqual(otro.issues, []);
  assert.equal(otro.bal.nFuera, 1);
  assert.equal(otro.bal.nOtro, 1);
  assert.equal(otro.bal.fueraExtra, 14); // 8:24 trabajadas: 24 min de más, menos 10 de tolerancia
  assert.ok(rows.some((r) => r.date === '2026-12-21' && r.issues.includes('ausente')));
  // 23/12: su turno de 22 a 6 y, aparte, el turno extra de 6 a 13:52.
  assert.ok(rows.some((r) => r.date === '2026-12-23' && r.inst && !r.issues.length));
  assert.equal(rows.filter((r) => r.info.includes('turno_extra')).length, 1);
  assert.ok(!rows.some((r) => r.issues.includes('anticipada')));
});
