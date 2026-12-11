![Claudius, Kaiser des Chats](config/profile/banner.de.png)

# Claudius

Ein selbst gehosteter Discord-Bot, der sich Leute merkt. Claudius chattet über ein beliebiges KI-Modell, lernt, wie jeder User schreibt (nach Opt-in), spiegelt den Ton innerhalb fester Grenzen und erledigt Alltagskram: Websuche, YouTube-Links, Timer, Erinnerungen, Umfragen, Quiz und mehr. Eingestellt wird alles direkt in Discord.

[English README](README.md)

> **Stand:** Phase 2: Text-Chat und Sprachkanäle. Die Voice-Bibliotheken samt Discords Ende-zu-Ende-Verschlüsselung (DAVE) laden und funktionieren offline; in einem echten Discord-Sprachkanal ist Voice noch nicht getestet. Probleme bitte melden.

## Funktionen

| | |
|---|---|
| **Chat** | Antwortet auf @Erwähnung, auf Antworten auf seine Nachrichten und per DM (DMs kann der Owner ausschalten). Deutsch und Englisch. |
| **Gedächtnis pro User** | Nach `/optin`: Fakten, Stil-Profil und kurze Zusammenfassungen früherer Gespräche. Abgerufen wird nach Bedeutung. |
| **Spiegeln** | Frech zu Frechen, höflich zu Höflichen. Feste Grenzen (siehe unten) gelten immer. |
| **GIFs & Emojis** | Postet ein passendes GIF (GIPHY) oder reagiert mit einem Emoji, wenn es passt, auch mit den eigenen Emojis eures Servers. Eine geschriebene Antwort bleibt ihm wichtiger. |
| **Recherche** | Websuche (Tavily) und YouTube-Suche: Link, Titel und Vorschaubild kommen in den Chat. Kein Abspielen. |
| **Zeit** | Mehrere benannte Timer, Stoppuhr, Erinnerungen. Überleben einen Neustart. |
| **Spaß** | `/roastme`, `/quiz` mit Punktestand, `/umfrage` (auch aus einem Satz), Würfel, Münze, Zufallsauswahl, `/zusammenfassung`, Tagesfrage. |
| **Einstellungen in Discord** | `/einstellungen` für Modelle, Persönlichkeit, Sprache, Funktionen, Limits, Rechte und Voice. |
| **Voice** | Kommt in deinen Sprachkanal (`/join` oder *„@Claudius komm zu mir“*), hört zu und antwortet laut mit Azure-Stimmen oder mit der Sprache aus einem Hermes Agent. Weckwort oder immer an, und „Claudius, stopp“ unterbricht ihn. |
| **Voice-Moderation** | Mutet, entmutet, verschiebt oder kickt Leute im Voice: auf Befehl von Mitgliedern mit der Mod-Rolle oder nach eigenem Ermessen (auch wenn andere ihn anstacheln). Jeder Teil ist abschaltbar. |
| **Admin** | Stummschalten, erlaubte Channels, User sperren, Daten anderer ansehen oder löschen, `/stats`, Tageslimit für Kosten. |

## Schnellstart

### 1. Discord-Anwendung anlegen

1. Unter <https://discord.com/developers/applications> auf **New Application** klicken.
2. Unter **Bot** auf **Reset Token** klicken und den Token kopieren. Er kommt in `DISCORD_TOKEN`.
3. Ebenfalls unter **Bot**, bei **Privileged Gateway Intents**, einschalten:
   - **Message Content Intent**: damit Claudius lesen kann, was man ihm schreibt
   - **Server Members Intent**: für die Prüfung der Admin-Rollen

   Bis 100 Server ist das nur ein Schalter, ohne Verifizierung.
