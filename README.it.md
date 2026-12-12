![Claudius, emperor of the chat](config/profile/banner.en.png)

# Claudius

Un bot Discord self-hosted che si ricorda delle persone. Claudius chatta tramite qualsiasi LLM tu gli colleghi, impara come parla ogni utente (se acconsente), ne rispecchia il tono entro limiti rigidi e gestisce i comandi di tutti i giorni: ricerca web, link di YouTube, timer, promemoria, sondaggi, quiz e altro. Tutto si configura direttamente da Discord.

[🇬🇧-English](README.md) · [🇩🇪-Deutsch](README.de.md) · [🇪🇸-Español](README.es.md) · [🇫🇷-Français](README.fr.md) · [🇮🇹-Italiano](README.it.md) · [🇧🇷-Português](README.pt-BR.md)

Claudius in sé parla tedesco e inglese; i suoi menu sono in queste lingue.

## Funzionalità

| | |
|---|---|
| **Chat** | Risponde quando lo menzioni con @, gli rispondi o gli scrivi in DM (il proprietario può disattivare i DM). Tedesco e inglese. |
| **Memoria per utente** | Dopo `/optin`: fatti, un profilo di stile e brevi riassunti delle chat passate, richiamati in base al significato. |
| **Rispecchiamento** | Sfacciato con gli sfacciati, educato con gli educati. I limiti rigidi fissi (vedi sotto) valgono sempre. |
| **GIF ed emoji** | Quando qualcosa è divertente, aggiunge alla risposta una GIF (GIPHY) adatta alla situazione quando gli scrivi (non mentre parla in voce). Reagisce con emoji, anche quelle del tuo server. |
| **Ricerca** | Ricerca web (Tavily) e ricerca su YouTube: link, titolo e miniatura pubblicati in chat. Nessuna riproduzione. |
| **Tempo** | Più timer con nome, un cronometro e promemoria. Sopravvivono ai riavvii. |
| **Svago** | `/roastme`, `/quiz` con punteggi, `/poll` (anche da una frase normale), dadi, moneta, scelta casuale, `/summary`, domanda del giorno. |
| **Impostazioni in Discord** | `/settings` copre modelli, persona, lingua, funzionalità, limiti, permessi e voce. |
| **Voce** | Entra nel tuo canale vocale (`/join` o *"@Claudius come to my channel"*), ascolta e risponde ad alta voce con le voci di Azure. Parola di attivazione o sempre attivo, e "Claudius, stop" lo interrompe. |
| **Moderazione vocale** | Silenzia, riattiva l'audio, sposta o espelle persone in voce: su ordine dei membri con il ruolo di moderatore, oppure di sua iniziativa (anche quando altri lo istigano). Ogni parte si può disattivare. |
| **Amministrazione** | Silenziamento, lista dei canali consentiti, ban degli utenti, visualizzazione o cancellazione dei dati di chiunque, `/stats`, un limite di costo giornaliero. |

## Avvio rapido

### 1. Crea l'applicazione Discord

1. Vai su <https://discord.com/developers/applications>, poi **New Application**.
2. In **Bot**, usa **Reset Token** e copia il token. Va in `DISCORD_TOKEN`.
3. Sempre in **Bot**, in **Privileged Gateway Intents**, attiva:
   - **Message Content Intent**: permette a Claudius di leggere ciò che gli scrivi
   - **Server Members Intent**: gli permette di controllare i ruoli di amministratore
