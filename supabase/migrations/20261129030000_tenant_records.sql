-- Roadmap C2: tenants as records.
--
-- 1. tenants: the people who rent a home or a room, as organisation-wide
--    records (D-7) that can be reused across tenancies. Never deleted by
--    the app: archived instead. "Remove personal details" (data rights)
--    replaces the name, clears the rest and sets details_removed_at.
-- 2. tenancy_tenants: who is on each tenancy. One lead tenant per tenancy
--    (D-1); joint tenants can be added later without another migration.
-- 3. Copies the tenants typed on existing tenancies into records and links
--    each tenancy to its record as the lead tenant. One record per
--    organisation for each distinct name + email + phone (compared without
--    case and spaces), so two different people are never merged. Tenancies
--    whose details were removed each get their own record, archived, with
--    details_removed_at set.
-- 4. The old tenancies.tenant_name, tenant_phone and tenant_email columns
--    stay until a later clean-up item. Triggers keep them equal to the lead
--    tenant's record, so pages and downloads that still read them show the
--    same thing as the tenant record.
--
-- Row-level security, in this file: everyone in the organisation reads;
-- managers and above add and change tenant records and add links; only
-- owners delete (the app never does: it archives, and links are history).
-- Composite foreign keys mean a link can never join a tenancy and a tenant
-- from different organisations. Nothing here loosens an existing policy.
--
-- Apply after every earlier migration (including the pending
-- 20261123030000 to 20261128030000: the policies use private.has_org_role
-- from 20261124030000). The app code that goes with this is on the `next`
-- branch.

-- ---------------------------------------------------------------------------
-- 1. Tenant records
-- ---------------------------------------------------------------------------
create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  full_name text not null
    check (char_length(btrim(full_name)) between 1 and 200),
  email text check (email is null or char_length(email) between 3 and 254),
  phone text check (phone is null or char_length(phone) between 1 and 100),
  address_line1 text check (address_line1 is null or char_length(address_line1) <= 200),
  address_line2 text check (address_line2 is null or char_length(address_line2) <= 200),
  city text check (city is null or char_length(city) <= 100),
  postcode text check (postcode is null or char_length(postcode) <= 10),
  notes text check (notes is null or char_length(notes) <= 2000),
  archived_at timestamptz,
  -- Set when their personal details were removed at their request.
  details_removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Target for the composite foreign key from tenancy_tenants.
  unique (id, organisation_id)
);

comment on table public.tenants is
  'Tenants (roadmap C2): people who rent a home or a room. Organisation-wide records linked to tenancies through tenancy_tenants. Archived, never deleted by the app.';

create trigger set_updated_at before update on public.tenants
  for each row execute function private.set_updated_at();

-- Lists are by organisation, sorted by name.
create index tenants_organisation_name_idx
  on public.tenants (organisation_id, full_name);

-- ---------------------------------------------------------------------------
-- 2. Who is on each tenancy
-- ---------------------------------------------------------------------------
create table public.tenancy_tenants (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  tenancy_id uuid not null,
  tenant_id uuid not null,
  -- The lead tenant (D-1). At most one per tenancy (index below).
  is_lead boolean not null default true,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenancy_id, tenant_id),
  foreign key (tenancy_id, organisation_id)
    references public.tenancies (id, organisation_id) on delete cascade,
  -- NO ACTION keeps the history: a tenant on a tenancy cannot be deleted.
  foreign key (tenant_id, organisation_id)
    references public.tenants (id, organisation_id) on delete no action
);

comment on table public.tenancy_tenants is
  'Who is on each tenancy (roadmap C2, D-1): a lead tenant, and later any joint tenants. Rows are history: never changed, and only owners can delete them.';

create unique index tenancy_tenants_one_lead_idx
  on public.tenancy_tenants (tenancy_id) where is_lead;
create index tenancy_tenants_organisation_id_idx
  on public.tenancy_tenants (organisation_id);
create index tenancy_tenants_tenant_id_idx
  on public.tenancy_tenants (tenant_id);
create index tenancy_tenants_created_by_idx
  on public.tenancy_tenants (created_by);
-- (tenancy_id, tenant_id) is covered by the unique index.

-- ---------------------------------------------------------------------------
-- 3. Copy existing tenants into records
-- ---------------------------------------------------------------------------
create temporary table tenant_copy (
  tenancy_id uuid primary key,
  organisation_id uuid not null,
  created_at timestamptz not null,
  full_name text not null,
  email text,
  phone text,
  removed boolean not null,
  match_key text not null,
  tenant_id uuid
);

insert into tenant_copy (
  tenancy_id, organisation_id, created_at, full_name, email, phone, removed,
  match_key
)
select
  t.id,
  t.organisation_id,
  t.created_at,
  left(btrim(t.tenant_name), 200),
  case
    when char_length(btrim(coalesce(t.tenant_email, ''))) between 3 and 254
      then btrim(t.tenant_email)
  end,
  nullif(left(btrim(coalesce(t.tenant_phone, '')), 100), ''),
  -- The same words as REMOVED_TENANT_NAME in src/lib/validation/data-rights.ts.
  t.tenant_name = 'Former tenant (details removed)'
    and t.tenant_phone is null
    and t.tenant_email is null,
  ''
from public.tenancies t;

