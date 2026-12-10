/* Guardado de la configuración por partes: cada pantalla manda solo lo que cambió. */

const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/**
 * Solo lo que cambió en la configuración, hasta un nivel adentro (ej. la vigencia de un cronograma).
 * Devuelve [[clave, subclave|null, valor|undefined]] (undefined = se borró).
 */
export function settingsPatch(prev = {}, next = {}) {
  const out = [];
  for (const k of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    const a = prev[k], b = next[k];
    if (same(a, b)) continue;
    if (isPlain(a) && isPlain(b)) {
      for (const j of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same(a[j], b[j])) out.push([k, j, b[j]]);
    } else out.push([k, null, b]);
  }
  return out;
}
/** Aplica esos cambios sobre la configuración que está en la base, sin pisar lo que cambiaron otros. */
export function applySettingsPatch(base = {}, patch = []) {
  const d = { ...base };
  for (const [k, j, v] of patch) {
    if (j === null) { if (v === undefined) delete d[k]; else d[k] = v; continue; }
    const o = { ...(isPlain(d[k]) ? d[k] : {}) };
    if (v === undefined) delete o[j]; else o[j] = v;
    d[k] = o;
  }
  return d;
}
