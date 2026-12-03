-- Only the Watchify server may call this RPC. It authenticates collectors and
-- the Talia connector independently, then supplies the actor, never the client.
create schema collector_exchange;
revoke all on schema collector_exchange from public, anon, authenticated;

create table collector_exchange.listings (
  seq bigint generated always as identity primary key,
  id uuid not null unique, owner_id uuid not null, piece text not null,
  audience text not null check (audience in ('collectors','dealers','both')),
  asking integer not null check (asking between 1 and 1000000000),
  contact text not null, watch jsonb not null,
  status text not null default 'open' check (status in ('open','withdrawn','reserved')),
  created_at timestamptz not null default now()
);
create unique index one_listing_per_piece on collector_exchange.listings(owner_id,piece) where status <> 'withdrawn';
create index collector_owner_listings on collector_exchange.listings(owner_id,seq desc);
create index collector_open_listings on collector_exchange.listings(seq desc) where status='open';

create table collector_exchange.bids (
  id uuid primary key, listing_id uuid not null references collector_exchange.listings(id),
  kind text not null check (kind in ('collector','dealer')), bidder_id uuid not null,
  label text not null, contact text not null, amount integer not null check (amount between 1 and 1000000000),
  status text not null default 'pending' check (status in ('pending','accepted','declined','withdrawn','closed')),
  created_at timestamptz not null default now(), unique(listing_id,kind,bidder_id)
);
create index collector_sent_bids on collector_exchange.bids(kind,bidder_id,listing_id);
create unique index one_accepted_bid on collector_exchange.bids(listing_id) where status='accepted';

create table collector_exchange.vision_usage (
  owner_id uuid primary key, since timestamptz not null, uses integer not null
);
revoke all on all tables in schema collector_exchange from public, anon, authenticated;

