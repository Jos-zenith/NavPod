-- Demo devices (mock peripherals in v0.1). Idempotent.
insert into devices (id, label, host_version)
values
  ('00000000-0000-0000-0000-000000000001', 'Demo Unit 01', null),
  ('00000000-0000-0000-0000-000000000002', 'Bench Unit 02', null)
on conflict (id) do nothing;
