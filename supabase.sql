-- Corre, Idezin! | Etapas 1 a 4: salas, rodadas, votação e pódio
-- Cole tudo no SQL Editor do Supabase (projeto SEPARADO do site da missão) e clique em Run.
-- Serve para instalar do zero e para atualizar as versões antigas. Pode rodar de novo sem medo.

create table if not exists public.salas (
  id         uuid primary key default gen_random_uuid(),
  codigo     text not null unique,
  lider_id   uuid,
  fase       text not null default 'espera',
  criada_em  timestamptz not null default now(),
  atividade  timestamptz not null default now()
);

create table if not exists public.jogadores (
  id         uuid primary key default gen_random_uuid(),
  sala_id    uuid not null references public.salas(id) on delete cascade,
  token      uuid not null,               -- código secreto do celular: nunca sai do banco
  nome       text not null,
  removido   boolean not null default false,
  entrou_em  timestamptz not null default clock_timestamp(),
  visto_em   timestamptz not null default now(),
  unique (sala_id, token)
);

create unique index if not exists jogadores_nome_unico
  on public.jogadores (sala_id, lower(nome)) where not removido;

-- Etapa 2: a rodada
alter table public.salas
  add column if not exists viagem       int not null default 0,
  add column if not exists parada       int not null default 0,   -- 1 a 7
  add column if not exists rodada       int not null default 0,   -- conta todas, sem zerar
  add column if not exists letra        text,
  add column if not exists lugar        text,
  add column if not exists impacto      boolean not null default false,
  add column if not exists categorias   int[] not null default '{}',
  add column if not exists letras_usadas text not null default '',
  add column if not exists cabulosas    boolean not null default false,
  add column if not exists tempo        int not null default 120,
  add column if not exists comeca_em    timestamptz,
  add column if not exists termina_em   timestamptz,
  add column if not exists parou_em     timestamptz,
  add column if not exists parou_por    uuid;

create table if not exists public.respostas (
  sala_id     uuid not null references public.salas(id) on delete cascade,
  rodada      int  not null,
  jogador_id  uuid not null references public.jogadores(id) on delete cascade,
  respostas   jsonb not null,
  primary key (sala_id, rodada, jogador_id)
);

-- Etapas 3 e 4: votação, pontos e ranking
alter table public.salas     add column if not exists categoria int not null default 0;  -- 0 a 7, a que está em votação
alter table public.jogadores add column if not exists chegueis  int not null default 0;
update public.salas set fase = 'recolhe' where fase = 'mural';   -- nome antigo da fase

create table if not exists public.votos (      -- cada linha é um "não vale"
  sala_id     uuid not null references public.salas(id) on delete cascade,
  rodada      int  not null,
  categoria   int  not null,
  chave       text not null,
  jogador_id  uuid not null references public.jogadores(id) on delete cascade,
  primary key (sala_id, rodada, categoria, chave, jogador_id)
);

create table if not exists public.resultados (
  sala_id     uuid not null references public.salas(id) on delete cascade,
  viagem      int  not null,
  rodada      int  not null,
  categoria   int  not null,
  jogador_id  uuid not null references public.jogadores(id) on delete cascade,
  pontos      int  not null,
  primary key (sala_id, rodada, categoria, jogador_id)
);

create table if not exists public.lugares (
  letra    text not null,
  nome     text not null,
  impacto  boolean not null default false,   -- a missão já fez impacto lá
  primary key (letra, nome)
);

-- Para trocar um lugar, mude aqui e rode o arquivo de novo.
delete from public.lugares;
insert into public.lugares (letra, nome, impacto) values
  ('A', 'Alto do Galvão', true),
  ('B', 'Brejo', true), ('B', 'Bahia', true),
  ('C', 'Calango', true), ('C', 'Caraíba', true), ('C', 'Ceará', true),
  ('M', 'Mandarino', true), ('P', 'Petrolina', true),
  ('S', 'São Raimundo', true), ('T', 'Tamboril', true),
  ('D', 'Dormentes', false), ('E', 'Erecê', false), ('F', 'Floresta', false), ('G', 'Granito', false),
  ('H', 'Hidrolândia', false), ('I', 'Ibimirim', false), ('J', 'Juazeiro', false), ('L', 'Lagoa Grande', false),
  ('N', 'Nova Olinda', false), ('O', 'Ouricuri', false), ('Q', 'Quixadá', false), ('R', 'Remanso', false),
  ('U', 'Uauá', false), ('V', 'Verdejante', false), ('Z', 'Zabelê', false),
  ('K', 'Estrada sem nome', false), ('W', 'Wagner', false), ('X', 'Xique-Xique', false), ('Y', 'Estrada sem nome', false);

