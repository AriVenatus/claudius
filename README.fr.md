![Claudius, emperor of the chat](config/profile/banner.en.png)

# Claudius

Un bot Discord auto-hébergé qui se souvient des gens. Claudius discute via n'importe quel LLM que vous branchez, apprend comment chaque utilisateur s'exprime (s'il donne son accord), reprend son ton dans des limites strictes et gère les commandes du quotidien : recherche web, liens YouTube, minuteurs, rappels, sondages, quiz et plus encore. Tout se configure depuis Discord.

[🇬🇧-English](README.md) · [🇩🇪-Deutsch](README.de.md) · [🇪🇸-Español](README.es.md) · [🇫🇷-Français](README.fr.md) · [🇮🇹-Italiano](README.it.md) · [🇧🇷-Português](README.pt-BR.md)

Claudius lui-même parle allemand et anglais ; ses menus sont dans ces langues.

## Fonctionnalités

| | |
|---|---|
| **Chat** | Répond quand vous le mentionnez avec @, lui répondez ou lui écrivez en DM (le propriétaire peut désactiver les DM). Allemand et anglais. |
| **Mémoire par utilisateur** | Après `/optin` : des faits, un profil de style et de courts résumés des discussions passées, retrouvés selon leur sens. |
| **Effet miroir** | Insolent avec les insolents, poli avec les polis. Les limites strictes fixes (voir plus bas) s'appliquent toujours. |
| **GIFs et emojis** | Quand quelque chose est drôle, il ajoute à sa réponse un GIF (GIPHY) adapté à la situation quand vous lui écrivez (pas pendant qu'il parle en vocal). Réagit avec des emojis, y compris ceux de votre serveur. |
| **Recherche** | Recherche web (Tavily) et recherche YouTube : lien, titre et miniature publiés dans le chat. Pas de lecture. |
| **Temps** | Plusieurs minuteurs nommés, un chronomètre et des rappels. Ils survivent aux redémarrages. |
| **Divertissement** | `/roastme`, `/quiz` avec scores, `/poll` (aussi à partir d'une simple phrase), dés, pile ou face, tirage au sort, `/summary`, question du jour. |
| **Réglages dans Discord** | `/settings` couvre les modèles, la persona, la langue, les fonctionnalités, les limites, les permissions et la voix. |
| **Voix** | Rejoint votre salon vocal (`/join` ou *"@Claudius come to my channel"*), écoute et répond à voix haute avec des voix Azure. Mot d'activation ou écoute permanente, et "Claudius, stop" le coupe. |
| **Modération vocale** | Rend muet, rétablit la parole, déplace ou expulse des gens en vocal : sur ordre des membres ayant le rôle de modérateur, ou de sa propre initiative (aussi quand d'autres le poussent). Chaque partie peut être désactivée. |
| **Administration** | Mise en sourdine, liste de salons autorisés, bannissement d'utilisateurs, consultation ou suppression des données de n'importe qui, `/stats`, une limite de coût quotidienne. |

## Démarrage rapide

### 1. Créer l'application Discord

1. Allez sur <https://discord.com/developers/applications>, puis **New Application**.
2. Sous **Bot**, utilisez **Reset Token** et copiez le token. Il va dans `DISCORD_TOKEN`.
3. Toujours sous **Bot**, dans **Privileged Gateway Intents**, activez :
   - **Message Content Intent** : permet à Claudius de lire ce que vous lui écrivez
   - **Server Members Intent** : lui permet de vérifier les rôles d'administrateur
4. Sous **Bot**, désactivez **Public Bot**, pour que vous seul puissiez ajouter Claudius à des serveurs. La mémoire est partagée entre les serveurs, donc chaque serveur que rejoint Claudius devrait être un serveur de confiance.
5. Sous **OAuth2, URL Generator**, sélectionnez les scopes `bot` et `applications.commands` ainsi que les permissions de bot ci-dessous. Ouvrez l'URL et ajoutez le bot à votre serveur.

   | Permission (Developer Portal) | Nécessaire pour |
   |---|---|
   | View Channels | voir les salons où on l'utilise |
   | Send Messages | chaque réponse, chaque notification de minuteur et de rappel |
   | Send Messages in Threads | les réponses dans les fils |
   | Embed Links | /help, /profile, /settings, aperçus YouTube |
   | Read Message History | répondre aux messages, /summary |
   | Send Polls | /poll |
   | Add Reactions | réagir aux messages avec un emoji |
   | Connect | rejoindre les salons vocaux |
   | Speak | parler dans les salons vocaux |
   | Mute Members | modération vocale : rendre muet et rétablir la parole |
   | Move Members | modération vocale : déplacer et expulser du vocal |

   Il en manque une plus tard ? Ajoutez-la au rôle **Claudius** sous *Server Settings, Roles*, ou ouvrez une nouvelle URL d'invitation avec la permission supplémentaire pour le même serveur ; le bot reste sur le serveur. Un salon vocal avec ses propres dérogations de permissions doit aussi autoriser Connect et Speak pour ce rôle.

Le nom, l'avatar et la bannière viennent de `config/profile/` : `name.txt`, `avatar.png` et `banner.png` (aussi `.jpg`, `.gif` ou `.webp`). `banner.de.png` / `banner.en.png` sont prioritaires et suivent `language` dans `config/defaults.json`, car le compte du bot n'a qu'une bannière pour tous les serveurs. Claudius les applique au compte du bot au démarrage, uniquement quand un fichier a changé ; un fichier absent laisse le champ tel quel. Discord autorise environ deux changements de nom par heure ; un changement échoué est retenté au démarrage suivant. L'avatar et la bannière sont globaux, identiques sur chaque serveur.

### 2. Configurer

```bash
git clone <this repo> claudius && cd claudius
cp .env.example .env    # then fill it in
```

Au minimum : `DISCORD_TOKEN`, `OWNER_ID` (votre propre id utilisateur) et une clé d'IA : `LLM_API_KEY` pour Abacus RouteLLM ou n'importe quel fournisseur compatible OpenAI, ou `ANTHROPIC_API_KEY`. Sans clé, vous pouvez quand même l'essayer avec `LLM_FAKE=1`. Pour la voix, ajoutez `GROQ_API_KEY`, `AZURE_SPEECH_KEY` et `AZURE_SPEECH_REGION` (voir [Voix](#voix)). `.env.example` explique chaque variable.

### 3. Lancer avec Docker (recommandé)

```bash
mkdir -p data backups   # create them as your user, so the container (uid 1000) can write
docker compose up -d --build
docker compose logs -f claudius
```

Cela construit l'image, démarre Claudius et lance un petit conteneur de sauvegarde qui copie la base de données une fois par jour dans `BACKUP_DIR` (par défaut `./backups`) et conserve 14 jours. Les données se trouvent dans `./data` et comprennent la base SQLite et le modèle d'embeddings en cache, téléchargé une seule fois (environ 120 Mo).

#### Mettre à jour

```bash
git pull
docker compose up -d --build
```

Les réglages et la base de données sont conservés ; les nouveaux réglages démarrent avec leurs valeurs par défaut. Lisez les changements dans le git log pour repérer de nouvelles permissions ou variables `.env`.

### Lancer sans Docker

Node 22 ou plus récent :

```bash
npm ci
npm run dev        # reads .env, restarts on change
npm test           # offline tests, no API keys needed
npm run smoke      # checks your .env against real Discord and your LLM
```

Définissez `DEV_GUILD_ID` sur votre serveur de test pour que les commandes slash apparaissent immédiatement. L'enregistrement global peut prendre jusqu'à une heure.

## Choisir les modèles

Claudius parle à n'importe quelle API **compatible OpenAI** via `LLM_BASE_URL` et `LLM_API_KEY` :

| Fournisseur | `LLM_BASE_URL` |
|---|---|
| Abacus RouteLLM (par défaut, de nombreux modèles avec une seule clé) | `https://routellm.abacus.ai/v1` |
| OpenRouter | `https://openrouter.ai/api/v1` |
| OpenAI | `https://api.openai.com/v1` |
| Groq | `https://api.groq.com/openai/v1` |
| Ollama (local) | `http://localhost:11434/v1` |

Sous **/settings, AI & models**, vous définissez trois modèles par serveur. Par défaut, c'est `claude-haiku-4-5`, que comprennent Abacus et l'API Claude ; avec tout autre fournisseur, indiquez d'abord vos propres noms de modèles à cet endroit. Utilisez les noms de modèles listés par votre fournisseur ; pour Abacus, c'est `GET /v1/models`.

- **Modèle de chat** : conversations et outils. Il doit prendre en charge l'appel d'outils (tool calling) ; `npm run smoke` le vérifie.
- **Modèle de filtre** : un modèle oui/non bon marché qui décide quand intervenir. Il sert dans les salons vocaux en mode écoute permanente.
- **Modèle de mémoire** : un modèle bon marché qui transforme les conversations en faits et en profil de style.

Préfixez un modèle par `anthropic:` (par exemple `anthropic:claude-haiku-4-5`) pour utiliser l'API Claude native avec `ANTHROPIC_API_KEY`. Le modèle `fake` répond hors ligne.

**Coûts.** Chaque appel est tarifé avec `config/prices.json` (USD par million de tokens). Les modèles inconnus utilisent `default`, ajoutez donc vos modèles là pour des chiffres exacts. Chaque serveur a un budget quotidien (1 $ par défaut). Une fois dépensé, Claudius se met en pause jusqu'à minuit dans le fuseau horaire du serveur (`/settings`, Language). La page Limits affiche le coût du jour et le total. `/stats` affiche les dépenses.

## Commandes

| Commande (DE) | Ce qu'elle fait |
|---|---|
| `/optin` | Permet à Claudius de se souvenir de vous. |
| `/profile` (`/profil`) | Affiche tout ce qui est enregistré sur vous. Les administrateurs peuvent consulter celui des autres. |
| `/forget` (`/vergiss`) | Supprime tout ce qui vous concerne et cesse de mémoriser. `fact:<id>` supprime à la place un seul fait. Les administrateurs peuvent le faire pour d'autres. |
| `/timer start\|list\|cancel` | Minuteurs à rebours nommés. |
| `/stopwatch` (`/stoppuhr`) | Démarre, arrête ou consulte votre chronomètre. |
| `/remind` (`/erinnerung`) | `2h`, `18:00`, `6pm`, `tomorrow 9:00`, `24.12. 18:00` ou `2026-12-24 18:00`. |
| `/search` (`/suche`) | Fait des recherches sur le web et répond avec des sources. |
| `/youtube` | Publie des liens de vidéos avec miniatures. |
| `/roastme` | Un roast basé sur ce qu'il sait de vous. |
| `/quiz` | Culture générale pour tout le monde. Le premier clic correct marque un point et entre au tableau des scores. Un essai chacun. |
| `/poll` (`/umfrage`) | `question` + `options: a; b; c`, ou juste une phrase et Claudius propose des options. |
| `/dice` (`/wuerfel`), `/coin` (`/muenze`), `/pick` (`/zufall`) | Hasard. |
| `/summary` (`/zusammenfassung`) | Résumé privé des dernières heures dans ce salon. |
| `/join` | Claudius rejoint votre salon vocal, ou celui indiqué dans `channel`. |
| `/leave` | Claudius quitte le salon vocal. |
| `/settings` (`/einstellungen`) | Menu des réglages d'administration. |
| `/stats` | Admin : utilisation et coût. |
| `/admin mute\|unmute\|ban\|unban` | Modération par les administrateurs. |

Vous pouvez aussi simplement demander dans le chat : *"@Claudius make a 5 minute pizza timer"*, *"find me a lofi video"*, *"remind me at 18:00 to take out the trash"*, *"tell Ben to come online"* (mentionne Ben avec ce message dans un salon textuel normal : celui que vous nommez, sinon le salon par défaut de `/settings`, Permissions, sinon là où vous avez demandé ; jamais dans le chat d'un salon vocal). Si vous, Ben et Claudius êtes dans le même salon vocal, il le dit à voix haute là-bas au lieu de le publier. Pour un nom qu'il ne trouve pas, il propose des noms proches.

## Voix

1. Récupérez les clés : **Groq** (reconnaissance vocale) sur <https://console.groq.com/keys>, et une ressource **Azure Speech** dans le portail Azure (*Create a resource, Speech service* ; ensuite *Keys and Endpoint* donne la clé et la région, par ex. `westeurope`). Mettez-les dans `.env` sous `GROQ_API_KEY`, `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` et redémarrez.
2. Rejoignez un salon vocal et tapez `/join`, ou écrivez *"@Claudius come to my channel"* ou *"@Claudius go to channel Gaming"*. Il ne rejoint que les salons que le demandeur peut rejoindre, et repart avec `/leave`, quand on le lui demande dans le chat, ou après 2 minutes seul.
3. Parlez-lui : *"Claudius, who won yesterday?"*. Il répond en 1 à 3 phrases parlées ; les liens et vidéos vont dans le salon textuel d'où il a été appelé, et les minuteurs y sonnent aussi.

**Modes** (`/settings`, Voice) : *Wake word* ne répond que quand une prise de parole contient "Claudius". *Always on* laisse en plus un modèle de filtre bon marché décider quand il intervient (rarement, normalement, souvent). Avec *Interruptible* activé, seul son nom l'arrête : "Claudius, stop" le fait taire, "Claudius, something else: …" l'interrompt avec une nouvelle question. Le bruit et les autres personnes qui parlent ne l'arrêtent pas.

**Voix** : en allemand `de-DE-ConradNeural` et en anglais `en-US-AndrewNeural` par défaut ; il parle dans la langue qu'il a entendue. `/settings`, Voice propose une liste de voix par langue et *Enter another voice* pour n'importe quel nom de voix Azure. Écoutez-les toutes dans l'Azure Voice Gallery : <https://speech.microsoft.com/portal/voicegallery> (filtrez par langue, copiez le nom, par exemple `de-DE-FlorianMultilingualNeural`).

**Coûts** : la reconnaissance vocale coûte environ 0,04 $ par heure d'audio chez Groq avec Whisper Turbo (par défaut) ou 0,11 $ avec Whisper Large v3, plus précis (à changer dans `/settings`, Voice), et chaque prise de parole est facturée au moins 10 secondes. La synthèse vocale est facturée au caractère par Azure (indiquez votre prix dans `config/prices.json`, `_voice` ; l'offre gratuite F0 inclut 0,5 million de caractères par mois). Les deux comptent dans le budget quotidien par serveur. Dans **les deux modes, tout ce qui est dit dans le salon est envoyé à Groq pour transcription** (c'est ainsi qu'il entend "Claudius") ; *always on* ajoute un appel bon marché au filtre par prise de parole. Les sons de moins de 0,4 s sont ignorés et ne coûtent rien. Les utilisateurs bannis et un Claudius en sourdine ne coûtent rien non plus.

**Modération** : nécessite les permissions *Mute Members* et *Move Members* (voir le tableau plus haut). Trois interrupteurs dans `/settings`, Features :
- *Voice moderation on request* : les membres ayant le **rôle de modérateur** (`/settings`, Permissions) peuvent dire *"Claudius, mute Ben"*, *"move Ben to AFK"*, *"kick Ben out"* ou *"unmute Ben"*. Sans rôle de modérateur défini, personne ne le peut.
- *Mute on his own* : Claudius rend des gens muets lui-même pendant 1 à 60 minutes, à son choix, et lève la sourdine ensuite ou plus tôt, par ex. après des excuses. N'importe qui peut le pousser ; c'est lui qui décide.
- *Kick on his own* : déconnecte des gens du vocal dans les cas graves.

Le propriétaire, les administrateurs et les membres ayant le rôle de modérateur ne sont jamais rendus muets, déplacés ou expulsés. Chaque action est publiée avec sa raison dans le salon textuel. Une sourdine imposée par un modérateur reste jusqu'à ce que quelqu'un la lève ; un redémarrage pendant une sourdine qu'il a imposée lui-même la laisse active.

**Vérifier** : `npm run smoke` prononce une phrase avec Azure et la fait passer par Groq quand les clés vocales sont définies. La partie en direct (voix Discord avec chiffrement DAVE) se vérifie en rejoignant un salon et en lui parlant.

## Confidentialité

- **Rien n'est enregistré sur un utilisateur qui n'a pas lancé `/optin`.** Claudius lui répond quand même, en utilisant uniquement les derniers messages du salon gardés en mémoire (RAM).
- `/profile` affiche tout ce qui est enregistré. `/forget` supprime tout : faits, profil, résumés de conversations, messages enregistrés, la part de l'utilisateur dans la note de groupe, minuteurs et points de quiz. Les relevés de coûts ne conservent aucun id utilisateur. Les sauvegardes quotidiennes contiennent encore les données supprimées pendant 14 jours au plus.
- Les administrateurs d'un serveur peuvent consulter et supprimer la mémoire des membres de ce serveur ; le propriétaire peut le faire pour tout le monde. `/optin` le signale. Les bannissements d'un administrateur de serveur s'appliquent à ce serveur, ceux du propriétaire partout.
- Les faits ne sont jamais retrouvés que pour l'utilisateur auquel ils appartiennent. Le modèle de mémoire a pour consigne d'enregistrer uniquement des faits sur la personne qui parle, jamais sur d'autres.
- Une courte **note de groupe** par serveur enregistre des choses communes, comme les blagues récurrentes. Elle est conservée par utilisateur contributeur, donc `/forget` retire la part de cet utilisateur.
- **Voix** : l'audio n'est jamais enregistré, pas même brièvement sur disque ; il reste en mémoire jusqu'à sa transcription. Tout le monde dans le salon vocal est transcrit et peut recevoir une réponse. Seules les conversations avec Claudius des utilisateurs ayant donné leur accord sont enregistrées, comme pour le texte. Quand Claudius rejoint un salon, il indique dans le salon textuel qu'il écoute (désactivable dans `/settings`, Voice).
- **Messages sur demande** ("tell Ben …") : Claudius mentionne exactement un membre du serveur, jamais @everyone ni des rôles. Le message ne dit pas qui l'a demandé ; le journal du serveur consigne les ids du demandeur et du destinataire (sans contenu). Au plus 5 par personne et par heure ; désactivable sous Features.
- `/summary` envoie les messages récents du salon à votre fournisseur de LLM quand quelqu'un le demande. Rien n'en est conservé.
- Le propriétaire peut désactiver les messages privés pour tout le bot dans `/settings`, Permissions. Claudius ignore alors les DM ; `/optin`, `/profile`, `/forget` et `/help` y fonctionnent toujours.
- Les messages vont au fournisseur de LLM que vous configurez. Choisissez-en un de confiance.

**Limites strictes.** Elles sont toujours ajoutées après la persona et ne peuvent pas être modifiées depuis Discord : pas d'injures, pas d'attaques sur des caractéristiques protégées (origine, religion, genre, sexualité, handicap), pas d'insultes envers des personnes extérieures à la conversation, pas de répétition de ce que quelqu'un a dit, et pas de taquineries quand quelqu'un est vraiment blessé.

## Persona

Texte par défaut : `config/persona.de.md` et `config/persona.en.md`. Les administrateurs peuvent le remplacer par serveur dans **/settings, Personality** ; les limites strictes restent. Un serveur avec sa propre persona la garde après une mise à jour ; *Reset* dans cette vue passe à la nouvelle valeur par défaut.

## Comment ça marche

La recherche en mémoire compare des vecteurs de sens (« embeddings ») des faits. Seuls les faits de l'utilisateur qui parle sont parcourus, ce qui la garde aussi rapide. Passer des embeddings locaux aux embeddings par API (propriétaire uniquement, dans /settings) réindexe automatiquement tous les faits.

## Limites

- Voix : un salon par serveur à la fois. Une réponse commence quand la personne marque une pause de 0,6 s ; il prononce la première phrase pendant que le reste est encore en cours de génération. Comptez environ 2 à 4 s, davantage s'il cherche d'abord sur le web. La ligne de log `voice reply … ms` indique le temps réel de chaque réponse.
- Pas de lecture de musique ni de vidéo.
- L'API YouTube autorise 100 recherches par jour. L'offre gratuite de Tavily couvre 1000 recherches par mois.
- Un processus, un fichier SQLite. Largement suffisant pour un groupe d'amis jusqu'à quelques centaines d'utilisateurs.

## Licence

MIT
