# Apple Music

Apple Music para Herdr: la app Música de macOS dentro de la ventana. Una barra delgada al pie del
sidebar muestra lo que suena y tiene los botones de reproducción, y un buscador encuentra música en
tu biblioteca (con filtro de solo descargadas) o en todo el catálogo de Apple Music, sin salir de Herdr.

![Apple Music](preview.png)

## Qué se ve

**La barra** (un bloque del layout, 92 px de alto, del ancho del sidebar; 0 px mientras no suena nada):
- Fondo `background` del tema y una línea de 1 px `border` arriba. Texto de 12 px en `muted`.
- Fila 1: un icono de nota musical de 12 px (`ansi1` al reproducir, `dim` en pausa), el título de la
  canción (`foreground`, peso medio, `muted` en pausa, truncado) y el artista (`dim`, truncado, es
  lo primero que se encoge). El tooltip es `título · artista`.
- Fila 2: tiempo transcurrido (34 px, 11 px `dim`), una barra de progreso redondeada de 4 px de
  alto (pista `raised`, relleno `ansi2`, `dim` en pausa) que ocupa el ancho que dejan los dos
  tiempos, y el tiempo total (34 px, alineado a la derecha).
- Fila 3, centrada, con 6 px entre botones: anterior, atrás 10 s, play/pausa (botón redondo de 28 px
  con fondo `raised` e icono `foreground`; los demás son de 24 px y `muted`), adelante 10 s,
  siguiente y una lupa que abre el buscador. Los iconos son SVG estilo Lucide de 12 px
  (`skip-back`, `rewind`, `play`, `pause`, `fast-forward`, `skip-forward`, `search`, `music`). Al
  pasar el cursor: fondo `hover` e icono `foreground`.

**El buscador** (un diálogo de 440 × 500 px, fondo `popover`, 12 px de relleno, 8 px entre elementos):
- Un campo de 34 px con borde `accent`, esquinas de 8 px y placeholder "Search your library…".
- Tres píldoras de 24 px de alto: **Downloaded**, **All** y **Catalog**. La activa tiene borde `accent` y fondo
  `selected`; la otra, borde `border`. A la derecha, el conteo de resultados ("18",
  "100+" en el tope), 11 px `dim`.
- Una lista virtual (`v_virtual_list` con `VirtualListScrollHandle` y `Scrollbar`) de filas de 52 px de alto, 6 px de relleno lateral, 10 px entre elementos, esquinas de 8 px
  y fondo `hover` al pasar el cursor: la portada (40 px, esquinas de 6 px, fondo `raised`; mientras
  no hay portada, una nota musical `dim` de 14 px), el título (12.5 px `foreground`) y debajo
  "artista · álbum" (11 px `muted`), ambos truncados, y a la derecha un `↓` (11 px `ansi2`) si la
  pista está descargada.
- La fila seleccionada (la primera al abrir y tras cada cambio de texto o de filtro) tiene fondo `selected`.
- Pie (10.5 px `dim`): "↑↓ select · ↵ play · ctrl-s playlist · tab filter · esc", y en Catalog "↑↓ select · ↵ preview · tab filter · ctrl-o open in Music · esc".
- Una fila cuyo preview suena lleva a la derecha "▶ preview" en `accent`.
- Mensajes en lugar de la lista (12 px `muted`): en Catalog "Type to search all of Apple Music.", "Searching Apple Music…", "Couldn't reach Apple Music: <error>" y "Nothing found."; en las otras "Loading your library…", "Couldn't read Music:
  <error>", "No downloaded tracks match. Try “All”." y "Nothing matches.".

## Cómo se comporta

- **Sondeo de la barra:** cada 3 s pregunta a la app Música qué suena (un `osascript`); el reloj y la
  barra de progreso se mueven solos cada segundo entre sondeos. Si Música no está abierta, o está
  detenida, no hay canción: el bloque se encoge a 0 px. Cuando suena algo crece a 92 px. El bloque
  nunca se oculta, porque un bloque oculto no arranca su mod.
