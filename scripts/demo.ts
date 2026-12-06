// Renders Claudius' real Discord output (embeds and replies built by the project's own code) into demo.html,
// so the look can be reviewed without a Discord server. Run: node --import tsx scripts/demo.ts [out.html]
import { readFileSync, writeFileSync } from 'node:fs';

// channel names for <#id> mentions in the demo scenes
const CHANNELS: Record<string, string> = { v1: 'Zocken', c1: 'allgemein' };

// the real avatar from config/profile, inlined so the page works as a single file
const AVATAR = `data:image/png;base64,${readFileSync(new URL('../config/profile/avatar.png', import.meta.url)).toString('base64')}`;
import type { APIEmbed } from 'discord.js';
import { makeDemoApp, demoScenes } from './demo-scenes.js';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const md = (s: string) =>
  esc(s)
    .replace(/```(?:json)?\n([\s\S]*?)```/g, '<pre>$1</pre>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/&lt;@&amp;?\d+&gt;|&lt;@[\w-]+&gt;/g, '<span class="mention">@user</span>')
    .replace(/&lt;#([\w-]+)&gt;/g, (_m, id) => `<span class="mention">#${CHANNELS[id] ?? 'channel'}</span>`)
    .replace(/&lt;t:(\d+):F&gt;/g, (_, t) => new Date(Number(t) * 1000).toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }))
    .replace(/\n/g, '<br>');

function embed(e: APIEmbed): string {
  const color = `#${(e.color ?? 0x5865f2).toString(16).padStart(6, '0')}`;
  return `<div class="embed" style="border-color:${color}">
    ${e.author ? `<div class="author">${esc(e.author.name)}</div>` : ''}
    ${e.title ? `<div class="title">${e.url ? `<a href="${esc(e.url)}">${esc(e.title)}</a>` : esc(e.title)}</div>` : ''}
    ${e.description ? `<div class="desc">${md(e.description)}</div>` : ''}
    ${(e.fields ?? []).map((f) => `<div class="field${f.inline ? ' inline' : ''}"><div class="fname">${md(f.name)}</div><div class="fval">${md(f.value)}</div></div>`).join('')}
    ${e.image?.url ? `<div class="img">thumbnail: ${esc(e.image.url)}</div>` : ''}
    ${e.footer ? `<div class="footer">${esc(e.footer.text)}</div>` : ''}
  </div>`;
}

function components(rows: any[]): string {
  return rows
    .map((r) => `<div class="row">${(r.components ?? []).map((c: any) => (c.type === 2 ? `<span class="btn s${c.style}">${esc(c.label ?? '')}</span>` : `<span class="select">${esc(c.placeholder ?? (c.options?.find((o: any) => o.default)?.label ?? c.options?.[0]?.label ?? 'Auswahl'))} ▾</span>`)).join('')}</div>`)
    .join('');
}

const app = makeDemoApp();
// --voice renders only the voice flow, so screenshots of the first screen show it
const scenes = (await demoScenes(app)).filter((sc) => !process.argv.includes('--voice') || sc.voice);
const body = scenes
  .map(
    (s) => `<section><div class="cmd">${esc(s.trigger)}</div>
    <div class="msg"><img class="avatar" src="${AVATAR}" alt=""><div class="content"><div class="name">Claudius <span class="bot">BOT</span>${s.ephemeral ? '<span class="eph">nur für dich sichtbar</span>' : ''}</div>
    ${s.content ? `<div class="text">${md(s.content)}</div>` : ''}
    ${(s.embeds ?? []).map(embed).join('')}
    ${components(s.components ?? [])}</div></div></section>`,
  )
  .join('\n');

const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Claudius: Discord output</title><style>
:root{--bg:#313338;--bg2:#2b2d31;--text:#dbdee1;--muted:#949ba4;--link:#00a8fc;--blurple:#5865f2}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.4 "gg sans","Noto Sans","Helvetica Neue",Arial,sans-serif}
main{max-width:860px;margin:0 auto;padding:24px 16px}h1{font-size:20px;margin:0 0 4px;color:#fff}p.sub{color:var(--muted);margin:0 0 24px;font-size:14px}
section{padding:8px 0 20px;border-bottom:1px solid #3f4147}.cmd{color:var(--muted);font-size:13px;margin:0 0 6px 56px}
.msg{display:flex;gap:16px}.avatar{flex:none;width:40px;height:40px;border-radius:50%}
.content{min-width:0;flex:1}.name{font-weight:600;color:#fff}.bot{background:var(--blurple);color:#fff;font-size:12px;padding:1px 4px;border-radius:3px;margin-left:4px;vertical-align:2px}
.eph{color:var(--muted);font-size:12px;font-weight:400;margin-left:8px}.text{margin:2px 0 4px;overflow-wrap:anywhere}
.embed{background:var(--bg2);border-left:4px solid;border-radius:4px;padding:8px 16px 12px;margin:6px 0;max-width:520px}
.author{font-size:13px;font-weight:600}.title{font-weight:600;color:#fff;margin:4px 0}.title a{color:var(--link);text-decoration:none}
.desc{font-size:14px;overflow-wrap:anywhere}.field{font-size:14px;margin-top:8px}.field.inline{display:inline-block;margin-right:24px;vertical-align:top}.fname{font-weight:600;color:#fff}
.footer{font-size:12px;color:var(--muted);margin-top:8px}.img{font-size:12px;color:var(--muted);margin-top:6px;overflow-wrap:anywhere}
pre{background:#1e1f22;border-radius:4px;padding:6px 8px;white-space:pre-wrap;font-size:13px;margin:4px 0}code{background:#1e1f22;padding:0 4px;border-radius:3px;font-size:90%}
.mention{background:#5865f24d;color:#c9cdfb;border-radius:3px;padding:0 2px}.row{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.btn{padding:6px 14px;border-radius:4px;font-size:14px;font-weight:500;color:#fff;background:#4e5058}.btn.s1{background:var(--blurple)}.btn.s3{background:#248046}.btn.s4{background:#da373c}
.select{background:#1e1f22;border-radius:4px;padding:8px 12px;font-size:14px;color:var(--muted);min-width:min(280px,100%);box-sizing:border-box}
</style></head><body><main><h1>Claudius in Discord</h1><p class="sub">Each block is a real reply built by the bot's own code (fake AI answers for the chat lines). Generated by scripts/demo.ts.</p>
${body}</main></body></html>`;

const out = process.argv[2] ?? 'demo.html';
writeFileSync(out, html);
console.log(`wrote ${out} (${scenes.length} scenes)`);
