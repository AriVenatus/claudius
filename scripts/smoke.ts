// Smoke test against real Discord: logs in, registers the slash commands, checks the intents and the
// test server, and runs one chat turn through the configured LLM (or the fake one with LLM_FAKE=1).
// Run: npm run smoke   (reads .env)
import { Events } from 'discord.js';
import { createClient, registerCommands } from '../src/bot.js';
import { COMMANDS } from '../src/commands/defs.js';
import { openDb } from '../src/db/index.js';
import { Router } from '../src/llm/index.js';
import { getSettings } from '../src/settings.js';
import { generateDependencyReport } from '@discordjs/voice';
import { monoToStereo, toWav16kMono } from '../src/voice/audio.js';
import { GroqSTT } from '../src/voice/stt.js';
import { AzureTTS } from '../src/voice/tts.js';

const env = process.env;
const fail = (m: string) => {
  console.error(`FAIL ${m}`);
  process.exit(1);
};
if (!env.DISCORD_TOKEN) fail('DISCORD_TOKEN missing in .env');

const client = createClient();
const timeout = setTimeout(() => fail('not ready after 30 s (token, network or privileged intents?)'), 30_000);

client.once(Events.ClientReady, async (c) => {
  clearTimeout(timeout);
  try {
    console.log(`ok   logged in as ${c.user.tag}`);
    console.log(`ok   on ${c.guilds.cache.size} server(s): ${[...c.guilds.cache.values()].map((g) => g.name).join(', ') || '-'}`);
    if (env.DEV_GUILD_ID && !c.guilds.cache.has(env.DEV_GUILD_ID)) fail(`not a member of DEV_GUILD_ID ${env.DEV_GUILD_ID}; invite the bot first`);
    await registerCommands(env.DISCORD_TOKEN!, c.user.id, env.DEV_GUILD_ID || undefined);
    console.log(`ok   registered ${COMMANDS.length} slash commands ${env.DEV_GUILD_ID ? 'on the test server' : 'globally'}`);
    if (env.DEV_GUILD_ID) {
      const g = await c.guilds.fetch(env.DEV_GUILD_ID);
      await g.members.fetch({ limit: 1 }).catch(() => fail('Server Members intent is off (Developer Portal -> Bot -> Privileged Gateway Intents)'));
      console.log('ok   Server Members intent works');
    }

    const db = openDb(':memory:');
    const llm = new Router(db, { baseUrl: env.LLM_BASE_URL ?? 'https://routellm.abacus.ai/v1', apiKey: env.LLM_API_KEY, anthropicKey: env.ANTHROPIC_API_KEY, allFake: env.LLM_FAKE === '1' });
    const model = getSettings(db, null).ai.chatModel;
    const res = await llm.chat(
      {
        model,
        messages: [{ role: 'user', content: 'Call the ping tool once.' }],
        tools: [{ name: 'ping', description: 'Returns pong', parameters: { type: 'object', properties: {}, required: [] } }],
        maxTokens: 50,
      },
      { guildId: null, purpose: 'smoke', limitUsd: 1 },
    );
    console.log(`ok   LLM ${env.LLM_FAKE === '1' ? '(fake)' : model} answered${res.toolCalls.length ? ' with a tool call: tool calling works' : `, but without a tool call: "${res.content.slice(0, 80)}"`}`);
    if (env.LLM_FAKE !== '1' && !res.toolCalls.length) console.warn('WARN tools (search, timers) need tool calling; try another chat model in /settings');
    // Voice: speak one sentence with Azure, send it to Groq, compare. Audio stays in memory and is not played.
    const report = generateDependencyReport();
    console.log(`ok   voice libraries: opus ${/opusscript: \d/.test(report) ? 'opusscript' : 'missing'}, DAVE ${/@snazzah\/davey: \d/.test(report) ? 'ok' : 'missing'}`);
    if (env.GROQ_API_KEY && env.AZURE_SPEECH_KEY && env.AZURE_SPEECH_REGION) {
      const voice = getSettings(db, null).voice.voiceDe;
      const sentence = 'Hallo, hier ist Claudius. Der Sprachtest läuft.';
      const audio = await new AzureTTS(env.AZURE_SPEECH_KEY, env.AZURE_SPEECH_REGION).speak(sentence, voice);
      const pcm = Buffer.isBuffer(audio) ? audio : Buffer.concat(await audio.toArray());
      console.log(`ok   Azure TTS (${voice}) returned ${(pcm.length / 96000).toFixed(1)} s of audio`);
      const back = await new GroqSTT(env.GROQ_API_KEY).transcribe(toWav16kMono(monoToStereo(pcm)));
      console.log(`ok   Groq STT heard: "${back.text}" (language: ${back.language ?? 'unknown'})`);
      if (!/claudius/i.test(back.text)) console.warn('WARN the transcript does not contain "Claudius"; the wake word may not trigger');
      console.log('next live check: join a voice channel, type /join, then say "Claudius, wie spät ist es?"');
    } else console.log('skip voice: set GROQ_API_KEY, AZURE_SPEECH_KEY and AZURE_SPEECH_REGION in .env to test it');
    console.log('PASS smoke test');
    await client.destroy();
    process.exit(0);
  } catch (e) {
    fail((e as Error).message);
  }
});

client.login(env.DISCORD_TOKEN).catch((e) => fail(`login: ${e.message}${/intent/i.test(e.message) ? ' (enable Message Content + Server Members intents)' : ''}`));