- **Botones:** anterior y siguiente llaman a `previousTrack()` y `nextTrack()`; play/pausa llama a
  `playpause()` y cambia de inmediato (el siguiente sondeo lo corrige); atrás y adelante mueven
  `playerPosition` 10 s. Tras cada pulsación la barra recarga su estado. Un botón no debe iniciar un
  arrastre, así que detiene la propagación del mouse-down.
- **Tecla de búsqueda:** `alt-shift-m` ejecuta `mod.open:apple-music`, igual que la lupa. El mismo mod
  decide en `init` que es el buscador cuando `props().overlay` existe.
- **Carga:** al abrir el buscador lee toda la biblioteca una sola vez, con pocas llamadas en bloque
  (nombres, artistas, álbumes, clase e id persistente), y filtra en JavaScript, así que escribir es
  instantáneo.
- **Catalog:** al escribir (con 350 ms de espera tras la última tecla) pide
  `https://itunes.apple.com/search?term=<texto>&entity=song&limit=25&country=<cc>` (API pública de
  iTunes, sin clave) con `fetch`; `<cc>` sale de `defaults read NSGlobalDomain AppleLocale` (`en_MX` →
  `mx`, por defecto `us`). Cada resultado pasa a una fila `[título, artista, álbum, 0, "cat-<trackId>",
  trackViewUrl, previewUrl, artworkUrl100 con 100x100bb cambiado a 112x112bb]`. Las respuestas de una
  búsqueda vieja se descartan con un contador. Con el campo vacío no se pide nada.
  **Enter, clic o ctrl-p** reproducen el preview (un clic también selecciona la fila); **ctrl-o** ejecuta
  `open -a Music <trackViewUrl>` (solo si empieza por `https://music.apple.com/`) y cierra el diálogo.
  El preview corre como un
  terminal de herdr-core, no como hijo de `exec`: `exec` corta lo que deja en segundo plano al terminar y
  el audio se callaría al instante. Se lanza con
  `hc(["run", "--name", "am-preview", "--bg", "--no-parent", "--rm", "--json", "--", "sh", "-c",
  'curl -sfL --max-time 20 -o "$1" "$2" && afplay "$1"', "preview", <data>/preview.m4a, <previewUrl>])`
  (antes se hace `hc kill am-preview`, porque un nombre solo puede tenerlo un terminal vivo). Enter o ctrl-p
  otra vez, otro preview, ctrl-o o cerrar el diálogo lo detienen con `hc(["kill", "am-preview"])`; un
  temporizador de 31 s quita la marca "▶ preview" cuando acaba solo.
- **Portadas:** al cargar y en cada cambio del texto o del filtro, pide las portadas que faltan de las
  primeras 30 filas (una petición a la vez; si llega otra, se repite al terminar). Un `osascript`
  de AppleScript escribe `<id>.jpg` con los bytes reales (`write` de `raw data of artwork 1`), y
  `sips -s format jpeg -Z 112` las reduce y normaliza a JPEG. Las del catálogo se bajan con `curl` desde la
  URL que da la API, en `cat-<trackId>.jpg`. Se guardan en
  `~/.config/herdr-app/data/apple-music/art/` y se dibujan con `image("data/apple-music/art/<id>.jpg")`.
  Si ya existe el archivo no se vuelve a pedir.
- **Filtro:** el texto se parte por espacios y cada palabra debe aparecer en "título artista álbum",
  sin distinguir mayúsculas ni acentos. Downloaded (la opción por defecto) deja solo las pistas
  cuya clase es `fileTrack`; All deja todas. Se dibujan como máximo 100 filas.
- **Reproducir:** un clic en una fila, o Enter sobre la fila seleccionada, cierra el diálogo y reproduce esa
  pista por su id persistente. Esc cierra el diálogo.
