create table products (id uuid primary key, name text);
alter table products enable row level security;
create policy "Everyone sees products" on products for select using (true);

create table orders (id uuid primary key, user_id uuid, status text);

create table reviews (id uuid primary key, user_id uuid, text text);
alter table reviews enable row level security;
create policy "Reviews" on reviews using (true);

create table messages (id uuid primary key, text text);
alter table messages enable row level security;
create policy "Form" on messages for insert with check (true);

create table subscribers (id uuid primary key, email text);
revoke all on subscribers from anon, authenticated;
