![Claudius, emperor of the chat](config/profile/banner.en.png)

# Claudius

Um bot de Discord auto-hospedado que se lembra das pessoas. O Claudius conversa por meio de qualquer LLM que você conectar, aprende como cada usuário fala (se a pessoa autorizar), espelha o tom dela dentro de limites rígidos e cuida de comandos do dia a dia: busca na web, links do YouTube, timers, lembretes, enquetes, quizzes e mais. Tudo é configurado de dentro do Discord.

[🇬🇧-English](README.md) · [🇩🇪-Deutsch](README.de.md) · [🇪🇸-Español](README.es.md) · [🇫🇷-Français](README.fr.md) · [🇮🇹-Italiano](README.it.md) · [🇧🇷-Português](README.pt-BR.md)

O próprio Claudius fala alemão e inglês; os menus dele estão nesses idiomas.

## Recursos

| | |
|---|---|
| **Chat** | Responde quando você o menciona com @, responde a ele ou manda DM (o dono pode desligar as DMs). Alemão e inglês. |
| **Memória por usuário** | Depois do `/optin`: fatos, um perfil de estilo e resumos curtos de conversas anteriores, recuperados pelo significado. |
| **Espelhamento** | Atrevido com quem é atrevido, educado com quem é educado. Os limites rígidos fixos (abaixo) valem sempre. |
| **GIFs e emojis** | Quando algo é engraçado, ele adiciona à resposta um GIF (GIPHY) que combina com a situação quando você escreve para ele (não enquanto fala por voz). Reage com emojis, inclusive os do seu próprio servidor. |
| **Pesquisa** | Busca na web (Tavily) e busca no YouTube: link, título e miniatura postados no chat. Sem reprodução. |
| **Tempo** | Vários timers com nome, um cronômetro e lembretes. Eles sobrevivem a reinicializações. |
| **Diversão** | `/roastme`, `/quiz` com placar, `/poll` (também a partir de uma frase comum), dados, cara ou coroa, sorteio, `/summary`, pergunta do dia. |
| **Configurações no Discord** | `/settings` cobre modelos, persona, idioma, recursos, limites, permissões e voz. |
| **Voz** | Entra no seu canal de voz (`/join` ou *"@Claudius come to my channel"*), escuta e responde em voz alta com vozes do Azure. Palavra de ativação ou sempre ligado, e "Claudius, stop" o interrompe. |
| **Moderação de voz** | Silencia, tira o silêncio, move ou expulsa pessoas da voz: por ordem de membros com o cargo de moderador, ou por conta própria (também quando outros o provocam). Cada parte pode ser desligada. |
| **Administração** | Silenciar, lista de canais permitidos, banir usuários, ver ou apagar os dados de qualquer pessoa, `/stats`, um limite de custo diário. |

## Início rápido

### 1. Criar o aplicativo no Discord

1. Acesse <https://discord.com/developers/applications> e depois **New Application**.
2. Em **Bot**, use **Reset Token** e copie o token. Ele vai em `DISCORD_TOKEN`.
3. Ainda em **Bot**, em **Privileged Gateway Intents**, ative:
   - **Message Content Intent**: permite que o Claudius leia o que você escreve para ele
   - **Server Members Intent**: permite que ele verifique cargos de administrador
4. Em **Bot**, desligue **Public Bot**, para que só você possa adicionar o Claudius a servidores. A memória é compartilhada entre servidores, então todo servidor em que o Claudius entrar deve ser um em que você confia.
5. Em **OAuth2, URL Generator**, selecione os scopes `bot` e `applications.commands` e as permissões de bot abaixo. Abra a URL e adicione o bot ao seu servidor.

   | Permissão (Developer Portal) | Necessária para |
   |---|---|
   | View Channels | ver os canais em que ele é usado |
   | Send Messages | cada resposta, aviso de timer e de lembrete |
   | Send Messages in Threads | respostas dentro de threads |
   | Embed Links | /help, /profile, /settings, prévias do YouTube |
   | Read Message History | responder a mensagens, /summary |
   | Send Polls | /poll |
   | Add Reactions | reagir a mensagens com um emoji |
   | Connect | entrar em canais de voz |
   | Speak | falar em canais de voz |
   | Mute Members | moderação de voz: silenciar e tirar o silêncio |
   | Move Members | moderação de voz: mover e expulsar da voz |

   Faltou alguma depois? Adicione ao cargo **Claudius** em *Server Settings, Roles*, ou abra uma nova URL de convite com a permissão extra para o mesmo servidor; o bot continua no servidor. Um canal de voz com suas próprias substituições de permissão também precisa de Connect e Speak liberados para esse cargo.