- **Teclas que el campo se queda:** el campo de texto atrapa las teclas que tienen una acción propia
  (`ctrl-a` es "inicio de línea") y no llegan al `on_key_down` del contenedor. Usa solo teclas que el campo no
  use: `ctrl-s`, `ctrl-o`, `ctrl-p`, `tab` y las flechas sí llegan.
- **Agregar a una playlist:** `ctrl-s` sobre una fila de la biblioteca (id hexadecimal; en Catalog avisa con una notificación "No está en tu
  biblioteca. Con ctrl-o se abre en Música y ahí la agregas.") cambia a la vista de playlists: guarda la búsqueda, vacía el campo con
  `InputState.set_value("")`, carga las playlists propias con JXA (`userPlaylists` con `specialKind() ===
  "none"` y no inteligentes, `[nombre, persistentID]`) y las muestra como filas con id `pl-<id>`,
  reutilizando la lista, las flechas y el filtro del campo. Arriba, en lugar de las píldoras: `Add "<título>" to…`;
  pie: "↑↓ select · ↵ add · ⌫ back · esc closes". Enter ejecuta un AppleScript (`first track of library
  playlist 1 whose persistent ID is …`, `first user playlist whose persistent ID is …`, comprueba que no esté ya
  por nombre y artista, y `duplicate t to p`), cierra el diálogo y avisa con `notify` ("agregada a" o "ya estaba
  en"). Backspace con el campo vacío restaura la búsqueda de antes. Tab, ctrl-o y ctrl-p no actúan ahí.
- **Tab:** `Tab` pasa al filtro siguiente (Downloaded → All → Catalog → Downloaded) y `Shift+Tab` al anterior, con
  `cx.stop_propagation()` para que el campo no la use; lo hace el mismo `on_key_down` y llama a la misma función que
  el clic en la píldora.
- **Flechas:** el campo conserva el foco y un `on_key_down` en el contenedor del diálogo recibe las
  teclas: ↑ ↓ mueven la selección de a una fila, Re Pág y Av Pág de a 6, Inicio y Fin van a los
  extremos (con `cx.stop_propagation()` para que el campo no las use). Tras moverla se llama a
  `scroll_to_item(sel)` para dejar la fila a la vista, y al cambiar texto o filtro la selección vuelve a 0.
- El estado del reproductor es `playing`, `paused` o `stopped`; solo `playing` mueve el reloj.

## Construido con

- **Layout:** un bloque `{ "id": "music", "type": "block", "size": { "px": 0 }, "min": 0,
  "content": { "mod": "apple-music" } }` en una columna, por ejemplo el sidebar encima de su pie. El
  mod busca el bloque por ese id (`layout()`) y llama a `layout.resize` y `layout.show`.
- **Un mod, dos papeles:** `mods/apple-music/main.js` exporta por defecto una sola `View`.
  `mod.json` es `{ "place": "none", "title": "Apple Music", "overlay": { "kind": "dialog",
  "width": 440, "height": 500 } }`. En `init`, si `props()?.overlay` existe es el buscador; si no,
  la barra. (El primer argumento de `init` no son las props del overlay: hay que leer `props()`.)
- **Tecla:** `keys.json` `{ "global": { "alt-shift-m": "mod.open:apple-music" } }`.
- **Funciones de herdr:** `exec`, `theme`, `run` (`mod.open`, `layout.resize`, `layout.show`),
  `layout`, `props`, `closeOverlay`, `notify`, `hc`. De `gpui-base`: `h_flex`, `v_flex`, `InputState`, `Input`.
  También `cx.timer.every`, `cx.timer.after`, `cx.spawn`, `.overflow_y_scrollbar()` y `.tooltip()`.
- **Red:** solo en Catalog: `itunes.apple.com`, `mzstatic.com` (portadas) y `audio-ssl.itunes.apple.com` (preview).
- **Programas que ejecuta:** `osascript -l JavaScript -e <código>` contra la app Música (JXA),
  `osascript -e <AppleScript>` para las portadas, `sips` para reducirlas, y en Catalog `hc run` con `curl` y
  `afplay` para el preview, y `open -a Music`. La barra consulta antes `Application("Music").running()` para no abrir
  Música; el buscador sí la abre.
- **JXA que usa:** `Application("Music")`: `running()`, `playerState()`, `currentTrack()` (`name`,
  `artist`, `duration`), `playerPosition` (lectura y escritura), `playpause()`, `previousTrack()`,
  `nextTrack()`, `libraryPlaylists[0].tracks` con las lecturas en bloque `.name()`, `.artist()`,
  `.album()`, `.class()`, `.persistentID()`, y `libraryPlaylists[0].tracks.whose({ persistentID:
  "<id>" })[0].play()` (valida el id como hexadecimal antes de ponerlo en el código).
- **Arte:** las portadas de Música y los ocho SVG de la lista de arriba, estilo Lucide, dibujados con
  `svg("mods/apple-music/<nombre>.svg")` para que tomen el color del texto.

## Ojo con

- Solo macOS, y la primera llamada hace que macOS pida permiso para que Herdr controle Música: la
  barra queda vacía hasta que se acepta (Ajustes del Sistema → Privacidad y seguridad →
  Automatización).
- Ejecuta el JXA con `exec("osascript", ["-l", "JavaScript", "-e", code])` y revisa `code`. Un
  `osascript` por segundo sería pesado; 3 s más el reloj local basta.
- "Descargada" es `class() === "fileTrack"`. Las canciones de streaming son `sharedTrack`; una
  descarga aparece como `fileTrack`. Una canción retirada del catálogo es `sharedTrack` con estado
  "no longer available" y aparece en All.
- No llames a `Application("Music").libraryPlaylists[0]` desde la barra sin comprobar antes
  `running()`: abriría Música.
- Las portadas no se pueden guardar desde JXA (`write` escribe el texto de la descripción, no los bytes):
  usa AppleScript y `write` sobre un archivo abierto con `open for access`, fuera del bloque `tell`.
- Nunca pongas un nombre de canción o un id en el JXA sin validar: arma el código de reproducción
  solo con un id que cumpla `^[0-9A-Fa-f]+$`.
- El campo del buscador roba el foco al abrirse (vuelve a enfocarlo a los 300 ms, como el selector
  del mod de Pokémon), y lo que la persona esté escribiendo en ese momento cae dentro.
- La app Música no tiene en su AppleScript una orden para reproducir una canción del catálogo que no está en
  la biblioteca: por AppleScript no se puede: `duplicate` de una pista de estación (`urlTrack`) falla con *Can only
  duplicate subscription tracks to library source*. Se probó manejar la interfaz de Música por accesibilidad
  (abrir la página, pulsar el botón *More* de la fila y elegir *Add to Playlist*): funciona, pero se descartó por
  frágil y por exigir el permiso de Accesibilidad. La receta no lo incluye.
- Límites: 100 filas; la biblioteca se carga una vez por apertura del buscador; se reproduce una
  pista, sin armar cola; en Linux o Windows no hay nada que mostrar.

## Listo cuando

- `herdr-app check mods/apple-music` pasa.
- Con Música reproduciendo, en unos 3 s el bloque crece a 92 px y muestra título, artista, un reloj
  y una barra que avanzan; la pausa los congela y los botones actúan sobre la app Música.
- Con Música detenida o cerrada, el bloque mide 0 px y la barra no abre Música.
- `alt-shift-m` abre el buscador; con el campo vacío lista las descargadas con su portada y un `↓`; escribir "an"
  deja solo las que tienen eso en título, artista o álbum; All añade las de streaming; flecha abajo y Enter, o un clic en una fila, inicia esa canción en Música y cierra el diálogo.
- En Catalog, escribir "daft punk" lista canciones con su portada; Enter toca el preview de 30 s de la elegida
  (otra vez, o Esc, lo detiene) y `ctrl-o` la abre en Música.
- Una búsqueda sin resultados lo dice en vez de mostrar una lista vacía.