4. Unter **Bot** den Schalter **Public Bot** ausschalten, damit nur du Claudius auf Server holen kannst. Das Gedächtnis gilt serverübergreifend, also hol ihn nur auf Server, denen du vertraust.
5. Unter **OAuth2, URL Generator** die Scopes `bot` und `applications.commands` und die Bot-Rechte unten wählen. Die URL öffnen und den Bot auf deinen Server holen.

   | Recht im Developer Portal | Name in Discord | Wofür |
   |---|---|---|
   | View Channels | Kanäle ansehen | die Kanäle sehen, in denen er genutzt wird |
   | Send Messages | Nachrichten senden | jede Antwort, Timer- und Erinnerungs-Pings |
   | Send Messages in Threads | Nachrichten in Threads senden | Antworten in Threads |
   | Embed Links | Links einbetten | /hilfe, /profil, /einstellungen, YouTube-Vorschau |
   | Read Message History | Nachrichtenverlauf lesen | Antworten auf Nachrichten, /zusammenfassung |
   | Send Polls | Umfragen erstellen | /umfrage |
   | Add Reactions | Reaktionen hinzufügen | mit einem Emoji auf Nachrichten reagieren |
   | Connect | Verbinden | Sprachkanälen beitreten |
   | Speak | Sprechen | im Sprachkanal reden |
   | Mute Members | Mitglieder stummschalten | Voice-Moderation: muten und entmuten |
   | Move Members | Mitglieder verschieben | Voice-Moderation: verschieben und aus dem Voice werfen |

   Später etwas vergessen? In den *Servereinstellungen → Rollen* bei der Rolle **Claudius** einschalten, oder eine neue Einladungs-URL mit dem zusätzlichen Recht für denselben Server öffnen; der Bot bleibt dabei auf dem Server. Hat ein Sprachkanal eigene Berechtigungen, müssen dort Verbinden und Sprechen für diese Rolle ebenfalls erlaubt sein.

Name, Profilbild und Banner kommen aus `config/profile/`: `name.txt`, `avatar.png` und `banner.png` (auch `.jpg`, `.gif` oder `.webp`). `banner.de.png` / `banner.en.png` haben Vorrang und richten sich nach `language` in `config/defaults.json`, weil der Bot-Account nur einen Banner für alle Server hat. Claudius überträgt sie beim Start auf den Bot-Account, nur wenn sich eine Datei geändert hat; fehlt eine Datei, bleibt der Wert unverändert. Discord erlaubt etwa zwei Namensänderungen pro Stunde; eine fehlgeschlagene Änderung wird beim nächsten Start wiederholt. Profilbild und Banner gelten global, auf jedem Server gleich.

### 2. Konfigurieren

```bash
git clone <dieses Repo> claudius && cd claudius
cp .env.example .env    # dann ausfüllen
```

