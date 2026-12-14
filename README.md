# LBDP Awards 🏆

App web para celular para votar los premios LBDP todos los años.

- **Votar**: elegís el año, votás cada premio y podés editar tus votos mientras la votación esté abierta. El voto es anónimo.
- **Mis votos**: tu historial de votos desde 2026. Se oculta con el ojito.
- **Histórico**: ganadores por año, por premio (quién lo ganó más y quién nunca) y un ranking general.
- **Beer pong**: torneo del LBDP Day. MVP por vasos embocados, partidos (los anotadores cargan vasos con +/− y marcan ganador) y tabla de grupos.
- **Resultados**: solo para los presentadores del año. Se ve todo en vivo o un premio por vez con un botón "Revelar".
- **Admin**: ediciones, votación, usuarios, premios, integrantes, presentadores y ganadores.

Stack: HTML/JS sin build + [Supabase](https://supabase.com) (Postgres, Auth y Realtime), publicado en GitHub Pages.

- `supabase/schema.sql`: tablas, seguridad (RLS) e histórico 2021–2025.
- `supabase/beerpong.sql`: tablas del torneo de beer pong (partidos, vasos, anotadores) y fixture 2026.
- `config.js`: URL y anon key de Supabase (la anon key es pública por diseño).
