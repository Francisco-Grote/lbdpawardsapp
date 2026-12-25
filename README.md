# LBDP Awards 🏆

App web para celular para votar los premios LBDP todos los años.

- **Votar**: elegís el año, votás cada premio y podés editar tus votos mientras la votación esté abierta. El voto es anónimo.
- **Mis votos**: tu historial de votos desde 2026. Se oculta con el ojito.
- **Histórico**: ganadores por año, por premio (quién lo ganó más y quién nunca) y un ranking general.
- **News** (LBDP News): noticias del grupo con fotos. Se ven 7 días desde que se publican y después pasan al archivo, que solo ve el admin. Las sube cualquiera (o deja borradores, que solo ve su autor) y las puede mandar al grupo de WhatsApp desde su celu. Cada uno edita y borra las suyas mientras se ven; el admin, todas. Se muestran como tarjetas chicas que se abren al tocarlas, con comentarios (`news_comments`). Arriba avisa los cumpleaños (`members.birthday`). Links: `?news`, `?news=ID`, `?news=nueva`.
- **Torneos** (fútbol tenis y beer pong): aparecen en News mientras están abiertos (Admin → Ediciones): marcador en vivo, MVP, llave automática y grupos. Cerrados quedan solo para consultar en Histórico → Torneos.
- **Gastos** (tipo Splitwise): grupos o viajes, gastos divididos en partes iguales, montos, porcentajes o partes, varias monedas, saldos simplificados y pagos. Cada grupo lo ven solo sus integrantes. `split.js`, `split-math.js`, `split.css`, `supabase/split.sql`.
- **Quiz** (dentro de News, oculto hasta que el admin lo desbloquea): preguntas por tiempo desde el celular, con puntaje en cascada (1000, 950, 900… por orden de acierto), tablero y podio. La pantalla para proyectar es `?pantalla=quiz`.
- **Resultados**: solo para los presentadores del año. Se ve todo en vivo o un premio por vez con un botón "Revelar".
- **Entrega de premios** (`?pantalla=premios`, solo presentadores): para proyectar; un premio por vez, suspenso y foto gigante del ganador.
- **Admin**: ediciones, votación, usuarios, premios, integrantes, presentadores y ganadores.

- **Mi perfil** (tocando tu foto arriba a la derecha): foto estilo WhatsApp, nombre, info, modo oscuro/claro/automático y contraseña.

Stack: HTML/JS sin build + [Supabase](https://supabase.com) (Postgres, Auth y Realtime), publicado en GitHub Pages.

- `supabase/schema.sql`: tablas, seguridad (RLS) e histórico 2021–2025.
- `supabase/beerpong.sql`: tablas del torneo de beer pong (partidos, vasos, anotadores) y fixture 2026.
- `supabase/perfil.sql`: foto e info de perfil (bucket público `avatars`, cada uno escribe solo en su carpeta).
- `supabase/quiz.sql`: tablas y funciones del quiz. Las preguntas no van al repo (es público): se cargan en Admin → Quiz.
- `petardo-salta.svg` (cargas y esperas: salta los premios), `petardo-logo.svg` (encabezado) y `petardo-camina.svg` (botones y avisos): el logo animado.
- `supabase/futtenis.sql` + `futtenis.js`: torneo de fútbol tenis por parejas (oculto hasta que se habilita en Admin → Ediciones).
- `supabase/news.sql` + `news.js` + `news.css`: LBDP News. Las fotos van a un bucket privado (`news`), nunca al repo.
- `fiestas.js`: saludo de Navidad (24 y 25/12) y Año Nuevo (31/12 y 1/1) arriba de las noticias, automático todos los años. Vista previa: `?news&fiesta=01-01`.
- `push.js` + `sw.js` + `supabase/push.sql` + `supabase/functions/push`: notificaciones de la app (noticias de la semana y cumpleaños a las 9). En iPhone hay que agregar la app a inicio.
- `responsive.css`: tablet, compu (menú lateral), pantallas grandes y celu acostado.
- `config.js`: URL y anon key de Supabase (la anon key es pública por diseño).
