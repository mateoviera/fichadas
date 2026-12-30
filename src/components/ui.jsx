import { useEffect, useState, createContext, useContext, useCallback } from 'react';
import { ISSUE_LABELS, INFO_LABELS } from '../lib/engine.js';

const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [msg, setMsg] = useState(null);
  const show = useCallback((m) => setMsg({ m, k: Date.now() }), []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3200);
    return () => clearTimeout(t);
  }, [msg]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && <div className="toast" role="status" key={msg.k}>{msg.m}</div>}
    </ToastCtx.Provider>
  );
}

/** Botón con confirmación en línea (sin diálogos del navegador). */
export function ConfirmButton({ children, confirmLabel = 'Confirmar', onConfirm, className = 'btn sm ghost danger' }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button type="button" className={className} onClick={() => setAsk(true)}>{children}</button>;
  return (
    <span className="row" style={{ gap: 4 }}>
      <button type="button" className="btn sm danger" onClick={() => { setAsk(false); onConfirm(); }}>{confirmLabel}</button>
      <button type="button" className="btn sm ghost" onClick={() => setAsk(false)}>Cancelar</button>
    </span>
  );
}

const ISSUE_TONE = { tarde: 'warn', anticipada: 'warn', sin_ingreso: 'bad', sin_egreso: 'bad', ausente: 'bad', fuera: 'neutral' };

/** Etiquetas de un día de Fichadas. `tags`: coberturas, cambios y horas extra del cronograma ({ kind, text, title }). */
export function RowPills({ r, tags = [] }) {
  const pills = r.issues.map((i) => (
    <span key={i} className={`pill ${ISSUE_TONE[i]}`}>
      {ISSUE_LABELS[i]}
      {i === 'tarde' && ` +${r.lateMin}′`}
      {i === 'anticipada' && ` −${r.earlyMin}′`}
    </span>
  ));
  for (const i of r.info) {
    if (i === 'sin_horario' && r.issues.length) continue;
    if ((i === 'temprana' && !r.earlyArrMin) || (i === 'extra' && !r.extraMin)) continue;
    const text = i === 'feriado' ? `Feriado${r.holidayName ? ` · ${r.holidayName}` : ''}` : i === 'licencia' ? r.leaveType || 'Licencia' : i === 'extra' ? `Extra +${r.extraMin}′` : i === 'temprana' ? `Temprano +${r.earlyArrMin}′` : INFO_LABELS[i];
    pills.push(<span key={i} className={`pill ${i === 'sin_horario' ? 'neutral' : 'info'}`} title={text}>{text.length > 34 ? text.slice(0, 32) + '…' : text}</span>);
  }
  if (!r.issues.length && (r.entry || r.exit) && !r.info.includes('sin_horario') && !r.info.includes('otro_turno') && !r.info.includes('turno_extra')) pills.unshift(<span key="ok" className="pill ok">Cumplido</span>);
  tags.forEach((t, i) => pills.push(<span key={`t${i}`} className={`pill ${t.kind}`} title={t.title}>{t.text}</span>));
  return <span className="row" style={{ gap: 4 }}>{pills}</span>;
}

export function Drawer({ title, onClose, children, actions, footer, wide }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className={`drawer ${wide ? 'wide' : ''}`} role="dialog" aria-label={typeof title === 'string' ? title : 'Detalle'}>
        <div className="drawer-head">
          <h3 style={{ flex: 1, minWidth: 0 }}>{title}</h3>
          {actions}
          <button className="btn sm ghost" onClick={onClose} aria-label="Cerrar">Cerrar</button>
        </div>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-foot">{footer}</div>}
      </aside>
    </>
  );
}

export function EstSelect({ establishments, value, onChange, allLabel = 'Todos', id, className = 'input' }) {
  return (
    <select id={id} className={className} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{allLabel}</option>
      {Object.values(establishments).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
    </select>
  );
}

/** Hora en formato 24 h (HH:MM), independiente del idioma del navegador. */
export function TimeInput({ value, onChange, id, ...rest }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const digits = String(draft).replace(/\D/g, '');
    let h, m;
    if (/^\d{1,2}:\d{1,2}$/.test(draft)) [h, m] = draft.split(':').map(Number);
    else if (digits.length <= 2) [h, m] = [Number(digits), 0];
    else [h, m] = [Number(digits.slice(0, -2)), Number(digits.slice(-2))];
    if (!digits || h > 23 || m > 59 || Number.isNaN(h)) return setDraft(value);
    const v = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    setDraft(v);
    if (v !== value) onChange(v);
  };
  return (
    <input
      id={id}
      className="input time"
      inputMode="numeric"
      maxLength={5}
      placeholder="HH:MM"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      {...rest}
    />
  );
}

/** Ventana de diálogo centrada (se cierra con Esc o tocando afuera). */
export function Modal({ title, onClose, children, footer, width = 520, tone }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="modal-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${tone || ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Diálogo'} style={{ width: `min(${width}px, 100%)` }}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="btn sm ghost" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/**
 * Aviso de que algo no está permitido, con la lista de motivos y la opción de hacerlo igual.
 * problems: [{ title, detail }]
 */
export function WarnDialog({ title = 'Esto no está permitido', intro, problems, confirmLabel = 'Hacerlo igual', onConfirm, onClose }) {
  return (
    <Modal
      title={title}
      tone="warn"
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button className="btn" onClick={onClose} autoFocus>Volver</button>
          <button className="btn warn-btn" onClick={onConfirm}>{confirmLabel}</button>
        </>
      }
    >
      {intro && <p>{intro}</p>}
      <ul className="problems">
        {problems.map((p, i) => (
          <li key={i}><b>{p.title}</b><span>{p.detail}</span></li>
        ))}
      </ul>
      <p className="muted small">Si lo hacés igual, queda marcado como <b>excepción</b> para que se vea que fue una decisión tomada a propósito.</p>
    </Modal>
  );
}

/** "Modificado 19/11/2026 14:32 · usuario" */
export function Stamp({ text, label = 'Modificado' }) {
  if (!text) return <span className="stamp muted">Sin cambios registrados</span>;
  return <span className="stamp muted" title={`${label}: ${text}`}>{label} {text}</span>;
}

/** Explicación plegable ("¿Qué significa?"). */
export function Help({ summary = '¿Qué significa cada dato?', children }) {
  return (
    <details className="help">
      <summary>{summary}</summary>
      <div className="help-body">{children}</div>
    </details>
  );
}

const AV_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#0d9488', '#0891b2', '#65a30d', '#c026d3', '#4f46e5', '#dc2626'];
/** Iniciales de "Apellido Nombre" → "AN". */
export function initials(name = '') {
  const w = String(name).trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] || '') + (w[1]?.[0] || '')).toUpperCase() || '?';
}
/** Círculo con las iniciales de la persona; el color sale del legajo, así siempre es el mismo. */
export function Avatar({ emp, size = 32, title }) {
  const key = String(emp?.legajo || emp?.name || '');
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span className="avatar" style={{ '--av': `${size}px`, background: AV_COLORS[h % AV_COLORS.length] }} title={title ?? emp?.name} aria-hidden={title === '' ? true : undefined}>
      {initials(emp?.name)}
    </span>
  );
}
