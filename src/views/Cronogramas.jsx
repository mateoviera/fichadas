import { useMemo, useState, useEffect } from 'react';
import { fold } from '../lib/text.js';
import { useStore, saveCrono, setCronos, addCronoNov, removeCronoNov, newId, setSettings } from '../lib/store.js';
import { Modal, Avatar, useToast } from '../components/ui.jsx';
import { Icon } from '../components/Icon.jsx';
import EmployeeDrawer from './EmployeeDrawer.jsx';
import CronoPrint, { PrintDialog, byPuesto } from './CronoPrint.jsx';
import { todayKey, addDays } from '../lib/time.js';
import {
  baseCoverage, SHIFTS, MOTIVOS, CUENTA, dow, mondayOf, weekNo, tLabel, cronDay, huecos, bajasEn, busyOn,
  francosAll, franqueros, weekHours, tRank, cronStart, cronWeek, novLine, novDate, isFq, rowOwner, rowHours, placesOn, recommendFor, cronFrom, overlaps, parseShift, isWeekly,
  shiftMinutes, ADICIONALES, COMP, adSugeridos, adText, compLabel, workMap, clashIn, noDisponible, extraShift, grupoDe, cronGrupos, mismoGrupo, sinReemplazo,
} from '../lib/cronograma.js';

/** Otras celdas donde esa persona figura el mismo día (doble carga). */
const clashes = (state, cron, r, d, dk) => {
  const c = r.c[d];
  if (!c || c === 'F' || !c.l) return [];
  const t = c.t || (isFq(r) ? null : r.t);
  // Trabajar en dos lugares el mismo día en horarios distintos está bien: solo avisa si se pisan.
  return placesOn(state, c.l, dk).filter((p) => !(p.cron.id === cron.id && p.row.id === r.id) && overlaps(t, p.t));
};
/**
 * Resuelve una doble carga: la persona trabaja en `dest` (cronograma + fila de destino) y sale desde `orig`.
 * La celda de origen queda «va a dest» con el horario de destino y la de destino se borra (y su fila, si queda vacía).
 */
function goFrom(cronos, orig, dest) {
  const all = clone(cronos);
  const O = all.find((k) => k.id === orig.cron.id), D = all.find((k) => k.id === dest.cron.id);
  const or = O.weeks[orig.wk].find((y) => y.id === orig.row.id), dr = D.weeks[dest.wk].find((y) => y.id === dest.row.id);
  const dc = dr.c[dest.d], t = (dc && dc.t) || (isFq(dr) ? orig.t : dr.t);
  or.c[orig.d] = { l: orig.cell.l, ...(t ? { t } : {}), ...(dc && dc.for ? { for: dc.for } : {}), to: D.id };
  dr.c[dest.d] = null;
  if (!dr.c.some((x) => x && x !== 'F')) D.weeks[dest.wk] = D.weeks[dest.wk].filter((y) => y.id !== dr.id);
  return all;
}

