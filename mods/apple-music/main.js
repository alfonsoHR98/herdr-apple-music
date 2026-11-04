// apple-music: Apple Music (la app Música) dentro de Herdr.
//  - Una barra al pie del sidebar con la canción actual y sus controles. No ocupa espacio
//    mientras no suena nada (el id del bloque en el layout es BLOCK).
//  - Un buscador (mod.open:apple-music, alt-shift-m) sobre tu biblioteca, con filtro de
//    "solo descargadas": las pistas de clase fileTrack son las guardadas en este Mac.
// Todo pasa por osascript contra la app Música: sin red y sin escribir nada en disco.
import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import { exec, hc, appHome, theme, run, layout, props, closeOverlay, notify } from "herdr";

const NAME = "apple-music";
const BLOCK = "music";
const ICON = (name) => `mods/${NAME}/${name}.svg`;
const SEEK_SECONDS = 10;
const HEIGHT = 92;
const MAX_ROWS = 100;
const CAT_LIMIT = 25; // resultados que se piden al catálogo
const PREVIEW_REL = "data/apple-music/preview.m4a";
const PREVIEW_NAME = "am-preview"; // nombre del terminal de herdr-core que toca el preview (solo puede haber uno vivo)
const ROW = 54; // alto de cada fila (52 px + 2 px de separación)
const ART_REL = "data/apple-music/art"; // portadas ya reducidas, en la carpeta de datos de la app
const ART_PX = 112; // lado de la portada guardada (se dibuja a 40 px)
const MAX_ART = 30; // portadas que se piden por vez: las primeras filas de la lista actual
const artDir = () => `${appHome().replace(/\\/g, "/")}/${ART_REL}`;

// Escribe la portada de cada pista (por id persistente) como <id>.jpg dentro de la carpeta dada.
// AppleScript, no JXA: solo `write` guarda los bytes reales de la imagen.
const ART_SCRIPT = `on run argv
  set dir to item 1 of argv
  set found to {}
  tell application "Music"
    repeat with i from 2 to count of argv
      set pid to item i of argv
      try
        set t to first track of library playlist 1 whose persistent ID is pid
        set end of found to {pid, raw data of artwork 1 of t}
      end try
    end repeat
  end tell
  repeat with r in found
    try
      set f to open for access (POSIX file (dir & "/" & (item 1 of r) & ".jpg")) with write permission
      set eof f to 0
      write (item 2 of r) to f
      close access f
    end try
  end repeat
end run`;

const CONTROLS = [
  ["previous", "skip-back", "Previous"],
  ["back", "rewind", `Back ${SEEK_SECONDS} s`],
  ["toggle", null, null],
  ["forward", "fast-forward", `Forward ${SEEK_SECONDS} s`],
  ["next", "skip-forward", "Next"],
  ["search", "search", "Search your library"],
];

