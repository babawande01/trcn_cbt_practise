do $$
declare
  target_user_id uuid;
begin
  select id
  into target_user_id
  from auth.users
  where lower(email) = lower('babawande01@gmail.com');

  if target_user_id is null then
    raise exception 'No Supabase Auth user found for the email in promote_admin.sql';
  end if;

  insert into public.user_roles (user_id, role)
  values (target_user_id, 'admin')
  on conflict (user_id) do update set role = excluded.role;
end;
$$;
