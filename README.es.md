![Claudius, emperor of the chat](config/profile/banner.en.png)

# Claudius

Un bot de Discord autoalojado que recuerda a las personas. Claudius conversa a través de cualquier LLM que le conectes, aprende cómo habla cada usuario (si lo acepta), imita su tono dentro de límites estrictos y se encarga de comandos cotidianos: búsqueda web, enlaces de YouTube, temporizadores, recordatorios, encuestas, quizzes y más. Todo se configura desde dentro de Discord.

[🇬🇧-English](README.md) · [🇩🇪-Deutsch](README.de.md) · [🇪🇸-Español](README.es.md) · [🇫🇷-Français](README.fr.md) · [🇮🇹-Italiano](README.it.md) · [🇧🇷-Português](README.pt-BR.md)

El propio Claudius habla alemán e inglés; sus menús están en esos idiomas.

## Funciones

| | |
|---|---|
| **Chat** | Responde cuando lo mencionas con @, le contestas o le escribes por DM (el propietario puede desactivar los DM). Alemán e inglés. |
| **Memoria por usuario** | Tras `/optin`: datos, un perfil de estilo y resúmenes breves de chats anteriores, recuperados por su significado. |
| **Imitación** | Descarado con los descarados, educado con los educados. Los límites estrictos fijos (ver abajo) se aplican siempre. |
| **GIFs y emojis** | Cuando algo tiene gracia, añade a su respuesta un GIF (GIPHY) que encaja con la situación cuando le escribes (no mientras habla en voz). Reacciona con emojis, también con los propios de tu servidor. |
| **Investigación** | Búsqueda web (Tavily) y búsqueda en YouTube: enlace, título y miniatura publicados en el chat. Sin reproducción. |
| **Tiempo** | Varios temporizadores con nombre, un cronómetro y recordatorios. Sobreviven a los reinicios. |
| **Diversión** | `/roastme`, `/quiz` con puntuación, `/poll` (también a partir de una frase normal), dados, moneda, elección al azar, `/summary`, pregunta del día. |
| **Ajustes en Discord** | `/settings` abarca modelos, persona, idioma, funciones, límites, permisos y voz. |
| **Voz** | Entra en tu canal de voz (`/join` o *"@Claudius come to my channel"*), escucha y responde en voz alta con voces de Azure. Palabra de activación o siempre activo, y "Claudius, stop" lo interrumpe. |
| **Moderación de voz** | Silencia, quita el silencio, mueve o expulsa a personas en voz: por orden de miembros con el rol de moderador o por decisión propia (también cuando otros lo azuzan). Cada parte se puede desactivar. |
| **Administración** | Silenciar, lista de canales permitidos, vetar usuarios, ver o borrar los datos de cualquiera, `/stats`, un límite de coste diario. |

## Inicio rápido

### 1. Crear la aplicación de Discord

1. Ve a <https://discord.com/developers/applications> y luego **New Application**.
2. En **Bot**, usa **Reset Token** y copia el token. Va en `DISCORD_TOKEN`.
3. Todavía en **Bot**, en **Privileged Gateway Intents**, activa:
   - **Message Content Intent**: permite a Claudius leer lo que le escribes
   - **Server Members Intent**: le permite comprobar los roles de administrador