const DN = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const DNL = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const dm = (k) => `${Number(k.slice(8))}/${Number(k.slice(5, 7))}`;
/** 150 → «2 h 30», 120 → «2 h». */
const hLabel = (min) => (!min ? '' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`);
const tShort = (t) => ({ '6 a 14': 'M', '14 a 22': 'T', '22 a 6': 'N', '9 a 13 y 17 a 21': 'C', '8 a 16': 'D' })[t] || '?';
const clone = (o) => JSON.parse(JSON.stringify(o));
/** Categorías en uso (Enfermería, HDD…), ordenadas. */
const catsOf = (cronos) => [...new Set(cronos.map((c) => (c.cat || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
const NOCAT = '__sin';
/** Filas en orden de horario: primero los turnos fijos del más temprano al más tarde, al final franqueros y extras. Conserva el índice original. */
const ordered = (rows) => rows.map((r, ri) => ({ r, ri })).sort((a, b) => (isFq(a.r) ? 100 : tRank(a.r.t)) - (isFq(b.r) ? 100 : tRank(b.r.t)) || a.ri - b.ri);
const readCat = () => { try { return localStorage.getItem('crono-cat') || ''; } catch { return ''; } };
const useWide = () => {
  const [w, setW] = useState(() => (typeof window === 'undefined' ? 1200 : window.innerWidth));
  useEffect(() => { const on = () => setW(window.innerWidth); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  return w >= 900;
};

export default function Cronogramas() {
  const state = useStore();
  const toast = useToast();
  const wide = useWide();
  const today = todayKey();
  const cronos = state.cronos || [];
  const cats = catsOf(cronos);
  const [catF, setCatF] = useState(readCat);
  const pickCat = (v) => { setCatF(v); try { localStorage.setItem('crono-cat', v); } catch { /* sin almacenamiento */ } };
  const activeCat = catF === NOCAT || cats.includes(catF) ? catF : '';
  const shown = activeCat ? cronos.filter((c) => (activeCat === NOCAT ? !(c.cat || '').trim() : (c.cat || '').trim() === activeCat)) : cronos;
  // El cronograma elegido se recuerda (también al entrar al editor, cambiar de sección o recargar).
  const [ci, setCiState] = useState(() => { try { return localStorage.getItem('crono-sel') || cronos[0]?.id || ''; } catch { return cronos[0]?.id || ''; } });
  const setCi = (id) => { setCiState(id); try { localStorage.setItem('crono-sel', id); } catch { /* sin almacenamiento */ } };
  const [day, setDay] = useState(today);
  const [view, setView] = useState('dia');
  const [edit, setEdit] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [person, setPerson] = useState(null);
  const [printJob, setPrintJob] = useState(null);
  // Mientras se edita, el cronograma elegido sigue a la vista aunque se le cambie la categoría.
  const cron = shown.find((c) => c.id === ci) || (edit && cronos.find((c) => c.id === ci)) || shown[0] || cronos[0];
  const start = cronStart(state, cron);
  const weekly = isWeekly(state, cron);
  const wkTxt = weekly ? 'Horario semanal' : `Semana ${weekNo(day, start)}`;
  const mon = mondayOf(day);
  const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(mon, i));
  const name = (l) => state.employees[l]?.name || (l ? `Leg. ${l}` : '');
  const cronName = (id) => cronos.find((c) => c.id === id)?.name || 'Otro establecimiento';
  const hours = useMemo(() => weekHours(state, mon), [state, mon]);
  const openDay = (d) => { setDay(d); setView('dia'); };
  const ctx = { state, cron, cronos, setCi, openDay, cats, catF: activeCat === NOCAT ? '' : activeCat, day, days, today, name, cronName, hours, toast, setSheet, setPerson };

  if (!cronos.length) {
    return (
      <>
        <div className="page-head"><div><h2>Cronogramas</h2><p>Turnos de cada establecimiento en Semana 1 y Semana 2, con francos, franqueros y coberturas.</p></div></div>
        <div className="panel empty">
          Todavía no hay cronogramas.
          <button className="btn primary" onClick={() => setSheet({ kind: 'cnuevo' })}>+ Nuevo cronograma</button>
        </div>
        {sheet && <Sheet {...ctx} sheet={sheet} />}
      </>
    );
  }

  const editing = edit && wide;
  // «Horas» existe solo en los cronogramas de horario fijo (Profesionales, Talleristas).
  const v = view === 'horas' && !weekly ? 'dia' : view;
  return (
    <>
      <div className="page-head">
        <div>
          <h2>Cronogramas</h2>
          <p>{wkTxt} · {dm(days[0])} al {dm(days[6])}. Tocá un turno para cubrirlo, cambiarlo o dejar constancia.</p>
        </div>
      </div>
      <div className="cr-toolbar">
        {!editing && <div className="seg" role="group" aria-label="Vista">{[['dia', 'Día'], ['semana', 'Semana'], ...(weekly ? [['horas', 'Horas']] : [])].map(([k, l]) => <button key={k} aria-pressed={v === k} onClick={() => setView(k)}>{l}</button>)}</div>}
        {!editing && <button className="btn primary" onClick={() => setSheet({ kind: 'rapida', date: day, cron: cron.id })}><Icon name="plus" size={15} />Novedad</button>}
        {!editing && <button className="btn soft" onClick={() => setSheet({ kind: 'imprimir' })}>🖨 Imprimir</button>}
        <span className="spacer" />
        {wide && <button className={`btn ${editing ? 'primary' : 'soft'}`} onClick={() => { setCi(cron.id); setEdit(!edit); }}>{editing ? 'Listo' : '✎ Editar cronograma'}</button>}
        {!editing && wide && <button className="btn soft" onClick={() => setSheet({ kind: 'cnuevo' })}>+ Nuevo cronograma</button>}
      </div>

      {cats.length > 0 && (
        <div className="cr-chips cr-cats" role="group" aria-label="Categoría">
          <span className="muted small">Categoría</span>
          {[['', 'Todas'], ...cats.map((k) => [k, k]), ...(cronos.some((c) => !(c.cat || '').trim()) ? [[NOCAT, 'Sin categoría']] : [])].map(([k, l]) => (
            <button key={k || 'todas'} className="chip cr-chip cr-cat" aria-pressed={activeCat === k} onClick={() => pickCat(k)}>
              {l}{k && k !== NOCAT && <small>{cronos.filter((c) => (c.cat || '').trim() === k).length}</small>}
            </button>
          ))}
        </div>
      )}
      <div className="cr-chips">
        {shown.map((c) => (
          <button key={c.id} className="chip cr-chip" aria-pressed={c.id === cron.id} onClick={() => setCi(c.id)}>
            {c.name}{days.some((d) => d >= today && huecos(state, c, d)) && <span className="cr-dot" />}
          </button>
        ))}
      </div>

      {bajasEn(state, cron, today).map((l) => (
        <div key={l} className="cr-baja">
          <Avatar emp={{ legajo: l, name: name(l) }} size={30} title="" />
          <span><b>{name(l)} está de baja</b><small>Leg. {l} · su puesto queda sin asignar. Elegí qué hacer en todos sus turnos.</small></span>
          <span className="row">
            <button className="btn sm primary" onClick={() => setSheet({ kind: 'reemplazo', l })}>Reemplazar por…</button>
            <button className="btn sm" onClick={() => setSheet({ kind: 'quitarBaja', l })}>Quitar el puesto</button>
          </span>
        </div>
      ))}

      {editing ? <Editor {...ctx} start={start} /> : (
        <>
          {v === 'semana' ? (
            // En la vista semanal no se elige un día: solo se cambia de semana.
            <div className="cr-week cr-weeknav panel">
              <button className="btn sm ghost" onClick={() => setDay(addDays(day, -7))} aria-label="Semana anterior">‹</button>
              <div className="cr-weeklbl">
                <b>{wkTxt}</b><span className="muted">{dm(days[0])} al {dm(days[6])}</span>
                {(() => { const n = days.reduce((a, d) => a + huecos(state, cron, d), 0); return n > 0 && <span className="pill bad">{n} sin cubrir</span>; })()}
                {!days.includes(today) && <button className="btn sm soft" onClick={() => setDay(today)}>Ir a esta semana</button>}
              </div>
              <button className="btn sm ghost" onClick={() => setDay(addDays(day, 7))} aria-label="Semana siguiente">›</button>
            </div>
          ) : (
          <div className="cr-week panel">
            <button className="btn sm ghost" onClick={() => setDay(addDays(day, -7))} aria-label="Semana anterior">‹</button>
            {days.map((d) => (
              <button key={d} className={`cr-wd ${d === today ? 'today' : ''}`} aria-pressed={d === day} onClick={() => setDay(d)}>
                <small>{DN[dow(d)]}</small><b>{Number(d.slice(8))}</b>{huecos(state, cron, d) > 0 && <i />}
              </button>
            ))}
            <button className="btn sm ghost" onClick={() => setDay(addDays(day, 7))} aria-label="Semana siguiente">›</button>
          </div>
          )}
          <div className="cr-main">
            <div className="stack">{v === 'semana' ? (wide ? <WeekGrid {...ctx} /> : <WeekList {...ctx} />) : v === 'horas' ? <HoursView {...ctx} /> : <DayView {...ctx} />}</div>
            <Constancias {...ctx} />
          </div>
        </>
      )}
      {sheet?.kind === 'imprimir'
        ? <PrintDialog state={state} cron={cron} cronos={cronos} day={day} onClose={() => setSheet(null)} onPrint={(job) => { setSheet(null); setPrintJob({ ...job, id: Date.now() }); }} />
        : sheet && <Sheet {...ctx} sheet={sheet} />}
      {printJob && <CronoPrint key={printJob.id} state={state} job={printJob} onDone={() => setPrintJob(null)} />}
      {person && <EmployeeDrawer legajo={person} onClose={() => setPerson(null)} />}
    </>
  );
}

/* ---------------- Día ---------------- */

function DayView({ state, cron, day, today, name, cronName, hours, setSheet }) {
  const dd = cronDay(state, cron, day);
  const h = dd.items.filter((x) => x.state === 'hueco').length;
  // Quien cubre o se suma y a esa hora ya trabaja en otro turno (figura en dos lugares a la vez).
  const wm = useMemo(() => workMap(state, day), [state, day]);
  const clashOf = (x) => (x.worker && (x.worker !== x.l || x.kind === 'refuerzo') ? clashIn((wm.get(x.worker) || []).filter((w) => !(w.off === 0 && w.cron.id === cron.id && w.t === x.t)), x.t) : null);
  const groups = new Map();
  dd.items.forEach((x) => { const k = x.t || '?'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); });
  return (
    <>
      <div className="cr-dayhead"><b>{DNL[dow(day)]} {dm(day)}{day === today ? ' · hoy' : ''}</b><span className="pill neutral">{cron.name}</span><button className="btn sm cr-sumar" onClick={() => setSheet({ kind: 'sumar', cron: cron.id, date: day })}><Icon name="plus" size={14} />Sumar persona</button></div>
      {h > 0 && <div className="notice warn">⚠ {h === 1 ? 'Hay 1 turno sin cubrir' : `Hay ${h} turnos sin cubrir`}. Tocalo para elegir quién cubre.</div>}
      {!dd.items.length && <div className="panel empty">No hay turnos cargados para este día.</div>}
      {[...groups].map(([t, xs]) => (
        <div key={t}>
          <div className="cr-tlabel">{tLabel(t === '?' ? null : t)}</div>
          {xs.map((x) => <SlotCard key={x.key} x={x} clash={clashOf(x)} nd={x.worker && (x.worker !== x.l || x.kind === 'refuerzo') ? noDisponible(state, x.worker, day) : ''} name={name} cronName={cronName} hours={hours} onClick={() => setSheet({ kind: 'menu', cron: cron.id, date: day, key: x.key })} />)}
        </div>
      ))}
      <div className="cr-tlabel">De franco en {cron.name}</div>
      <div className="panel cr-francos">
        {dd.francos.length ? dd.francos.map((l) => <span key={l}><Avatar emp={{ legajo: l, name: name(l) }} size={30} title={name(l)} /><small>{name(l).split(' ').slice(-1)[0]}<br />{hours.get(l) || 0} h sem.</small></span>) : <span className="muted small">Nadie de franco</span>}
      </div>
    </>
  );
}

// Vista semanal para el celular: un bloque por día con sus turnos (la grilla no entra en una pantalla angosta).
function WeekList({ state, cron, days, today, name, cronName, setSheet }) {
  const short = (l) => { const w = name(l).split(' '); return w.length > 1 ? `${w[0]} ${w[1][0]}.` : name(l); };
  return days.map((d) => {
    const dd = cronDay(state, cron, d);
    const h = dd.items.filter((x) => x.state === 'hueco').length;
    const st = (t) => (t && parseShift(t)[0]?.start) || '99';
    const items = [...dd.items].sort((a, b) => st(a.t).localeCompare(st(b.t)));
    return (
      <section key={d} className={`panel cr-wl ${d === today ? 'today' : ''}`}>
        <header><b>{DNL[dow(d)]} {dm(d)}{d === today ? ' · hoy' : ''}</b>{h > 0 && <span className="pill bad">{h} sin cubrir</span>}</header>
        {!items.length && <p className="muted small">Sin turnos cargados.</p>}
        {items.map((x) => {
          let sub = '';
          if (x.state === 'aus') sub = `${(x.absent || '').toLowerCase()} · no se reemplaza`;
          else if (x.state === 'hueco') sub = x.kind === 'need' ? (x.why === 'franco' ? `franco de ${short(x.l)}` : x.why === 'baja' ? `${short(x.l)} de baja` : `${short(x.l)} en otro lugar`) : `${short(x.l)} · ${(x.absent || '').toLowerCase()}`;
          else if (x.state === 'cub') sub = x.kind === 'need' ? `franco de ${short(x.l)}` : `por ${short(x.l)}`;
          else if (x.covering) sub = `cubre a ${short(x.covering.forL)}`;
          else if (x.from) sub = `viene de ${cronName(x.from)}`;
          else if (x.swap) sub = '⇄ cambio';
          if (x.kind === 'refuerzo') sub = ['refuerzo', x.ref.motivo, adText(x.ref.ad)].filter(Boolean).join(' · ');
          const line = [sub, (x.kind === 'franquero' || x.kind === 'extra') && 'franquero'].filter(Boolean).join(' · ');
          return (
            <button key={x.key} className={`cr-wlrow ${x.state} ${x.kind === 'refuerzo' ? 'ref' : ''}`} onClick={() => setSheet({ kind: 'menu', cron: cron.id, date: d, key: x.key })}>
              <span className="t">{tLabel(x.t)}</span>
              <span className="n"><b>{x.state === 'hueco' ? 'Sin cubrir' : name(x.worker)}</b>{line && <small>{line}</small>}</span>
              {x.extras.length > 0 && <span className="pill warn">+{x.extras.reduce((a, e) => a + e.h, 0)} h</span>}
            </button>
          );
        })}
        {dd.francos.length > 0 && <p className="cr-wlfr">Franco: {dd.francos.map(short).join(', ')}</p>}
      </section>
    );
  });
}

function SlotCard({ x, clash, nd, name, cronName, hours, onClick }) {
  const tags = [];
  if (nd) tags.push(<span key="nd" className="pill bad">⚠ {nd}</span>);
  if (clash) tags.push(<span key="cl" className="pill bad" title="Elegí a otra persona">⚠ Ya trabaja {tLabel(clash.t)} en {clash.cron.name}</span>);
  if (x.state === 'hueco') tags.push(<span key="h" className="pill bad">Sin cubrir</span>);
  if (x.state === 'aus') tags.push(<span key="a" className="pill warn">Ausente</span>);
  if (x.state === 'cub') tags.push(<span key="c" className="pill ok">Cubierto</span>);
  if (x.kind === 'franquero' || x.kind === 'extra') tags.push(<span key="f" className="pill fq">Franquero</span>);
  if (x.from) tags.push(<span key="v" className="pill ok">Viene de {cronName(x.from)}</span>);
  if (x.kind === 'refuerzo') tags.push(<span key="r" className="pill ok">Refuerzo</span>);
  const adOf = x.kind === 'refuerzo' ? x.ref.ad : x.cover?.ad;
  if (adOf?.length) tags.push(<span key="ad" className="pill warn">{adText(adOf)}</span>);
  if (x.swap) tags.push(<span key="s" className="pill info">⇄ Cambio</span>);
  x.extras.forEach((e, i) => tags.push(<span key={`e${i}`} className="pill warn">+{e.h} h</span>));
  let sub;
  if (x.state === 'aus') sub = `${x.absent} · no se reemplaza`;
  else if (x.state === 'hueco') sub = x.kind === 'need' ? (x.why === 'franco' ? `Franco de ${name(x.l)}, sin franquero` : x.why === 'baja' ? `Puesto vacante: ${name(x.l)} de baja` : `${name(x.l)} está en otro establecimiento`) : `${name(x.l)} · ${x.absent.toLowerCase()}`;
  else if (x.state === 'cub') sub = x.kind === 'need' ? `Cubre el franco de ${name(x.l)}` : `Cubre a ${name(x.l)} (${x.absent.toLowerCase()})`;
  else if (x.covering) sub = `Cubre el franco de ${name(x.covering.forL)}`;
  else if (x.kind === 'refuerzo') sub = `Persona de más${x.ref.motivo ? ` · ${x.ref.motivo}` : ''}`;
  else if (x.notes.length) sub = `📝 ${x.notes[x.notes.length - 1].nota}`;
  else sub = `Leg. ${x.worker} · ${hours.get(x.worker) || 0} h esta semana`;
  return (
    <button className={`cr-card ${x.state} ${x.kind === 'refuerzo' ? 'ref' : ''}`} onClick={onClick}>
      {x.state === 'hueco' ? <span className="avatar cr-empty" style={{ '--av': '36px' }}>?</span> : <Avatar emp={{ legajo: x.worker || x.l, name: name(x.worker || x.l) }} size={36} title="" />}
      <span className="cr-who"><b>{x.state === 'hueco' ? 'Turno sin cubrir' : name(x.worker || x.l)}</b><small>{sub}</small></span>
      <span className="cr-tags">{tags}</span>
    </button>
  );
}

/* ---------------- Semana (grilla como la planilla) ---------------- */

function WeekGrid({ state, cron, days, today, name, setSheet, openDay }) {
  const wk = cronWeek(state, cron, days[0]);
  // Horario fijo (Profesionales, Talleristas): una fila por persona, ordenadas por puesto y nombre, y el horario escrito en cada día.
  const fixed = isWeekly(state, cron);
  const rows = fixed
    ? [...(cron.weeks?.[wk] || [])].sort(byPuesto(state, name))
    : ordered(cron.weeks?.[wk] || []).map((x) => x.r);
  const dds = days.map((d) => cronDay(state, cron, d));
  const short = (l) => { const w = name(l).split(' '); return w.length > 1 ? `${w[0]} ${w[1][0]}.` : name(l); };
  const cell = (r, di) => {
    const d = days[di], dd = dds[di], c = r.c[dow(d)], tc = d === today ? 'todaycol' : '';
    if (!c) return <td key={di}><div className={`cell empty ${fixed ? 'none' : ''}`}>{fixed ? '—' : ''}</div></td>;
    if (isFq(r) && c === 'F') return <td key={di}><div className={`cell franco ${tc}`}><b>FRANCO</b></div></td>;
    const it = dd.items.find((x) => x.key === r.id);
    const need = dd.needs.find((n) => n.key === r.id);
    const open = (key) => () => setSheet({ kind: 'menu', cron: cron.id, date: d, key });
    if (!isFq(r) && need?.by) return <td key={di}><button className={`cell franco ${tc}`} onClick={open(need.by.key)}><b>FRANCO</b><span>cubre {short(need.by.l)}</span></button></td>;
    if (!it) return <td key={di}><div className={`cell empty ${fixed ? 'none' : ''}`}>{fixed ? '—' : ''}</div></td>;
    if (fixed && !isFq(r) && it.state === 'ok' && !it.swap && it.worker === rowOwner(r)) {
      // Lo trabaja la misma persona: horario completo y horas del día.
      return <td key={di}><button className={`cell own ${it.from || (c && c.to) ? 'green' : ''} ${tc}`} onClick={open(it.key)} title={name(it.worker)}><b>{tLabel(it.t).replace(/ h$/, '')}</b><span>{hLabel(shiftMinutes(it.t))}{it.extras.length ? ` · +${it.extras[0].h} h` : ''}</span></button></td>;
    }
    if (fixed && !isFq(r) && it.state === 'aus') {
      return <td key={di}><button className={`cell aus ${tc}`} onClick={open(it.key)} title={`${name(it.l)} · ${it.absent}`}><b>{it.absent}</b><span>{tLabel(it.t).replace(/ h$/, '')}</span></button></td>;
    }
    if (fixed && !isFq(r) && it.state === 'hueco' && it.kind !== 'need' && it.absent) {
      // Horario fijo: el motivo primero (vacaciones, enfermedad…) y que queda sin cubrir.
      return <td key={di}><button className={`cell hueco ${tc}`} onClick={open(it.key)} title={`${name(it.l)} · ${it.absent}`}><b>{it.absent}</b><span>sin cubrir · {tLabel(it.t).replace(/ h$/, '')}</span></button></td>;
    }
    const sub = it.state === 'hueco' || it.state === 'aus' ? `${short(it.l)} · ${it.absent}` : it.state === 'cub' ? `por ${short(it.l)}` : isFq(r) ? (it.covering ? `a ${short(it.covering.forL)} · ${tLabel(it.t)}` : tLabel(it.t)) : it.swap ? '⇄ cambio' : it.extras.length ? `+${it.extras[0].h} h` : it.t !== r.t ? tLabel(it.t) : '';
    return <td key={di}><button className={`cell ${it.state === 'ok' ? '' : it.state} ${it.from || (c && c.to) ? 'green' : ''} ${tc}`} onClick={open(it.key)} title={name(it.worker || it.l)}><b>{it.state === 'hueco' ? 'SIN CUBRIR' : short(it.worker)}</b><span>{sub}</span></button></td>;
  };
  const incoming = dds.map((dd) => dd.items.filter((x) => x.key.includes('/')));
  const refs = dds.map((dd) => dd.items.filter((x) => x.kind === 'refuerzo'));
  return (
    <div className="panel table-wrap">
      <table className="cr-grid">
        <thead><tr><th className={`rowh ${fixed ? 'person' : ''}`}>{fixed ? 'Persona' : `Turno · Semana ${wk}`}</th>{days.map((d) => <th key={d} className={d === today ? 'today' : ''}><button className="cr-thday" onClick={() => openDay(d)} title="Ver este día">{DN[dow(d)]} {dm(d)}</button></th>)}{!fixed && <th className="hs">Hs</th>}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={isFq(r) ? 'fqrow' : ''}>
              {fixed && !isFq(r)
                ? <th className="rowh person"><b>{name(rowOwner(r))}</b>{[state.employees[rowOwner(r)]?.position, `${String(rowHours(r)).replace('.', ',')} h por semana`].filter(Boolean).join(' · ')}</th>
                : <th className="rowh"><b>{isFq(r) ? r.label || 'Franquero' : tLabel(r.t)}</b>{isFq(r) ? '' : name(rowOwner(r))}</th>}
              {days.map((_, di) => cell(r, di))}
              {!fixed && <td className="hs">{rowHours(r)}</td>}
            </tr>
          ))}
          {incoming.some((x) => x.length) && (
            <tr className="fqrow"><th className="rowh"><b>Vienen de otro establecimiento</b></th>
              {incoming.map((xs, di) => <td key={di}>{xs.map((x) => <button key={x.key} className="cell green" onClick={() => setSheet({ kind: 'menu', cron: cron.id, date: days[di], key: x.key })}><b>{short(x.worker)}</b><span>{tLabel(x.t)}</span></button>)}</td>)}{!fixed && <td />}
            </tr>
          )}
          {refs.some((x) => x.length) && (
            <tr className="fqrow"><th className="rowh"><b>Refuerzos</b>Personas de más</th>
              {refs.map((xs, di) => <td key={di}>{xs.map((x) => <button key={x.key} className="cell green" onClick={() => setSheet({ kind: 'menu', cron: cron.id, date: days[di], key: x.key })} title={adText(x.ref.ad)}><b>{short(x.worker)}</b><span>{tLabel(x.t)}</span></button>)}</td>)}{!fixed && <td />}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- Horas del día (línea de tiempo) ---------------- */

// Paleta para distinguir a cada persona; el color sale del legajo, así es el mismo todos los días.
const BAR_COLORS = ['#2563eb', '#0d9488', '#7c3aed', '#ea580c', '#db2777', '#0891b2', '#65a30d', '#9333ea', '#b45309', '#4f46e5'];
const barColor = (l) => BAR_COLORS[[...String(l)].reduce((a, ch) => a + ch.charCodeAt(0) * 7, 0) % BAR_COLORS.length];

/** Una barra por persona sobre una regla de horas, y abajo cuántas personas hay en cada hora. Solo horario fijo. */
function HoursView({ state, cron, day, today, name, setSheet }) {
  const dd = cronDay(state, cron, day);
  const segs = (t) => parseShift(t).map((b) => {
    const a = +b.start.slice(0, 2) + +b.start.slice(3) / 60;
    let e = +b.end.slice(0, 2) + +b.end.slice(3) / 60;
    if (e <= a) e += 24;
    return [a, e];
  });
  const items = dd.items.filter((x) => x.t).map((x) => ({ x, s: segs(x.t) })).filter((o) => o.s.length)
    .sort((a, b) => a.s[0][0] - b.s[0][0] || name(a.x.worker || a.x.l).localeCompare(name(b.x.worker || b.x.l), 'es'));
  const all = items.flatMap((o) => o.s);
  const H0 = Math.min(7, ...all.map(([a]) => Math.floor(a)));
  const H1 = Math.min(24, Math.max(21, ...all.map(([, e]) => Math.ceil(e))));
  const pct = (h) => `${((Math.min(Math.max(h, H0), H1) - H0) / (H1 - H0)) * 100}%`;
  const wid = (a, e) => `${((Math.min(e, H1) - Math.max(a, H0)) / (H1 - H0)) * 100}%`;
  const hrs = Array.from({ length: H1 - H0 + 1 }, (_, i) => H0 + i);
  const present = hrs.slice(0, -1).map((h) => items.filter((o) => o.x.worker && o.s.some(([a, e]) => a <= h + 0.5 && e > h + 0.5)).length);
  const short = (l) => { const w = name(l).split(' '); return w.length > 1 ? `${w[0]} ${w[1]}` : name(l); };
  return (
    <>
      <div className="cr-dayhead"><b>{DNL[dow(day)]} {dm(day)}{day === today ? ' · hoy' : ''}</b><span className="pill neutral">{cron.name}</span></div>
      {!items.length ? <div className="panel empty">No hay turnos cargados para este día.</div> : (
        <div className="panel table-wrap">
          <div className="cr-hours" style={{ '--n': H1 - H0 }}>
            <div className="hrow axis"><span /><div className="track">{hrs.map((h) => <em key={h} style={{ left: pct(h) }}>{h % 24}</em>)}</div></div>
            <div className="grid">{hrs.map((h) => <u key={h} style={{ left: pct(h) }} />)}</div>
            {items.map(({ x, s }) => {
              const who = x.worker || x.l;
              const hole = x.state === 'hueco' || x.state === 'aus';
              return (
                <div key={x.key} className="hrow">
                  <span className={hole ? 'bad' : ''} title={name(who)}>{x.state === 'aus' ? 'Ausente' : hole ? `Sin cubrir` : short(who)}{(hole || x.state === 'cub') && <small>{hole ? short(x.l) : `por ${short(x.l)}`}</small>}</span>
                  <div className="track">
                    {s.map(([a, e], i) => (
                      <button key={i} className={`bar ${hole ? 'hole' : ''}`} style={{ left: pct(a), width: wid(a, e), ...(hole ? {} : { background: barColor(who) }) }} onClick={() => setSheet({ kind: 'menu', cron: cron.id, date: day, key: x.key })} title={`${name(who)} · ${tLabel(x.t)}`}>
                        {tLabel(x.t).replace(/ h$/, '').split(' y ')[i] || ''}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
            <div className="hrow count"><span>Presentes</span><div className="track">{present.map((n, i) => <s key={i} className={n ? '' : 'zero'} style={{ left: pct(H0 + i), width: wid(H0 + i, H0 + i + 1) }}>{n}</s>)}</div></div>
          </div>
        </div>
      )}
    </>
  );
}

/* ---------------- Constancias ---------------- */

function Constancias({ state, days, name, cronName, toast }) {
  const list = (state.cronoNov || []).filter((n) => { const d = novDate(n); return d >= days[0] && d <= days[6]; });
  const byDate = new Map();
  [...list].sort((a, b) => novDate(b).localeCompare(novDate(a)) || (b.createdAt || 0) - (a.createdAt || 0)).forEach((n) => { const d = novDate(n); if (!byDate.has(d)) byDate.set(d, []); byDate.get(d).push(n); });
  const ic = { cobertura: '🔁', cambio: '⇄', ausencia: '🚫', extra: '⏱', nota: '📝' };
  const copy = async (d) => {
    const txt = [`Novedades ${dm(d)}`, ...byDate.get(d).map((n) => `• ${novLine(n, name, cronName)}`)].join('\n');
    try { await navigator.clipboard.writeText(txt); } catch { /* sin permiso */ }
    toast('Copiado para WhatsApp');
  };
  return (
    <aside className="cr-log">
      <h3>Constancias de la semana</h3>
      {!byDate.size && <p className="muted small">Todavía no hay novedades esta semana. Lo que cargues queda acá con fecha y hora.</p>}
      {[...byDate].map(([d, ns]) => (
        <section key={d} className="panel">
          <header><b>{DNL[dow(d)]} {dm(d)}</b><button className="btn sm soft" onClick={() => copy(d)}>Copiar</button></header>
          {ns.map((n) => (
            <div key={n.id} className="cr-logi"><span>{ic[n.type]}</span><div>{novLine(n, name, cronName)}{n.nota && n.type !== 'nota' && <small>Nota: {n.nota}</small>}<small>{new Date(n.createdAt || 0).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}{n.updatedBy ? ` · ${n.updatedBy}` : ''}</small></div></div>
          ))}
        </section>
      ))}
    </aside>
  );
}

/* ---------------- Editor (solo en la compu) ---------------- */

function Editor(props) {
  const { state, cron, cronos, cats, name, cronName, setSheet, start, toast } = props;
  const weekly = isWeekly(state, cron);
  const [wk0, setWk] = useState(1);
  const wk = weekly ? 1 : wk0;
  const rows = cron.weeks?.[wk] || [];
  const save = (fn) => { const c = clone(cron); fn(c); saveCrono(c); };
  // Un día de referencia de esa semana del ciclo, para saber quién cubre cada franco.
  const dateFor = (d) => { let m = mondayOf(props.today); if (!weekly && weekNo(m, start) !== wk) m = addDays(m, 7); return addDays(m, d); };
  const covs = [0, 1, 2, 3, 4, 5, 6].map((d) => baseCoverage(state, cron, dateFor(d)));
  // Qué semana tiene cada uno de los otros cronogramas en estas mismas fechas.
  const align = weekly ? [] : [1, 2].map((w) => [w, cronos.filter((k) => k.id !== cron.id && !isWeekly(state, k) && cronWeek(state, k, dateFor(0)) === w).map((k) => k.name)]).filter(([, ns]) => ns.length);
  // Días con doble carga, en las dos semanas del ciclo.
  const nClash = (weekly ? [1] : [1, 2]).reduce((s, w) => {
    let m = mondayOf(props.today); if (weekNo(m, start) !== w) m = addDays(m, 7);
    return s + (cron.weeks?.[w] || []).reduce((a, r) => a + [0, 1, 2, 3, 4, 5, 6].filter((d) => clashes(state, cron, r, d, addDays(m, d)).length).length, 0);
  }, 0);
  const short = (l) => { const w = name(l).split(' '); return w.length > 1 ? `${w[0]} ${w[1][0]}.` : name(l); };
  const dayBtn = (r, ri, d) => {
    const c = r.c[d], cov = covs[d];
    let cls = 'off', main = '–', sub = '';
    if (!isFq(r)) {
      if (c === 'F') {
        const need = cov.needs.find((n) => n.key === r.id);
        cls = need?.by ? 'efr' : 'efr nocover'; main = 'Franco'; sub = need?.by ? `cubre ${short(need.by.l)}` : 'sin cubrir';
      } else if (c && typeof c === 'object') { cls = c.to ? 'go' : 'on'; main = c.to ? 'Otro lugar' : 'Trabaja'; sub = c.to ? cronName(c.to) : c.t ? tLabel(c.t) : ''; }
    } else if (c === 'F') { cls = 'efr'; main = 'Franco'; }
    else if (c && typeof c === 'object') {
      let who = null;
      if (c.to) { const tc = cronos.find((k) => k.id === c.to); who = tc && baseCoverage(state, tc, dateFor(d)).covers.find((x) => x.l === c.l)?.covers?.forL; }
      else who = cov.covers.find((x) => x.key === r.id)?.covers?.forL;
      cls = c.to ? 'go' : 'on';
      main = who ? `a ${short(who)}` : c.t ? 'A disposición' : 'Sin asignar';
      sub = `${c.t ? tLabel(c.t) : ''}${c.to ? ` · ${cronName(c.to)}` : ''}`;
    }
    const cl = clashes(state, cron, r, d, dateFor(d));
    const clTxt = cl.map((p) => (p.at === p.cron.id ? p.cron.name : `${p.cron.name} → ${cronName(p.at)}`)).join(', ');
    return <button key={d} className={`ed big ${cls} ${cl.length ? 'clash' : ''}`} onClick={() => setSheet({ kind: 'ecell', wk, ri, d, date: dateFor(d) })} title={cl.length ? `Ese día también figura en ${clTxt}. Tocá para resolverlo.` : `${DNL[d]}: tocá para cambiar`}><b>{main}</b>{sub && <small>{sub}</small>}{cl.length > 0 && <small className="clash-t">⚠ también en {clTxt}</small>}</button>;
  };
  return (
    <div className="cr-editor">
      <div className="panel panel-pad stack">
        <div className="row">
          <b style={{ fontSize: 17 }}>{cron.name}</b>
          <span className="spacer" />
          <button className="btn sm" onClick={() => setSheet({ kind: 'crenombrar' })}>Renombrar</button>
          <button className="btn sm ghost danger" onClick={() => setSheet({ kind: 'celiminar' })}>Eliminar cronograma</button>
        </div>
        <div className="row">
          <label className="field" style={{ minWidth: 220 }}><span>Reloj del establecimiento</span>
            <select className="input" value={cron.est || ''} onChange={(e) => save((c) => { c.est = e.target.value; })}>
              <option value="">Cualquiera</option>
              {Object.values(state.establishments).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>
          <label className="field" style={{ minWidth: 180 }}><span>Categoría</span>
            <input className="input" list="crono-cats" value={cron.cat || ''} placeholder="Ej.: Enfermería, HDD" onChange={(e) => save((c) => { c.cat = e.target.value; })} onBlur={(e) => save((c) => { c.cat = e.target.value.trim(); })} />
            <datalist id="crono-cats">{cats.map((k) => <option key={k} value={k} />)}</datalist>
          </label>
          <div className="field" title="Desde este día Fichadas controla a estas personas con el cronograma. Antes, con el horario de su ficha. Vacío: siempre."><span>Vigente desde (Fichadas)</span>
            <input type="date" className="input" disabled={cronFrom(state, cron) === 'no'} value={cronFrom(state, cron) === 'no' ? '' : cronFrom(state, cron)} onChange={(e) => setSettings({ cronoVigencia: { ...(state.settings.cronoVigencia || {}), [cron.id]: e.target.value } })} />
            <label className="small row" style={{ gap: 6 }} title="Si está apagado, Fichadas controla a estas personas con el horario de su ficha"><input type="checkbox" checked={cronFrom(state, cron) !== 'no'} onChange={(e) => setSettings({ cronoVigencia: { ...(state.settings.cronoVigencia || {}), [cron.id]: e.target.checked ? props.today : 'no' } })} /> Usar en Fichadas</label>
          </div>
          {!weekly && <>
          <label className="field"><span>Semana 1 empezó el lunes</span>
            <input type="date" className="input" value={start} onChange={(e) => e.target.value && save((c) => { c.start = mondayOf(e.target.value); })} />
          </label>
          <span className="spacer" />
          <div className="seg">{[1, 2].map((w) => <button key={w} aria-pressed={wk === w} onClick={() => setWk(w)}>Semana {w}</button>)}</div>
          <span className="muted small" title="Semana del calendario que corresponde a la que estás editando">{dm(dateFor(0))} al {dm(dateFor(6))}</span>
          <button className="btn sm" onClick={() => { save((c) => { c.weeks[wk === 1 ? 2 : 1] = clone(c.weeks[wk] || []); }); toast(`Semana ${wk} copiada a la otra`); }}>Copiar a Semana {wk === 1 ? 2 : 1}</button>
          </>}
          <label className="small row" style={{ gap: 6 }} title="Sin Semana 1 y 2: la misma semana se repite siempre (profesionales, talleristas)"><input type="checkbox" checked={weekly} onChange={(e) => { const v = { ...(state.settings.cronoSemanal || {}) }; if (e.target.checked) { v[cron.id] = true; save((c) => { c.weeks[2] = clone(c.weeks[1] || []); }); } else delete v[cron.id]; setSettings({ cronoSemanal: v }); }} /> Horario fijo</label>
        </div>
        {align.length > 0 && (
          <div className="cr-align small">
            <b>Semana {wk} de {cron.name}</b> ({dm(dateFor(0))} al {dm(dateFor(6))}) coincide con:{' '}
            {align.map(([w, ns], i) => <span key={w}>{i ? ' · ' : ''}<b className={w === wk ? '' : 'alt'}>Semana {w}</b> de {ns.join(', ')}</span>)}
          </div>
        )}
        {nClash > 0 && <p className="warn-text small">⚠ {nClash === 1 ? 'Hay 1 día' : `Hay ${nClash} días`} con personas cargadas también en otro cronograma. Tocá el día marcado para dejarlo en un solo lugar.</p>}
        <p className="muted small">Cada fila es una persona con su horario. Tocá un día para cambiarlo: elegís franco o trabaja y, en los franqueros, <b>a quién cubre</b>. Nada cambia hasta que confirmás. En los francos se ve quién los cubre, o <span style={{ color: 'var(--bad)', fontWeight: 600 }}>sin cubrir</span>; en verde, cuando va a otro establecimiento.</p>
      </div>
      <div className="cr-erows">
        <div className="cr-edays head"><span />{DN.map((d) => <b key={d}>{d}</b>)}<span /></div>
        {ordered(rows).map(({ r, ri }) => {
          const l = rowOwner(r);
          return (
            <div key={r.id} className={`cr-erow ${isFq(r) ? 'fq' : ''}`}>
              <div className="cr-edays">
                <button className="cr-ename" onClick={() => setSheet({ kind: 'emenu', wk, ri })}>
                  {l ? <Avatar emp={{ legajo: l, name: name(l) }} size={28} title="" /> : <span className="avatar cr-empty" style={{ '--av': '28px' }}>?</span>}
                  <span><b>{l ? name(l) : 'Sin asignar'}</b><small>{isFq(r) ? r.label || 'Franquero' : tLabel(r.t)}{l ? ` · Leg. ${l}` : ''}</small></span>
                </button>
                {[0, 1, 2, 3, 4, 5, 6].map((d) => dayBtn(r, ri, d))}
                <span className={`ehs ${rowHours(r) > 48 ? 'over' : ''}`}>{rowHours(r)} h</span>
              </div>
            </div>
          );
        })}
        <button className="btn" onClick={() => setSheet({ kind: 'eadd' })}>+ Agregar persona / turno</button>
      </div>
    </div>
  );
}

/* ---------------- Ventanas ---------------- */

// t: horario que se va a cubrir; quien ya trabaja en un horario que se pisa no se puede elegir. skip: el turno que se edita.
function PersonPicker({ state, date, exclude = [], value, onPick, hours, onlyActive = true, t = '', skip, grupos = null }) {
  const [q, setQ] = useState('');
  const wm = useMemo(() => workMap(state, date, skip), [state, date, skip?.cron, skip?.key]);
  const busy = useMemo(() => new Set([...wm].filter(([, ws]) => ws.some((w) => w.off === 0 && parseShift(w.t).length)).map(([l]) => l)), [wm]);
  // Solo gente del mismo grupo de puesto (un enfermero no reemplaza a un psicólogo, ni al revés).
  const okG = (l) => mismoGrupo(state, l, grupos);
  const fr = francosAll(state, date).filter((o) => okG(o.l) && !exclude.includes(o.l) && !busy.has(o.l) && !noDisponible(state, o.l, date));
  const frSet = new Set(fr.map((o) => o.l));
  const fqs = franqueros(state).filter((l) => okG(l) && !frSet.has(l) && !busy.has(l) && !exclude.includes(l) && !noDisponible(state, l, date));
  const active = Object.values(state.employees).filter((e) => !onlyActive || !e.exitDate || e.exitDate > date).map((e) => e.legajo);
  const rest = active.filter((l) => okG(l) && !frSet.has(l) && !fqs.includes(l) && !exclude.includes(l)).sort((a, b) => (state.employees[a]?.name || '').localeCompare(state.employees[b]?.name || '', 'es'));
  const nm = (l) => state.employees[l]?.name || `Leg. ${l}`;
  const match = (l) => !q || fold(`${nm(l)} ${l}`).includes(fold(q));
  const cname = (id) => state.cronos.find((c) => c.id === id)?.name;
  const busyTag = (l) => {
    const ws = (wm.get(l) || []).filter((w) => w.off === 0 && parseShift(w.t).length);
    return ws.length ? `Trabaja ${ws.map((w) => `${tLabel(w.t)} en ${w.cron.name}`).join(' y ')}${t ? ' · haría doble turno' : ''}` : '';
  };
  const row = (l, tag) => {
    if (!match(l)) return null;
    const nd = noDisponible(state, l, date);
    const ov = t ? clashIn(wm.get(l), t) : null;
    const cl = nd || ov;
    return (
      <button key={l + tag} className={`cr-person ${cl ? 'off' : ''}`} aria-pressed={value === l} disabled={!!cl && value !== l} onClick={() => !cl && onPick(l)} title={cl ? 'No está disponible' : undefined}>
        <Avatar emp={{ legajo: l, name: nm(l) }} size={28} title="" />
        <span>{nm(l)}<small>Leg. {l} · {nd ? `${nd}: no está disponible` : ov ? `Ya trabaja ${tLabel(ov.t)} en ${ov.cron.name}${ov.off ? ' (desde el día anterior)' : ''}: no puede cubrir` : tag}{hours ? ` · ${hours.get(l) || 0} h esta semana` : ''}</small></span>
      </button>
    );
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <input className="input" placeholder="Buscar en Personal" value={q} onChange={(e) => setQ(e.target.value)} />
      {grupos && (typeof grupos === 'string' || grupos.size > 0) && <p className="muted small">Solo personal de {grLabel(grupos)}.</p>}
      <div className="cr-people">
        {fr.length > 0 && <div className="cr-ptitle">De franco ese día (todos los establecimientos)</div>}
        {fr.map((o) => row(o.l, `De franco en ${cname(o.cron)}`))}
        {fqs.length > 0 && <div className="cr-ptitle">Franqueros libres</div>}
        {fqs.map((l) => row(l, 'Franquero'))}
        <div className="cr-ptitle">Resto del personal</div>
        {rest.map((l) => row(l, busyTag(l) || state.employees[l]?.sector || 'Libre'))}
      </div>
    </div>
  );
}

const grName = (g) => (g === 'asistencial' ? 'enfermería, cuidadores, mucamos, cocina y limpieza' : g);
const grLabel = (gs) => (typeof gs === 'string' ? grName(gs) : [...gs].map(grName).join(', '));

/** Días de franco, uno por uno (Lun a Dom). value: [0..6] con lunes = 0. */
function DayPick({ value, onChange }) {
  const toggle = (d) => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort());
  return (
    <div className="cr-daypick" role="group" aria-label="Días de franco">
      {DN.map((n, d) => <button key={d} type="button" className="chip" aria-pressed={value.includes(d)} onClick={() => toggle(d)}>{n}</button>)}
      <small className="muted">{value.length ? `${value.length} ${value.length === 1 ? 'franco' : 'francos'} · trabaja ${7 - value.length} días` : 'Sin francos'}</small>
    </div>
  );
}

/** «08:30» → «8:30»; «08:00» → «8». */
const hmShort = (v) => { const [h, m] = v.split(':'); return `${Number(h)}${m && m !== '00' ? ':' + m : ''}`; };
/** Horarios de la lista o uno a elección (uno o más tramos, ej. 8:30 a 12:30 y 16 a 20). */
function ShiftPick({ value, onChange, list = SHIFTS, presets = true }) {
  const custom = !!value && !list.includes(value);
  const [open, setOpen] = useState(custom || !presets);
  const [segs, setSegs] = useState(() => { const t = custom ? parseShift(value) : []; return t.length ? t.map((b) => [b.start, b.end]) : [['08:00', '16:00']]; });
  const emit = (ss) => { setSegs(ss); const ok = ss.filter(([a, b]) => a && b); if (ok.length) onChange(ok.map(([a, b]) => `${hmShort(a)} a ${hmShort(b)}`).join(' y ')); };
  const setSeg = (i, j, v) => emit(segs.map((x, k) => (k === i ? (j ? [x[0], v] : [v, x[1]]) : x)));
  return (
    <div className="stack" style={{ gap: 8 }}>
      {presets && <div className="cr-opts">
        {list.map((o) => <button key={o} type="button" className="chip" style={{ width: 'auto', padding: '0 12px' }} aria-pressed={value === o && !open} onClick={() => { setOpen(false); onChange(o); }}>{o}</button>)}
        <button type="button" className="chip" style={{ width: 'auto', padding: '0 12px' }} aria-pressed={open} onClick={() => { setOpen(true); emit(segs); }}>Otro horario…</button>
      </div>}
      {open && (
        <div className="cr-range">
          {segs.map(([a, b], i) => (
            <div key={i} className="row" style={{ gap: 6 }}>
              <span className="muted small">{i ? 'y de' : 'De'}</span>
              <input type="time" className="input" value={a} onChange={(e) => setSeg(i, 0, e.target.value)} aria-label="Desde" />
              <span className="muted small">a</span>
              <input type="time" className="input" value={b} onChange={(e) => setSeg(i, 1, e.target.value)} aria-label="Hasta" />
              {i > 0 && <button type="button" className="btn sm ghost" onClick={() => emit(segs.filter((_, k) => k !== i))} aria-label="Quitar tramo">✕</button>}
            </div>
          ))}
          <div className="row">
            {segs.length < 3 && <button type="button" className="btn sm ghost" onClick={() => setSegs([...segs, ['', '']])}>+ Otro tramo el mismo día</button>}
            <span className="muted small">Queda: <b>{value && !list.includes(value) ? tLabel(value) : '—'}</b></span>
          </div>
        </div>
      )}
    </div>
  );
}

function Opts({ list, value, onChange }) {
  return <div className="cr-opts">{list.map((o) => <button key={o} type="button" className="chip" style={{ width: 'auto', padding: '0 12px' }} aria-pressed={value === o} onClick={() => onChange(o)}>{o}</button>)}</div>;
}

function Sheet(props) {
  const { state, sheet, setSheet, name, cronName, toast, hours, cronos, cron, cats, catF, setCi } = props;
  const [f, setF] = useState({ h: 8, comp: 'paga' });
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const close = () => setSheet(null);
  const c = sheet.cron ? cronos.find((x) => x.id === sheet.cron) : cron;
  const x = sheet.key ? cronDay(state, c, sheet.date).items.find((i) => i.key === sheet.key) : null;
  const go = (kind, extra = {}) => { setF({ h: 8, comp: 'paga' }); setSheet({ ...sheet, kind, ...extra }); };
  // Adicionales: se marcan varios. Noche, feriado y franco trabajado se sugieren solos (se pueden destildar); al 50 y al 100, nunca.
  const adSel = (sug) => ADICIONALES.map(([k]) => k).filter((k) => (f.ad?.[k] ?? sug.includes(k)));
  const adicBox = (sug, comp = true) => (
    <>
      <div className="cr-lbl">Adicionales <span className="muted">· se pueden marcar varios</span></div>
      <div className="cr-adic">
        {ADICIONALES.map(([k, lab]) => {
          const on = f.ad?.[k] ?? sug.includes(k);
          return <label key={k} className={`cr-adck ${on ? 'on' : ''}`}><input type="checkbox" checked={on} onChange={(e) => set({ ad: { ...(f.ad || {}), [k]: e.target.checked } })} /><span>{lab}</span>{sug.includes(k) && <em>sugerido</em>}</label>;
        })}
      </div>
      {comp && <><div className="cr-lbl">Compensación</div>
      <div className="seg cr-comp" role="group" aria-label="Compensación">{COMP.map(([k, lab]) => <button key={k} type="button" aria-pressed={f.comp === k} onClick={() => set({ comp: k })}>{lab}</button>)}</div></>}
    </>
  );
  const base = x && { cron: c.id, date: sheet.date, key: x.key, t: x.t, nota: f.nota || '' };
  const Preview = ({ n }) => <div className="cr-preview"><small>Va a quedar así en las constancias</small>{novLine(n, name, cronName)}</div>;
  const nota = <label className="field"><span>Nota (opcional)</span><input className="input" value={f.nota || ''} onChange={(e) => set({ nota: e.target.value })} placeholder="Ej.: avisó a las 5 de la mañana" /></label>;
  const hrs = <div className="row"><span className="muted small">Horas</span><button className="btn sm" onClick={() => set({ h: Math.max(1, f.h - 1) })}>−</button><b>{f.h} h</b><button className="btn sm" onClick={() => set({ h: Math.min(24, f.h + 1) })}>+</button></div>;
  const head = x && (
    <div className="cr-shead">
      {x.state === 'hueco' ? <span className="avatar cr-empty" style={{ '--av': '36px' }}>?</span> : <Avatar emp={{ legajo: x.worker || x.l, name: name(x.worker || x.l) }} size={36} title="" />}
      <span><b>{tLabel(x.t)} · {c.name}</b><small>{DN[dow(sheet.date)]} {dm(sheet.date)} · {x.state === 'aus' ? `${name(x.l)} · ${x.absent.toLowerCase()} (no se reemplaza)` : x.state === 'hueco' ? `sin cubrir (${name(x.l)}, ${x.absent.toLowerCase()})` : `${name(x.worker)} · Leg. ${x.worker}`}</small></span>
    </div>
  );
  let title = '', body = null, foot = null;
  const editRows = (fn) => { const cc = clone(c); fn(cc); saveCrono(cc); };

  if (sheet.kind === 'menu' && x && x.kind === 'refuerzo') {
    title = 'Refuerzo';
    const n = x.ref;
    body = (
      <div className="stack" style={{ gap: 8 }}>{head}
        <div className="cr-preview"><small>Persona de más en este turno</small>{novLine(n, name, cronName)}</div>
        <button className="cr-act" onClick={() => { props.setPerson(x.worker); close(); }}><span className="cr-ic">👤</span><span><b>Ver ficha</b><small>{name(x.worker)}</small></span></button>
        <button className="cr-act" onClick={() => { removeCronoNov((y) => y.id === n.id); toast('Refuerzo quitado'); close(); }}><span className="cr-ic">✕</span><span><b>Quitar refuerzo</b><small>Deja de figurar en el turno y en Fichadas</small></span></button>
      </div>
    );
  } else if (sheet.kind === 'menu' && x) {
    title = 'Turno';
    const modified = x.cover || x.swap || x.extras.length || x.notes.length || (state.cronoNov || []).some((n) => n.type === 'ausencia' && n.cron === c.id && n.date === sheet.date && n.key === x.key);
    const A = (k, ic, t, sub, cls = '') => <button className={`cr-act ${cls}`} onClick={() => go(k)}><span className="cr-ic">{ic}</span><span><b>{t}</b><small>{sub}</small></span></button>;
    body = (
      <div className="stack" style={{ gap: 8 }}>{head}
        {sinReemplazo(state, x.l) && x.state !== 'cub' ? null : x.state === 'hueco' ? A('cubrir', '🔁', 'Elegir quién cubre', 'Primero los de franco y los franqueros libres', 'primary') : A('cubrir', '🔁', x.state === 'cub' ? 'Cambiar quién cubre' : 'Reemplazar / cubrir', 'Si no viene, elegís quién lo hace y cómo se cuenta')}
        {x.kind !== 'need' && A('cambio', '⇄', 'Cambiar turno', 'Intercambia con otra persona, el mismo día u otro')}
        {x.kind !== 'need' && !x.absent && A('ausencia', '🚫', 'Marcar ausencia', 'Enfermedad, falta con o sin aviso, trámite…')}
        {A('extra', '⏱', 'Horas extra / doble turno', 'Se quedó más o hizo otro turno')}
        <button className="cr-act" onClick={() => { setF({ h: 8, comp: 'paga', t: x.t }); setSheet({ kind: 'sumar', cron: c.id, date: sheet.date }); }}><span className="cr-ic">➕</span><span><b>Sumar otra persona a este turno</b><small>Refuerzo: alguien de más, sin reemplazar a nadie</small></span></button>
        {A('nota', '📝', 'Agregar nota', 'Queda en las constancias')}
        {x.worker && <button className="cr-act" onClick={() => { props.setPerson(x.worker); close(); }}><span className="cr-ic">👤</span><span><b>Ver ficha</b><small>{name(x.worker)}</small></span></button>}
        {modified && <button className="cr-act" onClick={() => { removeCronoNov((n) => (n.type === 'cambio' ? [n.a, n.b].some((s) => s.cron === c.id && s.date === sheet.date && s.key === x.key) : n.cron === c.id && n.date === sheet.date && n.key === x.key)); toast('Volvió al cronograma original'); close(); }}><span className="cr-ic">↩</span><span><b>Volver al cronograma original</b><small>Borra los cambios de este turno</small></span></button>}
      </div>
    );
  } else if (sheet.kind === 'cubrir' && x) {
    title = 'Cubrir turno';
    const covH = Math.round((shiftMinutes(x.t) || 480) / 6) / 10;
    const clash = f.who ? clashIn(workMap(state, sheet.date, { cron: c.id, key: x.key }).get(f.who), x.t) : null;
    const ndW = f.who ? noDisponible(state, f.who, sheet.date) : '';
    const motivo = x.absent && x.absent !== 'Franco' && x.absent !== 'De baja' && x.kind !== 'need' ? x.absent : x.kind === 'need' ? x.absent : f.motivo;
    body = (
      <div className="stack">{head}
        {x.absent ? <span className="pill bad" style={{ alignSelf: 'flex-start' }}>{x.kind === 'need' ? (x.why === 'franco' ? `Franco de ${name(x.l)}` : x.absent) : `Ausente: ${x.absent}`}</span> : <><div className="cr-lbl">¿Por qué no viene?</div><Opts list={MOTIVOS} value={f.motivo} onChange={(v) => set({ motivo: v })} /></>}
        <div className="cr-lbl">¿Quién cubre?</div>
        <PersonPicker state={state} date={sheet.date} exclude={[x.l]} value={f.who} onPick={(l) => set({ who: l })} hours={hours} t={x.t} skip={{ cron: c.id, key: x.key }} grupos={grupoDe(state, x.l) || cronGrupos(state, c)} />
        {ndW && <div className="notice warn">⚠ {name(f.who)} ese día: {ndW}. No puede cubrir; elegí a otra persona.</div>}
        {clash && <div className="notice warn">⚠ {name(f.who)} ya trabaja {tLabel(clash.t)} en {clash.cron.name} ese día: no puede cubrir este turno. Elegí a otra persona.</div>}
        {adicBox(adSugeridos(state, sheet.date, x.t, f.who), false)}
        <div className="muted small">Cubre el turno completo: {covH} h.</div>{nota}
        {f.who && <Preview n={{ ...base, type: 'cobertura', who: f.who, forL: x.l, motivo: motivo || 'otro', ad: adSel(adSugeridos(state, sheet.date, x.t, f.who)), h: covH }} />}
      </div>
    );
    foot = <button className="btn primary" disabled={!f.who || !!clash || !!ndW || (!x.absent && !f.motivo)} onClick={() => {
      removeCronoNov((n) => n.type === 'cobertura' && n.cron === c.id && n.date === sheet.date && n.key === x.key);
      if (!x.absent) addCronoNov({ ...base, type: 'ausencia', who: x.l, motivo: f.motivo });
      addCronoNov({ ...base, type: 'cobertura', who: f.who, forL: x.l, motivo: motivo || f.motivo, ad: adSel(adSugeridos(state, sheet.date, x.t, f.who)), h: covH });
      toast(`Cubre ${name(f.who)}`); close();
    }}>Guardar cobertura</button>;
  } else if (sheet.kind === 'cambio' && x) {
    title = 'Cambiar turno';
    const targets = [];
    for (const d of props.days) for (const y of cronDay(state, c, d).items) if (y.kind !== 'need' && y.worker && y.worker !== x.worker && !(d === sheet.date && y.key === x.key) && mismoGrupo(state, y.worker, grupoDe(state, x.worker))) targets.push({ d, y });
    // Un cambio no puede dejar a nadie en dos turnos a la vez, ni a alguien de licencia o ausente.
    const wms = {};
    const wmOn = (d) => (wms[d] ||= workMap(state, d));
    // Turnos de una persona un día, sin el que entrega en el cambio.
    const others = (l, d, giveKey) => (wmOn(d).get(l) || []).filter((w) => !(w.off === 0 && w.cron.id === c.id && w.key === giveKey));
    const why = (o) => {
      const a = noDisponible(state, x.worker, o.d) || (clashIn(others(x.worker, o.d, o.d === sheet.date ? x.key : null), o.y.t) ? `${name(x.worker)} ya trabaja a esa hora el ${dm(o.d)}` : '');
      const b = noDisponible(state, o.y.worker, sheet.date) || (clashIn(others(o.y.worker, sheet.date, o.d === sheet.date ? o.y.key : null), x.t) ? `${name(o.y.worker)} ya trabaja a esa hora el ${dm(sheet.date)}` : '');
      return a || b;
    };
    const sel = targets[f.target] && !why(targets[f.target]) ? targets[f.target] : null;
    body = (
      <div className="stack">{head}
        <div className="cr-lbl">¿Con quién cambia {name(x.worker)}?</div>
        <div className="cr-people">{targets.map((o, i) => { const w = why(o); return <button key={i} className={`cr-person ${w ? 'off' : ''}`} disabled={!!w} aria-pressed={f.target === i} onClick={() => set({ target: i })}><Avatar emp={{ legajo: o.y.worker, name: name(o.y.worker) }} size={28} title="" /><span>{name(o.y.worker)}<small>{DN[dow(o.d)]} {dm(o.d)} · {tLabel(o.y.t)}{w ? ` · no se puede: ${w}` : ''}</small></span></button>; })}</div>
        {nota}
        {sel && <Preview n={{ type: 'cambio', a: { cron: c.id, date: sheet.date, key: x.key, l: x.worker, t: x.t }, b: { cron: c.id, date: sel.d, key: sel.y.key, l: sel.y.worker, t: sel.y.t } }} />}
      </div>
    );
    foot = <button className="btn primary" disabled={!sel} onClick={() => { addCronoNov({ type: 'cambio', cron: c.id, date: sheet.date, a: { cron: c.id, date: sheet.date, key: x.key, l: x.worker, t: x.t }, b: { cron: c.id, date: sel.d, key: sel.y.key, l: sel.y.worker, t: sel.y.t }, nota: f.nota || '' }); toast('Cambio de turno guardado'); close(); }}>Guardar cambio</button>;
  } else if (sheet.kind === 'ausencia' && x) {
    title = 'Marcar ausencia';
    body = <div className="stack">{head}<div className="cr-lbl">Motivo</div><Opts list={MOTIVOS} value={f.motivo} onChange={(v) => set({ motivo: v })} />{nota}{f.motivo && <Preview n={{ ...base, type: 'ausencia', who: x.worker, motivo: f.motivo }} />}</div>;
    foot = <>
      <button className="btn" disabled={!f.motivo} onClick={() => { addCronoNov({ ...base, type: 'ausencia', who: x.worker, motivo: f.motivo }); toast(sinReemplazo(state, x.worker) ? 'Ausencia marcada' : 'Ausencia marcada: quedó sin cubrir'); close(); }}>{sinReemplazo(state, x.worker) ? 'Marcar ausencia' : 'Solo marcar ausencia'}</button>
      {!sinReemplazo(state, x.worker) && <button className="btn primary" disabled={!f.motivo} onClick={() => { addCronoNov({ ...base, type: 'ausencia', who: x.worker, motivo: f.motivo }); go('cubrir'); }}>Marcar y elegir quién cubre</button>}
    </>;
  } else if (sheet.kind === 'extra' && x) {
    title = 'Horas extra / doble turno';
    const who = f.who || x.worker;
    const sug = adSugeridos(state, sheet.date, '', who);
    const et = extraShift(x.t, f.h);
    const eBad = who && who !== x.worker ? noDisponible(state, who, sheet.date) || (et && clashIn(workMap(state, sheet.date).get(who), et) ? `ya trabaja a esa hora` : '') : '';
    body = <div className="stack">{head}<div className="cr-lbl">¿Quién hizo las horas?</div><PersonPicker state={state} date={sheet.date} value={who} onPick={(l) => set({ who: l })} hours={hours} t={et} grupos={grupoDe(state, x.l) || cronGrupos(state, c)} />{hrs}{eBad && <div className="notice warn">⚠ {name(who)}: {eBad} ({et} h). Elegí a otra persona.</div>}{adicBox(sug)}{nota}{who && <Preview n={{ ...base, type: 'extra', who, h: f.h, comp: f.comp, ad: adSel(sug) }} />}</div>;
    foot = <button className="btn primary" disabled={!who || !!eBad} onClick={() => { addCronoNov({ ...base, type: 'extra', who, h: f.h, comp: f.comp, ad: adSel(sug) }); toast(`+${f.h} h guardadas`); close(); }}>Guardar horas extra</button>;
  } else if (sheet.kind === 'sumar') {
    title = 'Sumar persona a un turno';
    const rc = cronos.find((k) => k.id === (f.cron || sheet.cron)) || cron;
    const date = f.date || sheet.date;
    const t = f.t || '';
    const sug = adSugeridos(state, date, t, f.who);
    const h = Math.round((shiftMinutes(t) || 0) / 6) / 10;
    const sClash = f.who && t ? clashIn(workMap(state, date).get(f.who), t) : null;
    const sNd = f.who ? noDisponible(state, f.who, date) : '';
    const n = { cron: rc.id, date, key: '', t, type: 'refuerzo', who: f.who, motivo: (f.motivo || '').trim(), ad: adSel(sug), h, nota: f.nota || '' };
    body = (
      <div className="stack">
        <p className="muted small">Refuerzo: alguien de más en un turno (por ejemplo, hace falta un enfermero o cuidador más). No reemplaza a nadie.</p>
        <div className="cr-lbl">Lugar</div><Opts list={cronos.map((k) => k.name)} value={rc.name} onChange={(v) => set({ cron: cronos.find((k) => k.name === v).id })} />
        <div className="cr-lbl">Día</div><Opts list={props.days.map((d) => `${DN[dow(d)]} ${dm(d)}`)} value={`${DN[dow(date)]} ${dm(date)}`} onChange={(v) => set({ date: props.days.find((d) => `${DN[dow(d)]} ${dm(d)}` === v) })} />
        <div className="cr-lbl">Horario</div><ShiftPick value={t} onChange={(v) => set({ t: v })} />
        <div className="cr-lbl">¿Quién se suma?</div>
        <PersonPicker state={state} date={date} value={f.who} onPick={(l) => set({ who: l })} hours={hours} t={t} grupos={cronGrupos(state, rc)} />
        {sNd && <div className="notice warn">⚠ {name(f.who)} ese día: {sNd}. No puede sumarse.</div>}
        {sClash && <div className="notice warn">⚠ {name(f.who)} ya trabaja {tLabel(sClash.t)} en {sClash.cron.name} ese día: no puede sumarse en ese horario.</div>}
        <label className="field"><span>Motivo (opcional)</span><input className="input" value={f.motivo || ''} onChange={(e) => set({ motivo: e.target.value })} placeholder="Ej.: paciente con contención, salida grupal" /></label>
        {adicBox(sug, false)}
        {f.who && t && <Preview n={n} />}
      </div>
    );
    foot = <button className="btn primary" disabled={!f.who || !h || !!sClash || !!sNd} onClick={() => { addCronoNov(n); toast(`${name(f.who)} sumado a ${rc.name}`); close(); }}>Sumar persona</button>;
  } else if (sheet.kind === 'nota' && x) {
    title = 'Nota';
    body = <div className="stack">{head}<textarea className="input textarea" rows={3} value={f.nota || ''} onChange={(e) => set({ nota: e.target.value })} placeholder="Ej.: llegó 30 min tarde por el colectivo" /></div>;
    foot = <button className="btn primary" disabled={!f.nota} onClick={() => { addCronoNov({ ...base, type: 'nota' }); toast('Nota guardada'); close(); }}>Guardar nota</button>;
  } else if (sheet.kind === 'rapida') {
    title = 'Novedad rápida';
    const rc = cronos.find((k) => k.id === (f.cron || sheet.cron)) || cron;
    const date = f.date || sheet.date;
    const items = cronDay(state, rc, date).items;
    body = (
      <div className="stack">
        <div className="cr-lbl">Día</div><Opts list={props.days.map((d) => `${DN[dow(d)]} ${dm(d)}`)} value={`${DN[dow(date)]} ${dm(date)}`} onChange={(v) => set({ date: props.days.find((d) => `${DN[dow(d)]} ${dm(d)}` === v), key: null })} />
        <div className="cr-lbl">Establecimiento</div><Opts list={cronos.map((k) => k.name)} value={rc.name} onChange={(v) => set({ cron: cronos.find((k) => k.name === v).id, key: null })} />
        <div className="cr-lbl">Turno y persona</div>
        <div className="cr-people">{items.map((y) => <button key={y.key} className="cr-person" aria-pressed={f.key === y.key} onClick={() => set({ key: y.key })}>{y.state === 'hueco' ? <span className="avatar cr-empty" style={{ '--av': '28px' }}>?</span> : <Avatar emp={{ legajo: y.worker, name: name(y.worker) }} size={28} title="" />}<span>{y.state === 'hueco' ? 'Sin cubrir' : name(y.worker)}<small>{tLabel(y.t)}</small></span></button>)}</div>
      </div>
    );
    foot = <button className="btn primary" disabled={!f.key} onClick={() => setSheet({ kind: 'menu', cron: rc.id, date, key: f.key })}>Seguir</button>;
  } else if (sheet.kind === 'ecell') {
    const r = c.weeks[sheet.wk][sheet.ri], l = rowOwner(r), d = sheet.d, cur = r.c[d];
    const cov = baseCoverage(state, c, sheet.date);
    // Doble carga: la persona figura ese día también en otro cronograma.
    const here = { cron: c, wk: sheet.wk, row: r, d, t: cur && cur.t ? cur.t : isFq(r) ? null : r.t, cell: cur };
    const cl = clashes(state, c, r, d, sheet.date).filter((p) => p.cron.id !== c.id);
    const clashBox = cl.length > 0 && (
      <div className="cr-clash">
        {cl.map((p) => {
          const pn = name(p.cell.l), tt = p.t ? ` (${tLabel(p.t)})` : '';
          return (
            <div key={p.cron.id + p.row.id} className="stack" style={{ gap: 6 }}>
              <b>⚠ {pn} ese día también trabaja en {p.cron.name}{p.at !== p.cron.id ? ` → ${cronName(p.at)}` : ''}{tt}.</b>
              <span className="small">Si es la misma persona yendo de un lugar a otro, cargalo una sola vez: en su lugar habitual, marcado «va a» el otro. Así no figura dos veces.</span>
              <div className="row">
                {(p.at === p.cron.id || p.at === c.id) && (!cur.to || cur.to === c.id) && <button className="btn sm primary" onClick={() => { setCronos(goFrom(cronos, p, here)); toast(`${pn}: sale de ${p.cron.name} y viene a ${c.name}`); close(); }}>Viene desde {p.cron.name}</button>}
                {p.at === p.cron.id && <button className="btn sm" onClick={() => { setCronos(goFrom(cronos, here, p)); toast(`${pn}: sale de ${c.name} y va a ${p.cron.name}`); close(); }}>Va desde acá a {p.cron.name}</button>}
              </div>
            </div>
          );
        })}
      </div>
    );
    title = `${l ? name(l) : 'Sin asignar'} · ${DNL[d]}${isWeekly(state, c) ? '' : ` (Semana ${sheet.wk})`}`;
    const pick = (v) => set({ v });
    const opt = (v, label, sub, cls = '') => <button key={label} className={`cr-person ${cls}`} aria-pressed={JSON.stringify(f.v) === JSON.stringify(v)} onClick={() => pick(v)}><span>{label}{sub && <small>{sub}</small>}</span></button>;
    if (!isFq(r)) {
      const need = cov.needs.find((n) => n.key === r.id);
      // Franqueros que pueden cubrir este franco, los recomendados primero. Si no se elige a nadie, queda sin cubrir.
      const cands = l ? recommendFor(state, c, sheet.date, { forL: l, t: r.t }).slice(0, 10) : [];
      const wkOf = (k) => (k.id === c.id ? sheet.wk : cronWeek(state, k, sheet.date));
      const fqId = (x) => x.cron.id + '|' + x.row.id;
      if (!l) {
        body = <div className="stack"><p>Este turno ({tLabel(r.t)}) todavía no tiene una persona asignada. Primero elegí quién lo hace; después marcás sus francos.</p></div>;
        foot = <button className="btn primary" onClick={() => go('eperson')}>Asignar persona</button>;
      } else {
      body = (
        <div className="stack">
          {clashBox}
          <p className="muted small">{tLabel(r.t)} · {c.name}</p>
          {opt('work', 'Trabaja', tLabel(r.t))}
          {opt({ t: f.ct || (cur && cur.t) || '' , custom: true }, 'Trabaja en otro horario', f.ct || (cur && cur.t) ? tLabel(f.ct || cur.t) : 'Solo ese día, elegís el rango')}
          {f.v?.custom && <ShiftPick presets={false} value={f.ct || (cur && cur.t) || ''} onChange={(v) => set({ ct: v, v: { t: v, custom: true } })} />}
          {(f.v === 'work' || f.v?.custom) && (() => {
            const alt = f.alt !== undefined ? f.alt : (cur && cur.alt) || '';
            return (
              <div className="stack" style={{ gap: 6 }}>
                <label className="row small"><input type="checkbox" checked={!!alt} onChange={(e) => set({ alt: e.target.checked ? sheet.date : '' })} />Cada 15 días (semana por medio)</label>
                {alt && <label className="row small muted">Le toca la semana del <input type="date" className="input" style={{ width: 'auto' }} value={alt} onChange={(e) => e.target.value && set({ alt: e.target.value })} /></label>}
              </div>
            );
          })()}
          {opt('F', 'Franco', need?.by ? `Lo cubre ${name(need.by.l)}` : 'Queda sin cubrir si no elegís a nadie')}
          {opt(null, 'Sin turno ese día', 'No hay que cubrir nada')}
          {f.v === 'F' && <>
            <div className="cr-lbl">¿Quién lo cubre? <span className="muted">· si no elegís a nadie, queda sin cubrir</span></div>
            <div className="cr-people">
              {need?.by && <button className="cr-person" aria-pressed={!f.fq} onClick={() => set({ fq: undefined })}><Avatar emp={{ legajo: need.by.l, name: name(need.by.l) }} size={28} title="" /><span>{name(need.by.l)}<small>Lo cubre ahora · dejarlo así</small></span></button>}
              {cands.map((x, i) => <button key={fqId(x)} className={`cr-person ${i === 0 && x.score >= 7 ? 'rec' : ''}`} aria-pressed={f.fq === fqId(x)} onClick={() => set({ fq: fqId(x) })}><Avatar emp={{ legajo: x.l, name: name(x.l) }} size={28} title="" /><span><span className="rec-name">{name(x.l)}{i === 0 && x.score >= 7 && <em className="rec-tag">Recomendado</em>}</span><small>Franquero de {x.cron.name}{!isWeekly(state, x.cron) && !isWeekly(state, c) && wkOf(x.cron) !== sheet.wk ? ` (su Semana ${wkOf(x.cron)})` : ''} · {x.for ? `ahora cubre a ${name(x.for)}` : x.why}</small></span></button>)}
              <button className="cr-person" aria-pressed={f.fq === 'none' || (!need?.by && !f.fq)} onClick={() => set({ fq: 'none' })}><span className="avatar cr-empty" style={{ '--av': '28px' }}>?</span><span>Nadie<small>Queda sin cubrir</small></span></button>
            </div>
          </>}
        </div>
      );
      foot = <button className="btn primary" disabled={f.v === undefined} onClick={() => {
        const all = clone(cronos);
        const cc = all.find((k) => k.id === c.id), rr = cc.weeks[sheet.wk][sheet.ri];
        rr.c[d] = f.v === 'work' ? { l } : f.v === 'F' ? 'F' : f.v && f.v.custom ? (f.v.t && f.v.t !== r.t ? { l, t: f.v.t } : { l }) : null;
        const alt = f.alt !== undefined ? f.alt : (cur && cur.alt) || '';
        if (rr.c[d] && typeof rr.c[d] === 'object' && alt) rr.c[d].alt = alt;
        if (f.v === 'F' && f.fq) {
          // Quien lo cubría deja de tener asignado este franco (sigue trabajando, a disposición).
          if (need?.by) {
            const [kid, yid] = need.by.key.includes('/') ? need.by.key.split('/') : [c.id, need.by.key];
            const k = all.find((x) => x.id === kid), y = k && k.weeks[wkOf(k)]?.find((x) => x.id === yid), z = y?.c[d];
            if (z && typeof z === 'object' && z.for === l) delete z.for;
          }
          if (f.fq !== 'none') { const [kid, yid] = f.fq.split('|'); const k = all.find((x) => x.id === kid), y = k.weeks[wkOf(k)].find((x) => x.id === yid), z = y.c[d]; y.c[d] = { l: (z && z.l) || rowOwner(y), t: r.t, for: l, ...(kid !== c.id ? { to: c.id } : {}) }; }
        }
        setCronos(all); toast('Guardado'); close();
      }}>Confirmar</button>;
      }
    } else {
      const own = cov.needs.map((n) => ({ n, k: c }));
      // Todos los francos de los otros establecimientos ese día: primero los que nadie cubre.
      // Si ya lo cubre otro sin estar indicado, elegirlo acá lo deja asignado a esta persona.
      const others = cronos.filter((k) => k.id !== c.id).flatMap((k) => baseCoverage(state, k, sheet.date).needs.filter((n) => n.why === 'franco').map((n) => ({ n, k })))
        .sort((a, b) => (a.n.by ? 1 : 0) - (b.n.by ? 1 : 0) || (a.n.by?.l === l ? -1 : 0) - (b.n.by?.l === l ? -1 : 0));
      const coverOpt = ({ n, k }) => opt({ t: n.t, for: n.forL, to: k.id === c.id ? null : k.id }, `Cubre a ${name(n.forL)}`, `${tLabel(n.t)} · ${k.name}${k.id !== c.id && !isWeekly(state, k) && !isWeekly(state, c) && cronWeek(state, k, sheet.date) !== sheet.wk ? ` (su Semana ${cronWeek(state, k, sheet.date)})` : ''}${n.by && n.by.l !== l ? ` · hoy lo cubre ${name(n.by.l)}` : n.by ? ' · ya lo cubre' : ' · sin cubrir'}`, k.id === c.id ? '' : 'green');
      body = (
        <div className="stack">
          {clashBox}
          <p className="muted small">¿Qué hace {name(l)} este día? {cur && typeof cur === 'object' && cur.for ? `Hoy cubre a ${name(cur.for)}.` : ''}</p>
          {opt('F', 'Franco', 'No trabaja')}
          {own.length > 0 && <div className="cr-lbl">Francos de {c.name}</div>}
          {own.map(coverOpt)}
          {others.length > 0 && <div className="cr-lbl">Francos en otros establecimientos</div>}
          {others.map(coverOpt)}
          <div className="cr-lbl">Otro</div>
          {SHIFTS.slice(0, 3).map((t) => opt({ t, for: null, to: null }, `A disposición · ${tLabel(t)}`, 'Trabaja ese horario sin cubrir a nadie en particular'))}
          {opt({ t: f.ct || '', for: null, to: null, custom: true }, 'A disposición · otro horario', f.ct ? tLabel(f.ct) : 'Elegís el rango')}
          {f.v?.custom && <ShiftPick presets={false} value={f.ct} onChange={(v) => set({ ct: v, v: { t: v, for: null, to: null, custom: true } })} />}
          {opt(null, 'Sin turno ese día', '')}
        </div>
      );
      foot = <button className="btn primary" disabled={f.v === undefined} onClick={() => {
        editRows((cc) => {
          const rr = cc.weeks[sheet.wk][sheet.ri];
          rr.c[d] = f.v === 'F' ? 'F' : f.v === null ? null : { l, ...(f.v.t ? { t: f.v.t } : {}), ...(f.v.for ? { for: f.v.for } : {}), ...(f.v.to ? { to: f.v.to } : {}) };
        });
        toast('Guardado'); close();
      }}>Confirmar</button>;
    }
  } else if (sheet.kind === 'reemplazo' || sheet.kind === 'quitarBaja') {
    const l = sheet.l;
    title = sheet.kind === 'reemplazo' ? `Reemplazar a ${name(l)}` : `Quitar el puesto de ${name(l)}`;
    body = sheet.kind === 'reemplazo'
      ? <div className="stack"><p className="muted small">Quien elijas ocupa todos sus turnos en Semana 1 y 2 de {c.name}.</p><PersonPicker state={state} date={props.today} exclude={[l]} value={f.who} onPick={(w) => set({ who: w })} grupos={grupoDe(state, l) || cronGrupos(state, c)} /></div>
      : <p>Se sacan sus turnos de {c.name} en Semana 1 y 2. Los francos que cubría quedan sin cubrir hasta que asignes a alguien.</p>;
    foot = <button className={`btn ${sheet.kind === 'reemplazo' ? 'primary' : 'danger'}`} disabled={!l || (sheet.kind === 'reemplazo' && !f.who)} onClick={() => {
      editRows((cc) => [1, 2].forEach((w) => {
        cc.weeks[w] = (cc.weeks[w] || []).map((r) => ({ ...r, c: r.c.map((x) => (x && typeof x === 'object' && x.l === l ? (sheet.kind === 'reemplazo' ? { ...x, l: f.who } : null) : x)) })).filter((r) => r.c.some((x) => x) || rowOwner(r));
      }));
      addCronoNov({ type: 'nota', cron: c.id, date: props.today, key: '', t: null, nota: sheet.kind === 'reemplazo' ? `Baja de ${name(l)}: su puesto lo ocupa ${name(f.who)}` : `Baja de ${name(l)}: se quitó su puesto del cronograma` });
      toast(sheet.kind === 'reemplazo' ? `${name(f.who)} ocupa el puesto` : 'Puesto quitado'); close();
    }}>{sheet.kind === 'reemplazo' ? 'Guardar reemplazo' : 'Quitar el puesto'}</button>;
  } else if (sheet.kind === 'emenu' || sheet.kind === 'eperson' || sheet.kind === 'eswap' || sheet.kind === 'etime' || sheet.kind === 'emove' || sheet.kind === 'epat' || sheet.kind === 'equitar') {
    const r = c.weeks[sheet.wk][sheet.ri], l = rowOwner(r);
    const sameRow = (y) => y.id === r.id || (rowOwner(y) === l && l && y.k === r.k && y.t === r.t);
    const each = (cc, fn) => [1, 2].forEach((w) => (cc.weeks[w] || []).forEach((y, i) => { if (sameRow(y)) fn(y, w, i); }));
    title = l ? name(l) : 'Turno sin asignar';
    if (sheet.kind === 'emenu') {
      const A = (k, ic, t, sub, cls = '') => <button className={`cr-act ${cls}`} onClick={() => go(k)}><span className="cr-ic">{ic}</span><span><b>{t}</b><small>{sub}</small></span></button>;
      body = <div className="stack" style={{ gap: 8 }}><p className="muted small">{isFq(r) ? r.label || 'Franquero' : tLabel(r.t)} · {c.name}.{isWeekly(state, c) ? '' : ' Los cambios valen para Semana 1 y 2.'}</p>
        {A('eperson', '👤', l ? 'Cambiar persona' : 'Asignar persona', 'Quien elijas hace este turno completo')}
        {l && A('eswap', '⇄', 'Intercambiar con otra persona', 'Se cruzan los turnos completos')}
        {!isFq(r) && A('etime', '🕘', 'Mover a otro horario', 'Pasa todo el turno a otro horario')}
        {A('emove', '🏠', 'Mover a otro establecimiento', 'Se lleva el turno completo')}
        {A('epat', '📅', 'Francos', 'Elegir los días de franco de cada semana')}
        {A('equitar', '🗑', 'Quitar del cronograma', 'Saca este turno completo', 'primary')}</div>;
    } else if (sheet.kind === 'eperson') {
      body = <PersonPicker state={state} date={props.today} value={f.who} onPick={(w) => set({ who: w })} grupos={(l && grupoDe(state, l)) || cronGrupos(state, c)} />;
      foot = <button className="btn primary" disabled={!f.who} onClick={() => { editRows((cc) => { if (!l) [1, 2].forEach((w) => { const y = (cc.weeks[w] || []).find((z) => z.id === r.id); if (y) y.c = y.c.map((z) => (z === 'F' ? z : { l: f.who })); }); else each(cc, (y) => { y.c = y.c.map((z) => (z && typeof z === 'object' && z.l === l ? { ...z, l: f.who } : z)); }); }); toast(`Turno asignado a ${name(f.who)}`); close(); }}>Asignar</button>;
    } else if (sheet.kind === 'eswap') {
      const others = c.weeks[sheet.wk].filter((y) => y.id !== r.id && rowOwner(y) && mismoGrupo(state, rowOwner(y), grupoDe(state, l)));
      body = <div className="cr-people">{others.map((y) => <button key={y.id} className="cr-person" aria-pressed={f.other === y.id} onClick={() => set({ other: y.id })}><Avatar emp={{ legajo: rowOwner(y), name: name(rowOwner(y)) }} size={28} title="" /><span>{name(rowOwner(y))}<small>{isFq(y) ? y.label || 'Franquero' : tLabel(y.t)}</small></span></button>)}</div>;
      foot = <button className="btn primary" disabled={!f.other} onClick={() => {
        const o = c.weeks[sheet.wk].find((y) => y.id === f.other), b = rowOwner(o);
        editRows((cc) => [1, 2].forEach((w) => (cc.weeks[w] || []).forEach((y) => { y.c = y.c.map((z) => (z && typeof z === 'object' ? (z.l === l ? { ...z, l: b } : z.l === b ? { ...z, l } : z) : z)); })));
        toast(`${name(l)} y ${name(b)} intercambiados`); close();
      }}>Intercambiar</button>;
    } else if (sheet.kind === 'etime') {
      body = <ShiftPick value={f.t || r.t} onChange={(v) => set({ t: v })} />;
      foot = <button className="btn primary" onClick={() => { editRows((cc) => each(cc, (y) => { if (!isFq(y)) y.t = f.t || r.t; })); toast('Horario actualizado'); close(); }}>Guardar horario</button>;
    } else if (sheet.kind === 'emove') {
      body = <Opts list={cronos.filter((k) => k.id !== c.id).map((k) => k.name)} value={f.to} onChange={(v) => set({ to: v })} />;
      foot = <button className="btn primary" disabled={!f.to} onClick={() => {
        const T = clone(cronos.find((k) => k.name === f.to)), cc = clone(c);
        // Si el otro cronograma tiene la Semana 1 corrida una semana, la Semana 1 de acá es su Semana 2.
        const flip = cronWeek(state, T, cronStart(state, c)) === 2;
        [1, 2].forEach((w) => { const tw = flip ? 3 - w : w; const moving = (cc.weeks[w] || []).filter(sameRow); cc.weeks[w] = (cc.weeks[w] || []).filter((y) => !sameRow(y)); T.weeks[tw] = [...(T.weeks[tw] || []), ...moving]; });
        setCronos(cronos.map((k) => (k.id === cc.id ? cc : k.id === T.id ? T : k))); toast(`Pasó a ${T.name}`); close();
      }}>Mover</button>;
    } else if (sheet.kind === 'epat') {
      // Días de franco actuales de cada semana, para arrancar desde ahí.
      const cur = (w) => { const y = (c.weeks[w] || []).find(sameRow); return y ? y.c.flatMap((z, dd) => (z === 'F' ? [dd] : [])) : []; };
      const fr = (w) => f['fr' + w] ?? cur(w);
      body = <div className="stack"><p className="muted small">Tocá cada día que tiene franco. Los demás días trabaja.</p>{(isWeekly(state, c) ? [1] : [1, 2]).map((w) => <div key={w}><div className="cr-lbl">{isWeekly(state, c) ? 'Días' : `Semana ${w}`}</div><DayPick value={fr(w)} onChange={(v) => set({ ['fr' + w]: v })} /></div>)}</div>;
      foot = <button className="btn primary" onClick={() => {
        editRows((cc) => [1, 2].forEach((w) => { const days = fr(isWeekly(state, c) ? 1 : w); (cc.weeks[w] || []).forEach((y) => { if (sameRow(y)) y.c = y.c.map((z, dd) => (days.includes(dd) ? 'F' : z && typeof z === 'object' ? z : l ? { l } : null)); }); }));
        toast('Francos aplicados'); close();
      }}>Aplicar francos</button>;
    } else {
      body = <p>Se saca el turno completo de {l ? name(l) : 'esta fila'} de {c.name} (Semana 1 y 2). La persona sigue en Personal.</p>;
      foot = <button className="btn danger" onClick={() => { editRows((cc) => [1, 2].forEach((w) => { cc.weeks[w] = (cc.weeks[w] || []).filter((y) => !sameRow(y)); })); toast('Turno quitado'); close(); }}>Sí, quitar el turno</button>;
    }
  } else if (sheet.kind === 'eadd') {
    title = 'Agregar persona al cronograma';
    const k = f.k || 'Turno fijo';
    body = (
      <div className="stack">
        <Opts list={['Turno fijo', 'Franquero']} value={k} onChange={(v) => set({ k: v })} />
        {k === 'Turno fijo' && <><div className="cr-lbl">Horario</div><ShiftPick value={f.t} onChange={(v) => set({ t: v })} /></>}
        <div className="cr-lbl">Persona</div><PersonPicker state={state} date={props.today} value={f.who} onPick={(w) => set({ who: w })} />
        {(isWeekly(state, c) ? [1] : [1, 2]).map((w) => <div key={w}><div className="cr-lbl">{isWeekly(state, c) ? 'Días que no trabaja' : `Francos Semana ${w}`} <span className="muted">· tocá cada día</span></div><DayPick value={f['fr' + w] || []} onChange={(v) => set({ ['fr' + w]: v })} /></div>)}
        {f.who && (() => {
          // ¿Esa persona ya trabaja esos días en otro cronograma?
          const st = cronStart(state, c), hits = [];
          for (const w of [1, 2]) {
            let m = mondayOf(props.today); if (weekNo(m, st) !== w) m = addDays(m, 7);
            for (let dd = 0; dd < 7; dd++) {
              if ((f['fr' + w] || []).includes(dd)) continue;
              for (const p of placesOn(state, f.who, addDays(m, dd))) if (p.cron.id !== c.id && p.at !== c.id) hits.push(`${DN[dd]} S${w}: ${p.at === p.cron.id ? p.cron.name : cronName(p.at)}`);
            }
          }
          return hits.length > 0 && <div className="cr-clash small"><b>⚠ {name(f.who)} ya trabaja en otro lugar algunos de estos días</b><span>{hits.join(' · ')}</span><span>Si solo viene algunos días, no lo agregues como fila: abrí su cronograma y marcá esos días «va a {c.name}». Si lo agregás igual, esos días quedan marcados con ⚠ para resolverlos.</span></div>;
        })()}
      </div>
    );
    foot = <button className="btn primary" disabled={!f.who || (k === 'Turno fijo' && !f.t)} onClick={() => {
      const kind = k === 'Franquero' ? 'franquero' : 'fijo', id = newId();
      editRows((cc) => [1, 2].forEach((w) => { const fr = f['fr' + (isWeekly(state, c) ? 1 : w)] || []; cc.weeks[w] = [...(cc.weeks[w] || []), { id, k: kind, label: kind === 'fijo' ? null : 'Franquero', t: kind === 'fijo' ? f.t : null, c: [0, 1, 2, 3, 4, 5, 6].map((dd) => (fr.includes(dd) ? 'F' : { l: f.who })) }]; }));
      toast(`${name(f.who)} ya está en ${c.name}`); close();
    }}>Agregar</button>;
  } else if (sheet.kind === 'cnuevo') {
    title = 'Nuevo cronograma';
    const blank = (t, k = 'fijo') => ({ id: newId(), k, label: k === 'fijo' ? null : 'Franquero', t, c: [null, null, null, null, null, null, null] });
    body = (
      <div className="stack">
        <label className="field"><span>Nombre</span><input className="input" value={f.name || ''} onChange={(e) => set({ name: e.target.value })} placeholder="Ej.: Hospital de día" /></label>
        <div className="cr-lbl">Categoría</div>
        {cats.length > 0 && <Opts list={cats} value={f.cat ?? catF} onChange={(v) => set({ cat: v })} />}
        <input className="input" list="crono-cats-new" value={f.cat ?? catF} onChange={(e) => set({ cat: e.target.value })} placeholder={cats.length ? 'O escribí una nueva' : 'Ej.: Enfermería, HDD'} />
        <datalist id="crono-cats-new">{cats.map((k) => <option key={k} value={k} />)}</datalist>
        <div className="cr-lbl">Tipo</div>
        <Opts list={['Rotativo (Semana 1 y 2)', 'Horario fijo']} value={f.tipo || 'Rotativo (Semana 1 y 2)'} onChange={(v) => set({ tipo: v })} />
        <div className="cr-lbl">¿Cómo arrancar?</div>
        <Opts list={['Turnos 6 a 14, 14 a 22, 22 a 06 y franquero', 'Vacío', ...(cronos.length ? ['Copiar de otro'] : [])]} value={f.base} onChange={(v) => set({ base: v })} />
        {f.base === 'Copiar de otro' && <><Opts list={cronos.map((k) => k.name)} value={f.from} onChange={(v) => set({ from: v })} /><label className="row small"><input type="checkbox" checked={!!f.people} onChange={(e) => set({ people: e.target.checked })} /> Copiar también las personas</label></>}
      </div>
    );
    foot = <button className="btn primary" disabled={!(f.name || '').trim() || !f.base || (f.base === 'Copiar de otro' && !f.from)} onClick={() => {
      let weeks;
      if (f.base === 'Vacío') weeks = { 1: [], 2: [] };
      else if (f.base === 'Copiar de otro') {
        weeks = clone(cronos.find((k) => k.name === f.from).weeks);
        Object.values(weeks).forEach((rows) => rows.forEach((r) => { r.id = newId(); r.c = r.c.map((z) => (!f.people ? null : z && typeof z === 'object' ? { l: z.l, t: z.t } : z)); }));
      } else { const rows = [blank('6 a 14'), blank('14 a 22'), blank('22 a 6'), blank(null, 'franquero')]; weeks = { 1: rows, 2: clone(rows) }; }
      const id = newId();
      saveCrono({ id, name: f.name.trim(), est: '', cat: (f.cat ?? catF ?? '').trim(), weeks });
      // Rige en Fichadas desde hoy: los días anteriores siguen con el horario de la ficha.
      setSettings({ cronoVigencia: { ...(state.settings.cronoVigencia || {}), [id]: props.today }, ...(f.tipo === 'Horario fijo' ? { cronoSemanal: { ...(state.settings.cronoSemanal || {}), [id]: true } } : {}) });
      setCi(id);
      toast(`Cronograma «${f.name.trim()}» creado`); close();
    }}>Crear cronograma</button>;
  } else if (sheet.kind === 'crenombrar') {
    title = 'Renombrar cronograma';
    body = <input className="input" value={f.name ?? c.name} onChange={(e) => set({ name: e.target.value })} />;
    foot = <button className="btn primary" onClick={() => { saveCrono({ ...c, name: (f.name ?? c.name).trim() || c.name }); toast('Nombre actualizado'); close(); }}>Guardar</button>;
  } else if (sheet.kind === 'celiminar') {
    title = `Eliminar ${c.name}`;
    body = <div className="stack"><p>Se borra el cronograma de <b>{c.name}</b> (Semana 1 y 2). Las personas siguen en Personal; las licencias y constancias no se tocan. Los franqueros que iban ahí quedan libres esos días.</p><label className="field"><span>Escribí el nombre para confirmar</span><input className="input" value={f.name || ''} onChange={(e) => set({ name: e.target.value })} placeholder={c.name} /></label></div>;
    foot = <button className="btn danger" disabled={(f.name || '').trim() !== c.name} onClick={() => {
      setCronos(cronos.filter((k) => k.id !== c.id).map((k) => ({ ...k, weeks: Object.fromEntries(Object.entries(k.weeks || {}).map(([w, rows]) => [w, rows.map((r) => ({ ...r, c: r.c.map((z) => (z && z.to === c.id ? null : z)) }))])) })));
      toast(`Cronograma «${c.name}» eliminado`); close();
    }}>Eliminar cronograma</button>;
  } else {
    title = 'Turno';
    body = <p className="muted">Este turno ya no existe (se cambió el cronograma).</p>;
  }
  return <Modal title={title} onClose={close} footer={foot ? <><span className="spacer" /><button className="btn" onClick={close}>Cancelar</button>{foot}</> : null}>{body}</Modal>;
}
