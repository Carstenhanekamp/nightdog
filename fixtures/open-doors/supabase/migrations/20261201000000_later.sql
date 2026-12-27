-- Made after Supabase stopped opening new tables by itself.
create table audit (id uuid primary key, text text);
