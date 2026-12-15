-- Run this AFTER importing keywords_seed.csv into public.keyword_pool.

-- Return the keyword already assigned to this browser/device ID, if any.
create or replace function public.get_my_keyword(p_client_id uuid)
returns text
language sql
security definer
set search_path = public
as $$
  select keyword from public.keyword_pool where claimed_by = p_client_id limit 1;
$$;

-- Atomically reserve one unclaimed keyword. FOR UPDATE SKIP LOCKED
-- prevents two concurrent requests from receiving the same keyword.
create or replace function public.claim_next_keyword(p_client_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_keyword text;
  v_remaining bigint;
begin
  -- Serialize requests using the same browser/device ID (including multiple tabs).
  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text, 0));

  -- Idempotency: repeated clicks from the same browser return its old claim.
  select keyword into v_keyword
  from public.keyword_pool
  where claimed_by = p_client_id
  limit 1;

  if v_keyword is null then
    update public.keyword_pool
       set claimed_by = p_client_id, claimed_at = now()
     where id = (
       select id
       from public.keyword_pool
       where claimed_by is null
       order by id
       for update skip locked
       limit 1
     )
     returning keyword into v_keyword;
  end if;

  select count(*) into v_remaining
  from public.keyword_pool
  where claimed_by is null;

  return jsonb_build_object('keyword', v_keyword, 'remaining', v_remaining);
end;
$$;

create or replace function public.get_remaining_keywords()
returns bigint
language sql
security definer
set search_path = public
as $$
  select count(*) from public.keyword_pool where claimed_by is null;
$$;

revoke all on function public.get_my_keyword(uuid) from public;
revoke all on function public.claim_next_keyword(uuid) from public;
revoke all on function public.get_remaining_keywords() from public;
grant execute on function public.get_my_keyword(uuid) to anon, authenticated;
grant execute on function public.claim_next_keyword(uuid) to anon, authenticated;
grant execute on function public.get_remaining_keywords() to anon, authenticated;

-- Optional sanity check: should return the number of imported keywords.
select count(*) as total_keywords,
       count(*) filter (where claimed_by is null) as available_keywords,
       count(*) filter (where claimed_by is not null) as claimed_keywords
from public.keyword_pool;
