alter table public.broker_accounts
  add column if not exists metaapi_account_id text;

create unique index if not exists broker_accounts_metaapi_account_id_unique
  on public.broker_accounts (metaapi_account_id)
  where metaapi_account_id is not null;

comment on column public.broker_accounts.metaapi_account_id is
  'Server-side MetaApi account ID associated with this user-owned broker account.';