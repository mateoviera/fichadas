import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore, upsertEmployee, bulkAssign, punchesByLegajo, setSettings } from '../lib/store.js';
import { useToast, Modal, Avatar } from '../components/ui.jsx';
import { download, toCSV, parseCSV } from '../lib/io.js';
import { fmtDate, todayKey } from '../lib/time.js';
import { seniority, fmtSeniority, fmtStamp, categoria } from '../lib/personal.js';
import { scheduleSummary } from '../lib/schedule.js';
import EmployeeDrawer, { splitName } from './EmployeeDrawer.jsx';

const CATS = ['Profesional', 'No profesional', 'Sin puesto'];

export default function Personal() {
  const state = useStore();
  const toast = useToast();
  const today = todayKey();
  const [q, setQ] = useState('');
  const [sector, setSector] = useState('');
  const [statusF, setStatusF] = useState('activos');
  const [onlyNoSch, setOnlyNoSch] = useState(false);
  const NOF = { cat: '', senMin: '', senMax: '', pos: [], est: '', group: '', hireFrom: '', hireTo: '', sort: 'nombre' };
  const [f, setF] = useState(NOF);
  const setFF = (patch) => setF((x) => ({ ...x, ...patch }));
  const [sel, setSel] = useState(() => new Set());
  const [bulk, setBulk] = useState({ sch: '', sector: '', group: '', cat: '' });
  const [detail, setDetail] = useState(null);
  // El buscador rápido (Ctrl+K) puede pedir que se abra el alta al llegar.
  const [adding, setAdding] = useState(() => { const v = sessionStorage.getItem('personal-add'); sessionStorage.removeItem('personal-add'); return !!v; });
  useEffect(() => {
    const on = () => { sessionStorage.removeItem('personal-add'); setAdding(true); };
    window.addEventListener('personal-add', on);
    return () => window.removeEventListener('personal-add', on);
  }, []);
  const fileRef = useRef();

  const byLeg = useMemo(() => punchesByLegajo(state.punches), [state.punches]);
  const sectors = useMemo(() => [...new Set(Object.values(state.employees).map((e) => e.sector).filter(Boolean))].sort(), [state.employees]);
  const schById = Object.fromEntries(state.schedules.map((s) => [s.id, s]));
  const groupName = Object.fromEntries((state.vacGroups || []).map((g) => [g.id, g.name]));

  // Establecimientos de cada persona: los de su horario y los de los cronogramas donde figura.
  const estsOf = useMemo(() => {
    const m = new Map();
    const add = (l, id) => { if (!id) return; if (!m.has(l)) m.set(l, new Set()); m.get(l).add(id); };
    const schEst = Object.fromEntries(state.schedules.map((x) => [x.id, (x.blocks || []).map((b) => b.est).filter(Boolean)]));
    for (const e of Object.values(state.employees)) for (const id of schEst[e.scheduleId] || []) add(e.legajo, id);
    for (const c of state.cronos || []) for (const rows of Object.values(c.weeks || {})) for (const r of rows || []) for (const x of r.c || []) if (x && typeof x === 'object' && x.l) add(x.l, c.est);
    return m;
  }, [state.schedules, state.employees, state.cronos]);
  const estName = (id) => state.establishments[id]?.name || id;
  const ests = useMemo(() => [...new Set([...estsOf.values()].flatMap((x) => [...x]))].filter((id) => state.establishments[id]).sort((a, b) => estName(a).localeCompare(estName(b), 'es')), [estsOf, state.establishments]);

  const all = Object.values(state.employees);
  const counts = { activos: all.filter((e) => !e.exitDate || e.exitDate > today).length, baja: all.filter((e) => e.exitDate && e.exitDate <= today).length };
  const inStatus = (e) => statusF === 'todos' || (statusF === 'baja' ? e.exitDate && e.exitDate <= today : !e.exitDate || e.exitDate > today);
  // Puestos agrupados sin distinguir mayúsculas ni tildes ("Cocina Y Limpieza" = "Cocina y Limpieza").
  const posKey = (e) => (e.position || '(sin puesto)').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const positions = useMemo(() => {
    const c = {};
    for (const e of all) if (inStatus(e)) {
      const k = posKey(e); const x = (c[k] ||= { n: 0, names: {} });
      x.n++; const nm = e.position || '(sin puesto)'; x.names[nm] = (x.names[nm] || 0) + 1;
    }
    return Object.entries(c).map(([k, x]) => [k, Object.entries(x.names).sort((a, b) => b[1] - a[1])[0][0], x.n]).sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [state.employees, statusF, today]);
  const posLabel = Object.fromEntries(positions.map(([k, l]) => [k, l]));
  const catCount = useMemo(() => { const c = {}; for (const e of all) if (inStatus(e)) { const k = categoria(e, state); c[k] = (c[k] || 0) + 1; } return c; }, [state.employees, state.settings, statusF, today]);
  const years = (e) => { const x = seniority(e.hireDate); return x ? x.totalMonths / 12 : null; };
  const nF = (f.cat ? 1 : 0) + (f.senMin !== '' || f.senMax !== '' ? 1 : 0) + (f.hireFrom || f.hireTo ? 1 : 0) + (f.pos.length ? 1 : 0) + (f.est ? 1 : 0) + (f.group ? 1 : 0);

  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    const lo = f.senMin === '' ? null : Number(f.senMin);
    const hi = f.senMax === '' ? null : Number(f.senMax);
    const pos = new Set(f.pos);
    const byName = (a, b) => splitName(a).join(' ').localeCompare(splitName(b).join(' '), 'es') || Number(a.legajo) - Number(b.legajo);
    const sorters = {
      nombre: byName,
      antiguedad: (a, b) => (a.hireDate || '9999').localeCompare(b.hireDate || '9999') || byName(a, b),
      legajo: (a, b) => Number(a.legajo) - Number(b.legajo),
      puesto: (a, b) => (a.position || '~').localeCompare(b.position || '~', 'es') || byName(a, b),
    };
    return Object.values(state.employees)
      .filter(inStatus)
      .filter((e) => !n || `${e.legajo} ${e.name} ${e.dni || ''} ${e.position || ''} ${e.sector || ''}`.toLowerCase().includes(n))
      .filter((e) => !sector || e.sector === sector)
      .filter((e) => !onlyNoSch || !e.scheduleId)
      .filter((e) => { if (lo === null && hi === null) return true; const y = years(e); return y !== null && (lo === null || y >= lo) && (hi === null || y < hi); })
      .filter((e) => (!f.hireFrom || (e.hireDate && e.hireDate >= f.hireFrom)) && (!f.hireTo || (e.hireDate && e.hireDate <= f.hireTo)))
      .filter((e) => !f.cat || categoria(e, state) === f.cat)
      .filter((e) => !pos.size || pos.has(posKey(e)))
      .filter((e) => !f.est || estsOf.get(e.legajo)?.has(f.est))
      .filter((e) => !f.group || (f.group === '__none' ? !e.vacGroup : e.vacGroup === f.group))
      .sort(sorters[f.sort] || byName);
  }, [state.employees, state.settings, q, sector, statusF, onlyNoSch, today, f, estsOf]);

  // Qué se imprime: las seleccionadas si hay, si no todo lo filtrado.
  const printList = sel.size ? list.filter((e) => sel.has(e.legajo)) : list;
  const filterText = [
    statusF === 'activos' ? 'Activos' : statusF === 'baja' ? 'De baja' : 'Activos y de baja',
    sector && `Sector: ${sector}`,
    f.cat && f.cat,
    (f.senMin !== '' || f.senMax !== '') && `Antigüedad: ${f.senMin !== '' ? `desde ${f.senMin}` : ''}${f.senMin !== '' && f.senMax !== '' ? ' ' : ''}${f.senMax !== '' ? `hasta ${f.senMax}` : ''} años`,
    (f.hireFrom || f.hireTo) && `Ingreso: ${f.hireFrom ? `desde ${fmtDate(f.hireFrom)}` : ''}${f.hireFrom && f.hireTo ? ' ' : ''}${f.hireTo ? `hasta ${fmtDate(f.hireTo)}` : ''}`,
    f.pos.length && `Puesto: ${f.pos.map((k) => posLabel[k] || k).join(', ')}`,
    f.est && `Establecimiento: ${estName(f.est)}`,
    f.group && `Grupo: ${f.group === '__none' ? 'sin grupo' : groupName[f.group] || ''}`,
    onlyNoSch && 'Sin horario',
    q.trim() && `Búsqueda: «${q.trim()}»`,
    sel.size && `${sel.size} seleccionadas`,
  ].filter(Boolean).join(' · ');
  const byPos = Object.entries(printList.reduce((a, e) => { const k = posLabel[posKey(e)] || e.position || '(sin puesto)'; a[k] = (a[k] || 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'));

  const allSel = list.length > 0 && list.every((e) => sel.has(e.legajo));
  const toggle = (l) => setSel((s) => { const n = new Set(s); n.has(l) ? n.delete(l) : n.add(l); return n; });

  const exportCsv = () => {
    const rows = [['legajo', 'apellido', 'nombre', 'dni', 'cuil', 'puesto', 'sector', 'ingreso', 'baja', 'horario', 'grupo', 'telefono', 'email', 'ultima_modificacion'],
      ...list.map((e) => {
        const [last, first] = splitName(e);
        return [e.legajo, last, first, e.dni || '', e.cuil || '', e.position || '', e.sector || '', e.hireDate || '', e.exitDate || '', schById[e.scheduleId]?.name || '', groupName[e.vacGroup] || '', e.phone || '', e.email || '', fmtStamp(e)];
      })];
    download('personal.csv', toCSV(rows), 'text/csv');
  };

  const importCsv = async (file) => {
    const rows = parseCSV(await file.text());
    if (!rows.length) return;
    const head = rows[0].map((h) => h.trim().toLowerCase());
    if (!head.includes('legajo')) { toast('El CSV tiene que tener una columna «legajo»'); return; }
    const col = (k) => head.indexOf(k);
    const bySchName = Object.fromEntries(state.schedules.map((s) => [s.name.trim().toLowerCase(), s.id]));
    const map = { apellido: 'lastName', nombre: 'firstName', dni: 'dni', cuil: 'cuil', puesto: 'position', sector: 'sector', ingreso: 'hireDate', baja: 'exitDate', telefono: 'phone', email: 'email' };
    let n = 0;
    for (const r of rows.slice(1)) {
      const leg = String(parseInt(r[col('legajo')], 10));
      if (leg === 'NaN') continue;
      const patch = {};
      for (const [k, f] of Object.entries(map)) if (col(k) >= 0 && r[col(k)]?.trim()) patch[f] = r[col(k)].trim();
      const h = col('horario') >= 0 && r[col('horario')]?.trim().toLowerCase();
      if (h && bySchName[h]) patch.scheduleId = bySchName[h];
      upsertEmployee(leg, patch);
      n++;
    }
    toast(`${n} personas actualizadas`);
  };

  const applyBulk = () => {
    const patch = {};
    if (bulk.sch) patch.scheduleId = bulk.sch === '__none' ? '' : bulk.sch;
    if (bulk.sector) patch.sector = bulk.sector;
    if (bulk.group) patch.vacGroup = bulk.group === '__none' ? '' : bulk.group;
    if (Object.keys(patch).length) bulkAssign([...sel], patch);
    if (bulk.cat) {
      const m = { ...(state.settings?.categorias || {}) };
      for (const l of sel) { if (bulk.cat === '__auto') delete m[l]; else m[l] = bulk.cat; }
      setSettings({ categorias: m });
    }
    toast(`${sel.size} personas actualizadas`);
    setSel(new Set());
    setBulk({ sch: '', sector: '', group: '', cat: '' });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Personal</h2>
          <p>Todo el personal con sus datos, horario y antigüedad. Tocá una persona para ver y editar su ficha.</p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => fileRef.current.click()} title="Columnas: legajo, apellido, nombre, dni, cuil, puesto, sector, ingreso, baja, horario, telefono, email">Importar CSV</button>
          {/* <button className="btn" onClick={exportCsv} disabled={!list.length}>Exportar CSV</button> */}
          <button className="btn" onClick={() => window.print()} disabled={!printList.length} title="Imprime la lista tal como está filtrada (o solo las seleccionadas)">Imprimir{sel.size ? ` (${sel.size})` : ''}</button>
          <button className="btn primary" onClick={() => setAdding(true)}>Agregar persona</button>
          <input ref={fileRef} type="file" accept=".csv,.txt" hidden onChange={(e) => { e.target.files[0] && importCsv(e.target.files[0]); e.target.value = ''; }} />
        </div>
      </div>

      <div className="panel panel-pad toolbar">
        <input id="p-q" className="input grow" placeholder="Buscar por nombre, legajo, DNI o puesto" value={q} onChange={(e) => setQ(e.target.value)} />
        <select id="p-sector" className="input" value={sector} onChange={(e) => setSector(e.target.value)} aria-label="Sector">
          <option value="">Todos los sectores</option>
          {sectors.map((s) => <option key={s}>{s}</option>)}
        </select>
        <div className="seg" role="group" aria-label="Estado">
          <button aria-pressed={statusF === 'activos'} onClick={() => setStatusF('activos')}>Activos ({counts.activos})</button>
          <button aria-pressed={statusF === 'baja'} onClick={() => setStatusF('baja')}>De baja ({counts.baja})</button>
          <button aria-pressed={statusF === 'todos'} onClick={() => setStatusF('todos')}>Todos</button>
        </div>
        <label className="row small"><input id="p-nosch" type="checkbox" checked={onlyNoSch} onChange={(e) => setOnlyNoSch(e.target.checked)} /> Sin horario</label>
      </div>

      <div className="fbar">
        <span className="fbar-title">Filtros</span>
        <FPill label="Categoría" value={f.cat} onClear={() => setFF({ cat: '' })}>
          <div className="fpop-list">
            {CATS.map((c) => <button key={c} className={f.cat === c ? 'on' : ''} onClick={() => setFF({ cat: c })}><span style={{ flex: 1 }}>{c}</span><em className="muted small">{catCount[c] || 0}</em></button>)}
          </div>
        </FPill>
        <FPill label="Antigüedad" value={(f.senMin !== '' || f.senMax !== '') && (f.senMin !== '' && f.senMax !== '' ? `${f.senMin}–${f.senMax} años` : f.senMin !== '' ? `${f.senMin}+ años` : `menos de ${f.senMax} años`)} onClear={() => setFF({ senMin: '', senMax: '' })}>
          <div className="fpop-list">
            {[['Menos de 1 año', '', '1'], ['1 a 5 años', '1', '5'], ['5 a 10 años', '5', '10'], ['10 años o más', '10', '']].map(([l, a, b]) => (
              <button key={l} className={f.senMin === a && f.senMax === b ? 'on' : ''} onClick={() => setFF({ senMin: a, senMax: b })}>{l}</button>
            ))}
          </div>
          <div className="fpop-range">
            <input className="input" type="number" min="0" placeholder="Desde" value={f.senMin} onChange={(e) => setFF({ senMin: e.target.value })} aria-label="Antigüedad desde (años)" />
            <span>–</span>
            <input className="input" type="number" min="0" placeholder="Hasta" value={f.senMax} onChange={(e) => setFF({ senMax: e.target.value })} aria-label="Antigüedad hasta (años)" />
            <span className="muted small">años</span>
          </div>
        </FPill>
        <FPill label="Puesto" value={f.pos.length > 0 && (f.pos.length === 1 ? posLabel[f.pos[0]] : `${f.pos.length} puestos`)} onClear={() => setFF({ pos: [] })} wide>
          <div className="fpop-list scroll">
            {positions.map(([p, label, n]) => (
              <label key={p} className={f.pos.includes(p) ? 'on' : ''}>
                <input type="checkbox" checked={f.pos.includes(p)} onChange={() => setFF({ pos: f.pos.includes(p) ? f.pos.filter((x) => x !== p) : [...f.pos, p] })} />
                <span>{label}</span><em>{n}</em>
              </label>
            ))}
          </div>
        </FPill>
        <FPill label="Ingreso" value={(f.hireFrom || f.hireTo) && `${f.hireFrom ? fmtDate(f.hireFrom) : '…'} – ${f.hireTo ? fmtDate(f.hireTo) : 'hoy'}`} onClear={() => setFF({ hireFrom: '', hireTo: '' })}>
          <div className="fpop-dates">
            <label><span>Desde</span><input className="input" type="date" value={f.hireFrom} onChange={(e) => setFF({ hireFrom: e.target.value })} /></label>
            <label><span>Hasta</span><input className="input" type="date" value={f.hireTo} onChange={(e) => setFF({ hireTo: e.target.value })} /></label>
          </div>
        </FPill>
        <FPill label="Lugar" value={f.est && estName(f.est)} onClear={() => setFF({ est: '' })}>
          <div className="fpop-list scroll">
            {ests.map((id) => <button key={id} className={f.est === id ? 'on' : ''} onClick={() => setFF({ est: id })}>{estName(id)}</button>)}
          </div>
        </FPill>
        <FPill label="Grupo" value={f.group && (f.group === '__none' ? 'Sin grupo' : groupName[f.group])} onClear={() => setFF({ group: '' })}>
          <div className="fpop-list scroll">
            <button className={f.group === '__none' ? 'on' : ''} onClick={() => setFF({ group: '__none' })}>Sin grupo</button>
            {(state.vacGroups || []).map((g) => <button key={g.id} className={f.group === g.id ? 'on' : ''} onClick={() => setFF({ group: g.id })}>{g.name}</button>)}
          </div>
        </FPill>
        {nF > 0 && <button className="fbar-clear" onClick={() => setF({ ...NOF, sort: f.sort })}>Limpiar</button>}
        <span className="grow" />
        <span className="fbar-count">{list.length} {list.length === 1 ? 'persona' : 'personas'}</span>
        <label className="fbar-sort">
          <span>Ordenar</span>
          <select value={f.sort} onChange={(e) => setFF({ sort: e.target.value })}>
            <option value="nombre">Apellido</option>
            <option value="antiguedad">Antigüedad</option>
            <option value="puesto">Puesto</option>
            <option value="legajo">Legajo</option>
          </select>
        </label>
      </div>

      {sel.size > 0 && (
        <div className="panel panel-pad row bulkbar">
          <b>{sel.size} {sel.size === 1 ? 'seleccionada' : 'seleccionadas'}</b>
          <select id="b-sch" className="input" value={bulk.sch} onChange={(e) => setBulk({ ...bulk, sch: e.target.value })}>
            <option value="">Horario…</option>
            <option value="__none">Sin horario</option>
            {state.schedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <input id="b-sector" className="input" list="p-sectors" placeholder="Sector…" value={bulk.sector} onChange={(e) => setBulk({ ...bulk, sector: e.target.value })} />
          <select id="b-group" className="input" value={bulk.group} onChange={(e) => setBulk({ ...bulk, group: e.target.value })}>
            <option value="">Grupo de vacaciones…</option>
            <option value="__none">Sin grupo</option>
            {(state.vacGroups || []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <select id="b-cat" className="input" value={bulk.cat} onChange={(e) => setBulk({ ...bulk, cat: e.target.value })}>
            <option value="">Categoría…</option>
            <option value="Profesional">Profesional</option>
            <option value="No profesional">No profesional</option>
            <option value="__auto">Automática (según puesto)</option>
          </select>
          <button className="btn primary" disabled={!bulk.sch && !bulk.sector && !bulk.group && !bulk.cat} onClick={applyBulk}>Aplicar</button>
          <button className="btn ghost" onClick={() => setSel(new Set())}>Cancelar</button>
          <datalist id="p-sectors">{sectors.map((s) => <option key={s} value={s} />)}</datalist>
        </div>
      )}

      <div className="panel table-wrap no-print">
        <table className="people">
          <thead>
            <tr>
              <th style={{ width: 32 }}><input type="checkbox" aria-label="Seleccionar todos" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(list.map((e) => e.legajo)))} /></th>
              <th>Persona</th><th>Puesto</th><th>Antigüedad</th><th className="right">Última modificación</th>
            </tr>
          </thead>
          <tbody>
            {list.map((e) => {
              const [last, first] = splitName(e);
              const sch = schById[e.scheduleId];
              const gone = e.exitDate && e.exitDate <= today;
              const noPunches = !(byLeg.get(e.legajo) || []).length;
              return (
                <tr key={e.legajo} className={`clickable ${gone ? 'dim' : ''}`} onClick={() => setDetail(e.legajo)}>
                  <td onClick={(ev) => ev.stopPropagation()}><input type="checkbox" aria-label={`Seleccionar ${e.name}`} checked={sel.has(e.legajo)} onChange={() => toggle(e.legajo)} /></td>
                  <td style={{ minWidth: 200 }}>
                    <div className="person-cell">
                      <Avatar emp={e} size={34} title="" />
                      <div>
                        <button className="person" onClick={(ev) => { ev.stopPropagation(); setDetail(e.legajo); }}>
                          <b>{last || 'Sin nombre'}</b>{first && `, ${first}`}
                        </button>
                        <div className="small muted">Leg. {e.legajo}{e.dni ? ` · DNI ${e.dni}` : ''}{gone ? ` · baja ${fmtDate(e.exitDate)}` : ''}{noPunches && !gone ? ' · sin fichadas' : ''}</div>
                      </div>
                    </div>
                  </td>
                  <td className="small">{e.position || <span className="muted">—</span>}<div className="muted">{categoria(e, state)}{e.sector && e.sector !== e.position ? ` · ${e.sector}` : ''}</div></td>
                  {/* <td className="small" style={{ maxWidth: 300 }}>{sch ? <span title={sch.name}>{scheduleSummary(sch)}</span> : <span className="pill neutral">Sin horario</span>}</td> Ver horario desde el personal */}
                  <td className="small nowrap">{e.hireDate ? fmtSeniority(seniority(e.hireDate)) : <span className="muted">—</span>}</td>
                  <td className="small muted right" style={{ minWidth: 140 }}>{fmtStamp(e) || '—'}</td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={7} className="empty">No hay personas para mostrar.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="print-only pp">
        <div className="pp-head">
          <div><h2>Listado de personal</h2><p>{filterText}</p></div>
          <div className="pp-gen">{printList.length} {printList.length === 1 ? 'persona' : 'personas'}<br />Impreso el {fmtDate(today)}</div>
        </div>
        <table className="pp-table">
          <thead><tr><th>#</th><th>Legajo</th><th>Apellido y nombre</th><th>DNI</th><th>Puesto</th><th>Categoría</th><th>Sector</th><th>Ingreso</th><th>Antigüedad</th></tr></thead>
          <tbody>
            {printList.map((e, i) => {
              const [last, first] = splitName(e);
              return (
                <tr key={e.legajo}>
                  <td>{i + 1}</td><td>{e.legajo}</td><td><b>{last}</b>{first && `, ${first}`}</td><td>{e.dni || ''}</td>
                  <td>{e.position || ''}</td><td>{categoria(e, state)}</td><td>{e.sector || ''}</td><td>{e.hireDate ? fmtDate(e.hireDate) : ''}</td>
                  <td>{e.hireDate ? fmtSeniority(seniority(e.hireDate)) : ''}{e.exitDate && e.exitDate <= today ? ` (baja ${fmtDate(e.exitDate)})` : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {byPos.length > 1 && (
          <table className="pp-table pp-sum">
            <thead><tr><th>Resumen por puesto</th><th>Personas</th></tr></thead>
            <tbody>{byPos.map(([p, n]) => <tr key={p}><td>{p}</td><td>{n}</td></tr>)}</tbody>
          </table>
        )}
      </div>
      {detail && <EmployeeDrawer legajo={detail} onClose={() => setDetail(null)} />}
      {adding && <AddPerson onClose={() => setAdding(false)} onCreated={(l) => { setAdding(false); setDetail(l); }} />}
    </>
  );
}

/** Filtro compacto: una pastilla que abre un desplegable. Activa, muestra el valor y una ✕ para quitarlo. */
function FPill({ label, value, onClear, wide, children }) {
  const [open, setOpen] = useState(false);
  const ref = useRef();
  const pop = useRef();
  const phone = typeof window !== 'undefined' && window.matchMedia('(max-width: 700px)').matches;
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!ref.current?.contains(e.target) && !pop.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className={`fpill ${value ? 'active' : ''} ${open ? 'open' : ''}`} ref={ref}>
      <button className="fpill-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
        {value ? <><span className="fpill-k">{label}</span><span className="fpill-v">{value}</span></> : <>{label}<span className="fpill-caret">▾</span></>}
      </button>
      {value && <button className="fpill-x" onClick={onClear} aria-label={`Quitar filtro ${label}`}>×</button>}
      {open && !phone && <div ref={pop} className={`fpop ${wide ? 'wide' : ''}`}>{children}</div>}
      {open && phone && createPortal(
        <div className="fsheet-scrim">
          <div ref={pop} className="fpop fsheet" role="dialog" aria-label={label}>
            <div className="fsheet-head"><b>{label}</b><button onClick={() => setOpen(false)}>Listo</button></div>
            {children}
          </div>
        </div>, document.body)}
    </div>
  );
}

function AddPerson({ onClose, onCreated }) {
  const state = useStore();
  const toast = useToast();
  const [f, setF] = useState({ legajo: '', lastName: '', firstName: '', dni: '' });
  const leg = String(parseInt(f.legajo, 10));
  const exists = leg !== 'NaN' && state.employees[leg];
  const ok = leg !== 'NaN' && !exists && (f.lastName.trim() || f.firstName.trim());
  const save = () => {
    if (!ok) return;
    upsertEmployee(leg, { lastName: f.lastName.trim(), firstName: f.firstName.trim(), dni: f.dni.trim() });
    toast('Persona agregada');
    onCreated(leg);
  };
  return (
    <Modal
      title="Agregar persona"
      onClose={onClose}
      footer={<><span className="spacer" /><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!ok} onClick={save}>Agregar y completar ficha</button></>}
    >
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="field"><span>Legajo</span><input id="ap-leg" className="input mono" inputMode="numeric" autoFocus value={f.legajo} onChange={(e) => setF({ ...f, legajo: e.target.value })} />
          {exists && <small className="bad-text">Ese legajo ya existe ({exists.name || 'sin nombre'}).</small>}
          {!exists && <small className="muted">El mismo número que usa en el reloj.</small>}
        </label>
        <label className="field"><span>DNI</span><input id="ap-dni" className="input mono" value={f.dni} onChange={(e) => setF({ ...f, dni: e.target.value })} /></label>
        <label className="field"><span>Apellido</span><input id="ap-last" className="input" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></label>
        <label className="field"><span>Nombre</span><input id="ap-first" className="input" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></label>
        <button hidden />
      </form>
    </Modal>
  );
}