-- Ninguém lê nem escreve direto nas tabelas: só pelas funções abaixo.
alter table public.salas enable row level security;
alter table public.jogadores enable row level security;
alter table public.respostas enable row level security;
alter table public.lugares enable row level security;
alter table public.votos enable row level security;
alter table public.resultados enable row level security;
revoke all on public.salas, public.jogadores, public.respostas, public.lugares, public.votos, public.resultados from anon, authenticated;

-- ---------- Funções internas ----------

create or replace function public._limpar_nome(p_nome text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text := btrim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g'));
begin
  if v = '' then raise exception 'NOME_VAZIO'; end if;
  if char_length(v) > 16 then raise exception 'NOME_LONGO'; end if;
  return v;
end $$;

-- Acha a sala e a trava até o fim da operação. Sala parada há 2 horas conta como encerrada.
create or replace function public._achar_sala(p_codigo text) returns public.salas
language plpgsql security definer set search_path = '' as $$
declare s public.salas;
begin
  select * into s from public.salas
   where codigo = p_codigo and fase <> 'final' and atividade > now() - interval '2 hours' for update;
  if not found then raise exception 'SALA_ENCERRADA'; end if;
  return s;
end $$;

-- Passa a liderança para quem entrou primeiro entre os que estão conectados.
create or replace function public._passar_lideranca(p_sala uuid) returns void
language sql security definer set search_path = '' as $$
  update public.salas set lider_id = coalesce((
    select id from public.jogadores
     where sala_id = p_sala and not removido and visto_em > now() - interval '30 seconds'
     order by entrou_em limit 1), lider_id)
   where id = p_sala;
$$;

create or replace function public._exigir_lider(p_codigo text, p_token uuid) returns public.salas
language plpgsql security definer set search_path = '' as $$
declare s public.salas := public._achar_sala(p_codigo);
begin
  if not exists (select 1 from public.jogadores
                  where id = s.lider_id and sala_id = s.id and token = p_token and not removido)
  then raise exception 'SO_O_LIDER'; end if;
  return s;
end $$;

-- Minúsculas, sem acento e sem pontuação, para comparar.
create or replace function public._normal(p text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(lower(translate(coalesce(p, ''),
    'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ',
    'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn')), '[^a-z0-9]+', ' ', 'g'), ' +', ' ', 'g'));
$$;

