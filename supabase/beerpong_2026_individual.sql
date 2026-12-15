-- =====================================================================
--  Beer pong 2026 INDIVIDUAL (de a 1): 4 grupos (3, 3, 3 y 4), pasan los 2 primeros
--  de cada grupo a cuartos, después semis y final. Sin comodín.
--  Los equipos de la llave se arman solos en la app a partir de las etiquetas
--  ('1° A' = primero del Grupo A, 'Gan. Cuartos 1' = ganador de ese partido).
-- =====================================================================
delete from public.bp_matches where year = 2026;
update public.bp_config set comodin_id = null, partner_id = null where year = 2026;
insert into public.bp_matches (year, sort_order, stage, starts_at, label_a, label_b, team_a, team_b) values
  (2026, 1, 'Grupo A', '17:00', 'A1', 'A2', array(select id from public.members where name = 'Juani'), array(select id from public.members where name = 'Marcos')),
  (2026, 2, 'Grupo B', '17:05', 'B1', 'B2', array(select id from public.members where name = 'Cobayo'), array(select id from public.members where name = 'Chino')),
  (2026, 3, 'Grupo C', '17:10', 'C1', 'C2', array(select id from public.members where name = 'Gabi'), array(select id from public.members where name = 'Colo')),
  (2026, 4, 'Grupo D', '17:15', 'D1', 'D2', array(select id from public.members where name = 'Fede'), array(select id from public.members where name = 'Mateo')),
  (2026, 5, 'Grupo D', '17:20', 'D3', 'D4', array(select id from public.members where name = 'Peño'), array(select id from public.members where name = 'Alejo')),
  (2026, 6, 'Grupo A', '17:25', 'A1', 'A3', array(select id from public.members where name = 'Juani'), array(select id from public.members where name = 'Paipe')),
  (2026, 7, 'Grupo B', '17:30', 'B1', 'B3', array(select id from public.members where name = 'Cobayo'), array(select id from public.members where name = 'Waton')),
  (2026, 8, 'Grupo C', '17:35', 'C1', 'C3', array(select id from public.members where name = 'Gabi'), array(select id from public.members where name = 'Aleman')),
  (2026, 9, 'Grupo D', '17:40', 'D1', 'D3', array(select id from public.members where name = 'Fede'), array(select id from public.members where name = 'Peño')),
  (2026, 10, 'Grupo D', '17:45', 'D2', 'D4', array(select id from public.members where name = 'Mateo'), array(select id from public.members where name = 'Alejo')),
  (2026, 11, 'Grupo A', '17:50', 'A2', 'A3', array(select id from public.members where name = 'Marcos'), array(select id from public.members where name = 'Paipe')),
  (2026, 12, 'Grupo B', '17:55', 'B2', 'B3', array(select id from public.members where name = 'Chino'), array(select id from public.members where name = 'Waton')),
  (2026, 13, 'Grupo C', '18:00', 'C2', 'C3', array(select id from public.members where name = 'Colo'), array(select id from public.members where name = 'Aleman')),
  (2026, 14, 'Grupo D', '18:05', 'D1', 'D4', array(select id from public.members where name = 'Fede'), array(select id from public.members where name = 'Alejo')),
  (2026, 15, 'Grupo D', '18:10', 'D2', 'D3', array(select id from public.members where name = 'Mateo'), array(select id from public.members where name = 'Peño')),
  (2026, 16, 'Cuartos 1', '18:15', '1° A', '2° B', '{}', '{}'),
  (2026, 17, 'Cuartos 2', '18:20', '1° C', '2° D', '{}', '{}'),
  (2026, 18, 'Cuartos 3', '18:25', '1° B', '2° A', '{}', '{}'),
  (2026, 19, 'Cuartos 4', '18:30', '1° D', '2° C', '{}', '{}'),
  (2026, 20, 'Semi 1', '18:35', 'Gan. Cuartos 1', 'Gan. Cuartos 2', '{}', '{}'),
  (2026, 21, 'Semi 2', '18:40', 'Gan. Cuartos 3', 'Gan. Cuartos 4', '{}', '{}'),
  (2026, 22, 'Final', '18:50', 'Gan. Semi 1', 'Gan. Semi 2', '{}', '{}');
