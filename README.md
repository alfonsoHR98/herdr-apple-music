# apple-music

Un mod de [Herdr](https://herdr.dev) para Apple Music (la app **Música** de macOS): una barra con la
canción actual y sus controles, y un buscador sobre tu biblioteca (con filtro de **Downloaded**) y sobre
todo el catálogo de Apple Music (**Catalog**), para encontrar música sin salir de Herdr.

![Apple Music para Herdr](preview.png)

Solo macOS. Habla con la app Música mediante `osascript`. Sin cuentas ni claves. Solo usa la red cuando
buscas en **Catalog** (ver abajo). Guarda las portadas reducidas (unos 5 KB cada una) en
`~/.config/herdr-app/data/apple-music/art/`.

## Instalación

Pídele a tu agente: *"Read ~/.config/herdr-app/AGENTS.md, then add this mod:
github.com/alfonsoHR98/herdr-apple-music"*. O a mano:

```sh
cp -R mods/apple-music ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/apple-music
```

Mezcla [keys.json](keys.json) con el tuyo (`alt-shift-m` abre el buscador) y agrega la barra como un
bloque de tu layout, por ejemplo en el sidebar encima de su pie:

```json
{ "id": "music", "type": "block", "size": { "px": 0 }, "min": 0, "content": { "mod": "apple-music" } }
```

El id del bloque debe ser `music`: el mod lo reduce a 0 px mientras no suena nada y lo sube a 92 px
cuando suena algo. Sin el bloque, el buscador funciona igual.

La primera vez, macOS pide permiso para que Herdr controle **Música**. Acéptalo (Ajustes del Sistema →
Privacidad y seguridad → Automatización).

## Uso

- **Barra:** canción, artista, progreso y los botones anterior · atrás 10 s · play/pausa · adelante
  10 s · siguiente · buscar.
- **Buscador (`alt-shift-m`):** filtra tu biblioteca por título, artista o álbum (sin distinguir
  mayúsculas ni acentos). Cada fila lleva su portada; **Downloaded** muestra solo las canciones guardadas en este Mac
  (marcadas con ↓); **All** añade las de streaming. Cambia de filtro con **Tab** (y **Shift+Tab** para volver). Navega con **↑ ↓** (también Re Pág, Av Pág, Inicio y Fin) y pulsa **Enter** para reproducir la fila
  seleccionada, o haz clic en una. Esc cierra.
- **Agregar a una playlist (`ctrl-s`):** sobre una canción de tu biblioteca, abre la lista de tus playlists
  (se filtra escribiendo); Enter la agrega, sin duplicarla si ya estaba, y avisa con una notificación.
  Backspace con el campo vacío vuelve a la búsqueda. Solo funciona con canciones de tu biblioteca.
- **Catalog:** busca en todo Apple Music (la API pública de búsqueda de iTunes). Las filas traen su portada.
  **Enter** (o un clic) reproduce el preview de 30 s de la fila seleccionada, sin salir de Herdr (otra vez, o
  cerrar el diálogo, lo detiene). **ctrl-o** abre la canción en la app Música, donde le das play o la
  agregas. El país de la tienda sale de la región de tu Mac.

## Qué toca

**Red:** solo con **Catalog**, y solo hacia `itunes.apple.com` (la búsqueda), `is*-ssl.mzstatic.com` (las
portadas) y `audio-ssl.itunes.apple.com` (el preview). Se envía lo que escribes en el buscador y nada más.
Se ejecutan `curl` y `afplay` (viene con macOS) —el preview corre como un terminal de herdr-core llamado
`am-preview`, que no sale en Herdr y se borra solo al terminar— y, solo con ctrl-o,
`open -a Music <enlace de music.apple.com>`.

Solo la app Música, mediante `osascript -l JavaScript`: lee títulos, artistas, álbumes, ids y portadas de tu
biblioteca y el estado del reproductor, y reproduce, pausa y adelanta. Las portadas se reducen con `sips`,
que viene con macOS. La barra comprueba que Música
esté abierta antes de preguntarle nada, así que nunca la abre; el buscador sí.

## Límites

- "Descargada" significa que la pista tiene clase `fileTrack` en Música.
- Las bibliotecas muy grandes (decenas de miles de canciones) tardan un par de segundos en cargar al
  abrir el buscador.
- Las portadas se piden para las primeras 30 filas de la lista actual; el resto muestra una nota musical.
- Música no tiene una orden de AppleScript para reproducir ni agregar una canción del catálogo (responde
  *Can only duplicate subscription tracks to library source*): por eso desde Herdr solo se pueden oír previews
  y abrir la canción en Música (ctrl-o); darle play o agregarla se hace allí.
- El preview dura 30 s y es lo que Apple publica; no es la canción completa.
- Reproduce una pista; no arma una cola.

Código: MIT. Consulta [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
