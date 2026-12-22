import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Modal } from '../components/ui.jsx';
import { todayKey, addDays } from '../lib/time.js';
import {
  dow, mondayOf, weekNo, tLabel, tRank, cronDay, cronWeek, cronStart, isWeekly, isFq, rowOwner, rowHours, novLine, novDate, shiftMinutes, parseShift, adText,
} from '../lib/cronograma.js';

const DN = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const DL = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const DNL = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const dm = (k) => `${Number(k.slice(8))}/${Number(k.slice(5, 7))}`;
const dmy = (k) => `${k.slice(8)}/${k.slice(5, 7)}/${k.slice(0, 4)}`;
const hLabel = (min) => (!min ? '' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`);
const ordered = (rows) => rows.map((r, ri) => ({ r, ri })).sort((a, b) => (isFq(a.r) ? 100 : tRank(a.r.t)) - (isFq(b.r) ? 100 : tRank(b.r.t)) || a.ri - b.ri).map((x) => x.r);
const monthEnd = (k) => { const d = new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7), 0)); return d.toISOString().slice(0, 10); };
const between = (from, to) => { const out = []; for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d); return out; };

/** Horario fijo (Profesionales, Talleristas): ordenados por puesto (lo que hacen) y después por nombre. */
export const byPuesto = (state, name) => (a, b) => {
  const pa = state.employees[rowOwner(a)]?.position || '~', pb = state.employees[rowOwner(b)]?.position || '~';
  return isFq(a) - isFq(b) || pa.localeCompare(pb, 'es') || name(rowOwner(a)).localeCompare(name(rowOwner(b)), 'es');
};

/** Guardia de 24 h: «mié 22 h a jue 22 h» (empieza un día y termina al otro a la misma hora). */
const isGuard = (t) => shiftMinutes(t) >= 1440;
const guardTxt = (t, d) => { const s = parseShift(t)[0]?.start || ''; const h = `${Number(s.slice(0, 2))}${s.slice(3) !== '00' ? ':' + s.slice(3) : ''} h`; return `${DL[dow(d)]} ${h} a ${DL[(dow(d) + 1) % 7]} ${h}`; };

/** Semanas (lunes) entre dos fechas, con sus días dentro del rango. */
const weeksOf = (from, to) => {
  const out = [];
  for (let m = mondayOf(from); m <= to; m = addDays(m, 7)) out.push([0, 1, 2, 3, 4, 5, 6].map((i) => addDays(m, i)).filter((d) => d >= from && d <= to));
  return out;
};

/** Cuántas hojas salen. */
const countSheets = (job) => job.crons.length * (job.from === job.to ? 1 : weeksOf(job.from, job.to).length);

/* ---------------- Ventana para elegir qué imprimir ---------------- */

export function PrintDialog({ state, cron, cronos, day, onClose, onPrint }) {
  const [mode, setMode] = useState('semana');
  const [from, setFrom] = useState(day);
  const [to, setTo] = useState(day);
  const [sel, setSel] = useState(() => new Set([cron.id]));
  const [nov, setNov] = useState(true);
  const [fr, setFr] = useState(true);
  const [firma, setFirma] = useState(false);
  const mon = mondayOf(day);
  const range = mode === 'dia' ? [from, from] : mode === 'semana' ? [mon, addDays(mon, 6)] : mode === 'mes' ? [day.slice(0, 8) + '01', monthEnd(day)] : [from, to < from ? from : to];
  const cat = (cron.cat || '').trim();
  const inCat = cat ? cronos.filter((c) => (c.cat || '').trim() === cat) : [];
  const allCat = inCat.length > 1 && inCat.every((c) => sel.has(c.id));
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const job = { from: range[0], to: range[1], crons: cronos.filter((c) => sel.has(c.id)).map((c) => c.id), nov, fr, firma: mode === 'dia' && firma };
  const n = job.crons.length ? countSheets(job) : 0;
  return (
    <Modal title="Imprimir cronograma" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!n} onClick={() => onPrint(job)}>Imprimir</button></>}>
      <div className="stack cp-dlg">
        <div className="cr-lbl">Fechas</div>
        <div className="seg" role="group" aria-label="Fechas">{[['dia', 'Un día'], ['rango', 'Entre fechas'], ['semana', 'Esta semana'], ['mes', 'Este mes']].map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}</div>
        {mode === 'dia' && <label className="field"><span>Día</span><input className="input" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>}
        {mode === 'rango' && (
          <div className="row cp-dates">
            <label className="field"><span>Desde</span><input className="input" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
            <label className="field"><span>Hasta</span><input className="input" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
          </div>
        )}
        {(mode === 'semana' || mode === 'mes') && <p className="muted small">Del {dmy(range[0])} al {dmy(range[1])}</p>}
        <div className="cr-lbl">Cronogramas</div>
        <div className="cr-chips cp-chips">
          {cronos.map((c) => <button key={c.id} type="button" className="chip cr-chip" aria-pressed={sel.has(c.id)} onClick={() => toggle(c.id)}>{c.name}</button>)}
        </div>
        {inCat.length > 1 && (
          <label className="cp-ck"><input type="checkbox" checked={allCat} onChange={(e) => setSel((s) => { const x = new Set(s); inCat.forEach((c) => (e.target.checked ? x.add(c.id) : x.delete(c.id))); if (!e.target.checked) x.add(cron.id); return x; })} />Todos los de la categoría «{cat}» ({inCat.length})</label>
        )}
        <div className="cr-lbl">Incluir</div>
        <label className="cp-ck"><input type="checkbox" checked={nov} onChange={(e) => setNov(e.target.checked)} />Novedades (coberturas, ausencias, cambios, refuerzos)</label>
        <label className="cp-ck"><input type="checkbox" checked={fr} onChange={(e) => setFr(e.target.checked)} />Quiénes están de franco</label>
        <label className={`cp-ck ${mode === 'dia' ? '' : 'dis'}`}><input type="checkbox" disabled={mode !== 'dia'} checked={mode === 'dia' && firma} onChange={(e) => setFirma(e.target.checked)} />Columna para firmas (solo en «Un día»)</label>
        <div className="cp-note">
          {n ? <>Sale{n === 1 ? '' : 'n'} <b>{n} hoja{n === 1 ? '' : 's'}</b>{job.from === job.to ? ' vertical' + (n === 1 ? '' : 'es') + ', con la lista de turnos del día.' : ' apaisada' + (n === 1 ? '' : 's') + ': una por semana y por cronograma.'}</> : 'Elegí al menos un cronograma.'}
          {' '}Para guardar en PDF, elegí «Guardar como PDF» al imprimir.
        </div>
      </div>
    </Modal>
  );
}

/* ---------------- Lo que se imprime ---------------- */

function cellOf({ state, cron, r, d, dd, fixed, name, short }) {
  const c = r.c[dow(d)];
  if (!c) return { cls: 'e', b: fixed ? '—' : '' };
  if (isFq(r) && c === 'F') return { cls: 'f', b: 'FRANCO' };
  const it = dd.items.find((x) => x.key === r.id);
  const need = dd.needs.find((x) => x.key === r.id);
  if (!isFq(r) && need?.by) return { cls: 'f', b: 'FRANCO', s: `cubre ${short(need.by.l)}` };
  if (!it) return { cls: 'e', b: fixed ? '—' : '' };
  const guard = isGuard(it.t);
  const sched = guard ? 'Guardia 24 h' : tLabel(it.t).replace(/ h$/, '');
  const away = it.from || (c && c.to);
  if (fixed && !isFq(r)) {
    if (it.state === 'ok' && !it.swap && it.worker === rowOwner(r)) {
      const extra = it.extras.length ? ` · +${it.extras[0].h} h` : '';
      return { cls: away ? 'c' : '', b: sched, s: (guard ? guardTxt(it.t, d) : hLabel(shiftMinutes(it.t))) + extra };
    }
    if (it.state === 'aus') return { cls: 'h', b: it.absent, s: guard ? guardTxt(it.t, d) : sched };
    if (it.state === 'hueco' && it.kind !== 'need' && it.absent) return { cls: 'h', b: it.absent, s: `sin cubrir · ${guard ? guardTxt(it.t, d) : sched}` };
  }
  if (it.state === 'aus') return { cls: 'h', b: short(it.l), s: it.absent };
  if (it.state === 'hueco') return { cls: 'h', b: 'SIN CUBRIR', s: `${short(it.l)} · ${it.absent}` };
  if (it.state === 'cub') return { cls: 'c', b: short(it.worker), s: `por ${short(it.l)}${fixed ? ` · ${guard ? guardTxt(it.t, d) : sched}` : ''}` };
  const tx = guard ? guardTxt(it.t, d) : tLabel(it.t);
  const s = isFq(r) ? (it.covering ? `a ${short(it.covering.forL)} · ${tx}` : tx) : it.swap ? '⇄ cambio' : it.extras.length ? `+${it.extras[0].h} h` : it.t !== r.t ? tx : guard ? tx : '';
  return { cls: away ? 'c' : '', b: short(it.worker), s };
}

function novsOf(state, cron, from, to) {
  return (state.cronoNov || [])
    .filter((n) => (n.type === 'cambio' ? [n.a, n.b].some((x) => x.cron === cron.id) : n.cron === cron.id) && novDate(n) >= from && novDate(n) <= to)
    .sort((a, b) => novDate(a).localeCompare(novDate(b)) || (a.createdAt || 0) - (b.createdAt || 0));
}

function Head({ title, sub, printed }) {
  return (
    <header className="cp-head">
      <div><h1>{title}</h1><p>{sub}</p></div>
      <div className="cp-r">Impreso el {printed}</div>
    </header>
  );
}

function WeekSheet({ state, cron, days, job, name, cronName, idx, total, printed }) {
  const fixed = isWeekly(state, cron);
  const wk = cronWeek(state, cron, days[0]);
  const short = (l) => { const w = name(l).split(' '); return w.length > 1 ? `${w[0]} ${w[1][0]}.` : name(l); };
  const rows = fixed ? [...(cron.weeks?.[wk] || [])].sort(byPuesto(state, name)) : ordered(cron.weeks?.[wk] || []);
  const dds = days.map((d) => cronDay(state, cron, d));
  const incoming = dds.map((dd) => dd.items.filter((x) => x.key.includes('/')));
  const refs = dds.map((dd) => dd.items.filter((x) => x.kind === 'refuerzo'));
  const novs = job.nov ? novsOf(state, cron, days[0], days[days.length - 1]) : [];
  const cn = (id) => cronName(id);
  const sub = `${fixed ? 'Horario fijo' : `Semana ${weekNo(days[0], cronStart(state, cron))}`} · ${DNL[dow(days[0])].toLowerCase()} ${dm(days[0])} al ${DNL[dow(days[days.length - 1])].toLowerCase()} ${dm(days[days.length - 1])}`;
  let lastP = null;
  return (
    <section className="cp-sheet land">
      <Head title={`Cronograma · ${cron.name}`} sub={sub} printed={printed} />
      <table className="cp-t cp-g">
        <thead><tr><th className="rh">{fixed ? 'Persona' : 'Turno'}</th>{days.map((d) => <th key={d}>{DN[dow(d)]} {dm(d)}</th>)}<th className="hs">Hs</th></tr></thead>
        <tbody>
          {rows.flatMap((r) => {
            const out = [];
            const p = fixed && !isFq(r) ? state.employees[rowOwner(r)]?.position || 'Sin puesto' : null;
            if (fixed && p && p !== lastP) { lastP = p; out.push(<tr key={`p-${r.id}`} className="grp"><th colSpan={days.length + 2}>{p}</th></tr>); }
            out.push(
              <tr key={r.id} className={isFq(r) ? 'fq' : ''}>
                {fixed && !isFq(r)
                  ? <th className="rh"><b>{name(rowOwner(r))}</b><small>Leg. {rowOwner(r)}</small></th>
                  : <th className="rh"><b>{isFq(r) ? r.label || 'Franquero' : isGuard(r.t) ? 'Guardia 24 h' : tLabel(r.t)}</b><small>{name(rowOwner(r))}</small></th>}
                {days.map((d, di) => { const x = cellOf({ state, cron, r, d, dd: dds[di], fixed, name, short }); return <td key={d} className={x.cls}>{x.b}{x.s && <small>{x.s}</small>}</td>; })}
                <td className="hs">{String(rowHours(r)).replace('.', ',')}</td>
              </tr>,
            );
            return out;
          })}
          {incoming.some((x) => x.length) && (
            <tr className="fq"><th className="rh"><b>Vienen de otro establecimiento</b></th>{incoming.map((xs, di) => <td key={di} className={xs.length ? 'c' : 'e'}>{xs.map((x) => <div key={x.key}>{short(x.worker)}<small>{isGuard(x.t) ? guardTxt(x.t, days[di]) : tLabel(x.t)}</small></div>)}</td>)}<td /></tr>
          )}
          {refs.some((x) => x.length) && (
            <tr className="fq"><th className="rh"><b>Refuerzos</b><small>Personas de más</small></th>{refs.map((xs, di) => <td key={di} className={xs.length ? 'c' : 'e'}>{xs.map((x) => <div key={x.key}>{short(x.worker)}<small>{tLabel(x.t)}{x.ref.ad?.length ? ` · ${adText(x.ref.ad)}` : ''}</small></div>)}</td>)}<td /></tr>
          )}
          {job.fr && !fixed && (
            <tr className="fq"><th className="rh"><b>De franco</b></th>{dds.map((dd, di) => <td key={di} className="frc">{dd.francos.map(short).join(', ') || '—'}</td>)}<td /></tr>
          )}
        </tbody>
      </table>
      <p className="cp-ref"><span className="sw f" />Franco<span className="sw h" />Sin cubrir / ausente<span className="sw c" />Cubierto o de otro lugar</p>
      {job.nov && (
        <>
          <h2>Novedades del período</h2>
          {novs.length ? <ul className="cp-nov">{novs.map((n) => <li key={n.id}><b>{dm(novDate(n))}</b> · {novLine(n, name, cn)}</li>)}</ul> : <p className="muted small">Sin novedades.</p>}
        </>
      )}
      <footer className="cp-foot"><span>Firma responsable: ______________________________</span><span>Hoja {idx} de {total}</span></footer>
    </section>
  );
}

function DaySheet({ state, cron, d, job, name, cronName, idx, total, printed }) {
  const dd = cronDay(state, cron, d);
  const fixed = isWeekly(state, cron);
  const items = [...dd.items].sort((a, b) => (fixed ? (parseShift(a.t)[0]?.start || '99').localeCompare(parseShift(b.t)[0]?.start || '99') : 0) || tRank(a.t) - tRank(b.t));
  const obs = (x) => {
    if (x.kind === 'refuerzo') return ['Refuerzo', x.ref.motivo, adText(x.ref.ad)].filter(Boolean).join(' · ');
    if (x.state === 'aus') return `Ausente · ${x.absent}`;
    if (x.state === 'hueco') return x.kind === 'need' ? (x.why === 'franco' ? `Franco de ${name(x.l)}, sin franquero` : x.why === 'baja' ? `${name(x.l)} de baja` : `${name(x.l)} en otro establecimiento`) : `${name(x.l)} · ${x.absent}`;
    if (x.state === 'cub') return x.kind === 'need' ? `Cubre el franco de ${name(x.l)}` : `Cubre a ${name(x.l)} (${x.absent.toLowerCase()})`;
    const o = [];
    if (x.kind === 'franquero' || x.kind === 'extra') o.push(x.covering ? `Franquero · cubre el franco de ${name(x.covering.forL)}` : 'Franquero');
    if (x.from) o.push(`Viene de ${cronName(x.from)}`);
    if (x.swap) o.push('Cambio de turno');
    x.extras.forEach((e) => o.push(`+${e.h} h extra`));
    x.notes.forEach((n) => o.push(n.nota));
    if (isGuard(x.t)) o.push(guardTxt(x.t, d));
    return o.join(' · ');
  };
  const novs = job.nov ? novsOf(state, cron, d, d) : [];
  return (
    <section className="cp-sheet port">
      <Head title={`Cronograma · ${cron.name}`} sub={`${DNL[dow(d)]} ${dmy(d)}${fixed ? ' · Horario fijo' : ` · Semana ${weekNo(d, cronStart(state, cron))}`}`} printed={printed} />
      <table className="cp-t cp-d">
        <thead><tr><th>Horario</th><th>Persona</th><th>Legajo</th><th>Observación</th>{job.firma && <th className="sig">Firma</th>}</tr></thead>
        <tbody>
          {items.length ? items.map((x) => (
            <tr key={x.key} className={x.state === 'hueco' || x.state === 'aus' ? 'h' : x.state === 'cub' || x.kind === 'refuerzo' ? 'c' : ''}>
              <td className="nw">{isGuard(x.t) ? 'Guardia 24 h' : tLabel(x.t)}</td>
              <td><b>{x.state === 'hueco' ? 'SIN CUBRIR' : name(x.worker || x.l)}</b></td>
              <td>{x.state === 'hueco' ? '' : x.worker || x.l}</td>
              <td>{obs(x)}</td>
              {job.firma && <td className="sig" />}
            </tr>
          )) : <tr><td colSpan={job.firma ? 5 : 4} className="muted">No hay turnos cargados para este día.</td></tr>}
        </tbody>
      </table>
      {job.fr && !fixed && <p className="cp-fr"><b>De franco:</b> {dd.francos.map(name).join(', ') || 'nadie'}</p>}
      {job.nov && novs.length > 0 && (<><h2>Novedades del día</h2><ul className="cp-nov">{novs.map((n) => <li key={n.id}>{novLine(n, name, cronName)}</li>)}</ul></>)}
      <footer className="cp-foot"><span>Firma responsable: ______________________________</span><span>Hoja {idx} de {total}</span></footer>
    </section>
  );
}

/** Arma las hojas y abre el diálogo de impresión del navegador. Al terminar, llama a onDone. */
export default function CronoPrint({ state, job, onDone }) {
  const cronos = (state.cronos || []).filter((c) => job.crons.includes(c.id));
  const name = (l) => state.employees[l]?.name || (l ? `Leg. ${l}` : '');
  const cronName = (id) => (state.cronos || []).find((c) => c.id === id)?.name || 'Otro establecimiento';
  const printed = dmy(todayKey());
  const day = job.from === job.to;
  useEffect(() => {
    document.body.classList.add('printing-crono');
    const st = document.createElement('style');
    st.textContent = `@page { size: A4 ${day ? 'portrait' : 'landscape'}; margin: 10mm; }`;
    document.head.appendChild(st);
    let done = false;
    const end = () => { if (done) return; done = true; document.body.classList.remove('printing-crono'); st.remove(); onDone(); };
    window.addEventListener('afterprint', end);
    // En pantalla las hojas no se ven; quedan armadas hasta que termina la impresión («afterprint»).
    const t = setTimeout(() => window.print(), 150);
    return () => { clearTimeout(t); window.removeEventListener('afterprint', end); document.body.classList.remove('printing-crono'); st.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sheets = [];
  if (day) cronos.forEach((c) => sheets.push({ c, d: job.from }));
  else cronos.forEach((c) => weeksOf(job.from, job.to).forEach((days) => sheets.push({ c, days })));
  const props = { state, job, name, cronName, total: sheets.length, printed };
  return createPortal(
    <div className="cp">
      {sheets.map((s, i) => (s.d
        ? <DaySheet key={`${s.c.id}-${s.d}`} {...props} cron={s.c} d={s.d} idx={i + 1} />
        : <WeekSheet key={`${s.c.id}-${s.days[0]}`} {...props} cron={s.c} days={s.days} idx={i + 1} />))}
    </div>,
    document.body,
  );
}