4. In **Bot**, disattiva **Public Bot**, così solo tu puoi aggiungere Claudius ai server. La memoria è condivisa tra i server, quindi ogni server in cui entra Claudius dovrebbe essere uno di cui ti fidi.
5. In **OAuth2, URL Generator**, seleziona gli scope `bot` e `applications.commands` e i permessi del bot qui sotto. Apri l'URL e aggiungi il bot al tuo server.

   | Permesso (Developer Portal) | Serve per |
   |---|---|
   | View Channels | vedere i canali in cui viene usato |
   | Send Messages | ogni risposta, notifica di timer e di promemoria |
   | Send Messages in Threads | le risposte nei thread |
   | Embed Links | /help, /profile, /settings, anteprime di YouTube |
   | Read Message History | rispondere ai messaggi, /summary |
   | Send Polls | /poll |
   | Add Reactions | reagire ai messaggi con un'emoji |
   | Connect | entrare nei canali vocali |
   | Speak | parlare nei canali vocali |
   | Mute Members | moderazione vocale: silenziare e riattivare l'audio |
   | Move Members | moderazione vocale: spostare ed espellere dalla voce |

   Ne manca uno più avanti? Aggiungilo al ruolo **Claudius** in *Server Settings, Roles*, oppure apri un nuovo URL di invito con il permesso in più per lo stesso server; il bot resta sul server. Un canale vocale con proprie eccezioni ai permessi deve consentire Connect e Speak anche per quel ruolo.

Nome, avatar e banner vengono da `config/profile/`: `name.txt`, `avatar.png` e `banner.png` (anche `.jpg`, `.gif` o `.webp`). `banner.de.png` / `banner.en.png` hanno la precedenza e seguono `language` in `config/defaults.json`, dato che l'account del bot ha un solo banner per tutti i server. Claudius li applica all'account del bot all'avvio, solo quando un file è cambiato; un file mancante lascia quel campo com'è. Discord consente circa due cambi di nome all'ora; un cambio non riuscito viene ritentato all'avvio successivo. Avatar e banner sono globali, uguali su ogni server.

### 2. Configura

```bash
git clone <this repo> claudius && cd claudius
cp .env.example .env    # then fill it in
```

