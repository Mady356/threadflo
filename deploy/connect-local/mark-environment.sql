-- Run only against the Connect database, after research migrations.
-- Do not run this on the research database.
insert into research.store_meta(key, value) values ('integration_environment', 'connect')
on conflict (key) do update set value = excluded.value
where research.store_meta.value = 'research';