-- Sempre 8 textos curtos, venha o que vier do celular.
create or replace function public._limpar_respostas(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_agg(left(btrim(regexp_replace(
    coalesce(case when jsonb_typeof(p) = 'array' then p ->> i end, ''), '\s+', ' ', 'g')), 40) order by i)
    from generate_series(0, 7) i;
$$;

-- Sorteia letra e lugar na hora. A letra só se repete depois que todas saíram.
create or replace function public._nova_rodada(p_sala uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.salas; v_alfabeto text; v_usadas text; v_letra text; v_lugar public.lugares;
begin
  select * into s from public.salas where id = p_sala;
  v_alfabeto := 'ABCDEFGHIJLMNOPQRSTUVZ' || case when s.cabulosas then 'KWXY' else '' end;
  v_usadas := s.letras_usadas;
  select l into v_letra from regexp_split_to_table(v_alfabeto, '') l
   where position(l in v_usadas) = 0 order by random() limit 1;
  if v_letra is null then
    v_usadas := '';
    select l into v_letra from regexp_split_to_table(v_alfabeto, '') l
     where l is distinct from s.letra order by random() limit 1;
  end if;
  if s.parada + 1 < 7 then
    select * into v_lugar from public.lugares where letra = v_letra order by random() limit 1;
  else
    v_lugar.nome := 'Jericó'; v_lugar.impacto := false;
  end if;
  update public.salas set
    fase = 'rodada', parada = s.parada + 1, rodada = s.rodada + 1,
    letra = v_letra, letras_usadas = v_usadas || v_letra,
    lugar = coalesce(v_lugar.nome, 'Estrada sem nome'), impacto = coalesce(v_lugar.impacto, false),
    comeca_em = now() + interval '4 seconds',
    termina_em = now() + interval '4 seconds' + make_interval(secs => s.tempo),
    parou_em = null, parou_por = null, atividade = now()
  where id = p_sala;
end $$;

-- Situação de cada resposta da categoria em votação.
-- Vale por padrão. Cai quando MAIS DA METADE de quem pode votar (conectados, menos os autores) diz que não vale.
create or replace function public._avaliar(p_sala uuid)
returns table (jogador_id uuid, nome text, ordem timestamptz, resposta text, chave text, motivo text,
               contra int, eleitores int, vale boolean, pontos int)
language sql stable security definer set search_path = '' as $$
  with s as (select * from public.salas where id = p_sala),
  g as (select j.*, j.visto_em > now() - interval '30 seconds' as ligado
          from public.jogadores j where j.sala_id = p_sala and not j.removido),
  t as (select g.id, g.nome, g.entrou_em, g.ligado, coalesce(x.respostas ->> s.categoria, '') as texto
          from s cross join g left join public.respostas x
            on x.sala_id = s.id and x.rodada = s.rodada and x.jogador_id = g.id),
  k as (select t.*, public._normal(t.texto) as ch from t),
  m as (select k.*, case
          when k.texto = '' then 'branco'
          when char_length(k.ch) < 2 or left(k.ch, 1) <> lower(s.letra) then 'letra'
          when s.categorias[s.categoria + 1] = 15 and k.ch = public._normal(s.lugar) then 'placa' end as mot
          from s cross join k),
  n as (select m.*,
          (select count(*) from g where g.ligado and not exists (select 1 from m a where a.id = g.id and a.ch = m.ch))::int as el,
          (select count(*) from public.votos v join g on g.id = v.jogador_id and g.ligado cross join s
            where v.sala_id = s.id and v.rodada = s.rodada and v.categoria = s.categoria and v.chave = m.ch
              and not exists (select 1 from m a where a.id = g.id and a.ch = m.ch))::int as co
          from m),
  f as (select n.*, n.mot is null and n.co * 2 <= n.el as ok from n)
  select f.id, f.nome, f.entrou_em, f.texto, f.ch, f.mot, f.co, f.el, f.ok,
    case when not f.ok then 0
         when (select count(*) from f b where b.ok and b.ch = f.ch) > 1 then 5 else 10 end
    * case when s.parada = 7 then 2 else 1 end
  from f cross join s;
$$;

-- Soma de todas as viagens da sala. Empate: ganha quem teve mais CHEGUEI.
create or replace function public._ranking(p_sala uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with s as (select * from public.salas where id = p_sala),
  v as (select r.jogador_id, r.viagem, sum(r.pontos)::int as pts from public.resultados r where r.sala_id = p_sala group by 1, 2),
  t as (select j.id, j.nome, j.entrou_em, j.chegueis,
          coalesce((select sum(pts) from v where v.jogador_id = j.id), 0)::int as total,
          coalesce((select pts from v where v.jogador_id = j.id and v.viagem = s.viagem), 0)::int as nesta,
          coalesce((select sum(r.pontos) from public.resultados r
                     where r.sala_id = s.id and r.rodada = s.rodada and r.jogador_id = j.id), 0)::int as parada,
          (select jsonb_agg(coalesce((select pts from v where v.jogador_id = j.id and v.viagem = n), 0) order by n)
             from generate_series(1, s.viagem) n) as viagens
          from s join public.jogadores j on j.sala_id = s.id and not j.removido),
  p as (select t.*, rank() over (order by total desc, chegueis desc) as pos,
          rank() over (order by total - nesta desc) as antes from t)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'total', total, 'parada', parada, 'chegueis', chegueis,
           'viagens', viagens, 'posicao', pos, 'antes', case when (select viagem from s) > 1 then antes end)
           order by pos, entrou_em), '[]'::jsonb) from p;
