# Historial de cambios

## 0.8.2

- Restore **progress & volume slider artwork coloring on SteamOS 3.9.10+ (`20261217.1`)** (`src/components/VolumeSlider.tsx`):
  - Valve's December 2026 Steam client CSS module update removed `gamepadSliderClasses.SliderTrack` (`undefined`, which previously emitted `.ytm-compact-slider .undefined`) and changed `gamepadSliderClasses.SliderHandle` / `SliderHandleContainer` to space-separated multi-class strings (e.g. `"_1MCEBwX9aDk- IbP2BX0EgtE-"`), breaking single-class string interpolation.
  - Apply `--left-track-color` and `--colored-toggles-main-color` across `.ytm-compact-slider, .ytm-compact-slider *` so hashed internal track elements inherit the cover-derived accent color regardless of Steam client class renames, and split/CSS-escape multi-class `SliderHandle` and `SliderHandleContainer > *` tokens into individual valid selectors for the light detail-tinted slider thumb.
- Fix **`Could not update plugin (PermissionError).`** during automatic and manual GitHub self-updates (`py_modules/ytm_plugin_updater.py`):
  - Decky Loader installs the top-level plugin folder (`/home/deck/homebrew/plugins/YouTube Music`) and `plugin.json` as `root:root` (`0755`) while running unprivileged plugins as user `deck` (`_root`), causing temp-file creation (`.<file>.upd.<pid>`) and `os.replace()` in the top-level folder to fail with `PermissionError` even though subdirectories (`dist/`, `backend/`, `bin/`, `py_modules/`) and root files (`main.py`, `package.json`, `LICENSE`) are owned and writable by `deck:deck`.
  - Skip rewriting files whose on-disk bytes already match the verified archive (also avoiding unnecessary 125 MB `bin/node` writes), keep atomic `os.replace()` for all writable subdirectories and ELF binaries, fall back to `fsync`-backed in-place writes for `deck`-writable top-level text files (`main.py`, `package.json`, `LICENSE`) when the parent directory is `root:root`, tolerate `PermissionError` on `root`-owned `plugin.json` when structural loader fields (`name`, `api_version`, `flags`) are unchanged, and stage `package.json` last so the installed version marker only advances after all files are written.

## 0.8.1

- Fix phone/desktop **YouTube Music Cast connection & playback sync failures** (mid-December 2026 YouTube Lounge `screenIdSecret` enforcement):
  - Extend the build-time `yt-cast-receiver` bundler patch (`scripts/cast_receiver_patch.mjs`, fail-closed at build time) to request screen IDs with `?enable_screen_id_secret_generation=true`, persist `{ screenId, screenIdSecret }` in `mdxContext`, automatically upgrade legacy secret-less `datastore.json` screen IDs (and self-heal stale stored screen IDs that fail `initSession`), and send `screenIdSecret` + `enforce_screen_id_secret_validation=true` on all Lounge `/bc/bind`, `register_pairing_code`, and `get_pairing_code` requests.
  - Eliminate an upstream runaway retry loop in `yt-cast-receiver` `Session.end()` / `#refreshLoungeToken()` where a failed initial Lounge handshake attempted to send `LoungeScreenDisconnected` without `SID`/`gsessionid` and crashed on an undefined `oldRPC` connection, generating massive log files and preventing DIAL from starting on port 3000.
  - Listen for `terminate` events and stopped receiver status in `backend/src/server.ts` so the Cast receiver automatically rebuilds and re-advertises after transient Wi-Fi or Lounge RPC drops.