update tenant_copy
set match_key = case
  -- Removed details are never merged with anyone.
  when removed then 'removed|' || tenancy_id::text
  else lower(full_name)
    || '|' || lower(coalesce(email, ''))
    || '|' || regexp_replace(coalesce(phone, ''), '\s', '', 'g')
end;

-- One new id for each tenant (organisation + match key).
update tenant_copy c
set tenant_id = g.tenant_id
from (
  select organisation_id, match_key, gen_random_uuid() as tenant_id
  from tenant_copy
  group by organisation_id, match_key
) g
where g.organisation_id = c.organisation_id
  and g.match_key = c.match_key;

-- The record takes its details from that tenant's newest tenancy.
insert into public.tenants (
  id, organisation_id, full_name, email, phone, archived_at,
  details_removed_at, created_at
)
select distinct on (tenant_id)
  tenant_id,
  organisation_id,
  full_name,
  email,
  phone,
  case when removed then now() end,
  case when removed then now() end,
  created_at
from tenant_copy
order by tenant_id, created_at desc;

-- Every tenancy gets its tenant as the lead tenant.
insert into public.tenancy_tenants (
  organisation_id, tenancy_id, tenant_id, is_lead, created_by, created_at
)
select organisation_id, tenancy_id, tenant_id, true, null::uuid, created_at
from tenant_copy;

-- A merged record took its details from the newest tenancy; older
-- tenancies of the same person now show the same (they only differed in
-- case or spaces).
update public.tenancies t
set
  tenant_name = r.full_name,
  tenant_phone = r.phone,
  tenant_email = r.email
from tenant_copy c
join public.tenants r on r.id = c.tenant_id
where c.tenancy_id = t.id
  and (t.tenant_name, t.tenant_phone, t.tenant_email)
    is distinct from (r.full_name, r.phone, r.email);

drop table tenant_copy;

-- ---------------------------------------------------------------------------
-- 4. Keep the old tenancy columns equal to the lead tenant's record
-- ---------------------------------------------------------------------------
-- Runs as the person making the change (not security definer), so row-level
-- security still applies: only managers and above can change tenants, and
-- they can change tenancies too.
create function private.sync_tenant_to_tenancies()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.tenancies t
  set
    tenant_name = new.full_name,
    tenant_phone = new.phone,
    tenant_email = new.email
  from public.tenancy_tenants tt
  where tt.tenant_id = new.id
    and tt.is_lead
    and tt.organisation_id = new.organisation_id
    and t.id = tt.tenancy_id
    and t.organisation_id = new.organisation_id
    and (t.tenant_name, t.tenant_phone, t.tenant_email)
      is distinct from (new.full_name, new.phone, new.email);
  return null;
end;
$$;

create trigger sync_tenant_to_tenancies
  after update of full_name, phone, email on public.tenants
  for each row execute function private.sync_tenant_to_tenancies();

create function private.sync_lead_tenant_to_tenancy()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.tenancies t
  set
    tenant_name = r.full_name,
    tenant_phone = r.phone,
    tenant_email = r.email
  from public.tenants r
  where r.id = new.tenant_id
    and r.organisation_id = new.organisation_id
    and t.id = new.tenancy_id
    and t.organisation_id = new.organisation_id
    and (t.tenant_name, t.tenant_phone, t.tenant_email)
      is distinct from (r.full_name, r.phone, r.email);
  return null;
end;
$$;

create trigger sync_lead_tenant_to_tenancy
  after insert on public.tenancy_tenants
  for each row when (new.is_lead)
  execute function private.sync_lead_tenant_to_tenancy();

revoke all on function private.sync_tenant_to_tenancies() from public, anon;
revoke all on function private.sync_lead_tenant_to_tenancy() from public, anon;

-- ---------------------------------------------------------------------------
-- 5. Privileges and row-level security
-- ---------------------------------------------------------------------------
revoke all on table public.tenants, public.tenancy_tenants
  from anon, authenticated;

grant select, insert, update, delete on table public.tenants
  to authenticated;
-- Links are added (and, by owners only, removed), never changed.
grant select, insert, delete on table public.tenancy_tenants
  to authenticated;
grant all on table public.tenants, public.tenancy_tenants
  to service_role;

alter table public.tenants enable row level security;
alter table public.tenancy_tenants enable row level security;

-- Tenant records.
create policy "Members can view tenant records"
  on public.tenants for select to authenticated
  using (private.is_org_member(organisation_id));

create policy "Managers and above can add tenant records"
  on public.tenants for insert to authenticated
  with check (private.has_org_role(organisation_id, 'manager'));

create policy "Managers and above can update tenant records"
  on public.tenants for update to authenticated
  using (private.has_org_role(organisation_id, 'manager'))
  with check (private.has_org_role(organisation_id, 'manager'));

-- Same as every other business table: deletes are owner-only. The app
-- archives tenants instead.
create policy "Owners can delete tenant records"
  on public.tenants for delete to authenticated
  using (private.is_org_owner(organisation_id));

-- Who is on each tenancy.
create policy "Members can view tenancy tenants"
  on public.tenancy_tenants for select to authenticated
  using (private.is_org_member(organisation_id));

create policy "Managers and above can add tenancy tenants"
  on public.tenancy_tenants for insert to authenticated
  with check (
    private.has_org_role(organisation_id, 'manager')
    and created_by = (select auth.uid())
  );

create policy "Owners can remove tenancy tenants"
  on public.tenancy_tenants for delete to authenticated
  using (private.is_org_owner(organisation_id));