Come minimo: `DISCORD_TOKEN`, `OWNER_ID` (il tuo id utente) e una chiave IA: `LLM_API_KEY` per Abacus RouteLLM o qualsiasi provider compatibile con OpenAI, oppure `ANTHROPIC_API_KEY`. Senza chiave puoi comunque provarlo con `LLM_FAKE=1`. Per la voce aggiungi `GROQ_API_KEY`, `AZURE_SPEECH_KEY` e `AZURE_SPEECH_REGION` (vedi [Voce](#voce)). `.env.example` spiega ogni variabile.

### 3. Avvio con Docker (consigliato)

```bash
mkdir -p data backups   # create them as your user, so the container (uid 1000) can write
docker compose up -d --build
docker compose logs -f claudius
```

Questo costruisce l'immagine, avvia Claudius e avvia un piccolo container di backup che copia il database una volta al giorno in `BACKUP_DIR` (predefinito `./backups`) e conserva 14 giorni. I dati stanno in `./data` e comprendono il database SQLite e il modello di embedding in cache, scaricato una sola volta (circa 120 MB).

#### Aggiornare

```bash
git pull
docker compose up -d --build
```

Impostazioni e database vengono mantenuti; le nuove impostazioni partono con i valori predefiniti. Leggi le modifiche nel git log per eventuali nuovi permessi o variabili `.env`.

### Avvio senza Docker

Node 22 o più recente:

```bash
npm ci
npm run dev        # reads .env, restarts on change
npm test           # offline tests, no API keys needed
npm run smoke      # checks your .env against real Discord and your LLM
```

Imposta `DEV_GUILD_ID` sul tuo server di prova perché gli slash command compaiano subito. La registrazione globale può richiedere fino a un'ora.

## Scegliere i modelli

Claudius parla con qualsiasi API **compatibile con OpenAI** tramite `LLM_BASE_URL` e `LLM_API_KEY`:

| Provider | `LLM_BASE_URL` |
|---|---|
| Abacus RouteLLM (predefinito, molti modelli con una sola chiave) | `https://routellm.abacus.ai/v1` |
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Groq | `https://api.groq.com/openai/v1` |
| Ollama (locale) | `http://localhost:11434/v1` |

In **/settings, AI & models** imposti tre modelli per server. Il predefinito è `claude-haiku-4-5`, che Abacus e l'API di Claude capiscono; con qualsiasi altro provider, imposta prima lì i tuoi nomi di modello. Usa i nomi di modello elencati dal tuo provider; per Abacus è `GET /v1/models`.

- **Modello di chat**: conversazioni e strumenti. Deve supportare il tool calling; `npm run smoke` lo verifica.
- **Modello filtro**: un modello sì/no economico che decide quando intervenire. Si usa nei canali vocali in modalità sempre attivo.
- **Modello di memoria**: un modello economico che trasforma le conversazioni in fatti e in un profilo di stile.

Anteponi `anthropic:` a un modello (per esempio `anthropic:claude-haiku-4-5`) per usare l'API nativa di Claude con `ANTHROPIC_API_KEY`. Il modello `fake` risponde offline.

**Costi.** Ogni chiamata viene prezzata con `config/prices.json` (USD per 1M di token). I modelli sconosciuti usano `default`, quindi aggiungi lì i tuoi modelli per avere cifre precise. Ogni server ha un budget giornaliero (predefinito 1 $). Una volta esaurito, Claudius si ferma fino a mezzanotte nel fuso orario del server (`/settings`, Language). La pagina Limits mostra il costo di oggi e quello totale. `/stats` mostra la spesa.

## Comandi

| Comando (DE) | Cosa fa |
|---|---|
| `/optin` | Permette a Claudius di ricordarsi di te. |
| `/profile` (`/profil`) | Mostra tutto ciò che è salvato su di te. Gli amministratori possono vedere quello degli altri. |
| `/forget` (`/vergiss`) | Cancella tutto su di te e smette di ricordare. `fact:<id>` cancella invece un singolo fatto. Gli amministratori possono farlo per altri. |
| `/timer start\|list\|cancel` | Timer con conto alla rovescia e nome. |
| `/stopwatch` (`/stoppuhr`) | Avvia, ferma o controlla il tuo cronometro. |
| `/remind` (`/erinnerung`) | `2h`, `18:00`, `6pm`, `tomorrow 9:00`, `24.12. 18:00` o `2026-12-24 18:00`. |
| `/search` (`/suche`) | Fa ricerche sul web e risponde con le fonti. |
| `/youtube` | Pubblica link a video con miniature. |
| `/roastme` | Un roast basato su ciò che sa di te. |
| `/quiz` | Quiz di cultura generale per tutti. Il primo clic corretto fa punto e finisce in classifica. Un tentativo a testa. |
| `/poll` (`/umfrage`) | `question` + `options: a; b; c`, oppure solo una frase e Claudius propone le opzioni. |
| `/dice` (`/wuerfel`), `/coin` (`/muenze`), `/pick` (`/zufall`) | Casualità. |
| `/summary` (`/zusammenfassung`) | Riassunto privato delle ultime ore in questo canale. |
| `/join` | Claudius entra nel tuo canale vocale, o in quello indicato in `channel`. |
| `/leave` | Claudius lascia il canale vocale. |
| `/settings` (`/einstellungen`) | Menu delle impostazioni di amministrazione. |
| `/stats` | Admin: utilizzo e costi. |
| `/admin mute\|unmute\|ban\|unban` | Moderazione per amministratori. |

Puoi anche semplicemente chiedere in chat: *"@Claudius make a 5 minute pizza timer"*, *"find me a lofi video"*, *"remind me at 18:00 to take out the trash"*, *"tell Ben to come online"* (menziona Ben con quel messaggio in un normale canale di testo: quello che nomini, altrimenti il canale predefinito da `/settings`, Permissions, altrimenti dove l'hai chiesto; mai nella chat di un canale vocale). Se tu, Ben e Claudius siete nello stesso canale vocale, lo dice ad alta voce lì invece di scriverlo. Se non trova un nome, suggerisce nomi simili.

## Voce

1. Procurati le chiavi: **Groq** (da voce a testo) su <https://console.groq.com/keys>, e una risorsa **Azure Speech** nel portale Azure (*Create a resource, Speech service*; poi *Keys and Endpoint* ti dà la chiave e la regione, es. `westeurope`). Mettile in `.env` come `GROQ_API_KEY`, `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` e riavvia.
2. Entra in un canale vocale e digita `/join`, oppure scrivi *"@Claudius come to my channel"* o *"@Claudius go to channel Gaming"*. Entra solo nei canali in cui può entrare chi lo chiede, ed esce con `/leave`, quando glielo chiedi in chat, o dopo 2 minuti da solo.
3. Parlagli: *"Claudius, who won yesterday?"*. Risponde con 1-3 frasi parlate; link e video vanno nel canale di testo da cui è stato chiamato, e anche i timer suonano lì.

**Modalità** (`/settings`, Voice): *Wake word* risponde solo quando un intervento contiene "Claudius". *Always on* lascia inoltre decidere a un modello filtro economico quando intervenire (raramente, normale, spesso). Con *Interruptible* attivo, solo il suo nome lo ferma: "Claudius, stop" lo zittisce, "Claudius, something else: …" lo interrompe con una nuova domanda. Il rumore e le altre persone che parlano non lo fermano.

**Voci**: in tedesco `de-DE-ConradNeural` e in inglese `en-US-AndrewNeural` di default; parla nella lingua che ha sentito. `/settings`, Voice ha un elenco di voci per lingua e *Enter another voice* per qualsiasi nome di voce Azure. Ascoltale tutte nell'Azure Voice Gallery: <https://speech.microsoft.com/portal/voicegallery> (filtra per lingua, copia il nome, ad esempio `de-DE-FlorianMultilingualNeural`).

**Costi**: la trascrizione da voce a testo costa circa 0,04 $ per ora di audio su Groq con Whisper Turbo (predefinito) o 0,11 $ con il più preciso Whisper Large v3 (si cambia in `/settings`, Voice), e ogni intervento viene fatturato per almeno 10 secondi. La sintesi vocale è fatturata da Azure a carattere (imposta il tuo prezzo in `config/prices.json`, `_voice`; il piano gratuito F0 include 0,5 milioni di caratteri al mese). Entrambi rientrano nel budget giornaliero per server. In **entrambe le modalità tutto ciò che si dice nel canale viene inviato a Groq per la trascrizione** (è così che sente "Claudius"); *always on* aggiunge una chiamata economica al filtro per ogni intervento. I suoni più brevi di 0,4 s vengono scartati e non costano nulla. Nemmeno gli utenti bannati e un Claudius silenziato costano qualcosa.

**Moderazione**: richiede i permessi *Mute Members* e *Move Members* (vedi la tabella sopra). Tre interruttori in `/settings`, Features:
- *Voice moderation on request*: i membri con il **ruolo di moderatore** (`/settings`, Permissions) possono dire *"Claudius, mute Ben"*, *"move Ben to AFK"*, *"kick Ben out"* o *"unmute Ben"*. Se non è impostato un ruolo di moderatore, nessuno può farlo.
- *Mute on his own*: Claudius silenzia le persone di sua iniziativa per 1-60 minuti, a sua scelta, e toglie il silenziamento dopo o prima, es. dopo delle scuse. Chiunque può istigarlo; decide lui.
- *Kick on his own*: disconnette persone dalla voce nei casi gravi.

Il proprietario, gli amministratori e i membri con il ruolo di moderatore non vengono mai silenziati, spostati o espulsi. Ogni azione viene pubblicata con il suo motivo nel canale di testo. Un silenziamento deciso da un moderatore resta finché qualcuno non lo toglie; un riavvio durante un silenziamento deciso da lui lo lascia attivo.

**Verifica**: `npm run smoke` pronuncia una frase con Azure e la fa passare da Groq quando le chiavi vocali sono impostate. La parte live (voce Discord con crittografia DAVE) si verifica entrando in un canale e parlandogli.

## Privacy

- **Non viene salvato nulla su un utente che non ha eseguito `/optin`.** Claudius gli risponde comunque, usando solo gli ultimi messaggi del canale tenuti in memoria (RAM).
- `/profile` mostra tutto ciò che è salvato. `/forget` cancella tutto: fatti, profilo, riassunti delle conversazioni, messaggi salvati, la parte dell'utente nella nota di gruppo, timer e punti dei quiz. I registri dei costi non conservano alcun id utente. I backup giornalieri contengono ancora i dati cancellati per un massimo di 14 giorni.
- Gli amministratori di un server possono vedere e cancellare la memoria dei membri di quel server; il proprietario può farlo per tutti. `/optin` lo dice. I ban di un amministratore di server valgono per quel server, quelli del proprietario ovunque.
- I fatti vengono richiamati solo per l'utente a cui appartengono. Al modello di memoria viene detto di salvare solo fatti su chi parla, mai su altre persone.
- Una breve **nota di gruppo** per server salva cose condivise come le battute ricorrenti. È conservata per ciascun utente che contribuisce, quindi `/forget` rimuove la parte di quell'utente.
- **Voce**: l'audio non viene mai salvato, nemmeno brevemente su disco; resta in memoria finché non viene trascritto. Tutti nel canale vocale vengono trascritti e possono ricevere una risposta. Vengono salvate solo le conversazioni con Claudius degli utenti che hanno dato il consenso, come nel testo. Quando Claudius entra, scrive nel canale di testo che sta ascoltando (si disattiva in `/settings`, Voice).
- **Messaggi su richiesta** ("tell Ben …"): Claudius menziona esattamente un membro del server, mai @everyone o ruoli. Il messaggio non dice chi l'ha chiesto; il log del server registra gli id di chi chiede e di chi riceve (senza contenuto). Al massimo 5 per persona all'ora; si disattiva in Features.
- `/summary` invia i messaggi recenti del canale al tuo provider LLM quando qualcuno lo chiede. Non ne viene salvato nulla.
- Il proprietario può disattivare i messaggi diretti per tutto il bot in `/settings`, Permissions. Claudius allora ignora i DM; `/optin`, `/profile`, `/forget` e `/help` continuano a funzionare lì.
- I messaggi vanno al provider LLM che configuri. Scegline uno di cui ti fidi.

**Limiti rigidi.** Vengono sempre aggiunti dopo la persona e non si possono modificare da Discord: niente insulti discriminatori, niente attacchi a caratteristiche protette (origine, religione, genere, sessualità, disabilità), niente insulti a persone esterne alla conversazione, niente riferire ciò che qualcuno ha detto e niente battute quando qualcuno è davvero ferito.

## Persona

Testo predefinito: `config/persona.de.md` e `config/persona.en.md`. Gli amministratori possono sovrascriverlo per server in **/settings, Personality**; i limiti rigidi restano. Un server con una persona propria la mantiene dopo un aggiornamento; *Reset* in quella vista passa al nuovo predefinito.

## Come funziona

La ricerca in memoria confronta vettori di significato ("embedding") dei fatti. Vengono cercati solo i fatti dell'utente che parla, il che la rende anche veloce. Passare dagli embedding locali a quelli via API (solo il proprietario, in /settings) reindicizza automaticamente tutti i fatti.

## Limiti

- Voce: un canale per server alla volta. Una risposta parte quando chi parla fa una pausa di 0,6 s; pronuncia la prima frase mentre il resto è ancora in preparazione. Calcola circa 2-4 s, di più se prima cerca sul web. La riga di log `voice reply … ms` mostra il tempo reale di ogni risposta.
- Nessuna riproduzione di musica o video.
- L'API di YouTube consente 100 ricerche al giorno. Il piano gratuito di Tavily copre 1000 ricerche al mese.
- Un processo, un file SQLite. Più che sufficiente per un gruppo di amici fino a qualche centinaio di utenti.

## Licenza

MIT
