import { statusText, rowObs, fmtSigned, tagText, breakdown } from '../lib/report.js';
import { fmtDate, fmtDateShort, fmtTime, fmtDuration } from '../lib/time.js';

/** Planillas de asistencia para imprimir: una hoja por persona, con totales. Solo se ven al imprimir. */
export default function Planilla({ items, state, from, to, estId }) {
  const generated = new Date().toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
  const estName = estId ? state.establishments[estId]?.name : '';
  return (
    <div className="sheets">
      {items.map(({ emp, sch, allRows, ests = [], summary: s }) => (
        <article className="sheet" key={emp.legajo}>
          <header className="sheet-head">
            <div>
              <h2>Planilla de asistencia</h2>
              <p>Período {fmtDate(from)} al {fmtDate(to)}{estName ? ` · ${estName}` : ''}</p>
            </div>
            <p className="sheet-gen">Generado el {generated}</p>
          </header>

          <dl className="sheet-emp">
            <div><dt>Nombre</dt><dd>{emp.name || 'Sin nombre'}</dd></div>
            <div><dt>Legajo</dt><dd className="mono">{emp.legajo}</dd></div>
            <div><dt>Sector</dt><dd>{emp.sector || '—'}</dd></div>
            <div><dt>Horario</dt><dd>{sch ? sch.name : 'Sin horario'}</dd></div>
            <div><dt>Ficha en</dt><dd>{ests.map((e) => state.establishments[e]?.name).filter(Boolean).join(', ') || '—'}</dd></div>
          </dl>

          <table className="sheet-table">
            <thead>
              <tr>
                <th>Fecha</th><th>Turno</th><th>Ingreso</th><th>Egreso</th><th className="right">Horas</th><th className="right">Temprano</th><th className="right">Extra</th><th className="right">Sin fichada</th><th>Establecimiento</th><th>Estado</th><th>Observaciones</th>
              </tr>
            </thead>
            <tbody>
              {allRows.map((r) => (
                <tr key={r.key}>
                  <td className="nowrap">{fmtDateShort(r.date)}</td>
                  <td className="mono nowrap">{r.inst ? r.inst.label : '—'}</td>
                  <td className="mono nowrap">{r.entry ? fmtTime(r.entry.t) + (r.entry.m ? ' (M)' : '') : '--:--'}</td>
                  <td className="mono nowrap">
                    {r.exit ? fmtTime(r.exit.t) + (r.nextDayExit ? ' (+1)' : '') + (r.exit.m ? ' (M)' : '') : '--:--'}
                  </td>
                  <td className="num right">{r.workedMin ? fmtDuration(r.workedMin) : ''}</td>
                  <td className="num right">{r.earlyArrMin ? fmtDuration(r.earlyArrMin) : ''}</td>
                  <td className="num right">{r.extraMin ? fmtDuration(r.extraMin) : ''}</td>
                  <td className="num right bad-text">{r.missingMin ? fmtDuration(r.missingMin) : ''}</td>
                  <td>{placeOf(r, state)}</td>
                  <td className={r.issues.length ? 'bad-text' : ''}>{statusText(r) || (r.info.includes('feriado') ? 'Feriado' : r.info.includes('licencia') ? r.leaveType : '')}</td>
                  <td className="small">{[...(r.tags || []).map((t) => tagText(t, state).text.replace(/^\S+ /, '')), rowObs(r)].filter(Boolean).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {(() => {
            const bd = breakdown(s);
            return (
              <div className="sheet-totals sheet-bd">
                <Total label="Horas trabajadas" value={fmtDuration(s.worked)} rows={bd.trab} />
                {sch && <Total label="Diferencia" value={fmtSigned(s.diferencia)} bad={s.diferencia < 0} rows={bd.dif} />}
                {sch && <Total label="Horas no cumplidas" value={fmtDuration(s.noCumplidas)} bad={s.noCumplidas > 0} rows={bd.nc} />}
                <Total label="Horas extra" value={fmtDuration(s.horasExtra)} rows={bd.ext} />
                {bd.ad.length > 0 && <Total label="Adicionales" value={bd.ad.length === 1 ? bd.ad[0].value : `${bd.ad.length} conceptos`} rows={bd.ad} />}
              </div>
            );
          })()}
          <p className="sheet-note">(M) fichada cargada a mano · (+1) egreso al día siguiente · Diferencia: turnos completos de más menos faltas sin aviso, turnos sin fichada completa y francos compensatorios. Horas no cumplidas: llegadas tarde y salidas anticipadas. Horas extra: llegadas tempranas y salidas extendidas. Adicionales: horas al 50, al 100 y de noche, feriados y francos trabajados (se informan aparte, no cambian la diferencia).</p>
        </article>
      ))}
    </div>
  );
}

/** Dónde se fichó: si ingreso y egreso son en lugares distintos, muestra ambos. */
function placeOf(r, state) {
  const name = (id) => state.establishments[id]?.name || '';
  const a = r.entry ? name(r.entry.e) : '';
  const b = r.exit ? name(r.exit.e) : '';
  if (a && b && a !== b) return `${a} → ${b}`;
  return a || b || name(r.est);
}

function Total({ label, value, bad, rows = [] }) {
  return (
    <div className="sheet-total">
      <span>{label}</span>
      <b className={bad ? 'bad-text' : ''}>{value}</b>
      {rows.length > 0 && (
        <table className="sheet-bdt">
          <tbody>{rows.filter((r) => !r.tot).map((r, i) => <tr key={i}><td>{r.label}</td><td>{r.value}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}