Mindestens nötig sind `DISCORD_TOKEN`, `OWNER_ID` (deine eigene User-ID) und ein KI-Schlüssel: `LLM_API_KEY` für Abacus RouteLLM oder einen anderen OpenAI-kompatiblen Anbieter, oder `ANTHROPIC_API_KEY`. Ohne Schlüssel kannst du ihn mit `LLM_FAKE=1` trotzdem ausprobieren. Für Voice kommen `GROQ_API_KEY`, `AZURE_SPEECH_KEY` und `AZURE_SPEECH_REGION` dazu, oder `HERMES_AUDIO_URL` und `HERMES_AUDIO_KEY` für einen Hermes Agent (siehe [Voice](#voice)). Jede Variable ist in `.env.example` erklärt.

### 3. Mit Docker starten (empfohlen)

```bash
mkdir -p data backups   # als dein User anlegen, damit der Container (uid 1000) schreiben darf
docker compose up -d --build
docker compose logs -f claudius
```

Damit wird das Image gebaut, Claudius gestartet, und ein kleiner Backup-Container startet mit. Er kopiert die Datenbank einmal täglich nach `BACKUP_DIR` (Standard `./backups`) und behält 14 Tage. Die Daten liegen in `./data`: die SQLite-Datenbank und das Embedding-Modell, das einmalig heruntergeladen wird (ca. 120 MB).

#### Aktualisieren

```bash
git pull
docker compose up -d --build
```

Einstellungen und Datenbank bleiben erhalten; neue Einstellungen starten mit ihrem Standardwert. Im Git-Log steht, ob neue Rechte oder `.env`-Variablen dazugekommen sind.

#### Image von Hand bauen

```bash
docker build -t claudius:latest .
docker run -d --name claudius --env-file .env -v "$PWD/data:/data" --restart unless-stopped claudius:latest
```

Das Image basiert auf `node:22-bookworm-slim` und enthält nur die Produktiv-Abhängigkeiten. Es läuft als unprivilegierter User `node`, und alle Daten liegen in `/data`. Aktualisieren: `git pull && docker compose up -d --build`.

### Ohne Docker

Node 22 oder neuer:

```bash
npm ci
npm run dev        # liest .env, startet bei Änderungen neu
npm test           # Offline-Tests, ohne API-Schlüssel
npm run smoke      # prüft deine .env gegen echtes Discord und dein KI-Modell
```

Setz `DEV_GUILD_ID` auf deinen Test-Server, dann erscheinen die Slash-Commands sofort. Global registriert dauert es bis zu einer Stunde.

## Modelle wählen

Claudius spricht mit jeder **OpenAI-kompatiblen** API über `LLM_BASE_URL` und `LLM_API_KEY`:

| Anbieter | `LLM_BASE_URL` |
|---|---|
| Abacus RouteLLM (Standard, viele Modelle mit einem Schlüssel) | `https://routellm.abacus.ai/v1` |
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Groq | `https://api.groq.com/openai/v1` |
| Ollama (lokal) | `http://localhost:11434/v1` |

Unter **/einstellungen, KI & Modelle** stellst du pro Server drei Modelle ein. Standard ist `claude-haiku-4-5`, das Abacus und die Claude-API verstehen; bei anderen Anbietern trägst du dort zuerst eigene Modellnamen ein. Die Modellnamen trägst du so ein, wie dein Anbieter sie listet; bei Abacus über `GET /v1/models`.

- **Chat-Modell**: für Gespräche und Tools. Es muss Tool-Aufrufe können; `npm run smoke` prüft das.
- **Gate-Modell**: ein günstiges Ja/Nein-Modell, das entscheidet, wann Claudius sich einmischt. Es wird im Sprachkanal im Modus „immer an“ genutzt.
- **Gedächtnis-Modell**: ein günstiges Modell, das aus Gesprächen Fakten und ein Stil-Profil macht.

Mit dem Präfix `anthropic:` (z. B. `anthropic:claude-haiku-4-5`) läuft das Modell über die native Claude-API mit `ANTHROPIC_API_KEY`. Das Modell `fake` antwortet offline.

**Kosten.** Jeder Aufruf wird über `config/prices.json` bepreist (USD pro 1 Mio. Tokens). Unbekannte Modelle nutzen `default`, trag deine Modelle dort also für genaue Zahlen ein. Pro Server gibt es ein Tagesbudget (Standard 1 $). Ist es aufgebraucht, pausiert Claudius bis Mitternacht in der Zeitzone des Servers (`/einstellungen`, Sprache). Die Limits-Seite zeigt die Kosten von heute und insgesamt. `/stats` zeigt die Ausgaben.

## Befehle

| Befehl | Was er tut |
|---|---|
| `/optin` | Claudius darf sich an dich erinnern. |
| `/profil` | Zeigt alles, was über dich gespeichert ist. Admins können andere ansehen. |
| `/vergiss` | Löscht alles über dich und beendet das Merken. Mit `fakt:<ID>` nur einen einzelnen Fakt. Admins können das auch für andere tun. |
| `/timer start\|liste\|abbrechen` | Benannte Countdown-Timer. |
| `/stoppuhr` | Starten, stoppen oder Stand abfragen. |
| `/erinnerung` | `2h`, `18:00`, `18 Uhr`, `morgen 9:00`, `24.12. 18:00` oder `2026-12-24 18:00`. |
| `/suche` | Recherchiert im Web und antwortet mit Quellen. |
| `/youtube` | Postet Video-Links mit Vorschaubild. |
| `/roastme` | Ein Roast, basierend auf dem, was Claudius über dich weiß. |
| `/quiz` | Quizfrage für alle. Der erste richtige Klick punktet und kommt auf die Bestenliste. Ein Versuch pro Person. |
| `/umfrage` | `frage` + `optionen: a; b; c`, oder nur ein Satz, dann schlägt Claudius Optionen vor. |
| `/wuerfel`, `/muenze`, `/zufall` | Zufall. |
| `/zusammenfassung` | Private Zusammenfassung der letzten Stunden in diesem Channel. |
| `/join` | Claudius kommt in deinen Sprachkanal oder in den bei `kanal` angegebenen. |
| `/leave` | Claudius verlässt den Sprachkanal. |
| `/einstellungen` | Einstellungsmenü für Admins. |
| `/stats` | Admin: Nutzung und Kosten. |
| `/admin mute\|unmute\|ban\|unban` | Moderation für Admins. |

Du kannst auch einfach im Chat fragen: *„@Claudius mach nen 5-Minuten-Timer für die Pizza“*, *„such mir ein Lofi-Video“*, *„erinner mich um 18:00 an den Müll“*, *„schreib Ben, dass er online kommen soll“* (pingt Ben mit der Nachricht in einem normalen Text-Channel: im genannten, sonst im Standard-Channel aus `/einstellungen`, Rechte, sonst dort, wo du gefragt hast; nie im Chat eines Sprachkanals).

## Voice

1. Schlüssel besorgen: **Groq** (Sprache zu Text) unter <https://console.groq.com/keys>, und eine **Azure Speech**-Ressource im Azure-Portal (*Ressource erstellen, Speech-Dienst*; unter *Schlüssel und Endpunkt* stehen Schlüssel und Region, z. B. `westeurope`). In der `.env` als `GROQ_API_KEY`, `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` eintragen und neu starten.
2. In einen Sprachkanal gehen und `/join` tippen, oder *„@Claudius komm zu mir“* bzw. *„@Claudius geh in Kanal Gaming“* schreiben. Er geht nur in Kanäle, die der Fragende selbst betreten darf, und geht mit `/leave`, auf Zuruf im Chat oder nach 2 Minuten allein wieder raus.
3. Mit ihm reden: *„Claudius, wer hat gestern gewonnen?“*. Er antwortet in 1-3 gesprochenen Sätzen; Links und Videos landen im Text-Channel, aus dem er gerufen wurde, und Timer pingen dort.

**Modi** (`/einstellungen`, Voice): *Weckwort* antwortet nur, wenn eine Äußerung „Claudius“ enthält. *Immer an* lässt zusätzlich ein günstiges Gate-Modell entscheiden, wann er sich einmischt (selten, normal, oft). Mit *Unterbrechbar* hört er nur auf zu reden, wenn jemand „Claudius“ sagt: „Claudius, stopp“ lässt ihn verstummen, „Claudius, was anderes: …“ unterbricht ihn mit einer neuen Frage. Geräusche und andere Gespräche unterbrechen ihn nicht.

**Stimmen**: Standard sind `de-DE-ConradNeural` und `en-US-AndrewNeural`; er spricht in der Sprache, die er gehört hat. Unter `/einstellungen`, Voice gibt es eine Liste pro Sprache und *Andere Stimme eintragen* für jeden Azure-Stimmennamen. Alle Stimmen anhören kannst du in der Azure Voice Gallery: <https://speech.microsoft.com/portal/voicegallery> (nach Sprache filtern, den Namen wie `de-DE-FlorianMultilingualNeural` kopieren). Die vollständige Namensliste: <https://learn.microsoft.com/azure/ai-services/speech-service/language-support?tabs=tts>.

**Kosten**: Sprache zu Text kostet bei Groq etwa 0,04 $ pro Audiostunde, jede Äußerung wird mit mindestens 10 Sekunden berechnet. Text zu Sprache rechnet Azure pro Zeichen ab (deinen Preis in `config/prices.json` unter `_voice` eintragen; die kostenlose Stufe F0 hat 0,5 Mio. Zeichen pro Monat). Beides zählt ins Tagesbudget des Servers. In **beiden Modi wird alles, was im Kanal gesagt wird, zur Transkription an Groq geschickt** (nur so hört er „Claudius“); *immer an* kostet zusätzlich einen günstigen Gate-Aufruf pro Äußerung. Geräusche unter 0,4 s werden verworfen und kosten nichts, ebenso gesperrte User und ein stummgeschalteter Claudius.

**Sprache über Hermes Agent (optional)**: Statt Groq und Azure kann Claudius Sprache-zu-Text und Text-zu-Sprache eines [Hermes Agent](https://hermes-agent.nousresearch.com) nutzen. Hermes hat selbst keine Audio-API, deshalb braucht es das Community-Plugin [hermes-audio-api](https://github.com/axAilotl/hermes-audio-api) (Hermes 0.23 oder neuer, `hermes gateway` muss laufen):

1. `hermes plugins install axAilotl/hermes-audio-api --enable`, dann unter `hermes tools`, Voice STT und TTS einrichten.
2. `hermes config set AUDIO_API_KEY <ein langer Zufallsschlüssel>`, und beim Plugin `host` auf `0.0.0.0` setzen, damit der Docker-Container es erreicht (Port 8643; den Port in der Firewall geschlossen halten).
3. In der `.env`: `HERMES_AUDIO_URL=http://host.docker.internal:8643` (ohne Docker `http://127.0.0.1:8643`) und `HERMES_AUDIO_KEY=<derselbe Schlüssel>`. Neu starten.

Sind beide gesetzt, übernimmt Hermes beide Richtungen, Groq und Azure werden nicht genutzt. Es spricht die Stimme, die in Hermes eingestellt ist; die Stimmenwahl in `/einstellungen` wirkt dann nicht. Das Plugin streamt nicht, deshalb fängt er etwas später an zu reden. Die Kostenzählung rechnet weiter mit Groq/Azure-Preisen, `/voice status` und das Tagesbudget zeigen also zu viel.

**Moderation**: braucht die Rechte *Mitglieder stummschalten* und *Mitglieder verschieben* (siehe Tabelle oben). Drei Schalter unter `/einstellungen`, Funktionen:
- *Voice-Moderation auf Zuruf*: Mitglieder mit der **Mod-Rolle** (`/einstellungen`, Rechte) können sagen *„Claudius, mute Ben“*, *„schieb Ben in AFK“*, *„kick Ben raus“* oder *„entmute Ben“*. Ohne gesetzte Mod-Rolle darf das niemand.
- *Selbst muten*: Claudius mutet Leute selbst für 1-60 Minuten, die Dauer wählt er, und hebt den Mute danach auf oder früher, z. B. nach einer Entschuldigung. Jeder kann ihn anstacheln; er entscheidet.
- *Selbst kicken*: wirft Leute in schweren Fällen aus dem Voice.

Owner, Admins und Mitglieder mit der Mod-Rolle werden nie gemutet, verschoben oder gekickt. Jede Aktion steht mit Grund im Text-Channel. Ein Mute von einem Moderator bleibt, bis ihn jemand aufhebt; ein Neustart während seines eigenen Mutes lässt diesen an.

**Prüfen**: `npm run smoke` lässt Azure einen Satz sprechen und schickt ihn durch Groq, wenn die Voice-Schlüssel gesetzt sind. Den Live-Teil (Discord-Voice mit DAVE-Verschlüsselung) prüfst du, indem du in einen Kanal gehst und mit ihm redest.

## Datenschutz

- **Über User ohne `/optin` wird nichts gespeichert.** Claudius antwortet ihnen trotzdem, nur mit den letzten Channel-Nachrichten im Arbeitsspeicher (RAM).
- `/profil` zeigt alles Gespeicherte. `/vergiss` löscht alles davon: Fakten, Profil, Gesprächs-Zusammenfassungen, gespeicherte Nachrichten, den eigenen Teil der Gruppen-Notiz, Timer und Quizpunkte. Kosteneinträge behalten keine User-ID. Die täglichen Backups enthalten gelöschte Daten noch bis zu 14 Tage.
- Admins eines Servers können das Gedächtnis von Mitgliedern dieses Servers ansehen und löschen, der Owner bei allen. `/optin` sagt das dazu. Sperren durch Server-Admins gelten auf dem Server, Sperren durch den Owner überall.
- Fakten werden nur für den User abgerufen, zu dem sie gehören. Das Gedächtnis-Modell speichert nur Fakten über den Sprecher selbst, nie über andere.
- Eine kurze **Gruppen-Notiz** pro Server hält Gemeinsames fest, etwa Insider-Witze. Sie wird pro beitragendem User gespeichert, `/vergiss` entfernt also dessen Teil.
- **Voice**: Audio wird nie gespeichert, auch nicht kurz auf der Platte; es liegt nur im Arbeitsspeicher, bis es transkribiert ist. Alle im Sprachkanal werden transkribiert und können eine Antwort bekommen. Gespeichert werden nur die Gespräche von Usern mit `/optin` mit Claudius, wie im Text. Beim Beitreten sagt Claudius im Text-Channel an, dass er zuhört (abschaltbar unter `/einstellungen`, Voice).
- **Nachrichten auf Zuruf** („schreib Ben …“): Claudius pingt genau ein Mitglied des Servers, nie @everyone oder Rollen. Die Nachricht nennt nicht, wer sie veranlasst hat; im Server-Log stehen die IDs von Absender und Empfänger (ohne Inhalt). Höchstens 5 pro Person und Stunde; abschaltbar unter Funktionen.
- `/zusammenfassung` schickt die letzten Channel-Nachrichten auf Anfrage an deinen KI-Anbieter. Davon wird nichts gespeichert.
- Der Owner kann Direktnachrichten für den ganzen Bot unter `/einstellungen`, Rechte ausschalten. Claudius ignoriert DMs dann; `/optin`, `/profil`, `/vergiss` und `/hilfe` funktionieren dort weiter.
- Nachrichten gehen an den KI-Anbieter, den du einstellst. Wähl einen, dem du vertraust.

**Feste Grenzen.** Sie werden immer nach der Persönlichkeit angehängt und lassen sich in Discord nicht bearbeiten: keine Beleidigungen wegen Herkunft, Religion, Geschlecht, Sexualität oder Behinderung, keine Angriffe auf Leute außerhalb des Gesprächs, kein Weitererzählen, und kein Gefrotzel, wenn jemand wirklich verletzt ist.

## Persönlichkeit

Der Standardtext steht in `config/persona.de.md` und `config/persona.en.md`. Admins können ihn pro Server unter **/einstellungen, Persönlichkeit** überschreiben; die festen Grenzen bleiben. Ein Server mit eigener Persönlichkeit behält sie nach einem Update; *Zurücksetzen* in dieser Ansicht holt den neuen Standard.

## Grenzen

- Voice: ein Sprachkanal pro Server gleichzeitig. Die Antwort beginnt, wenn der Sprecher 0,6 s Pause macht; den ersten Satz spricht er schon, während der Rest noch erzeugt wird. Rechne mit etwa 2-4 Sekunden, länger, wenn er erst im Web sucht. Die Log-Zeile `voice reply … ms` zeigt die echte Zeit pro Antwort.
- Kein Abspielen von Musik oder Videos.
- Die YouTube-API erlaubt 100 Suchen pro Tag. Tavily ist bis 1000 Suchen pro Monat kostenlos.
- Ein Prozess und eine SQLite-Datei. Für einen Freundeskreis bis einige Hundert User reicht das locker.

## Lizenz

MIT