4. En **Bot**, desactiva **Public Bot**, para que solo tú puedas añadir a Claudius a servidores. La memoria se comparte entre servidores, así que cada servidor al que entre Claudius debería ser uno de confianza.
5. En **OAuth2, URL Generator**, selecciona los scopes `bot` y `applications.commands` y los permisos de bot de abajo. Abre la URL y añade el bot a tu servidor.

   | Permiso (Developer Portal) | Necesario para |
   |---|---|
   | View Channels | ver los canales en los que se le usa |
   | Send Messages | cada respuesta, aviso de temporizador y de recordatorio |
   | Send Messages in Threads | respuestas dentro de hilos |
   | Embed Links | /help, /profile, /settings, vistas previas de YouTube |
   | Read Message History | responder a mensajes, /summary |
   | Send Polls | /poll |
   | Add Reactions | reaccionar a mensajes con un emoji |
   | Connect | entrar en canales de voz |
   | Speak | hablar en canales de voz |
   | Mute Members | moderación de voz: silenciar y quitar el silencio |
   | Move Members | moderación de voz: mover y expulsar de la voz |

   ¿Te falta alguno más adelante? Añádelo al rol **Claudius** en *Server Settings, Roles*, o abre una nueva URL de invitación con el permiso adicional para el mismo servidor; el bot se queda en el servidor. Un canal de voz con sus propias sobrescrituras de permisos también necesita Connect y Speak permitidos para ese rol.

El nombre, el avatar y el banner salen de `config/profile/`: `name.txt`, `avatar.png` y `banner.png` (también `.jpg`, `.gif` o `.webp`). `banner.de.png` / `banner.en.png` tienen prioridad y siguen a `language` en `config/defaults.json`, ya que la cuenta del bot tiene un solo banner para todos los servidores. Claudius los aplica a la cuenta del bot al arrancar, solo cuando un archivo ha cambiado; si falta un archivo, ese campo se queda como está. Discord permite unos dos cambios de nombre por hora; un cambio fallido se reintenta en el siguiente arranque. El avatar y el banner son globales, iguales en todos los servidores.

### 2. Configurar

```bash
git clone <this repo> claudius && cd claudius
cp .env.example .env    # then fill it in
```

