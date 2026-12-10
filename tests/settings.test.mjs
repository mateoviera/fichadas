import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settingsPatch, applySettingsPatch } from '../src/lib/settingsPatch.js';

test('configuración: una pantalla vieja no borra lo que guardó otra', () => {
  // La pantalla A se abrió antes de que B marcara los cronogramas semanales.
  const viejo = { tolIn: 5, cronoVigencia: { a: '2026-11-30', b: '2026-12-10' } };
  const enLaBase = { ...viejo, cronoSemanal: { h: true }, cronoVigencia: { ...viejo.cronoVigencia, h: 'no' } };
  // A cambia solo la vigencia de «b»
  const nuevo = { ...viejo, cronoVigencia: { ...viejo.cronoVigencia, b: '2026-12-01' } };
  const r = applySettingsPatch(enLaBase, settingsPatch(viejo, nuevo));
  assert.deepEqual(r.cronoSemanal, { h: true });
  assert.deepEqual(r.cronoVigencia, { a: '2026-11-30', b: '2026-12-01', h: 'no' });
  assert.equal(r.tolIn, 5);
  // borrar una subclave y cambiar un valor simple
  const r2 = applySettingsPatch(r, settingsPatch({ tolIn: 5, cronoSemanal: { h: true } }, { tolIn: 10, cronoSemanal: {} }));
  assert.deepEqual(r2.cronoSemanal, {});
  assert.equal(r2.tolIn, 10);
});