create function public.watchify_exchange(p_kind text, p_actor uuid, p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,collector_exchange as $$
declare
  lot listings%rowtype;
  bid bids%rowtype;
  rows_json jsonb;
  allowed boolean;
  new_id uuid;
begin
  if p_actor is null or p_kind not in ('dealer','collector') or p_kind is null then
    raise exception 'ACTOR_INVALID'; end if;

  if p_action='vision' and p_kind='collector' then
    insert into vision_usage values (p_actor,now(),1) on conflict(owner_id) do update
      set uses=case when vision_usage.since <= now()-interval '1 hour' then 1 else vision_usage.uses+1 end,
          since=case when vision_usage.since <= now()-interval '1 hour' then now() else vision_usage.since end
      where vision_usage.since <= now()-interval '1 hour' or vision_usage.uses < 6;
    if not found then raise exception 'VISION_LIMIT'; end if;
    return '{}'::jsonb;
  end if;

  if p_action in ('browse','mine','sent') then
    select coalesce(jsonb_agg(doc order by seq desc),'[]'::jsonb) into rows_json from (
      select l.seq, jsonb_build_object(
        'id',l.id,'cursor',l.seq,'watch',l.watch,'asking',l.asking,'audience',l.audience,
        'status',l.status,'owned',l.owner_id=p_actor and p_kind='collector','date',l.created_at,
        'offers',(select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'kind',b.kind,'label',b.label,
          'amount',b.amount,'status',b.status,'date',b.created_at,'contact',case when b.status='accepted'
            then case when l.owner_id=p_actor and p_kind='collector' then b.contact else l.contact end end)
          order by b.created_at desc,b.id),'[]'::jsonb) from bids b where b.listing_id=l.id and
          ((p_kind='collector' and l.owner_id=p_actor) or (b.kind=p_kind and b.bidder_id=p_actor)))) doc
      from listings l where (not (p_data ? 'before') or l.seq < (p_data->>'before')::bigint) and
        ((p_action='mine' and p_kind='collector' and l.owner_id=p_actor)
        or (p_action='sent' and exists(select 1 from bids b where b.listing_id=l.id and b.kind=p_kind and b.bidder_id=p_actor))
        or (p_action='browse' and l.status='open' and (p_kind<>'collector' or l.owner_id<>p_actor)
          and (not (p_data ? 'maximum') or l.asking <= (p_data->>'maximum')::int)
          and (not (p_data ? 'query') or strpos(lower(concat_ws(' ',l.watch->>'brand',l.watch->>'model',l.watch->>'reference')),lower(p_data->>'query'))>0)
          and (l.audience='both' or l.audience=case when p_kind='dealer' then 'dealers' else 'collectors' end)))
      order by l.seq desc limit 13
    ) page;
    return jsonb_build_object('items',(select coalesce(jsonb_agg(value order by ord),'[]'::jsonb)
        from jsonb_array_elements(rows_json) with ordinality as t(value,ord) where ord<=12),
        'next',case when jsonb_array_length(rows_json)>12 then rows_json->11->'cursor' end);
  end if;

  if p_action='publish' and p_kind='collector' then
    new_id:=(p_data->>'id')::uuid;
    perform pg_advisory_xact_lock(hashtextextended(p_actor::text,0));
    select * into lot from listings where id=new_id;
    if found then
      if lot.owner_id=p_actor and lot.piece=p_data->>'piece' and lot.asking=(p_data->>'asking')::int
        and lot.audience=p_data->>'audience' and lot.watch=p_data->'watch' and lot.contact=p_data->>'contact' then
        return jsonb_build_object('id',lot.id,'status',lot.status); end if;
      raise exception 'TERMS_CHANGED'; end if;
    if (select count(*) from listings where owner_id=p_actor and (status='open' or created_at>now()-interval '1 day'))>=100
      then raise exception 'LISTING_LIMIT'; end if;
    insert into listings(id,owner_id,piece,audience,asking,contact,watch)
      values(new_id,p_actor,p_data->>'piece',p_data->>'audience',(p_data->>'asking')::int,p_data->>'contact',p_data->'watch');
    return jsonb_build_object('id',new_id,'status','open');
  end if;

  -- All writers take the listing lock before inspecting/changing its bids.
  select * into lot from listings where id=(p_data->>'listing')::uuid for update;
  if not found then raise exception 'LOT_UNAVAILABLE'; end if;
  if p_action in ('withdrawListing','accept','decline') then
    if p_kind<>'collector' or lot.owner_id<>p_actor then raise exception 'LOT_UNAVAILABLE'; end if;
    if p_action='withdrawListing' then
      if lot.status='reserved' then raise exception 'LOT_CLOSED'; end if;
      update listings set status='withdrawn' where id=lot.id;
      update bids set status='closed' where listing_id=lot.id and status='pending';
      return jsonb_build_object('status','withdrawn');
    end if;
    select * into bid from bids where id=(p_data->>'offer')::uuid and listing_id=lot.id;
    if not found then raise exception 'BID_UNAVAILABLE'; end if;
    if bid.status=(case when p_action='accept' then 'accepted' else 'declined' end) then
      return jsonb_build_object('status',bid.status); end if;
    if lot.status<>'open' or bid.status<>'pending' then raise exception 'LOT_CLOSED'; end if;
    if p_action='accept' then
      update listings set status='reserved' where id=lot.id;
      update bids set status=case when id=bid.id then 'accepted' else 'closed' end
        where listing_id=lot.id and status='pending';
      return jsonb_build_object('status','accepted');
    end if;
    update bids set status='declined' where id=bid.id;
    return jsonb_build_object('status','declined');
  end if;
  allowed:=lot.audience='both' or lot.audience=case when p_kind='dealer' then 'dealers' else 'collectors' end;
  if not allowed or (p_kind='collector' and lot.owner_id=p_actor) then raise exception 'LOT_UNAVAILABLE'; end if;
  select * into bid from bids where listing_id=lot.id and kind=p_kind and bidder_id=p_actor;
  if p_action='withdrawBid' then
    if not found or bid.id<>(p_data->>'offer')::uuid then raise exception 'BID_UNAVAILABLE'; end if;
    if bid.status not in ('pending','withdrawn') then raise exception 'LOT_CLOSED'; end if;
    update bids set status='withdrawn' where id=bid.id;
    return jsonb_build_object('status','withdrawn');
  end if;
  if p_action='bid' then
    if bid.id is not null then
      if bid.id=(p_data->>'id')::uuid and bid.amount=(p_data->>'amount')::int and bid.contact=p_data->>'contact'
        then return jsonb_build_object('id',bid.id,'status',bid.status); end if;
      raise exception 'ALREADY_BID'; end if;
    if lot.status<>'open' then raise exception 'LOT_CLOSED'; end if;
    if (select count(*) from bids where listing_id=lot.id)>=60 then raise exception 'BID_LIMIT'; end if;
    insert into bids(id,listing_id,kind,bidder_id,label,contact,amount) values
      ((p_data->>'id')::uuid,lot.id,p_kind,p_actor,p_data->>'label',p_data->>'contact',(p_data->>'amount')::int);
    return jsonb_build_object('id',p_data->>'id','status','pending');
  end if;
  raise exception 'ACTION_INVALID';
end $$;
revoke all on function public.watchify_exchange(text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.watchify_exchange(text,uuid,text,jsonb) to service_role;