const clock = (s) => {
  const whole = Math.max(0, Math.floor(s || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

const jxa = async (code) => {
  const r = await exec("osascript", ["-l", "JavaScript", "-e", code]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "osascript failed");
  return r.stdout.trim();
};

// Qué suena. Preguntarle a una app Música cerrada la abriría, así que se comprueba antes.
const READ = `(() => {
  const M = Application("Music");
  if (!M.running()) return "null";
  const st = M.playerState();
  if (st === "stopped") return "null";
  try {
    const t = M.currentTrack();
    return JSON.stringify({ title: t.name(), artist: t.artist(), paused: st !== "playing", seconds: M.playerPosition(), duration: t.duration() });
  } catch (e) { return "null"; }
})()`;

const ACTIONS = {
  previous: `Application("Music").previousTrack()`,
  next: `Application("Music").nextTrack()`,
  toggle: `Application("Music").playpause()`,
  back: `(() => { const M = Application("Music"); M.playerPosition = Math.max(0, M.playerPosition() - ${SEEK_SECONDS}); })()`,
  forward: `(() => { const M = Application("Music"); M.playerPosition = M.playerPosition() + ${SEEK_SECONDS}; })()`,
};

// Toda la biblioteca en pocas llamadas en bloque: [nombre, artista, álbum, descargada(1/0), persistentID].
const LIBRARY = `(() => {
  const T = Application("Music").libraryPlaylists[0].tracks;
  const name = T.name(), artist = T.artist(), album = T.album(), cls = T.class(), id = T.persistentID();
  return JSON.stringify(name.map((n, i) => [n, artist[i], album[i], cls[i] === "fileTrack" ? 1 : 0, id[i]]));
})()`;

// Playlists propias (no inteligentes ni del sistema): [[nombre, persistentID], ...].
const PLAYLISTS = `(() => {
  const P = Application("Music").userPlaylists;
  const name = P.name(), id = P.persistentID(), kind = P.specialKind(), smart = P.smart();
  return JSON.stringify(name.map((n, i) => [n, id[i], kind[i], smart[i]]).filter((x) => x[2] === "none" && !x[3]).map((x) => [x[0], x[1]]));
})()`;

// Agrega una pista de la biblioteca a una playlist (sin duplicarla). Devuelve "added|already|<pista>|<playlist>".
const ADD_SCRIPT = `on run argv
  set pid to item 1 of argv
  set plid to item 2 of argv
  tell application "Music"
    set t to first track of library playlist 1 whose persistent ID is pid
    set p to first user playlist whose persistent ID is plid
    set tn to name of t
    set ta to artist of t
    if (count of (tracks of p whose name is tn and artist is ta)) > 0 then return "already|" & tn & "|" & (name of p)
    duplicate t to p
    return "added|" & tn & "|" & (name of p)
  end tell
end run`;

const norm = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

function find(node, id) {
  if (node?.id === id) return node;
  for (const c of node?.children ?? []) {
    const f = find(c, id);
    if (f) return f;
  }
  return null;
}

export default class AppleMusic extends View {
  init(_props, cx) {
    // Abierto con mod.open: esta copia es el buscador.
    if (props()?.overlay) return this.initSearch(cx);
    this.state = null; // { title, artist, paused, seconds, duration, at }
    cx.timer.every(1000, (cx) => { if (this.state && !this.state.paused) cx.notify(); });
    // Sondeo suave: un osascript cada 3 s (el reloj avanza solo entre sondeos).
    cx.timer.every(3000, (cx) => cx.spawn((cx) => this.load(cx)));
    cx.spawn((cx) => this.load(cx));
  }

  async load(cx) {
    let s = null;
    try { s = JSON.parse(await jxa(READ)); } catch (_) { s = null; }
    if (s) s.at = Date.now();
    this.state = s;
    this.showBlock(s ? HEIGHT : 0);
    cx.notify();
  }

  act(action, cx) {
    if (action === "search") return run("mod.open", { name: NAME });
    if (action === "toggle" && this.state) {
      const s = this.state, now = Date.now();
      this.state = { ...s, paused: !s.paused, seconds: s.paused ? s.seconds : s.seconds + (now - s.at) / 1000, at: now };
    }
    cx.notify();
    cx.spawn(async (cx) => { await jxa(ACTIONS[action]).catch(() => {}); await this.load(cx); });
  }

  // El bloque ocupa espacio solo mientras algo suena. Nunca se oculta: un bloque oculto no
  // arranca su mod, así que nunca notaría que empieza la reproducción.
  showBlock(px) {
    const node = find(layout(), BLOCK);
    if (!node) return;
    if (node.hidden) run("layout.show", { id: BLOCK });
    if (node.size?.px !== px) run("layout.resize", { id: BLOCK, px });
  }

  // ---- el buscador -------------------------------------------------------------------------

  initSearch(cx) {
    this.search = true;
    this.tracks = null; // null: cargando; [] o la lista
    this.error = null;
    this.query = "";
    this.mode = "downloaded"; // downloaded | all | catalog
    this.art = {}; // id -> ruta de la portada lista
    this.tried = new Set(); // ids ya pedidos (haya salido bien o no)
    this.fetching = false;
    this.again = false;
    this.sel = 0; // fila seleccionada con las flechas
    this.scroll = VirtualListScrollHandle.new();
    this.cat = []; // resultados del catálogo de Apple Music
    this.catState = "idle"; // idle | loading | done | error
    this.catError = "";
    this.catToken = 0;
    this.previewing = null; // id del preview que suena
    this.view = "tracks"; // tracks | playlists (elegir a qué playlist agregar)
    this.adding = null; // la pista que se va a agregar
    this.playlists = null; // null: sin cargar; [[nombre, id], ...]
    this.savedQuery = "";
    this.input = InputState.new({ placeholder: "Search…" });
    this.input.on("change", (_e, cx) => {
      this.query = this.input.value();
      this.resetSel();
      if (this.mode === "catalog") this.scheduleCatalog(cx);
      cx.notify();
      this.fetchArt(cx);
    });
    this.input.on("submit", (_e, cx) => { const pick = this.matches()[this.sel]; if (pick) this.activate(pick, cx); });
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    cx.spawn(async (cx) => {
      try { this.tracks = JSON.parse(await jxa(LIBRARY)); }
      catch (e) { this.tracks = []; this.error = String(e?.message ?? e); }
      cx.notify();
      this.fetchArt(cx);
    });
  }

  setMode(mode, cx) {
    this.mode = mode;
    this.resetSel();
    if (mode === "catalog") this.scheduleCatalog(cx);
    cx.notify();
    this.fetchArt(cx);
  }

  matches() {
    if (this.view === "playlists") {
      const q = norm(this.query).trim();
      return (this.playlists ?? []).filter((p) => !q || norm(p[0]).includes(q)).map((p) => [p[0], "Playlist", "", 0, `pl-${p[1]}`]);
    }
    if (this.mode === "catalog") return this.cat;
    const q = norm(this.query).trim();
    const words = q ? q.split(/\s+/) : [];
    const out = [];
    for (const t of this.tracks ?? []) {
      if (this.mode === "downloaded" && !t[3]) continue;
      if (words.length) {
        const hay = norm(`${t[0]} ${t[1]} ${t[2]}`);
        if (!words.every((w) => hay.includes(w))) continue;
      }
      out.push(t);
      if (out.length >= MAX_ROWS) break;
    }
    return out;
  }

  // ---- catálogo de Apple Music (API pública de búsqueda de iTunes: sin cuenta ni clave) ----

  async country() {
    if (this._cc) return this._cc;
    try {
      const r = await exec("defaults", ["read", "NSGlobalDomain", "AppleLocale"]);
      const cc = r.stdout.trim().split(/[_-]/)[1];
      this._cc = /^[A-Za-z]{2}$/.test(cc ?? "") ? cc.toLowerCase() : "us";
    } catch (_) { this._cc = "us"; }
    return this._cc;
  }

  // Espera a que se deje de escribir y lanza la búsqueda; las respuestas viejas se descartan.
  scheduleCatalog(cx) {
    const q = this.query.trim();
    const token = ++this.catToken;
    if (!q) { this.cat = []; this.catState = "idle"; return; }
    this.catState = "loading";
    cx.timer.after(350, (cx) => this.runCatalog(q, token, cx));
  }

  runCatalog(q, token, cx) {
    cx.spawn(async (cx) => {
      try {
        const cc = await this.country();
        const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=${CAT_LIMIT}&country=${cc}`);
        const data = await res.json();
        if (token !== this.catToken) return;
        // Misma forma que una fila de la biblioteca: [título, artista, álbum, 0, id] y, detrás,
        // [enlace en la tienda, preview, portada].
        this.cat = (data.results ?? []).filter((x) => x.trackId && x.trackViewUrl).map((x) => [
          x.trackName, x.artistName, x.collectionName, 0, `cat-${x.trackId}`,
          x.trackViewUrl, x.previewUrl ?? "", String(x.artworkUrl100 ?? "").replace("100x100bb", `${ART_PX}x${ART_PX}bb`),
        ]);
        this.catState = "done";
      } catch (e) {
        if (token !== this.catToken) return;
        this.cat = [];
        this.catState = "error";
        this.catError = String(e?.message ?? e);
      }
      this.sel = 0;
      cx.notify();
      this.fetchArt(cx);
    });
  }

  // Abre la canción del catálogo en la app Música (la página de la canción; ahí se le da play).
  openInMusic(t, cx) {
    const url = String(t[5]);
    if (!/^https:\/\/music\.apple\.com\//.test(url)) return;
    this.stopPreview();
    closeOverlay(props().overlay);
    exec("open", ["-a", "Music", url]).catch(() => {});
  }

  stopPreview() {
    this.previewing = null;
    hc(["kill", PREVIEW_NAME]).catch(() => {});
  }

  // Enter, clic o ctrl-p: oye el preview de 30 s de la fila; otra vez, o al cerrar, lo detiene.
  // Corre como un terminal de herdr-core (hc run), no como hijo de exec: exec corta lo que deja
  // en segundo plano al terminar, y el preview se callaría al instante.
  togglePreview(t, cx) {
    const id = String(t[4]);
    if (!id.startsWith("cat-") || !/^https:\/\//.test(String(t[6]))) return;
    if (this.previewing === id) { this.stopPreview(); cx.notify(); return; }
    this.previewing = id;
    cx.notify();
    const file = `${appHome().replace(/\\/g, "/")}/${PREVIEW_REL}`;
    cx.spawn(async (cx) => {
      await hc(["kill", PREVIEW_NAME]).catch(() => {}); // por si el anterior sigue sonando
      // --rm: al acabar el terminal se borra solo; --no-parent y sin etiquetas: no sale en Herdr.
      const r = await hc(["run", "--name", PREVIEW_NAME, "--bg", "--no-parent", "--rm", "--json", "--", "sh", "-c",
        'curl -sfL --max-time 20 -o "$1" "$2" && afplay "$1"', "preview", file, String(t[6])]).catch((e) => ({ error: e }));
      if (r?.error && this.previewing === id) { this.previewing = null; cx.notify(); }
    });
    cx.timer.after(31000, (cx) => { if (this.previewing === id) { this.previewing = null; cx.notify(); } });
  }

  // Pide las portadas que faltan de las primeras filas. Una a la vez: si llega otra petición
  // mientras tanto, se repite al terminar con lo que se ve entonces.
  fetchArt(cx) {
    if (!this.tracks) return;
    if (this.fetching) { this.again = true; return; }
    const rows = this.matches().slice(0, MAX_ART);
    const fresh = (id) => !this.art[id] && !this.tried.has(id);
    const lib = rows.map((t) => String(t[4])).filter((id) => /^[0-9A-Fa-f]+$/.test(id) && fresh(id));
    const cat = rows.filter((t) => String(t[4]).startsWith("cat-") && /^https:\/\//.test(String(t[7])) && fresh(String(t[4])));
    if (!lib.length && !cat.length) return;
    this.fetching = true;
    [...lib, ...cat.map((t) => String(t[4]))].forEach((id) => this.tried.add(id));
    cx.spawn(async (cx) => {
      try {
        const dir = artDir();
        await fs.mkdir(dir, { recursive: true });
        const have = async (id) => fs.exists(`${dir}/${id}.jpg`).catch(() => false);
        // De la biblioteca: AppleScript escribe la portada; sips la reduce y la normaliza a JPEG.
        const need = [];
        for (const id of lib) if (!(await have(id))) need.push(id);
        if (need.length) {
          await exec("osascript", ["-e", ART_SCRIPT, dir, ...need]);
          await exec("sh", ["-c", `for f in "$@"; do [ -f "$f" ] && sips -s format jpeg -Z ${ART_PX} "$f" --out "$f" >/dev/null 2>&1; done`, "sips", ...need.map((id) => `${dir}/${id}.jpg`)]);
        }
        // Del catálogo: curl las baja, ya al tamaño pedido en la URL.
        const down = [];
        for (const t of cat) if (!(await have(String(t[4])))) down.push(t);
        if (down.length) {
          const args = ["-sfL", "--max-time", "20", "--parallel"];
          for (const t of down) args.push("-o", `${dir}/${t[4]}.jpg`, String(t[7]));
          await exec("curl", args);
        }
        for (const id of [...lib, ...cat.map((t) => String(t[4]))]) {
          if (await have(id)) this.art[id] = `${ART_REL}/${id}.jpg`;
        }
      } catch (_) {}
      this.fetching = false;
      cx.notify();
      if (this.again) { this.again = false; this.fetchArt(cx); }
    });
  }

  // ctrl-s: elegir a qué playlist agregar la pista seleccionada. Solo canciones de la biblioteca: Música no
  // deja pasar por script una del catálogo (stream) a la biblioteca ni a una playlist.
  openPlaylists(t, cx) {
    if (!/^[0-9A-Fa-f]+$/.test(String(t[4]))) {
      notify({ title: "Apple Music", body: "No está en tu biblioteca. Con ctrl-o se abre en Música y ahí la agregas.", level: "warning", timeout: 5000 });
      return;
    }
    this.stopPreview();
    this.adding = t;
    this.savedQuery = this.input.value();
    this.view = "playlists";
    this.input.set_value("");
    this.query = "";
    this.resetSel();
    cx.notify();
    if (this.playlists) return;
    cx.spawn(async (cx) => {
      try { this.playlists = JSON.parse(await jxa(PLAYLISTS)); } catch (_) { this.playlists = []; }
      cx.notify();
    });
  }

  // Backspace con el campo vacío: vuelve a la lista de canciones con la búsqueda de antes.
  backToTracks(cx) {
    this.view = "tracks";
    this.adding = null;
    this.input.set_value(this.savedQuery);
    this.query = this.savedQuery;
    this.resetSel();
    cx.notify();
  }

  addToPlaylist(pl, cx) {
    const t = this.adding;
    if (!t) return;
    const plid = String(pl[4]).replace(/^pl-/, "");
    if (!/^[0-9A-Fa-f]+$/.test(plid) || !/^[0-9A-Fa-f]+$/.test(String(t[4]))) return;
    closeOverlay(props().overlay);
    exec("osascript", ["-e", ADD_SCRIPT, String(t[4]), plid]).then((r) => {
      const [state, track, list] = r.stdout.trim().split("|");
      if (r.code !== 0 || !list) throw new Error(r.stderr.trim() || "osascript failed");
      notify({ title: "Apple Music", body: state === "already" ? `“${track}” ya estaba en ${list}` : `“${track}” agregada a ${list}`, level: "info", timeout: 3500 });
    }).catch((e) => notify({ title: "Apple Music", body: `No se pudo agregar: ${String(e?.message ?? e)}`, level: "error", timeout: 6000 }));
  }

  resetSel() {
    this.sel = 0;
    try { this.scroll.scroll_to_item(0); } catch (_) {}
  }

  // Flechas: mueven la selección dentro de la lista y la mantienen a la vista.
  moveSel(step, cx) {
    const n = this.matches().length;
    if (!n) return;
    this.sel = Math.max(0, Math.min(n - 1, this.sel + step));
    this.scroll.scroll_to_item(this.sel);
    cx.notify();
  }

  onKey(e, cx) {
    // Tab / Shift+Tab: siguiente o anterior filtro (Downloaded, All, Catalog).
    if (e.key === "tab" && this.view === "tracks" && !e.modifiers?.cmd && !e.modifiers?.alt && !e.modifiers?.ctrl) {
      cx.stop_propagation();
      const modes = ["downloaded", "all", "catalog"];
      const next = (modes.indexOf(this.mode) + (e.modifiers?.shift ? -1 : 1) + modes.length) % modes.length;
      return this.setMode(modes[next], cx);
    }
    if (e.keystroke === "ctrl-s" && this.view === "tracks") {
      cx.stop_propagation();
      const t = this.matches()[this.sel];
      if (t) this.openPlaylists(t, cx);
      return;
    }
    if (e.key === "backspace" && this.view === "playlists" && !this.input.value()) {
      cx.stop_propagation();
      return this.backToTracks(cx);
    }
    if (e.keystroke === "ctrl-o") {
      cx.stop_propagation();
      const t = this.matches()[this.sel];
      if (t && this.view === "tracks" && String(t[4]).startsWith("cat-")) this.openInMusic(t, cx);
      return;
    }
    if (e.keystroke === "ctrl-p") {
      cx.stop_propagation();
      const t = this.matches()[this.sel];
      if (t) this.togglePreview(t, cx);
      return;
    }
    const step = { up: -1, down: 1, pageup: -6, pagedown: 6 }[e.key];
    if (e.key === "home" || e.key === "end") {
      cx.stop_propagation();
      return this.moveSel(e.key === "home" ? -1e9 : 1e9, cx);
    }
    if (!step || e.modifiers?.cmd || e.modifiers?.alt || e.modifiers?.shift) return;
    cx.stop_propagation();
    this.moveSel(step, cx);
  }

  // Enter o clic: una pista de la biblioteca se reproduce; una del catálogo suena en preview
  // (abrirla en la app Música es ctrl-o).
  activate(t, cx) {
    if (this.view === "playlists") this.addToPlaylist(t, cx);
    else if (String(t[4]).startsWith("cat-")) this.togglePreview(t, cx);
    else this.play(t, cx);
  }

  play(t, cx) {
    const id = String(t[4]);
    if (!/^[0-9A-Fa-f]+$/.test(id)) return;
    closeOverlay(props().overlay);
    jxa(`Application("Music").libraryPlaylists[0].tracks.whose({ persistentID: "${id}" })[0].play()`).catch(() => {});
  }

  // Al cerrarse el diálogo se corta el preview si sonaba.
  async close() {
    if (this.search && this.previewing) await hc(["kill", PREVIEW_NAME]).catch(() => {});
  }

  row(tr, i, t) {
    const id = String(tr[4]);
    const path = this.art[id];
    const on = i === this.sel;
    return h_flex().id(`am-row-${id}`).h(52).px(6).gap(10).items_center().rounded(8).cursor_pointer()
      .bg(on ? t.selected : "#00000000").hover((s) => s.bg(on ? t.selected : t.hover))
      .child(div().size(40).flex_none().rounded(6).overflow_hidden().bg(t.raised).flex().items_center().justify_center()
        .when(!!path, (el) => el.child(image(path).w(40).h(40)))
        .when(!path, (el) => el.child(svg(ICON("music")).size(14).text_color(t.dim))))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(12.5).text_color(t.foreground).child(tr[0]))
        .child(div().truncate().text_size(11).text_color(t.muted).child([tr[1], tr[2]].filter(Boolean).join(" · "))))
      .when(this.previewing === id, (el) => el.child(div().flex_none().text_size(11).text_color(t.accent).child("▶ preview")))
      .when(!!tr[3], (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi2).child("↓")));
  }

  renderSearch() {
    const t = theme();
    const list = this.matches();
    const catalog = this.mode === "catalog";
    const playlistsView = this.view === "playlists";
    const chip = (label, mode) => div().id(`am-${mode}`).px(10).h(24).flex().items_center().rounded(12).cursor_pointer()
      .text_size(11.5).border_1().border_color(this.mode === mode ? t.accent : t.border)
      .bg(this.mode === mode ? t.selected : "#00000000").text_color(this.mode === mode ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.setMode(mode, cx)).child(label);
    const status = playlistsView
      ? (this.playlists === null ? "Loading playlists…" : list.length === 0 ? "No playlist matches." : null)
      : catalog
      ? (this.catState === "idle" ? "Type to search all of Apple Music."
        : this.catState === "loading" ? "Searching Apple Music…"
        : this.catState === "error" ? `Couldn't reach Apple Music: ${this.catError}`
        : list.length === 0 ? "Nothing found." : null)
      : (this.tracks === null ? "Loading your library…"
        : this.error ? `Couldn't read Music: ${this.error}`
        : list.length === 0 ? (this.mode === "downloaded" ? "No downloaded tracks match. Try “All”." : "Nothing matches.")
        : null);
    const hint = playlistsView ? "↑↓ select · ↵ add · ⌫ back · esc closes" : catalog ? "↑↓ select · ↵ preview · tab filter · ctrl-o open in Music · esc" : "↑↓ select · ↵ play · ctrl-s playlist · tab filter · esc";
    return v_flex().id("am-search").size_full().min_h(0).p(12).gap(8).bg(t.popover)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .child(Input.new(this.input).h(34).flex_none().px(10).rounded(8).border_1().border_color(t.accent)
        .bg(t.background).text_size(12.5).text_color(t.foreground))
      .child(playlistsView
        ? div().h(24).flex().items_center().text_size(11.5).text_color(t.muted).truncate().child(`Add “${this.adding?.[0] ?? ""}” to…`)
        : h_flex().gap(6).items_center()
        .child(chip("Downloaded", "downloaded"))
        .child(chip("All", "all"))
        .child(chip("Catalog", "catalog"))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(t.dim).child(list.length && !status ? `${list.length}${list.length >= MAX_ROWS ? "+" : ""}` : "")))
      .child(div().flex_1().min_h(0).relative()
        .child(status
          ? div().p(10).text_size(12).text_color(t.muted).child(status)
          : v_virtual_list("am-rows", list.length, ROW, (i) => String(list[i]?.[4] ?? i), (range) =>
              list.slice(range.start, range.end).map((tr, k) => this.row(tr, range.start + k, t)))
              .track_scroll(this.scroll).size_full()
              .on_item_click((id, cx) => {
                const all = this.matches(), i = all.findIndex((x) => String(x[4]) === id);
                if (i < 0) return;
                this.sel = i;
                this.activate(all[i], cx);
              }))
        .when(!status, (el) => el.child(Scrollbar.vertical("am-rows").viewport_from_layout().absolute().inset_0())))
      .child(div().flex_none().text_size(10.5).text_color(t.dim).child(hint));
  }

  // ---- la barra ----------------------------------------------------------------------------

  render() {
    if (this.search) return this.renderSearch();
    const t = theme(), s = this.state;
    const box = v_flex().id(NAME).size_full().px(12).justify_center().gap(6).overflow_hidden()
      .bg(t.background).border_t(1).border_color(t.border).text_size(12).text_color(t.muted)
      .on_size_change((size, cx) => { if (Math.abs(size.width - (this.width ?? 0)) > 2) { this.width = size.width; cx.notify(); } });
    if (!s) return box;
    const button = (id, icon, tip) => {
      const main = id === "toggle";
      return div().id(`am-${id}`).size(main ? 28 : 24).flex_none().flex().items_center().justify_center()
        .rounded(main ? 14 : 4).cursor_pointer()
        .when(main, (el) => el.bg(t.raised).text_color(t.foreground))
        .when(!main, (el) => el.text_color(t.muted))
        .hover((el) => el.bg(t.hover).text_color(t.foreground)).tooltip(tip)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => this.act(id, cx))
        .child(svg(ICON(icon)).size(12));
    };
    const seconds = s.paused ? s.seconds : Math.min(s.duration || Infinity, s.seconds + (Date.now() - s.at) / 1000);
    const pct = s.duration > 0 ? Math.min(1, seconds / s.duration) : 0;
    const W = Math.max(40, (this.width ?? 360) - 24 - 2 * 34 - 2 * 8);
    return box
      .child(h_flex().gap(7).items_center().tooltip(`${s.title} · ${s.artist}`)
        .child(svg(ICON("music")).size(12).flex_none().text_color(s.paused ? t.dim : t.ansi1))
        .child(div().flex_shrink(1).min_w(0).truncate().text_color(s.paused ? t.muted : t.foreground).font_medium().child(s.title))
        .child(div().flex_shrink(2).min_w(0).truncate().text_color(t.dim).child(s.artist)))
      .child(h_flex().gap(8).items_center().text_size(11)
        .child(div().w(34).flex_none().text_color(t.dim).child(clock(seconds)))
        .child(div().w(W).h(4).flex_none().rounded(2).bg(t.raised).child(div().h_full().rounded(2).w(pct * W).bg(s.paused ? t.dim : t.ansi2)))
        .child(div().w(34).flex_none().text_right().text_color(t.dim).child(clock(s.duration))))
      .child(h_flex().gap(6).items_center().justify_center().children(CONTROLS.map(([id, icon, tip]) =>
        id === "toggle" ? button(id, s.paused ? "play" : "pause", s.paused ? "Play" : "Pause") : button(id, icon, tip))));
  }
}
