![Claudius, emperor of the chat](config/profile/banner.en.png)

# Claudius

A self-hosted Discord bot that remembers people. Claudius chats through any LLM you plug in, learns how each user talks (if they opt in), mirrors their tone within hard limits, and handles everyday commands: web search, YouTube links, timers, reminders, polls, quizzes and more. Everything is configured from inside Discord.

[Deutsche Anleitung](README.de.md)

> **Status:** Phase 2: text chat and voice channels. The voice libraries, including Discord's end-to-end encryption (DAVE), load and work offline; voice is not yet tested in a real Discord voice channel. Please report problems.

## Features

| | |
|---|---|
| **Chat** | Answers when you @mention it, reply to it, or DM it (the owner can switch DMs off). German and English. |
| **Memory per user** | After `/optin`: facts, a style profile and short summaries of past chats, recalled by meaning. |
| **Mirroring** | Cheeky with cheeky people, polite with polite ones. Fixed hard limits (below) always apply. |
| **GIFs & emojis** | Posts a fitting GIF (GIPHY) or reacts with an emoji when it fits, including your server's own emojis. He still prefers a written reply. |
| **Research** | Web search (Tavily) and YouTube search: link, title and thumbnail posted to the chat. No playback. |
| **Time** | Several named timers, a stopwatch and reminders. They survive restarts. |
| **Fun** | `/roastme`, `/quiz` with scores, `/poll` (also from a plain sentence), dice, coin, random pick, `/summary`, question of the day. |
| **Settings in Discord** | `/settings` covers models, persona, language, features, limits, permissions and voice. |
| **Voice** | Joins your voice channel (`/join` or *"@Claudius come to my channel"*), listens, and answers out loud with Azure voices, or with the speech set up in a Hermes Agent. Wake word or always-on, and "Claudius, stop" cuts him off. |
| **Voice moderation** | Mutes, unmutes, moves or kicks people in voice: on order from members with the mod role, or on his own judgment (also when others egg him on). Each part can be switched off. |
| **Admin** | Mute, channel allowlist, ban users, view or delete anyone's data, `/stats`, a daily cost limit. |

## Quick start

### 1. Create the Discord application

1. Go to <https://discord.com/developers/applications>, then **New Application**.
2. Under **Bot**, use **Reset Token** and copy the token. It goes into `DISCORD_TOKEN`.
3. Still under **Bot**, in **Privileged Gateway Intents**, enable:
   - **Message Content Intent**: lets Claudius read what you write to it
   - **Server Members Intent**: lets it check admin roles

   Up to 100 servers these are a switch, with no verification needed.
4. Under **Bot**, turn off **Public Bot**, so only you can add Claudius to servers. Memory is shared across servers, so every server Claudius joins should be one you trust.
5. Under **OAuth2, URL Generator**, select the scopes `bot` and `applications.commands` and the bot permissions below. Open the URL and add the bot to your server.

   | Permission (Developer Portal) | Needed for |
   |---|---|
   | View Channels | seeing the channels he is used in |
   | Send Messages | every reply, timer and reminder ping |
   | Send Messages in Threads | replies inside threads |
   | Embed Links | /help, /profile, /settings, YouTube previews |
   | Read Message History | replying to messages, /summary |
   | Send Polls | /poll |
   | Add Reactions | reacting to messages with an emoji |
   | Connect | joining voice channels |
   | Speak | talking in voice channels |
   | Mute Members | voice moderation: muting and unmuting |
   | Move Members | voice moderation: moving and kicking from voice |

   Missing one later? Add it to the **Claudius** role under *Server Settings, Roles*, or open a new invite URL with the extra permission for the same server; the bot stays on the server. A voice channel with its own permission overrides needs Connect and Speak allowed for that role too.

Name, avatar and banner come from `config/profile/`: `name.txt`, `avatar.png` and `banner.png` (also `.jpg`, `.gif` or `.webp`). `banner.de.png` / `banner.en.png` take precedence and follow `language` in `config/defaults.json`, since the bot account has one banner for all servers. Claudius applies them to the bot account on start, only when a file changed; a missing file leaves that field as it is. Discord allows about two name changes per hour; a failed change is retried on the next start. The avatar and banner are global, the same on every server.

### 2. Configure

```bash
git clone <this repo> claudius && cd claudius
cp .env.example .env    # then fill it in
```

