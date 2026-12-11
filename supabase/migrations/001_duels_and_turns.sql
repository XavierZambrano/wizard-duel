-- Wizard Duel: duels, turns and the Grand Grimoire.
-- Paste into the Supabase SQL editor and run once.
-- Only the server writes and reads, using the secret key (which bypasses row-level security).
-- RLS is on with no policies, so the public (anon / publishable) key can't read or write anything.

create table if not exists public.duels (
  id uuid primary key,
  created_at timestamptz not null default now(),
  player_name text not null,
  enemy_name text not null,
  enemy_personality text not null,
  player_hp int not null,
  player_mana int not null,
  enemy_hp int not null,
  enemy_mana int not null,
  turn int not null default 0,
  status text not null default 'active' check (status in ('active', 'won', 'lost', 'draw')),
  visitor_id uuid,
  updated_at timestamptz not null default now()
);

create table if not exists public.turns (
  id uuid primary key,
  duel_id uuid not null references public.duels (id) on delete cascade,
  turn_number int not null,
  created_at timestamptz not null default now(),
  player_spell_text text not null,
  arbiter_verdict text not null,
  arbiter_mood text not null check (arbiter_mood in ('delighted', 'neutral', 'bored', 'wrathful')),
  player_result jsonb not null, -- includes the visual description
  enemy_result jsonb,
  -- A turn can only be played once: this is what stops replayed duel tokens.
  unique (duel_id, turn_number)
);

create index if not exists turns_duel_id_idx on public.turns (duel_id);
create index if not exists duels_status_idx on public.duels (status);

alter table public.duels enable row level security;
alter table public.turns enable row level security;

-- The Grand Grimoire: spells that landed in duels the apprentice won, strongest first.
-- security_invoker keeps RLS in force, so only the server can read it too.
create or replace view public.grand_grimoire
with (security_invoker = true) as
select
  t.id,
  t.created_at,
  t.player_spell_text as spell_text,
  t.player_result ->> 'name' as spell_name,
  (t.player_result ->> 'power')::int as power,
  t.player_result -> 'visual' ->> 'glyph' as glyph,
  t.player_result ->> 'element' as element,
  t.arbiter_verdict,
  t.arbiter_mood,
  d.enemy_name
from public.turns t
join public.duels d on d.id = t.duel_id
where d.status = 'won'
  and coalesce((t.player_result ->> 'fizzled')::boolean, false) = false
  and coalesce((t.player_result ->> 'cheat')::boolean, false) = false;