Nome, avatar e banner vêm de `config/profile/`: `name.txt`, `avatar.png` e `banner.png` (também `.jpg`, `.gif` ou `.webp`). `banner.de.png` / `banner.en.png` têm prioridade e seguem o `language` em `config/defaults.json`, já que a conta do bot tem um único banner para todos os servidores. O Claudius os aplica à conta do bot ao iniciar, só quando um arquivo mudou; um arquivo ausente deixa aquele campo como está. O Discord permite cerca de duas trocas de nome por hora; uma troca que falhou é tentada de novo na próxima inicialização. O avatar e o banner são globais, iguais em todos os servidores.

### 2. Configurar

```bash
git clone <this repo> claudius && cd claudius
cp .env.example .env    # then fill it in
```

No mínimo: `DISCORD_TOKEN`, `OWNER_ID` (o seu próprio id de usuário) e uma chave de IA: `LLM_API_KEY` para Abacus RouteLLM ou qualquer provedor compatível com OpenAI, ou `ANTHROPIC_API_KEY`. Sem chave, você ainda pode testar com `LLM_FAKE=1`. Para voz, adicione `GROQ_API_KEY`, `AZURE_SPEECH_KEY` e `AZURE_SPEECH_REGION` (veja [Voz](#voz)). O `.env.example` explica cada variável.

### 3. Rodar com Docker (recomendado)

```bash
mkdir -p data backups   # create them as your user, so the container (uid 1000) can write
docker compose up -d --build
docker compose logs -f claudius
```

Isso gera a imagem, inicia o Claudius e sobe um pequeno container de backup que copia o banco de dados uma vez por dia para `BACKUP_DIR` (padrão `./backups`) e guarda 14 dias. Os dados ficam em `./data` e incluem o banco SQLite e o modelo de embeddings em cache, que é baixado uma única vez (cerca de 120 MB).

#### Atualizar

```bash
git pull
docker compose up -d --build
```

As configurações e o banco de dados são mantidos; configurações novas começam com seus valores padrão. Leia as mudanças no git log para ver se há novas permissões ou variáveis de `.env`.

### Rodar sem Docker

Node 22 ou mais recente:

```bash
npm ci
npm run dev        # reads .env, restarts on change
npm test           # offline tests, no API keys needed
npm run smoke      # checks your .env against real Discord and your LLM
```

Defina `DEV_GUILD_ID` com o seu servidor de teste para que os comandos de barra apareçam na hora. O registro global pode levar até uma hora.

## Escolhendo modelos

O Claudius conversa com qualquer API **compatível com OpenAI** por meio de `LLM_BASE_URL` e `LLM_API_KEY`:

| Provedor | `LLM_BASE_URL` |
|---|---|
| Abacus RouteLLM (padrão, vários modelos com uma só chave) | `https://routellm.abacus.ai/v1` |
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Groq | `https://api.groq.com/openai/v1` |
| Ollama (local) | `http://localhost:11434/v1` |

Em **/settings, AI & models** você define três modelos por servidor. O padrão é `claude-haiku-4-5`, que o Abacus e a API do Claude entendem; com qualquer outro provedor, coloque primeiro ali os seus próprios nomes de modelo. Use os nomes de modelo que o seu provedor lista; no Abacus, é `GET /v1/models`.

- **Modelo de chat**: conversas e ferramentas. Ele precisa suportar chamada de ferramentas (tool calling); o `npm run smoke` verifica isso.
- **Modelo de filtro**: um modelo barato de sim/não que decide quando entrar na conversa. É usado em canais de voz no modo sempre ligado.
- **Modelo de memória**: um modelo barato que transforma conversas em fatos e em um perfil de estilo.

Coloque o prefixo `anthropic:` num modelo (por exemplo `anthropic:claude-haiku-4-5`) para usar a API nativa do Claude com `ANTHROPIC_API_KEY`. O modelo `fake` responde offline.

**Custos.** Cada chamada é precificada com `config/prices.json` (USD por 1M de tokens). Modelos desconhecidos usam `default`, então adicione seus modelos ali para ter números precisos. Cada servidor tem um orçamento diário (padrão US$ 1). Quando ele acaba, o Claudius pausa até a meia-noite no fuso horário do servidor (`/settings`, Language). A página Limits mostra o custo de hoje e o total. O `/stats` mostra os gastos.

## Comandos

| Comando (DE) | O que faz |
|---|---|
| `/optin` | Permite que o Claudius se lembre de você. |
| `/profile` (`/profil`) | Mostra tudo o que está guardado sobre você. Admins podem ver o de outras pessoas. |
| `/forget` (`/vergiss`) | Apaga tudo sobre você e para de lembrar. `fact:<id>` apaga só um fato. Admins podem fazer isso por outras pessoas. |
| `/timer start\|list\|cancel` | Timers de contagem regressiva com nome. |
| `/stopwatch` (`/stoppuhr`) | Inicia, para ou consulta o seu cronômetro. |
| `/remind` (`/erinnerung`) | `2h`, `18:00`, `6pm`, `tomorrow 9:00`, `24.12. 18:00` ou `2026-12-24 18:00`. |
| `/search` (`/suche`) | Pesquisa na web e responde com fontes. |
| `/youtube` | Posta links de vídeos com miniaturas. |
| `/roastme` | Um roast baseado no que ele sabe sobre você. |
| `/quiz` | Perguntas de conhecimentos gerais para todo mundo. O primeiro clique certo pontua e entra no placar. Uma tentativa por pessoa. |
| `/poll` (`/umfrage`) | `question` + `options: a; b; c`, ou só uma frase e o Claudius sugere opções. |
| `/dice` (`/wuerfel`), `/coin` (`/muenze`), `/pick` (`/zufall`) | Sorte. |
| `/summary` (`/zusammenfassung`) | Resumo privado das últimas horas neste canal. |
| `/join` | O Claudius entra no seu canal de voz, ou no indicado em `channel`. |
| `/leave` | O Claudius sai do canal de voz. |
| `/settings` (`/einstellungen`) | Menu de configurações de admin. |
| `/stats` | Admin: uso e custo. |
| `/admin mute\|unmute\|ban\|unban` | Moderação de admin. |

Você também pode simplesmente pedir no chat: *"@Claudius make a 5 minute pizza timer"*, *"find me a lofi video"*, *"remind me at 18:00 to take out the trash"*, *"tell Ben to come online"* (menciona o Ben com essa mensagem num canal de texto normal: o que você citar, senão o canal padrão de `/settings`, Permissions, senão onde você pediu; nunca no chat de um canal de voz). Se você, o Ben e o Claudius estiverem no mesmo canal de voz, ele fala em voz alta ali em vez de postar. Para um nome que ele não encontra, ele sugere nomes parecidos.

## Voz

1. Pegue as chaves: **Groq** (fala para texto) em <https://console.groq.com/keys>, e um recurso **Azure Speech** no portal do Azure (*Create a resource, Speech service*; depois *Keys and Endpoint* mostra a chave e a região, por ex. `westeurope`). Coloque-as no `.env` como `GROQ_API_KEY`, `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` e reinicie.
2. Entre num canal de voz e digite `/join`, ou escreva *"@Claudius come to my channel"* ou *"@Claudius go to channel Gaming"*. Ele só entra em canais em que quem pediu pode entrar, e sai com `/leave`, quando você pede no chat, ou depois de 2 minutos sozinho.
3. Fale com ele: *"Claudius, who won yesterday?"*. Ele responde em 1-3 frases faladas; links e vídeos vão para o canal de texto de onde ele foi chamado, e os timers também avisam lá.

**Modos** (`/settings`, Voice): *Wake word* só responde quando uma fala contém "Claudius". *Always on* também deixa um modelo de filtro barato decidir quando ele entra na conversa (raramente, normal, frequentemente). Com *Interruptible* ligado, só o nome dele o interrompe: "Claudius, stop" o faz calar, "Claudius, something else: …" o interrompe com uma nova pergunta. Barulho e outras pessoas falando não o interrompem.

**Vozes**: em alemão `de-DE-ConradNeural` e em inglês `en-US-AndrewNeural` por padrão; ele fala no idioma que ouviu. `/settings`, Voice tem uma lista de vozes por idioma e *Enter another voice* para qualquer nome de voz do Azure. Ouça todas na Azure Voice Gallery: <https://speech.microsoft.com/portal/voicegallery> (filtre por idioma e copie o nome, como `de-DE-FlorianMultilingualNeural`).

**Custos**: a transcrição de fala para texto custa cerca de US$ 0,04 por hora de áudio no Groq com Whisper Turbo (padrão) ou US$ 0,11 com o Whisper Large v3, mais preciso (troque em `/settings`, Voice), e cada fala é cobrada por no mínimo 10 segundos. A conversão de texto em fala é cobrada por caractere pelo Azure (defina seu preço em `config/prices.json`, `_voice`; o plano gratuito F0 inclui 0,5 milhão de caracteres por mês). Os dois contam para o orçamento diário por servidor. Nos **dois modos, tudo o que é dito no canal é enviado ao Groq para transcrição** (é assim que ele ouve "Claudius"); o *always on* acrescenta uma chamada barata ao filtro por fala. Sons com menos de 0,4 s são descartados e não custam nada. Usuários banidos e um Claudius silenciado também não custam nada.

**Moderação**: precisa das permissões *Mute Members* e *Move Members* (veja a tabela acima). Três chaves em `/settings`, Features:
- *Voice moderation on request*: membros com o **cargo de moderador** (`/settings`, Permissions) podem dizer *"Claudius, mute Ben"*, *"move Ben to AFK"*, *"kick Ben out"* ou *"unmute Ben"*. Sem um cargo de moderador definido, ninguém pode.
- *Mute on his own*: o Claudius silencia pessoas por conta própria por 1-60 minutos, à escolha dele, e tira o silêncio depois disso ou antes, por ex. depois de um pedido de desculpas. Qualquer um pode provocá-lo; ele decide.
- *Kick on his own*: desconecta pessoas da voz em casos graves.

O dono, os admins e os membros com o cargo de moderador nunca são silenciados, movidos ou expulsos. Cada ação é postada com o motivo no canal de texto. Um silenciamento feito por um moderador fica até alguém tirá-lo; uma reinicialização durante um silenciamento feito por ele mesmo o mantém ativo.

**Testar**: o `npm run smoke` fala uma frase com o Azure e a passa pelo Groq quando as chaves de voz estão definidas. A parte ao vivo (voz do Discord com criptografia DAVE) se testa entrando num canal e falando com ele.

## Privacidade

- **Nada é guardado sobre um usuário que não rodou `/optin`.** O Claudius ainda responde a ele, usando só as últimas mensagens do canal mantidas na memória (RAM).
- `/profile` mostra tudo o que está guardado. `/forget` apaga tudo: fatos, perfil, resumos de conversas, mensagens guardadas, a parte do usuário na nota do grupo, timers e pontos do quiz. Os registros de custo não guardam id de usuário. Os backups diários ainda contêm os dados apagados por até 14 dias.
- Admins de um servidor podem ver e apagar a memória dos membros desse servidor; o dono pode fazer isso com todo mundo. O `/optin` avisa isso. Banimentos feitos por um admin de servidor valem para aquele servidor; os do dono, para todos.
- Os fatos só são recuperados para o usuário a quem pertencem. O modelo de memória é instruído a guardar fatos só sobre quem está falando, nunca sobre outras pessoas.
- Uma **nota do grupo** curta por servidor guarda coisas compartilhadas, como piadas internas. Ela é mantida por usuário que contribuiu, então o `/forget` remove a parte daquele usuário.
- **Voz**: o áudio nunca é guardado, nem por um instante em disco; ele fica na memória até ser transcrito. Todos no canal de voz são transcritos e podem receber resposta. Só as conversas com o Claudius de usuários que deram opt-in são guardadas, como no texto. Quando o Claudius entra, ele avisa no canal de texto que está ouvindo (desligue isso em `/settings`, Voice).
- **Mensagens a pedido** ("tell Ben …"): o Claudius menciona exatamente um membro do servidor, nunca @everyone nem cargos. A mensagem não diz quem pediu; o log do servidor registra os ids de quem pediu e de quem recebeu (sem conteúdo). No máximo 5 por pessoa por hora; desligue em Features.
- O `/summary` envia as mensagens recentes do canal ao seu provedor de LLM quando alguém pede. Nada disso é guardado.
- O dono pode desligar as mensagens diretas para o bot inteiro em `/settings`, Permissions. O Claudius então ignora DMs; `/optin`, `/profile`, `/forget` e `/help` continuam funcionando lá.
- As mensagens vão para o provedor de LLM que você configurar. Escolha um em que você confia.

**Limites rígidos.** Eles são sempre adicionados depois da persona e não podem ser editados pelo Discord: nada de ofensas discriminatórias, nada de ataques a características protegidas (origem, religião, gênero, sexualidade, deficiência), nada de insultar pessoas de fora da conversa, nada de repassar o que alguém disse e nada de zoeira quando alguém está realmente magoado.

## Persona

Texto padrão: `config/persona.de.md` e `config/persona.en.md`. Admins podem substituí-lo por servidor em **/settings, Personality**; os limites rígidos continuam. Um servidor com persona própria a mantém depois de uma atualização; *Reset* nessa tela muda para o novo padrão.

## Como funciona

A busca na memória compara vetores de significado ("embeddings") dos fatos. Só os fatos do usuário que está falando são pesquisados, o que também a mantém rápida. Trocar entre embeddings locais e via API (só o dono, em /settings) reindexa todos os fatos automaticamente.

## Limites

- Voz: um canal por servidor por vez. Uma resposta começa depois que quem fala faz uma pausa de 0,6 s; ele fala a primeira frase enquanto o resto ainda está sendo gerado. Conte com cerca de 2-4 s, mais quando ele pesquisa na web antes. A linha de log `voice reply … ms` mostra o tempo real de cada resposta.
- Sem reprodução de música ou vídeo.
- A API do YouTube permite 100 buscas por dia. O plano gratuito do Tavily cobre 1000 buscas por mês.
- Um processo, um arquivo SQLite. Mais do que suficiente para um grupo de amigos de até algumas centenas de usuários.

## Licença

MIT