At minimum: `DISCORD_TOKEN`, `OWNER_ID` (your own user id), and an AI key: `LLM_API_KEY` for Abacus RouteLLM or any OpenAI-compatible provider, or `ANTHROPIC_API_KEY`. Without a key you can still try it with `LLM_FAKE=1`. For voice add `GROQ_API_KEY`, `AZURE_SPEECH_KEY` and `AZURE_SPEECH_REGION`, or `HERMES_AUDIO_URL` and `HERMES_AUDIO_KEY` for a Hermes Agent (see [Voice](#voice)). `.env.example` explains every variable.

### 3. Run with Docker (recommended)

```bash
mkdir -p data backups   # create them as your user, so the container (uid 1000) can write
docker compose up -d --build
docker compose logs -f claudius
```

This builds the image, starts Claudius, and starts a small backup container that copies the database once a day to `BACKUP_DIR` (default `./backups`) and keeps 14 days. Data lives in `./data` and includes the SQLite database and the cached embedding model, which is downloaded once (about 120 MB).

#### Updating

```bash
git pull
docker compose up -d --build
```

Settings and the database carry over; new settings start with their defaults. Read the changes in the git log for new permissions or `.env` variables.

#### Building the image by hand

```bash
docker build -t claudius:latest .
docker run -d --name claudius --env-file .env -v "$PWD/data:/data" --restart unless-stopped claudius:latest
```

The image is `node:22-bookworm-slim` with production dependencies only. It runs as the unprivileged `node` user and keeps all state in `/data`. To update: `git pull && docker compose up -d --build`.

### Run without Docker

Node 22 or newer:

```bash
npm ci
npm run dev        # reads .env, restarts on change
npm test           # offline tests, no API keys needed
npm run smoke      # checks your .env against real Discord and your LLM
```

Set `DEV_GUILD_ID` to your test server so slash commands show up immediately. Global registration can take up to an hour.

## Choosing models

Claudius talks to any **OpenAI-compatible** API through `LLM_BASE_URL` and `LLM_API_KEY`:

| Provider | `LLM_BASE_URL` |
|---|---|
| Abacus RouteLLM (default, many models with one key) | `https://routellm.abacus.ai/v1` |
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Groq | `https://api.groq.com/openai/v1` |
| Ollama (local) | `http://localhost:11434/v1` |

Under **/settings, AI & models** you set three models per server. The defaults are `claude-haiku-4-5`, which Abacus and the Claude API understand; with any other provider, set your own model names there first. Use the model names your provider lists; for Abacus that is `GET /v1/models`.

- **Chat model**: conversations and tools. It must support tool calling; `npm run smoke` checks this.
- **Gate model**: a cheap yes/no model that decides when to join in. It is used in voice channels in always-on mode.
- **Memory model**: a cheap model that turns conversations into facts and a style profile.

Prefix a model with `anthropic:` (for example `anthropic:claude-haiku-4-5`) to use the native Claude API with `ANTHROPIC_API_KEY`. The model `fake` answers offline.

**Costs.** Each call is priced with `config/prices.json` (USD per 1M tokens). Unknown models use `default`, so add your models there for accurate numbers. Each server has a daily budget (default $1). Once it is spent, Claudius pauses until midnight in the server's time zone (`/settings`, Language). The Limits page shows the cost of today and in total. `/stats` shows the spending.

## Commands

| Command (DE) | What it does |
|---|---|
| `/optin` | Lets Claudius remember you. |
| `/profile` (`/profil`) | Shows everything stored about you. Admins can look at others. |
| `/forget` (`/vergiss`) | Deletes everything about you and stops remembering. `fact:<id>` deletes a single fact instead. Admins can do this for others. |
| `/timer start\|list\|cancel` | Named countdown timers. |
| `/stopwatch` (`/stoppuhr`) | Start, stop or check your stopwatch. |
| `/remind` (`/erinnerung`) | `2h`, `18:00`, `6pm`, `tomorrow 9:00`, `24.12. 18:00` or `2026-12-24 18:00`. |
| `/search` (`/suche`) | Researches on the web and answers with sources. |
| `/youtube` | Posts video links with thumbnails. |
| `/roastme` | A roast, based on what it knows about you. |
| `/quiz` | Trivia for everyone. The first correct click scores and gets onto the scoreboard. One try each. |
| `/poll` (`/umfrage`) | `question` + `options: a; b; c`, or only a sentence and Claudius suggests options. |
| `/dice` (`/wuerfel`), `/coin` (`/muenze`), `/pick` (`/zufall`) | Randomness. |
| `/summary` (`/zusammenfassung`) | Private summary of the last hours in this channel. |
| `/join` | Claudius joins your voice channel, or the one given in `channel`. |
| `/leave` | Claudius leaves the voice channel. |
| `/settings` (`/einstellungen`) | Admin settings menu. |
| `/stats` | Admin: usage and cost. |
| `/admin mute\|unmute\|ban\|unban` | Admin moderation. |

You can also just ask in chat: *"@Claudius make a 5 minute pizza timer"*, *"find me a lofi video"*, *"remind me at 18:00 to take out the trash"*, *"tell Ben to come online"* (pings Ben with that message in a normal text channel: the one you name, else the default channel from `/settings`, Permissions, else where you asked; never in a voice channel's chat).

## Voice

1. Get the keys: **Groq** (speech to text) at <https://console.groq.com/keys>, and an **Azure Speech** resource in the Azure portal (*Create a resource, Speech service*; then *Keys and Endpoint* gives the key and the region, e.g. `westeurope`). Put them in `.env` as `GROQ_API_KEY`, `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` and restart.
2. Join a voice channel and type `/join`, or write *"@Claudius come to my channel"* or *"@Claudius go to channel Gaming"*. He only joins channels the asker may join, and leaves with `/leave`, when asked in chat, or after 2 minutes alone.
3. Talk to him: *"Claudius, who won yesterday?"*. He answers in 1-3 spoken sentences; links and videos go to the text channel he was called from, and timers ping there too.

**Modes** (`/settings`, Voice): *Wake word* answers only when an utterance contains "Claudius". *Always on* also lets a cheap gate model decide when he joins in (rarely, normal, often). With *Interruptible* on, only his name stops him: "Claudius, stop" silences him, "Claudius, something else: …" interrupts him with a new question. Noise and other people talking do not.

**Voices**: German `de-DE-ConradNeural` and English `en-US-AndrewNeural` by default; he speaks in the language he heard. `/settings`, Voice has a list of voices per language and *Enter another voice* for any Azure voice name. Listen to all of them in the Azure Voice Gallery: <https://speech.microsoft.com/portal/voicegallery> (filter by language, copy the name such as `de-DE-FlorianMultilingualNeural`). The full list of names: <https://learn.microsoft.com/azure/ai-services/speech-service/language-support?tabs=tts>.

**Costs**: speech to text costs about $0.04 per audio hour at Groq, and every utterance is billed at least 10 seconds. Text to speech is billed per character by Azure (set your price in `config/prices.json`, `_voice`; the free F0 tier has 0.5 million characters per month). Both count into the daily budget per server. In **both modes everything said in the channel is sent to Groq for transcription** (that is how he hears "Claudius"); *always on* adds one cheap gate call per utterance. Sounds shorter than 0.4 s are dropped and cost nothing. Banned users and a muted Claudius cost nothing either.

**Speech through Hermes Agent (optional)**: instead of Groq and Azure, Claudius can use the speech to text and text to speech of a [Hermes Agent](https://hermes-agent.nousresearch.com). Hermes has no audio API of its own, so it needs the community plugin [hermes-audio-api](https://github.com/axAilotl/hermes-audio-api) (Hermes 0.23 or newer, `hermes gateway` running):

1. `hermes plugins install axAilotl/hermes-audio-api --enable`, then set up STT and TTS under `hermes tools`, Voice.
2. `hermes config set AUDIO_API_KEY <a long random key>`, and set the plugin's `host` to `0.0.0.0` so the Docker container can reach it (port 8643; keep that port closed in the firewall).
3. In `.env`: `HERMES_AUDIO_URL=http://host.docker.internal:8643` (without Docker `http://127.0.0.1:8643`) and `HERMES_AUDIO_KEY=<the same key>`. Restart.

When both are set, Hermes takes over both directions and Groq/Azure are not used. The voice is the one set in Hermes; the voice choice in `/settings` has no effect then. The plugin does not stream, so he starts talking a bit later. Cost tracking still uses the Groq/Azure prices, so `/voice status` and the daily budget show too much.

**Moderation**: needs the *Mute Members* and *Move Members* permissions (see the table above). Three switches in `/settings`, Features:
- *Voice moderation on request*: members with the **mod role** (`/settings`, Permissions) can say *"Claudius, mute Ben"*, *"move Ben to AFK"*, *"kick Ben out"* or *"unmute Ben"*. Without a mod role set, nobody can.
- *Mute on his own*: Claudius mutes people himself for 1-60 minutes, his choice, and lifts it after that or earlier, e.g. after an apology. Anyone can egg him on; he decides.
- *Kick on his own*: disconnects people from voice in serious cases.

The owner, admins and members with the mod role are never muted, moved or kicked. Every action is posted with its reason in the text channel. A mute made by a moderator stays until someone lifts it; a restart during his own mute leaves it on.

**Check it**: `npm run smoke` speaks one sentence with Azure and sends it through Groq when the voice keys are set. The live part (Discord voice with DAVE encryption) is checked by joining a channel and talking to him.

## Privacy

- **Nothing is stored about a user who has not run `/optin`.** Claudius still answers them, using only the last few channel messages held in memory (RAM).
- `/profile` shows everything that is stored. `/forget` deletes all of it: facts, profile, conversation summaries, stored messages, the user's part of the group note, timers and quiz points. Cost records keep no user id. The daily backups still hold deleted data for up to 14 days.
- Admins of a server can view and delete the memory of members of that server; the owner can for everyone. `/optin` says so. Bans by a server admin apply to that server, bans by the owner everywhere.
- Facts are only ever recalled for the user they belong to. The memory model is told to store facts about the speaker only, never about other people.
- A short **group note** per server stores shared things such as running jokes. It is kept per contributing user, so `/forget` removes that user's part.
- **Voice**: audio is never stored, not even briefly on disk; it is held in memory until it is transcribed. Everyone in the voice channel is transcribed and may be answered. Only the conversations of opted-in users with Claudius are stored, as in text. When Claudius joins, he says in the text channel that he is listening (switch this off in `/settings`, Voice).
- **Messages on request** ("tell Ben …"): Claudius pings exactly one member of the server, never @everyone or roles. The message does not say who asked; the server log records requester and recipient ids (no content). At most 5 per person per hour; switch it off under Features.
- `/summary` sends the channel's recent messages to your LLM provider when someone asks for it. Nothing from it is stored.
- The owner can switch direct messages off for the whole bot in `/settings`, Permissions. Claudius then ignores DMs; `/optin`, `/profile`, `/forget` and `/help` keep working there.
- Messages go to the LLM provider you configure. Choose one you trust.

**Hard limits.** These are always added after the persona and cannot be edited from Discord: no slurs, no attacks on protected traits (origin, religion, gender, sexuality, disability), no insulting people outside the conversation, no passing on what someone said, and no banter when someone is genuinely hurt.

## Persona

Default text: `config/persona.de.md` and `config/persona.en.md`. Admins can override it per server in **/settings, Personality**; the hard limits stay. A server with its own persona keeps it after an update; *Reset* in that view switches to the new default.

## How it works

```
src/
  index.ts          wiring, env
  bot.ts            Discord client, message trigger, timer notifications, daily question
  chat.ts           conversation + tool loop, memory updates
  memory.ts         opt-in, facts (embeddings), profile, episodes, /vergiss, re-index
  prompt.ts         system prompt, mirroring, hard limits
  llm/              OpenAI-compatible, Anthropic and fake providers, cost tracking, daily limit
  embeddings.ts     local multilingual-e5-small (default) or API embeddings
  tools/            web search, YouTube, timers/reminders/stopwatch, dice, join/leave voice
  voice/            voice sessions: utterances, wake word and gate, Groq STT, Azure TTS, Discord audio
  commands/         slash command definitions, handlers, /settings UI
  settings.ts       per-server settings with defaults (config/defaults.json)
```

Memory search compares meaning-vectors ("embeddings") of facts. Only the speaking user's facts are searched, which also keeps it fast. Switching between local and API embeddings (owner only, in /settings) re-indexes all facts automatically.

## Limits

- Voice: one channel per server at a time. A reply starts after the speaker pauses for 0.6 s; he speaks the first sentence while the rest is still being made. Expect about 2-4 s, longer when he searches the web first. The log line `voice reply … ms` shows the real time per answer.
- No music or video playback.
- The YouTube API allows 100 searches per day. Tavily's free tier covers 1000 searches per month.
- One process, one SQLite file. Plenty for a group of friends up to a few hundred users.

## License

MIT