- Fix intermittent **first-attempt `"Could not play audio stream from YouTube. Please retry."`** errors:
  - Prioritize `ios_producer` ahead of `visionos` (`youtube:player_client=ios_producer,visionos`) and upgrade pre-flight stream verification (`probe_stream_url` / `probeStreamUrl`) from 1-byte `Range: bytes=0-0` to open-ended `Range: bytes=0-` (matching Chromium's `<audio>` element), catching `c=VISIONOS` tokens that pass 1-byte probes with `HTTP 206` but fail open-ended streaming with `HTTP 403 Forbidden`.
  - Guard `handleLocalError()` in `src/services/audioManager.ts` per `playbackGeneration` (and ignore benign `AbortError` interruptions) so Chromium firing both the media `error` event and rejecting `audioElement.play()` on a single failed stream attempt never burns the retry and prematurely skips/stops playback.
  - Switch prefetched stream URL caching in `main.py` from `time.monotonic()` (which pauses during Linux S3 suspend on SteamOS) to wall-clock `time.time()` with a tighter 4-minute TTL (`240 s`), preventing stale IP-bound `googlevideo.com` URLs from being served after waking the Steam Deck from sleep.

## 0.8.0

- Fix mid-December 2026 stream playback failures (`HTTP 403 Forbidden` on `googlevideo.com` in Chromium's `<audio>` element):
  - Bundle verified official **yt-dlp 2026.12.12**.
  - Switch primary extraction in both direct playback (`main.py`) and Cast (`backend/src/ytdlp.ts`) to a fast 2-stage verified pipeline: Stage 1 resolves direct progressive `audio/mp4` streams via JS-less clients (`visionos,ios_producer`) without YouTube's new 6-second `c=TVHTML5` (`tv_samsung` / `tv_downgraded`) time-lock, excludes unplayable `.m3u8` / `.mpd` manifests, and performs a 1-byte `Range: bytes=0-0` pre-flight check before handing the stream to `<audio>`. Stage 2 falls back to authenticated `--cookies` extraction (for age-restricted, private, or members-only songs) and automatically absorbs YouTube's 6-second `c=TVHTML5` delay until `Range: bytes=0-0` confirms `HTTP 200/206`.
  - Set `referrerPolicy="no-referrer"` on the persistent `<audio>` element so Steam's internal `steamloopback.host` origin is never sent to media CDNs, and surface clear playback error alerts if a single-song stream fails after retry.
- Add **Automatic Plugin Self-Updates from GitHub Releases** (`py_modules/ytm_plugin_updater.py`, `src/services/pluginUpdate.ts`, `Settings → Automatic Updates`):
  - Periodically checks official stable releases on `josejuanlr98/youtube-music-for-steam`, notifies via Steam toast when a new version is available or ready, downloads & verifies `SHA256SUMS` in the background, preloads Python modules in RAM for active-session safety, and atomically installs updated files onto disk so the new version activates automatically on the next Steam Deck restart.
  - Add a dedicated **Automatic Updates** section in Settings (localized across all 7 languages) showing installed plugin & `yt-dlp` versions, live update status, background auto-update & notification toggles, and a manual **Check for updates now** action, plus a status dot on the Settings gear icon.

## 0.7.9

- Fix `"YouTube did not provide a compatible audio stream. Please retry"` (`AUDIO_LOOKUP_FAILED`) across both direct playback and Cast (GitHub Issue #4):
  - Bundle verified official **yt-dlp 2026.11.23**, resolving the late-November 2026 YouTube player JS challenge failure (`TypeError: a.addOnDisposeCallback is not a function` on players `05a4ffc0`/`b485e332`/`b17b74e6`/`92eef845`) and the deprecated `tv` client (`The page needs to be reloaded`).
  - Fix automatic background `yt-dlp` updates on SteamOS inside Decky Loader's PyInstaller Python environment: build an explicit TLS `SSLContext` using SteamOS system CA bundles (`/etc/ssl/certs/ca-certificates.crt`) or `certifi` so `urllib.request.urlopen` no longer fails with `SSLCertVerificationError` (`URLError`), and strip PyInstaller `PYTHONHOME` / `SSL_CERT_FILE` leakage when probing or executing system `python3`.
  - Upgrade the extraction fallback in both `main.py` and `backend/src/ytdlp.ts` from the broken `tv,ios,mweb` client list to `youtube:player_client=tv_samsung,visionos,ios_producer` (`bestaudio[ext=m4a]/bestaudio/best[protocol^=http]`) and strip `--cookies` on fallback so JS-less clients (`visionos`, `ios_producer`) are not skipped by `yt-dlp`'s `SUPPORTS_COOKIES` filter when YouTube enables SABR-only experiments or alters web player JS challenges.
  - Keep `yt-dlp` diagnostic warnings on `stderr` (`--no-progress` instead of `--no-warnings -q`) so signature/SABR warnings trigger recovery and force-check for stable extractor updates when needed.

## 0.7.8

- Overhaul the visual design with **Material 3 Expressive** foundations (`14px`–`22px` squircle containers, `999px` pill actions, dynamic tonal surfaces derived from cover artwork palettes, and `cubic-bezier(0.2, 0, 0, 1)` motion curves).
- Fix poor-connection track switching so changing songs on slow or unstable Wi-Fi never replays the previous song: replace `yt-cast-receiver`'s 5-request `DefaultPlaylistRequestHandler` with a `0 ms` local-queue neighbour resolver, broadcast an immediate transition stop state, and guard stale audio error events.
- Accelerate lyrics loading by caching thread-local anonymous `YTMusic` instances, removing initial request throttle delays, tightening plain-lyrics fallback timing, and prefetching the actively playing track's lyrics as soon as playback starts.
- Speed up cover art crossfades (`180 ms cubic-bezier(0.2, 0, 0, 1)`, `200 ms` layer retirement) and backdrop crossfades (`240 ms`).
- Fix Fullscreen Lyrics progress bar transition glitches by retaining the previous track's artwork palette while the next cover decodes and keying `.ytm-fullscreen-progress` by `track.videoId`.
- Pre-warm top playlists on Library load, prefetch playlists on controller focus (`onRowFocus`), and mark single-page playlists with filtered unavailable items as complete on the initial preview read.
- Persist volume in `localStorage` (`ytm-volume-v1`) and synchronize `audioManager` before the first render so the Quick Access volume slider never flashes `100%` on open.
- Preserve healthy advertising Cast receiver sessions across the 1.5-second boot check for faster phone-to-Deck Cast discovery.
- Fix session persistence and header/Firefox import reliability (GitHub Issue #3): harden `ytmusicapi` library/cookie/visitorId parsing, inject `X-Goog-Visitor-Id` on pooled `YTMusic` sessions, add WAL-safe SQLite copy fallback and Zen/LibreWolf/Waterfox/Floorp support in `ytm_firefox.py`, and normalize JSON, cURL, Netscape `cookies.txt`, HTTP/2 pseudo-headers, and bare `Cookie:` strings in `load_headers_from_file`.

## 0.7.7

- Support Steam's native screensaver introduced in the October 2026 client update: temporarily disable its battery and AC timers while fullscreen lyrics are open, then restore the exact previous values on exit. Recover interrupted sessions and preserve manual timer changes.
- Polish cover transitions with decode-before-fade loading and bounded layers. Animate original and translated lyrics together, fade in newly available transcripts and prevent the first-line highlight flash when changing songs. Respect reduced motion.
- Clear the previous song's backdrop immediately when Nothing playing is shown, and stop ambient background motion while idle.
- Smooth Back navigation by coordinating a short exit animation with actual Steam route completion and destination painting before reopening Quick Access. Preserve nested view state and controller focus.
- Reduce lyric lookup latency with bounded parallel providers, shared in-flight requests, successful-result caching and canonical metadata for incomplete Cast tracks. Show plain lyrics while timing is pending; retain strict recording checks and retryable failures.
- Promote the user-tested beta.3 implementation. Release validation includes 25 frontend suites, 130 Python tests, 56 backend tests, TypeScript checks, production builds and verified installer/source archives. Native screensaver inhibition and restoration, lyric-provider latency and cover crossfades were also checked on Steam Deck during the beta review.

## 0.7.7-beta.3

- Reset fullscreen's backdrop immediately to its neutral palette on Nothing playing, remove the previous palette overlay and stop ambient motion while idle.
- Bind lyric highlights to their exact video and timed transcript. Do not attach old lines to a new track's audio clock; settle the active cue in a layout effect before painting.
- Fade each newly available transcript in over 280 ms, with original and translated lyrics together. Normal highlighting and translation updates do not restart the entry fade; reduced-motion preferences disable it.


## 0.7.7-beta.2

- Decode each new cover before a two-layer crossfade; cancel stale image loads and retire the previous cover after the fade. Preserve the last cover while Cast completes its metadata.
- Smooth lyric highlights and fractional scrolling, bridge short vocal breaths without highlighting instrumental cues, and avoid instant recentering when translated rows resize.
- Race YouTube and LRCLIB on a bounded worker pool without waiting for a slower losing provider. Deduplicate both provider requests and requests from multiple readers.
- Use canonical metadata for Cast tracks that initially arrive without a title, artist or duration; refresh the same video when frontend metadata improves.
- Show available plain lyrics while timing finishes, promote late synchronized results into cache, and retry temporary failures without caching them as successful results.
- Keep strict artist/title/duration checks and do not reuse album timing for longer music-video counterparts. Preserve translation Retry and the native fullscreen screensaver protection.
- Prefetch lyrics only while a reader is mounted, without translating unheard queue items. Existing playlist pagination, audio extraction and Cast transport remain unchanged.


## 0.7.7-beta.1

- Prevent the October 2026 native Steam screensaver from covering fullscreen lyrics, on both battery and AC power, using Steam's actual client settings and protobuf-aware setters.
- Restore each original timer when fullscreen closes or the plugin unloads. Recover interrupted sessions on the next plugin initialization; preserve manual user changes and already-disabled timers.
- Replace guessed screensaver APIs, synthetic activity events and X11 assumptions in the lyrics view with a small, serialized native-settings lease. Keep browser wake lock and suspend protection as supplemental safeguards.
- Smooth B navigation with a short exit animation, actual main-window History completion and destination painting before reopening Quick Access. Preserve nested parent views and unwind Settings sidebar routes safely.
- Avoid competing root entrance animations and retain the artwork-ready gate to prevent reopening with an old or incomplete palette.


## 0.7.6

- Refresh the Player layout, Cast badge, Music wordmark, artwork sampling and fullscreen background. Add fullscreen progress/time and larger cover art; publish three new Steam Deck screenshots.
- Use Google Translate's no-key endpoint before MyMemory/Apertium fallbacks. Preserve line alignment, persist Google-only successes, close responses, back off on 429/503 and share the translation time budget across providers.
- Keep translation failures visible with Retry, and update the provider descriptions in all seven interface languages. Restore the neutral idle Player helper text.
- Expand lyric lookup with cleaned title/artist metadata and LRCLIB search, requiring a matching artist and recording duration before using its synchronized lines. Retry transient lyric failures and return to lyric following after three seconds of manual browsing.
- Warm playlist previews and artwork earlier, retain more bounded collection cache entries and return to Quick Access sooner. Preserve progress through media transitions and normalize artist Topic suffixes.
- Persist the staged Node runtime and guard delayed Cast startup recovery so a connected or playing phone is not interrupted.
- Nest developer source files beneath project/ so the source-only ZIP cannot be installed by Decky as an uncompiled duplicate. Rebuild and verify runtime/source consistency, Linux executables, archive integrity and hashes before release.

## 0.7.5

- Meticulous optimization across Python, Node.js and the Steam/CEF interface, developed with assistance from Gemini 4 Argon.
- Near-instant transitions for prepared tracks: local playback starts prefetching the next song as audio begins and requests a second upcoming song after three seconds. Cast prepares its next song after one second. Fresh cached URLs and shared in-flight extractions avoid starting the same yt-dlp work twice.
- Next/Previous immediately silence the previous audio, reset the displayed progress and highlight the pressed control. Local playback previews the target metadata while resolving audio, and generation checks discard superseded UI responses.
- Reuse HTTP Keep-Alive sessions for catalogue/lyric work and preserve the extractor cache through XDG_CACHE_HOME.
- Skip copying an unchanged Node binary, perform staging and volume work off the Python event loop, reuse known audio sink indices, cache network detection by interface signature and use Decky's configured Cast datastore location.
- Limit artwork sampling to three concurrent requests, debounce palette persistence by 400 ms and skip fine lyric-clock updates while paused or when the reader document is hidden.
- Retry selected extractor signature/format failures with an alternate YouTube client profile, tolerate additional Radio/Mix parser failures and check for an exited Cast process during the existing maintenance loop.
- Keep the empty Player's Find a song in Library hint neutral instead of inheriting the previous cover color; actual artist text retains its artwork-derived color.
- Validation: 110 Python tests, 56 backend tests, 20 frontend regression suites, TypeScript checks, production builds and the actual extractor/runtime smoke probe. Transition speed depends on prefetch readiness and network/media loading; no universal millisecond benchmark is claimed.

## 0.7.4

- Restore working audio extraction using official Node 22.23.3. The previously bundled Node 20 was incompatible with the JavaScript challenge component required by current yt-dlp.
- Direct and Cast audio extraction now use the imported YouTube session when available, through private temporary cookie files restricted to YouTube. Anonymous Cast remains available without a plugin account.
- Upgrade ytmusicapi to 1.12.3 for playlist, search and parser fixes, preserving compatibility with optional lyrics/related tabs.
- Check official stable yt-dlp updates daily in the background. Verify release checksums, version and JavaScript runtime compatibility before replacing the extractor atomically. Keep updates across receiver/device restarts and retain the working version if an update fails.
- Automatically run the existing Settings Cast receiver restart once when Decky loads the plugin, including after a device reboot.
- Show actionable playback errors and stop probing additional songs when YouTube rejects the provider request or the audio engine fails. Only explicitly unavailable videos are candidates for skipping.
- Playback was confirmed working on Steam Deck with beta.6. Validation includes 104 Python tests, 55 backend tests, 20 frontend regression suites, production builds, the actual yt-dlp Node provider smoke check and installer integrity/import checks.

## 0.7.3

- Volume and progress slider thumbs now share the light cover color used by artist names, the translation badge and translated lyrics. Both separate handles and Steam track pseudo-element thumbs are covered.
- Fixed Steamcord notification compatibility: use its shared routing with plain-text titles and bodies instead of bypassing its safe renderer. Notifications identify YouTube Music and retain the song/artist text.
- Notification sound guards recover when another plugin replaces the Steam sound method, and unloading preserves that plugin's replacement.
- Verified against the actual Steamcord 1.40.3 notification source in both load orders, including safe/native modes, streamer policy, manual/fullscreen suppression and cleanup. Slider color checks pass at 1280x720 and 1280x800.

## 0.7.2

- Media rows now have one visual focus owner per Steam document. Rapid controller navigation no longer leaves highlighted cards or action buttons behind when native focus or Steam focus classes lag.
- Removed inherited row focus animations and focus-ring pseudo-elements so selection updates immediately.
- Leaving Settings with B closes the route once and reopens the YouTube Music Player panel.
- Tests cover rapid focus transfers, stale blur events, document isolation, internal action focus and repeated Settings Back input.

## 0.7.1

- Fixed untimed fullscreen lyrics jumping back after manual scrolling. Reading now pauses for five seconds after the last input and continues from the chosen position.
- At the end of untimed lyrics, reading waits five seconds before repeating, without an extra startup pause.
- Artist names and Cast text/icons now use the same light cover color as translated lyrics and the translation badge.
- Regression tests cover local/Cast readers, repeated manual input, looping, paused/hidden playback, cleanup and matching metadata colors.

## 0.7.0

- Library y Search permiten explorar canciones, álbumes, artistas y playlists, con Play/Shuffle en las colecciones y opciones individuales de cola. La búsqueda conserva su estado y recibe la categoría inicial de Library.
- Las ventanas nuevas de álbum, artista o playlist enfocan Play. B restaura categoría, página, posición y elemento de la ventana anterior, incluso al regresar de un álbum a la sección Albums de un artista.
- Refresh muestra una tanda nueva antes de completar las continuaciones. Las playlists usan sesiones de red independientes y caché compartida; una respuesta anterior al refresh no puede reemplazar los datos nuevos.
- El selector de Library tiene foco redondeado y legible, sin superponer bordes o cambiar la escala. Queue incorpora paginación inferior y todos los paginadores comparten el mismo comportamiento.
- Se consolidan las correcciones de las betas: seguimiento de letras, traducciones gratuitas con caché y fallback, UUID persistente de Cast, controles locales validados y orígenes restringidos.
- README actualizado con siete capturas nuevas; la imagen de diagnóstico del cursor queda excluida. El instalador y el código fuente se distribuyen por separado.

## 0.7.0-beta.9

- Queue incorpora Previous y Next inferiores. La paginación por botones mantiene el foco en el control superior correspondiente y vuelve al inicio de la lista; los gatillos conservan el acceso a la primera fila.
- Las ventanas de Search, playlist y artista/álbum dejan de recordar el paginador inferior como último hijo del grupo de canciones. Al bajar desde Next superior se entra por la primera fila de la nueva página.
- Search conserva la categoría inicial de Library, pero enfoca el campo de búsqueda para escribir inmediatamente. B y Back vuelven al plugin en Library; el estado de búsquedas realizadas se conserva.
- Se suaviza el aspecto de hover y foco en los controles de las ventanas: bordes redondeados, sin escalado ni una segunda capa rectangular de enfoque.
- Se adopta la revisión de Claude: hook compartido de paginación, limpieza de una condición redundante y validación de videoId en queue/jump. Las solicitudes mayores de 1 MB reciben 413 antes de terminar la carga, se pausa su lectura y se cierra la conexión después de entregar la respuesta.
- El reinicio del scroll localiza el contenedor por su overflow real; la clase privada de Steam queda únicamente como respaldo.

## 0.7.0-beta.8

- Se confirma y corrige el UUID persistente de Cast: la compilación pasa la identidad guardada al anunciante DIAL/SSDP. La reparación es reproducible y la compilación falla si no puede aplicarla.
- Seek y volumen validan números; los comandos rechazan JSON inválido y cuerpos demasiado grandes. HTTP y WebSocket admiten los orígenes locales de Steam y bloquean páginas externas.
- El heartbeat congela la misma estimación limitada a 15 segundos que informa al teléfono. Los IDs de reintento tienen tipo string o null.
- Next y Previous conservan el cursor en el botón superior correspondiente. Usar el control inferior sube la lista y devuelve el foco al superior; los gatillos conservan el enfoque en la primera fila.
- Search hereda la categoría de Library antes de la primera búsqueda y enfoca ese filtro. Después conserva su consulta, filtro, resultados y página, aunque se abra desde otra categoría.
- Los resultados de Search usan paginación de 40 elementos; el código para revisión incluye los tests de backend y la reparación de compilación.

## 0.7.0-beta.7

- Se integra la revisión de Claude: ordenamiento memoizado en playlists y catálogo, lecturas de preferencias en memoria y lectura directa de píxeles al extraer paletas.
- La caché de preferencias se invalida con eventos storage de otras ventanas de Steam, conserva opciones durante la sesión si falla el almacenamiento y libera sus observadores al descargar el plugin.
- La lectura automática sin timing usa RAF mientras se mueve y un único timeout para sus esperas. Pausar u ocultar el lector detiene los frames; el regreso manual de cinco segundos se conserva incluso durante una pausa de reproducción.
- Cambiar categorías mantiene el cursor en el selector, incluso al pasar entre playlists y las otras categorías. Los filtros de artistas dejan de enfocar la primera canción al cambiar de categoría.
- El resultado del reinicio Cast aparece arriba del formulario y se lleva a la vista. El mensaje se traduce a los siete idiomas; un doble clic no inicia dos reinicios.
- Cast descarta eventos del receptor anterior después de reiniciar y escrituras diferidas de volumen de una sesión antigua. Los errores al restaurar volumen se manejan sin propagarse como rechazos no controlados.

## 0.7.0-beta.6

- El SVG de traducción queda debajo de Source en ambos lectores, junto a Translating mientras carga. Ya no comparte espacio con el logo de YouTube Music.
- El icono y las letras traducidas comparten un pastel del color secundario de la portada: claro, con matiz visible y sin llegar al blanco. Las portadas monocromáticas conservan tonos neutros.
- Se conserva la animación y el difuminado compartido de original y traducción, además del regreso automático tras cinco segundos de lectura manual.

## 0.7.0-beta.5

- Sort conserva el foco en su botón al alternar el orden. Las filas dejan de pedir foco al ordenar, incluso después de haber cambiado de página o al terminar una carga en segundo plano.
- Los encabezados de Library dicen Your saved playlists/albums/songs/artists, con equivalentes en los siete idiomas.
- Las letras sincronizadas retoman la línea cantada tras cinco segundos desde el último movimiento manual, en pestaña y fullscreen. La lectura sin timing retoma su posición automática con el mismo plazo.
- El desplazamiento manual y el seguimiento usan una sola animación. Se evita que un frame manual antiguo compita con el regreso o quede activo por redondeo de píxeles; se desactiva el smooth nativo en el lector para no duplicar interpolaciones.
- Un SVG de traducción identifica la opción en Settings y aparece en ambos lectores cuando está activada, aunque la traducción siga cargando.

## 0.7.0-beta.4

- Una barra superior reúne filtro, ordenar y actualizar en todas las categorías de Library. Los encabezados distinguen tus playlists, álbumes, canciones y artistas en los siete idiomas.
- Álbumes, canciones y artistas guardan su orden predeterminado, A–Z o Z–A por separado. El reordenado manual sigue siendo exclusivo de las playlists; ordenar alfabéticamente carga el catálogo completo en segundo plano.
- Reproducir desde una colección cierra sus páginas, incluso al navegar de artista a álbum, y vuelve al Player. Play next y agregar a la cola mantienen abierta la colección. El destino Player sobrevive al remontaje del panel.
- Las traducciones usan un matiz muy claro de la portada y mantienen la misma animación y difuminado que el texto original.
- Las letras sincronizadas se centran cuando el diseño está listo y se ajustan si cambia la altura de las traducciones. La llegada de la traducción conserva el plazo de lectura manual; después de tres segundos vuelve el seguimiento.
- Las letras sin timing también regresan a su posición de lectura automática después del desplazamiento manual; el desplazamiento continúa respetando la pausa de reproducción.

## 0.7.0-beta.3

- Library separa con 12 px sus bloques de búsqueda, paginación, resultados y actualización; las tarjetas conservan su separación de 8 px.
- Refresh library usa el mismo tamaño de texto que Previous/Next y queda separado del paginador inferior.
- El contador mantiene ancho estable para sus números y los botones se adaptan al espacio disponible en paneles estrechos.

## 0.7.0-beta.2

- Play y Shuffle en las filas de álbumes, artistas y playlists de Library, Search y las vistas de artistas. Al abrir una colección aparecen también Play next y Add all.
- Cada artista abre en Canciones. Se elimina Todo de los filtros visibles y se distingue Artistas similares; las fotos son cuadradas y mantienen el encuadre al abrirse.
- Library muestra la primera tanda antes de cargar más en segundo plano. Next obtiene resultados adicionales sin un botón redundante de Cargar más, vuelve al inicio y enfoca la primera canción; L2/R2 conservan esa navegación.
- Traducción gratuita: Apertium respalda a MyMemory en los pares de idiomas compatibles. Se reducen las esperas de red y se conservan caché y resultados parciales.
- Las solicitudes de traducción para canciones o idiomas diferentes ya no se bloquean entre sí. Se corrige una carrera de inicialización del detector de idioma y se reutiliza su resultado.
- Pruebas de acciones, filtros, fotos, carga progresiva, foco de paginación, respaldo tras cuota agotada y detección concurrente.

## 0.7.0-beta.1

- Library filtra playlists, álbumes, artistas y canciones; Search incorpora los mismos filtros y una vista de todos los resultados.
- Los álbumes abren sus canciones y las acciones para reproducir o añadir todo. Los artistas abren canciones, álbumes, sencillos y artistas relacionados, con filtros y navegación de regreso.
- Las listas nuevas usan páginas de 40 elementos y navegación con L2/R2; al cambiar página se mueve el foco a la primera canción y se vuelve al inicio.
- Traducción gratuita sin claves: caché persistente por línea, versos repetidos reutilizados, recuperación de resultados parciales y reintento visible. El límite diario del proveedor sigue aplicando; nunca se reemplazan los originales por mensajes de error.
- Original y traducción comparten exactamente la misma animación de enfoque y opacidad. El desplazamiento manual de letras acumula el movimiento del mando y responde más rápido.
- El estado del audio se restaura en el primer render; las paletas se calculan al cambiar de canción, se guardan localmente y se adelantan para las dos próximas canciones. La apertura espera a la paleta inicial.
- Se detiene el audio antes de vaciar los datos al final de la cola y se descartan respuestas tardías de reanudación después de Stop.
- Las selecciones manuales siguen sin notificar después de un reintento de audio o una pausa; las canciones que avanzan automáticamente conservan sus notificaciones.
- Las playlists reutilizan datos recientes y comparten solicitudes concurrentes. Las lecturas del catálogo y sus continuaciones usan sesiones separadas para no bloquear controles de reproducción.

## 0.6.9

- Abre playlists para explorar canciones y reproducir o añadir cada pista; mejora paginación y navegación con controles de Steam.
- Añade siete idiomas de interfaz y traducción opcional de letras con idioma independiente. La traducción ahora muestra el agotamiento de cuota del proveedor, evita solicitudes repetidas y conserva siempre las letras originales.
- Las selecciones manuales de Search, Library, playlists y Queue dejan de generar notificaciones de canción; los cambios automáticos siguen notificando.
- Actualiza fondos y colores de la carátula, letras en pantalla completa y capturas de la interfaz.

## 0.6.9-beta.16

- Las traducciones de líneas no activas se atenúan y reducen levemente como sus letras originales; recuperan brillo con una transición al cantarse.

## 0.6.9-beta.15

- Las letras traducidas son un poco más pequeñas y usan un azul grisáceo suave para diferenciarlas del texto original blanco.

## 0.6.9-beta.14

- Al paginar una playlist o Queue con botones o gatillos, el foco nativo de Steam se mueve a la primera canción visible y la lista vuelve arriba.
- Las traducciones fullscreen usan un peso y tamaño más legibles, con una entrada más gradual y reposicionamiento de la línea activa al cargarse.
- El seguimiento de letras temporizadas consulta el reloj real del audio solo mientras Letras está abierta y adelanta ligeramente la pista visual para reducir la sensación de retraso.

## 0.6.9-beta.13

- Centrado real de los símbolos dentro de las cuatro acciones de playlist y desplazamiento del título solo cuando excede su espacio.
- Al cambiar la página desde el pie de una playlist se vuelve al inicio. L2 y R2 cambian página en el detalle y en Queue.
- Selector independiente de idioma de traducción, con el idioma de la interfaz como valor predeterminado.
- Las letras traducidas aparecen con una transición suave; el lector de pantalla completa usa tipografía y espaciado más cuidados. Las consultas de traducción se agrupan y ejecutan con concurrencia limitada.

## 0.6.9-beta.12

- Separamos las acciones del borde derecho en el detalle de playlist.
- Idioma en lista desplegable y traducciones de Settings, Shuffle, Repeat y acciones del mando.
- Traducción opcional de letras al idioma elegido, desactivada por defecto. Conserva originales y sincronización; si falla la traducción, muestra solo los originales.

## 0.6.9-beta.11

- Los iconos del encabezado de playlist usan una caja óptica común para quedar centrados y alineados.
- B desde el detalle de playlist vuelve de forma explícita a Library y restaura su posición; cada entrada al Player restablece su desplazamiento al inicio.
- Elegir manualmente una canción dentro de una playlist ya no muestra la notificación de cambio. Los cambios automáticos posteriores conservan su notificación.
- Settings incorpora idioma del sistema, English, Español, Français, Deutsch, Português, Italiano y 日本語. El selector es local, instantáneo y no añade procesos en segundo plano.

## 0.6.9-beta.10

- Las cuatro acciones de playlist pasan al lado derecho de su encabezado para dejar más espacio a las canciones en Steam Deck.
- Los controles de playlist, paginación y canciones agrupan explícitamente el movimiento horizontal y vertical del mando; cada icono tiene una descripción al enfocarlo.

## 0.6.9-beta.9

- Cada playlist de Library abre una página de detalle con sus canciones; A sobre la tarjeta abre el contenido y los botones pequeños conservan Play y Shuffle inmediatos.
- La página carga primero una tanda rápida y completa la lista en segundo plano. Muestra hasta 40 canciones por página para mantener fluida la navegación en listas grandes.
- Se pueden reproducir o agregar canciones individuales, y el encabezado permite reproducir, mezclar, poner siguiente o agregar la playlist completa.
- B vuelve a Library y restaura la pestaña, la posición de desplazamiento y el foco de la playlist abierta.

## 0.6.9-beta.8

- Fullscreen deja de generar colores complementarios: todos los tonos proceden de la carátula. Las portadas puramente blancas y negras producen una paleta gris basada en su propia luminosidad.
- Los dos campos del fondo recorren más distancia y cambian de forma con ciclos de 28 y 34 segundos, manteniendo la animación exclusivamente en transformaciones CSS.
- La importación manual explica por separado el procedimiento en navegadores Chromium y Firefox.
- El botón Import cookies incorpora un icono de galleta.

## 0.6.9-beta.7

- Settings elimina Appearance y el orden de pestañas queda fijo en Player · Library · Queue.
- Fullscreen combina los colores de la carátula en dos campos de luz con movimiento lento. Las portadas casi monocromáticas reciben tonos complementarios discretos para conservar variedad cromática.
- El fondo pausa su movimiento cuando el documento no está visible y respeta la preferencia de movimiento reducido; no usa filtros de desenfoque ni ciclos de animación en JavaScript.

## 0.6.9-beta.6

- Al cambiar de canción, la interfaz descarta inmediatamente la paleta anterior y muestra un neutro coherente hasta terminar de analizar la portada nueva; una carga tardía ya no puede repintar la pista equivocada.
- Stop usa una paleta acero azul inspirada en el estado “Nothing playing” en vez de conservar el color de la última canción.
- Lyrics compactas eliminan el delineado de la burbuja interior para que la lectura se perciba como una sola superficie.
- Like y dislike comparten el mismo borde sutil de la carátula que el resto de los controles del reproductor.
- Se añade un paquete de código fuente legible y reproducible para revisión externa.

## 0.6.9-beta.5

- Player vuelve a ser la primera pestaña; el orden predeterminado es Player · Library · Queue y puede invertirse a Player · Queue · Library desde Appearance.
- El último color real de la carátula se conserva tras Stop, con degradado vertical a transparente; filas de Library, Queue y Search mantienen su color sin necesitar foco.
- Player usa superficies coloreadas transparentes en vez de gris y una cápsula de canción más saturada para distinguirla del fondo.
- Las letras sin timing dejan de desplazarse mientras la reproducción está pausada.
- Settings elimina Tor Browser, renombra el botón a Import cookies y devuelve los botones del encabezado a su forma nativa.

## 0.6.9-beta.4

- El fondo de Quick Access usa un color de la carátula que se desvanece a transparente; reproductor y letras compactas dejan ver mejor ese color.
- Nuevo orden de pestañas Library · Player · Queue, con Player como pantalla inicial.
- La notificación de conexión usa carátula cuadrada con el mismo redondeo que la de canción; la notificación de canción no cambia.
- Settings muestra los navegadores compatibles y la importación manual, explica cuándo reiniciar Cast y elimina el botón Stop Cast / Unlink redundante.
- Los botones Back y Settings del encabezado comparten redondeo.

## 0.6.9-beta.3

- La importación automática de cookies queda limitada a Firefox, Zen, LibreWolf, Waterfox y Floorp; Tor Browser usa la importación manual porque normalmente no conserva cookies al cerrarse.
- Se eliminó la lectura Chromium y sus dependencias de keyring; la importación ya no requiere KWallet ni Secret Service.

## 0.6.9-beta.2

- La importación Chromium se ejecuta con la sesión del usuario Steam para acceder al bus de escritorio y al keyring correspondiente.
- Los errores distinguen entre una sesión de escritorio no disponible y cookies que el keyring no pudo descifrar; Firefox y Zen siguen disponibles como alternativa.

## 0.6.9-beta.1

- El panel de Quick Access se distingue mejor de las filas coloreadas de biblioteca y cola.
- La cápsula del reproductor tiene un borde superior más discreto; las lyrics compactas ahora usan bordes redondeados y colores acordes al tema.
- Importación local de sesión desde Firefox y Zen, además de Chrome, Brave, Opera, Chromium, Edge y Vivaldi cuando el almacén de claves del escritorio puede desbloquear sus cookies.
- El importador busca cookies solo de YouTube, valida la cuenta y conserva la sesión previa si falla.

## 0.6.8

- Lanzamiento de **YouTube Music for Steam**, con soporte objetivo para Steam Deck y Steam Machine en SteamOS cuando Decky Loader está disponible.
- Inicio más rápido de playlists: reproduce el primer lote mientras el resto se carga en segundo plano.
- Importación más sencilla de sesiones desde Firefox, reordenamiento de biblioteca y cola, y orden alfabético personalizado.
- Letras a pantalla completa con seguimiento sincronizado, protección temporal contra suspensión y fondo animado de carátula.
- Mejoras visuales en reproductor, búsqueda, biblioteca, cola, letras y notificaciones.
- Recuperación de Cast, controles de volumen y likes, y limpieza de sesión al usar Stop.

## 0.6.3

- Respect independent connection and track notification sound preferences when Steam displays queued toasts.
- Preserve sounds for Steam achievements and other plugins; remove the compatibility hook on plugin unload.

## 0.6.2

- Automatically enable Cast-only mode when signed out; keep Player and Queue accessible.
- Explain optional account setup in Library and disable account-only actions without cookies.
- Refresh account access after sign-in/sign-out without polling.
- Apply the ytmusicapi compatibility patch in clean builds and CI.

## 0.6.1

- Logo de conexión centrado y más grande.
- Foco nativo automático en Lyrics.
- Ayuda centrada como L1 Up · R1 Down.

## 0.6.0

- Reordenamiento de cola y Play next.
- Notificaciones de conexión y canción con sonido configurable.
- Cola Cast respetada al avanzar y retroceder.

## 0.5.9

- Encabezados centrados y carátula responsive.
- Altura del panel adaptada al viewport.

Las notas históricas detalladas se conservan en RELEASE-*.md.