Como mínimo: `DISCORD_TOKEN`, `OWNER_ID` (tu propio id de usuario) y una clave de IA: `LLM_API_KEY` para Abacus RouteLLM o cualquier proveedor compatible con OpenAI, o `ANTHROPIC_API_KEY`. Sin clave puedes probarlo igualmente con `LLM_FAKE=1`. Para la voz añade `GROQ_API_KEY`, `AZURE_SPEECH_KEY` y `AZURE_SPEECH_REGION` (ver [Voz](#voz)). `.env.example` explica cada variable.

### 3. Ejecutar con Docker (recomendado)

```bash
mkdir -p data backups   # create them as your user, so the container (uid 1000) can write
docker compose up -d --build
docker compose logs -f claudius
```

Esto construye la imagen, arranca Claudius e inicia un pequeño contenedor de copias de seguridad que copia la base de datos una vez al día en `BACKUP_DIR` (por defecto `./backups`) y conserva 14 días. Los datos viven en `./data` e incluyen la base de datos SQLite y el modelo de embeddings en caché, que se descarga una sola vez (unos 120 MB).

#### Actualizar

```bash
git pull
docker compose up -d --build
```

Los ajustes y la base de datos se conservan; los ajustes nuevos empiezan con sus valores por defecto. Revisa los cambios en el git log por si hay permisos o variables de `.env` nuevos.

### Ejecutar sin Docker

Node 22 o más reciente:

```bash
npm ci
npm run dev        # reads .env, restarts on change
npm test           # offline tests, no API keys needed
npm run smoke      # checks your .env against real Discord and your LLM
```

Pon `DEV_GUILD_ID` con tu servidor de pruebas para que los comandos de barra aparezcan al instante. El registro global puede tardar hasta una hora.

## Elegir modelos

Claudius habla con cualquier API **compatible con OpenAI** a través de `LLM_BASE_URL` y `LLM_API_KEY`:

| Proveedor | `LLM_BASE_URL` |
|---|---|
| Abacus RouteLLM (por defecto, muchos modelos con una sola clave) | `https://routellm.abacus.ai/v1` |
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Groq | `https://api.groq.com/openai/v1` |
| Ollama (local) | `http://localhost:11434/v1` |

En **/settings, AI & models** defines tres modelos por servidor. Por defecto es `claude-haiku-4-5`, que entienden Abacus y la API de Claude; con cualquier otro proveedor, pon allí primero tus propios nombres de modelo. Usa los nombres de modelo que lista tu proveedor; en Abacus es `GET /v1/models`.

- **Modelo de chat**: conversaciones y herramientas. Debe admitir llamadas a herramientas (tool calling); `npm run smoke` lo comprueba.
- **Modelo de filtro**: un modelo barato de sí/no que decide cuándo intervenir. Se usa en canales de voz en el modo siempre activo.
- **Modelo de memoria**: un modelo barato que convierte las conversaciones en datos y un perfil de estilo.

Antepón `anthropic:` a un modelo (por ejemplo `anthropic:claude-haiku-4-5`) para usar la API nativa de Claude con `ANTHROPIC_API_KEY`. El modelo `fake` responde sin conexión.

**Costes.** Cada llamada se tarifica con `config/prices.json` (USD por 1M de tokens). Los modelos desconocidos usan `default`, así que añade allí tus modelos para obtener cifras exactas. Cada servidor tiene un presupuesto diario (por defecto 1 $). Cuando se agota, Claudius hace una pausa hasta medianoche en la zona horaria del servidor (`/settings`, Language). La página Limits muestra el coste de hoy y el total. `/stats` muestra el gasto.

## Comandos

| Comando (DE) | Qué hace |
|---|---|
| `/optin` | Permite que Claudius te recuerde. |
| `/profile` (`/profil`) | Muestra todo lo guardado sobre ti. Los administradores pueden ver el de otros. |
| `/forget` (`/vergiss`) | Borra todo sobre ti y deja de recordarte. `fact:<id>` borra en cambio un único dato. Los administradores pueden hacerlo por otros. |
| `/timer start\|list\|cancel` | Temporizadores de cuenta atrás con nombre. |
| `/stopwatch` (`/stoppuhr`) | Inicia, detiene o consulta tu cronómetro. |
| `/remind` (`/erinnerung`) | `2h`, `18:00`, `6pm`, `tomorrow 9:00`, `24.12. 18:00` o `2026-12-24 18:00`. |
| `/search` (`/suche`) | Investiga en la web y responde con fuentes. |
| `/youtube` | Publica enlaces de vídeos con miniaturas. |
| `/roastme` | Un roast basado en lo que sabe de ti. |
| `/quiz` | Preguntas de trivial para todos. El primer clic correcto puntúa y entra en el marcador. Un intento por persona. |
| `/poll` (`/umfrage`) | `question` + `options: a; b; c`, o solo una frase y Claudius propone opciones. |
| `/dice` (`/wuerfel`), `/coin` (`/muenze`), `/pick` (`/zufall`) | Azar. |
| `/summary` (`/zusammenfassung`) | Resumen privado de las últimas horas en este canal. |
| `/join` | Claudius entra en tu canal de voz, o en el indicado en `channel`. |
| `/leave` | Claudius sale del canal de voz. |
| `/settings` (`/einstellungen`) | Menú de ajustes de administración. |
| `/stats` | Administración: uso y coste. |
| `/admin mute\|unmute\|ban\|unban` | Moderación para administradores. |

También puedes pedírselo sin más en el chat: *"@Claudius make a 5 minute pizza timer"*, *"find me a lofi video"*, *"remind me at 18:00 to take out the trash"*, *"tell Ben to come online"* (menciona a Ben con ese mensaje en un canal de texto normal: el que nombres, si no el canal por defecto de `/settings`, Permissions, y si no donde lo pediste; nunca en el chat de un canal de voz). Si tú, Ben y Claudius estáis en el mismo canal de voz, lo dice en voz alta allí en lugar de publicarlo. Si no encuentra un nombre, sugiere otros parecidos.

## Voz

1. Consigue las claves: **Groq** (voz a texto) en <https://console.groq.com/keys>, y un recurso de **Azure Speech** en el portal de Azure (*Create a resource, Speech service*; luego *Keys and Endpoint* te da la clave y la región, p. ej. `westeurope`). Ponlas en `.env` como `GROQ_API_KEY`, `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` y reinicia.
2. Entra en un canal de voz y escribe `/join`, o escribe *"@Claudius come to my channel"* o *"@Claudius go to channel Gaming"*. Solo entra en canales a los que puede entrar quien lo pide, y se va con `/leave`, cuando se lo pides en el chat o tras 2 minutos solo.
3. Háblale: *"Claudius, who won yesterday?"*. Responde en 1-3 frases habladas; los enlaces y vídeos van al canal de texto desde el que se le llamó, y los temporizadores también avisan allí.

**Modos** (`/settings`, Voice): *Wake word* solo responde cuando una intervención contiene "Claudius". *Always on* deja además que un modelo de filtro barato decida cuándo interviene (rara vez, normal, a menudo). Con *Interruptible* activado, solo su nombre lo detiene: "Claudius, stop" lo hace callar, "Claudius, something else: …" lo interrumpe con una pregunta nueva. El ruido y otras personas hablando no lo detienen.

**Voces**: en alemán `de-DE-ConradNeural` y en inglés `en-US-AndrewNeural` por defecto; habla en el idioma que ha oído. `/settings`, Voice tiene una lista de voces por idioma y *Enter another voice* para cualquier nombre de voz de Azure. Escúchalas todas en la Azure Voice Gallery: <https://speech.microsoft.com/portal/voicegallery> (filtra por idioma y copia el nombre, como `de-DE-FlorianMultilingualNeural`).

**Costes**: la transcripción de voz a texto cuesta unos 0,04 $ por hora de audio en Groq con Whisper Turbo (por defecto) o 0,11 $ con el más preciso Whisper Large v3 (se cambia en `/settings`, Voice), y cada intervención se factura como mínimo por 10 segundos. Azure factura el texto a voz por carácter (pon tu precio en `config/prices.json`, `_voice`; el nivel gratuito F0 incluye 0,5 millones de caracteres al mes). Ambos cuentan para el presupuesto diario por servidor. En **ambos modos todo lo que se dice en el canal se envía a Groq para transcribirlo** (así es como oye "Claudius"); *always on* añade una llamada barata al filtro por cada intervención. Los sonidos de menos de 0,4 s se descartan y no cuestan nada. Los usuarios vetados y un Claudius silenciado tampoco cuestan nada.

**Moderación**: necesita los permisos *Mute Members* y *Move Members* (ver la tabla de arriba). Tres interruptores en `/settings`, Features:
- *Voice moderation on request*: los miembros con el **rol de moderador** (`/settings`, Permissions) pueden decir *"Claudius, mute Ben"*, *"move Ben to AFK"*, *"kick Ben out"* o *"unmute Ben"*. Sin rol de moderador definido, nadie puede.
- *Mute on his own*: Claudius silencia a personas por su cuenta durante 1-60 minutos, a su elección, y levanta el silencio después o antes, p. ej. tras una disculpa. Cualquiera puede azuzarlo; él decide.
- *Kick on his own*: desconecta a personas de la voz en casos graves.

El propietario, los administradores y los miembros con el rol de moderador nunca son silenciados, movidos ni expulsados. Cada acción se publica con su motivo en el canal de texto. Un silencio impuesto por un moderador se mantiene hasta que alguien lo levante; un reinicio durante un silencio impuesto por él mismo lo deja activo.

**Comprobarlo**: `npm run smoke` pronuncia una frase con Azure y la pasa por Groq cuando las claves de voz están configuradas. La parte en vivo (voz de Discord con cifrado DAVE) se comprueba entrando en un canal y hablándole.

## Privacidad

- **No se guarda nada de un usuario que no haya ejecutado `/optin`.** Claudius le sigue respondiendo, usando solo los últimos mensajes del canal que guarda en memoria (RAM).
- `/profile` muestra todo lo que está guardado. `/forget` lo borra todo: datos, perfil, resúmenes de conversaciones, mensajes guardados, la parte del usuario en la nota de grupo, temporizadores y puntos del quiz. Los registros de costes no guardan ningún id de usuario. Las copias de seguridad diarias siguen conteniendo los datos borrados hasta 14 días.
- Los administradores de un servidor pueden ver y borrar la memoria de los miembros de ese servidor; el propietario puede hacerlo con todos. `/optin` lo indica. Los vetos de un administrador de servidor se aplican a ese servidor; los del propietario, en todas partes.
- Los datos solo se recuperan para el usuario al que pertenecen. Al modelo de memoria se le indica que guarde solo datos sobre quien habla, nunca sobre otras personas.
- Una breve **nota de grupo** por servidor guarda cosas compartidas, como bromas recurrentes. Se guarda por cada usuario que contribuye, así que `/forget` elimina la parte de ese usuario.
- **Voz**: el audio nunca se guarda, ni siquiera brevemente en disco; se mantiene en memoria hasta que se transcribe. Se transcribe a todos los del canal de voz y cualquiera puede recibir respuesta. Solo se guardan las conversaciones con Claudius de los usuarios que han dado su consentimiento, igual que en texto. Cuando Claudius entra, avisa en el canal de texto de que está escuchando (se desactiva en `/settings`, Voice).
- **Mensajes por encargo** ("tell Ben …"): Claudius menciona exactamente a un miembro del servidor, nunca a @everyone ni a roles. El mensaje no dice quién lo pidió; el registro del servidor anota los ids de quien lo pide y de quien lo recibe (sin contenido). Como máximo 5 por persona y hora; se desactiva en Features.
- `/summary` envía los mensajes recientes del canal a tu proveedor de LLM cuando alguien lo pide. No se guarda nada de ello.
- El propietario puede desactivar los mensajes directos para todo el bot en `/settings`, Permissions. Claudius ignora entonces los DM; `/optin`, `/profile`, `/forget` y `/help` siguen funcionando allí.
- Los mensajes van al proveedor de LLM que configures. Elige uno de confianza.

**Límites estrictos.** Se añaden siempre después de la persona y no se pueden editar desde Discord: nada de insultos discriminatorios, nada de ataques a rasgos protegidos (origen, religión, género, sexualidad, discapacidad), nada de insultar a personas ajenas a la conversación, nada de contar lo que alguien ha dicho y nada de bromas cuando alguien está dolido de verdad.

## Persona

Texto por defecto: `config/persona.de.md` y `config/persona.en.md`. Los administradores pueden sobrescribirlo por servidor en **/settings, Personality**; los límites estrictos se mantienen. Un servidor con persona propia la conserva tras una actualización; *Reset* en esa vista cambia al nuevo valor por defecto.

## Cómo funciona

La búsqueda en la memoria compara vectores de significado ("embeddings") de los datos. Solo se buscan los datos del usuario que habla, lo que además la mantiene rápida. Cambiar entre embeddings locales y por API (solo el propietario, en /settings) vuelve a indexar todos los datos automáticamente.

## Límites

- Voz: un canal por servidor a la vez. Una respuesta empieza cuando quien habla hace una pausa de 0,6 s; dice la primera frase mientras el resto aún se está generando. Cuenta con unos 2-4 s, más si antes busca en la web. La línea de log `voice reply … ms` muestra el tiempo real de cada respuesta.
- Sin reproducción de música ni de vídeo.
- La API de YouTube permite 100 búsquedas al día. El nivel gratuito de Tavily cubre 1000 búsquedas al mes.
- Un proceso, un archivo SQLite. Más que suficiente para un grupo de amigos de hasta unos cientos de usuarios.

## Licencia

MIT