$$;

-- ---------- Funções que o jogo chama ----------

create or replace function public.criar_sala(p_token uuid, p_nome text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_nome text := public._limpar_nome(p_nome); v_sala uuid; v_jogador uuid; v_codigo text;
begin
  if p_token is null then raise exception 'SEM_TOKEN'; end if;
  delete from public.salas where atividade < now() - interval '2 hours';
  for i in 1..50 loop
    v_codigo := (10000 + floor(random() * 90000))::int::text;
    insert into public.salas (codigo) values (v_codigo)
      on conflict (codigo) do nothing returning id into v_sala;
    exit when v_sala is not null;
  end loop;
  if v_sala is null then raise exception 'TENTE_DE_NOVO'; end if;
  insert into public.jogadores (sala_id, token, nome) values (v_sala, p_token, v_nome)
    returning id into v_jogador;
  update public.salas set lider_id = v_jogador where id = v_sala;
  return v_codigo;
end $$;

create or replace function public.entrar_sala(p_codigo text, p_token uuid, p_nome text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_nome text := public._limpar_nome(p_nome); s public.salas; j public.jogadores;
begin
  if p_token is null then raise exception 'SEM_TOKEN'; end if;
  s := public._achar_sala(p_codigo);
  select * into j from public.jogadores where sala_id = s.id and token = p_token;
  if j.removido then raise exception 'REMOVIDO'; end if;
  if exists (select 1 from public.jogadores where sala_id = s.id and not removido
              and lower(nome) = lower(v_nome) and token <> p_token)
  then raise exception 'NOME_REPETIDO'; end if;
  if j.id is not null then
    update public.jogadores set nome = v_nome, visto_em = now() where id = j.id;
  else
    if (select count(*) from public.jogadores where sala_id = s.id and not removido) >= 30
    then raise exception 'SALA_CHEIA'; end if;
    insert into public.jogadores (sala_id, token, nome) values (s.id, p_token, v_nome);
  end if;
  update public.salas set atividade = now() where id = s.id;
end $$;

-- Fotografia da sala. Cada celular chama de poucos em poucos segundos: também serve de "estou aqui".
create or replace function public._ms(t timestamptz) returns bigint
language sql immutable set search_path = '' as $$ select (extract(epoch from t) * 1000)::bigint; $$;

create or replace function public.estado_sala(p_codigo text, p_token uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.salas; j public.jogadores; v_total int;
begin
  select * into s from public.salas
   where codigo = p_codigo and atividade > now() - interval '2 hours';
  if not found then return jsonb_build_object('situacao', 'encerrada'); end if;

  select * into j from public.jogadores where sala_id = s.id and token = p_token;
  if j.removido then return jsonb_build_object('situacao', 'removido'); end if;
  if j.id is null and s.fase = 'final' then return jsonb_build_object('situacao', 'encerrada'); end if;
  if j.id is null then
    select count(*) into v_total from public.jogadores where sala_id = s.id and not removido;
    return jsonb_build_object('situacao', 'fora', 'codigo', s.codigo, 'total', v_total);
  end if;

  -- Sala encerrada com pontos: fica só o pódio final, por alguns minutos.
  if s.fase = 'final' then
    return jsonb_build_object('situacao', 'final', 'eu', j.id, 'viagem', s.viagem, 'ranking', public._ranking(s.id));
  end if;

  update public.jogadores set visto_em = now() where id = j.id;

  -- Líder sumido há mais de 1 minuto: a liderança passa adiante.
  if not exists (select 1 from public.jogadores where id = s.lider_id and not removido
                  and visto_em > now() - interval '1 minute') then
    perform 1 from public.salas where id = s.id for update;
    if not exists (select 1 from public.salas x join public.jogadores l on l.id = x.lider_id
                    where x.id = s.id and not l.removido and l.visto_em > now() - interval '1 minute')
    then perform public._passar_lideranca(s.id); end if;
    select * into s from public.salas where id = s.id;
  end if;

  -- O tempo acabou sem ninguém chegar.
  if s.fase = 'rodada' and s.termina_em <= now() then
    update public.salas set fase = 'recolhe', parou_em = termina_em
     where id = s.id and fase = 'rodada' and termina_em <= now();
    select * into s from public.salas where id = s.id;
  end if;

  -- Todas as respostas chegaram: começa a votação.
  if s.fase = 'recolhe' and s.parou_em + interval '4 seconds' <= now() then
    update public.salas set fase = 'avaliacao', categoria = 0 where id = s.id and fase = 'recolhe';
    select * into s from public.salas where id = s.id;
  end if;

  return jsonb_build_object(
    'situacao', 'dentro', 'codigo', s.codigo, 'fase', s.fase, 'eu', j.id, 'sou_lider', s.lider_id = j.id,
    'agora', public._ms(now()),
    'partida', case when s.fase <> 'espera' then jsonb_build_object(
      'viagem', s.viagem, 'parada', s.parada, 'rodada', s.rodada, 'letra', s.letra, 'lugar', s.lugar,
      'impacto', s.impacto, 'categorias', to_jsonb(s.categorias), 'comeca', public._ms(s.comeca_em),
      'termina', public._ms(s.termina_em), 'parou', public._ms(s.parou_em),
      'parou_por', (select nome from public.jogadores where id = s.parou_por),
      'minhas', (select respostas from public.respostas
                  where sala_id = s.id and rodada = s.rodada and jogador_id = j.id),
      -- As respostas dos outros só saem do banco na votação.
      'categoria', case when s.fase = 'avaliacao' then s.categoria end,
      'cartas', case when s.fase = 'avaliacao' then
        (select jsonb_agg(c order by c.ordem) from (
           select (array_agg(a.resposta order by a.ordem))[1] as resposta, a.chave, a.motivo, a.contra, a.eleitores, a.vale, a.pontos,
                  min(a.ordem) as ordem, jsonb_agg(a.nome order by a.ordem) as autores, bool_or(a.jogador_id = j.id) as minha,
                  exists (select 1 from public.votos v where v.sala_id = s.id and v.rodada = s.rodada
                           and v.categoria = s.categoria and v.chave = a.chave and v.jogador_id = j.id) as votei
             from public._avaliar(s.id) a
            group by a.chave, a.motivo, a.contra, a.eleitores, a.vale, a.pontos) c) end,
      'ranking', case when s.fase in ('placar', 'podio') then public._ranking(s.id) end) end,
    'jogadores', (select jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'lider', id = s.lider_id,
                     'conectado', visto_em > now() - interval '30 seconds') order by entrou_em)
                    from public.jogadores where sala_id = s.id and not removido));
end $$;

create or replace function public.sair_sala(p_codigo text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.salas := public._achar_sala(p_codigo); v_id uuid;
begin
  delete from public.jogadores where sala_id = s.id and token = p_token and not removido returning id into v_id;
  if v_id is null then return; end if;
  if not exists (select 1 from public.jogadores where sala_id = s.id and not removido) then
    delete from public.salas where id = s.id;
  elsif v_id = s.lider_id then
    perform public._passar_lideranca(s.id);
  end if;
end $$;

-- Conectado é bloqueado nesta sala. Quem já tinha caído só sai da lista e pode voltar.
create or replace function public.remover_jogador(p_codigo text, p_token uuid, p_jogador uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.salas := public._exigir_lider(p_codigo, p_token);
begin
  if p_jogador = s.lider_id then raise exception 'SO_O_LIDER'; end if;
  delete from public.jogadores where id = p_jogador and sala_id = s.id
    and not removido and visto_em <= now() - interval '30 seconds';
  if not found then
    update public.jogadores set removido = true where id = p_jogador and sala_id = s.id;
  end if;
end $$;

create or replace function public.encerrar_sala(p_codigo text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.salas := public._exigir_lider(p_codigo, p_token);
begin
  if exists (select 1 from public.resultados where sala_id = s.id) then
    -- Já teve pontos: todos veem o pódio final por 10 minutos, e depois a sala some.
    delete from public.respostas where sala_id = s.id;
    delete from public.votos where sala_id = s.id;
    update public.salas set fase = 'final', atividade = now() - interval '110 minutes' where id = s.id;
  else
    delete from public.salas where id = s.id;   -- apaga junto os jogadores e tudo da sala
  end if;
end $$;

-- O líder começa uma viagem: 4 categorias bíblicas (1 a 8) e 4 da nossa cara (11 a 18).
create or replace function public.comecar_viagem(p_codigo text, p_token uuid, p_tempo int, p_cabulosas boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.salas := public._exigir_lider(p_codigo, p_token);
begin
  if s.fase not in ('espera', 'podio') then return; end if;
  update public.salas set   -- sem tempo informado, continua com as mesmas opções
    viagem = viagem + 1, parada = 0, cabulosas = coalesce(p_cabulosas, cabulosas),
    tempo = case when p_tempo is null then tempo when p_tempo in (90, 120, 180) then p_tempo else 120 end,
    categorias = array(select c from generate_series(1, 8) c order by random() limit 4)
              || array(select c from generate_series(11, 18) c order by random() limit 4)
  where id = s.id;
  perform public._nova_rodada(s.id);
end $$;

-- Guarda o que a pessoa já escreveu. Vale durante a rodada e até 4 segundos depois da parada.
create or replace function public.guardar_respostas(p_codigo text, p_token uuid, p_rodada int, p_respostas jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.salas; v_id uuid;
begin
  select * into s from public.salas where codigo = p_codigo;
  if not found or s.rodada <> p_rodada or s.fase not in ('rodada', 'recolhe') or now() < s.comeca_em
     or now() > coalesce(s.parou_em, s.termina_em) + interval '4 seconds' then return; end if;
  select id into v_id from public.jogadores where sala_id = s.id and token = p_token and not removido;
  if v_id is null then return; end if;
  insert into public.respostas values (s.id, p_rodada, v_id, public._limpar_respostas(p_respostas))
    on conflict (sala_id, rodada, jogador_id) do update set respostas = excluded.respostas;
end $$;

-- CHEGUEI! Só vale com tudo preenchido e com a letra certa. O primeiro que chega trava a rodada.
create or replace function public.cheguei(p_codigo text, p_token uuid, p_rodada int, p_respostas jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare s public.salas := public._achar_sala(p_codigo); v_id uuid; v jsonb := public._limpar_respostas(p_respostas);
begin
  if s.fase <> 'rodada' or s.rodada <> p_rodada or now() < s.comeca_em or now() >= s.termina_em then return false; end if;
  select id into v_id from public.jogadores where sala_id = s.id and token = p_token and not removido;
  if v_id is null then raise exception 'REMOVIDO'; end if;
  if exists (select 1 from generate_series(0, 7) i
              where char_length(v ->> i) < 2 or left(public._normal(v ->> i), 1) <> lower(s.letra)
                 or (s.categorias[i + 1] = 15 and public._normal(v ->> i) = public._normal(s.lugar)))
  then raise exception 'FALTA_RESPOSTA'; end if;
  insert into public.respostas values (s.id, p_rodada, v_id, v)
    on conflict (sala_id, rodada, jogador_id) do update set respostas = excluded.respostas;
  update public.salas set fase = 'recolhe', parou_em = now(), parou_por = v_id, atividade = now() where id = s.id;
  update public.jogadores set chegueis = chegueis + 1 where id = v_id;
  return true;
end $$;

-- Cada um diz se a resposta vale. Ninguém vota na própria.
create or replace function public.votar(p_codigo text, p_token uuid, p_rodada int, p_categoria int, p_chave text, p_contra boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.salas; v_id uuid;
begin
  select * into s from public.salas where codigo = p_codigo for share;
  if not found or s.fase <> 'avaliacao' or s.rodada <> p_rodada or s.categoria <> p_categoria then return; end if;
  select id into v_id from public.jogadores where sala_id = s.id and token = p_token and not removido;
  if v_id is null then return; end if;
  if p_contra then
    insert into public.votos
      select s.id, s.rodada, s.categoria, p_chave, v_id
       where exists (select 1 from public._avaliar(s.id) a where a.chave = p_chave and a.motivo is null)
         and not exists (select 1 from public._avaliar(s.id) a where a.chave = p_chave and a.jogador_id = v_id)
      on conflict do nothing;
  else
    delete from public.votos where sala_id = s.id and rodada = s.rodada and categoria = s.categoria
       and chave = p_chave and jogador_id = v_id;
  end if;
end $$;

-- O líder fecha a categoria: os pontos ficam gravados e vem a próxima. Depois da 8ª, o placar.
create or replace function public.fechar_categoria(p_codigo text, p_token uuid, p_rodada int, p_categoria int) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.salas := public._exigir_lider(p_codigo, p_token);
begin
  if s.fase <> 'avaliacao' or s.rodada <> p_rodada or s.categoria <> p_categoria then return; end if;
  insert into public.resultados
    select s.id, s.viagem, s.rodada, s.categoria, a.jogador_id, a.pontos from public._avaliar(s.id) a
    on conflict do nothing;
  if s.categoria < 7 then update public.salas set categoria = categoria + 1, atividade = now() where id = s.id;
  else update public.salas set fase = 'placar', atividade = now() where id = s.id; end if;
end $$;

-- O líder segue viagem. Depois da 7ª parada, o pódio.
create or replace function public.proxima_parada(p_codigo text, p_token uuid, p_rodada int) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.salas := public._exigir_lider(p_codigo, p_token);
begin
  if s.fase <> 'placar' or s.rodada <> p_rodada then return; end if;
  delete from public.respostas where sala_id = s.id;
  delete from public.votos where sala_id = s.id;
  if s.parada < 7 then perform public._nova_rodada(s.id);
  else update public.salas set fase = 'podio', atividade = now() where id = s.id; end if;
end $$;

-- Do pódio de volta para a sala, sem perder os pontos: para chamar mais gente ou mudar o tempo.
create or replace function public.voltar_sala(p_codigo text, p_token uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.salas := public._exigir_lider(p_codigo, p_token);
begin
  if s.fase = 'podio' then update public.salas set fase = 'espera', parada = 0, atividade = now() where id = s.id; end if;
end $$;

-- ---------- Permissões ----------
revoke execute on function
  public._limpar_nome(text), public._achar_sala(text), public._passar_lideranca(uuid), public._exigir_lider(text, uuid),
  public._normal(text), public._limpar_respostas(jsonb), public._nova_rodada(uuid), public._ms(timestamptz),
  public._avaliar(uuid), public._ranking(uuid)
  from public, anon, authenticated;
revoke execute on function
  public.criar_sala(uuid, text), public.entrar_sala(text, uuid, text), public.estado_sala(text, uuid),
  public.sair_sala(text, uuid), public.remover_jogador(text, uuid, uuid), public.encerrar_sala(text, uuid),
  public.comecar_viagem(text, uuid, int, boolean), public.guardar_respostas(text, uuid, int, jsonb),
  public.cheguei(text, uuid, int, jsonb), public.proxima_parada(text, uuid, int),
  public.votar(text, uuid, int, int, text, boolean), public.fechar_categoria(text, uuid, int, int), public.voltar_sala(text, uuid)
  from public;
grant execute on function
  public.criar_sala(uuid, text), public.entrar_sala(text, uuid, text), public.estado_sala(text, uuid),
  public.sair_sala(text, uuid), public.remover_jogador(text, uuid, uuid), public.encerrar_sala(text, uuid),
  public.comecar_viagem(text, uuid, int, boolean), public.guardar_respostas(text, uuid, int, jsonb),
  public.cheguei(text, uuid, int, jsonb), public.proxima_parada(text, uuid, int),
  public.votar(text, uuid, int, int, text, boolean), public.fechar_categoria(text, uuid, int, int), public.voltar_sala(text, uuid)
  to anon, authenticated;
