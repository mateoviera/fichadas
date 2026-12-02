-- Gestión de Personal · cronogramas por establecimiento y sus novedades (coberturas, cambios, ausencias, extras, notas).
-- Se puede correr más de una vez.

create table if not exists cronogramas (
  id         text primary key,
  name       text not null default '',
  est_id     text not null default '',   -- reloj del establecimiento (opcional)
  weeks      jsonb not null default '{}', -- {"1": [filas], "2": [filas]}; fila: {id, k, label, t, c: [7 celdas]}
  updated_at bigint,
  updated_by text not null default ''
);

create table if not exists crono_novedades (
  id         text primary key,
  cron_id    text not null default '',
  date       date,
  data       jsonb not null default '{}',  -- {type, key, t, who, forL, motivo, cuenta, h, nota, a, b}
  created_at bigint,
  updated_by text not null default ''
);
create index if not exists crono_novedades_date_idx on crono_novedades (date);

do $$
declare t text;
begin
  foreach t in array array['cronogramas', 'crono_novedades'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "usuarios autenticados" on %I', t);
    execute format('create policy "usuarios autenticados" on %I for all to authenticated using (true) with check (true)', t);
    execute format('revoke all on %I from anon', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
  end loop;
end $$;
