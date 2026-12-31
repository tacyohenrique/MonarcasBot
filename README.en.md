# MonarcasBot

[Português](README.md) · **English** · [Repository](https://github.com/tacyohenrique/MonarcasBot) · [Version](package.json)

WhatsApp RPG bot with character creation, quests, duels, dungeons, raids and an in-game economy. It also supports stickers, image and audio effects, number draws and dice rolls.

## Run locally

**Requirements:** Node.js 22.13 or later, npm, internet access and a WhatsApp account authorized to run the bot.

1. At the repository root, copy `.env.example` to `.env` and configure the variables below.
2. Install dependencies and start the bot:

```sh
npm ci
npm start
```

3. In the authorized WhatsApp account, open **Linked devices** and scan the QR code shown in the terminal. After pairing, enter `.menu` to see the commands.

The `npm run dev` command runs the bot with automatic restarts when code changes (Nodemon).

### Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `NUMERO_DONO` | Yes | Full WhatsApp JID of the owner account, including its suffix. Do not use just the phone number. |
| `LID_DONO` | No | Verified @lid JID of the same account, explicitly configured; never inferred from its digits. |
| `MONARCAS_API_BASE_URL` | No | HTTPS API origin; defaults to `https://monarcas-api.vercel.app`. |
| `CLASSE_SECRETA_HABILITADA` | No | Defaults to false; setting true does not unlock the secret class until its requirement is approved and implemented. |
| `LOG_LEVEL` | No | Use `debug` to enable additional diagnostic messages. The example uses `info`. |

Commands use the `.` prefix. Technical settings in [src/config.js](src/config.js) include a rate limit of three requests per user in five seconds, a 30-minute weather-change interval and the RPG data path.

Keep only one instance active per session. If the session is replaced (status 440) or manually logged out, automatic reconnection stops. Do not share the QR code, the `.env` file or session files.

## Architecture

- [index.js](index.js): Baileys WhatsApp connection, message parsing, command prefix, permissions, rate limiting and command dispatch.
- [src/comandos/](src/comandos/): command modules organized by category, including world exploration subcommands.
- [src/engine/](src/engine/): RPG rules, character stats and combat calculations, persistence and responses.
- [src/dados/](src/dados/): game constants, local SQLite database and permissions settings.
- **Media:** Sharp and FFmpeg process regular images, videos and audio. The bot ignores view-once messages and references to them.
- **Profile privacy:** `.perfil` delivers the full sheet only to its owner’s private chat. Its fictional emblem is rendered locally, so no personal image, name or profile stats are sent to the API. In a group, `.perfil compartilhar` lets current members request just your nickname, class and level. `.perfil revogar` there withdraws that grant; use it in a DM to revoke all group grants. If WhatsApp cannot verify the player’s linked identifiers, sharing stays off. Messages already delivered cannot be recalled.
- **Battle images:** combat, dungeons and tower encounters request generic scenes from the [Monarcas API](https://github.com/tacyohenrique/monarcas-api) using catalog IDs for class, creature and scenery. The bot draws names and HP/MP locally; they never appear in the image URL. Text fallbacks remain available when the API is offline or incompatible.

### Local data

| Path | Purpose |
| --- | --- |
| `auth_info/` | Baileys session credentials. |
| `src/dados/players.sqlite` | Characters, progress and RPG state (SQLite transactions). |
| `src/dados/players.json` | Legacy source, kept private and unchanged after migration. |
| `src/dados/backups/` | Private consistent snapshots, one per UTC date (7 days). |
| `src/dados/permissoes.json` | Maintenance mode, access lists and blocks. |
| `tmp/` | Temporary media-processing files. |

These files, along with `.env`, are ignored by Git. Keep private backups of game data and do not publish them in the repository.

### JSON → SQLite migration (without losing data)

Stop the bot and keep a private copy of the original JSON. If `players.json` exists without SQLite, startup refuses to create an empty RPG. From the repository root:

```sh
npm run db:migrate -- src/dados/players.json src/dados/players.sqlite
npm run db:verify -- src/dados/players.sqlite
```

The migrator preserves every record and field, including global state, guilds and inventories. It does not modify the source, overwrite an existing destination or display player records. Commands use SQLite transactions for changed records; writes conflicting on the same record are rejected.

### Daily backups and restoration

The first backup is taken before connection. The process checks hourly for one consistent snapshot per UTC date, keeping seven calendar days including today (no invented backups for days the process was offline). For a manual backup:

```sh
npm run db:backup -- src/dados/players.sqlite src/dados/backups
```

To recover, **stop the bot**, preserve the current database and any sidecar files in a private directory, and choose a backup date. Replace YYYY-MM-DD with that date:

```sh
npm run db:restore -- src/dados/backups/players-YYYY-MM-DD.sqlite src/dados/players-restored.sqlite
npm run db:verify -- src/dados/players-restored.sqlite
```

The restore destination must be new. After verification, keep the old database safely outside its active path (including sidecar files, if any), rename the verified restored copy to `src/dados/players.sqlite`, then restart. Never restore over a database in use. Keep migration copies, backups and real data out of Git; the default backup directory is private.

## Command catalog

The commands below use their original spelling in the bot. Begin with `.classe` to create a character and use `.ajuda` for guidance. Some commands require an active character, a combat context or a replied-to message.

| Category | Commands | Action |
| --- | --- | --- |
| General | `.menu`, `.ajuda`, `.help`, `.tutorial`, `.ping`, `.perfil`, `.gift`, `.resgatar` | Guide, status, gift codes and rewards. |
| Social | `.classe`, `.setnick`, `.ranking`, `.guilda` | Create a character, change name, view rankings and manage guilds. |
| Character | `.pet`, `.equipar`, `.upar`, `.treinar`, `.skills`, `.rebirth` | Companions, equipment, attributes, skills and rebirth. |
| Adventure and combat | `.explorar`, `.atacar`, `.skill`, `.fugir`, `.curar`, `.pocoes`, `.usar` | Explore, fight, flee, heal and use consumables. |
| World | `.inv`, `.mochila`, `.dungeon`, `.viajar`, `.torre`, `.clima`, `.raid`, `.abrir`, `.quests`, `.pvp`, `.duelo`, `.duelar` | Inventory, regions, quests, dungeons, bosses and player duels. |
| Economy | `.loja`, `.banco`, `.depositar`, `.sacar`, `.pix`, `.doar`, `.apostar`, `.vender` | Buying, selling, banking, transfers and bets using **virtual** RPG gold, never real money. |
| Gathering and crafting | `.minerar`, `.forjar`, `.lenhar`, `.pescar`, `.coletar`, `.alquimia` | Collect resources, forge equipment and make potions. |
| Images and videos | `.fig`, `.toimg`, `.tovid`, `.togif`, `.blur`, `.cinza`, `.inverter`, `.espelhar`, `.girar`, `.quote` | Stickers, conversions and effects. To create a quote, reply to a message sent by your account in this chat: the artwork is generated locally, without a photo or name. |
| Audio | `.grave`, `.agudo`, `.rapido`, `.lento`, `.bass`, `.eco`, `.reverse`, `.chipmunk`, `.demonio` | Effects applied to a replied-to audio message. |
| Utilities | `.dado`, `.roll`, `.d20`, `.sorteio`, `.moeda`, `.escolher` | Dice rolls, number draws, coin flips and random option selection. |
| Administration (owner) | `.terremoto`, `.matar`, `.reviver`, `.gm`, `.admin`, `.dar`, `.gold`, `.xp`, `.reiniciar`, `.manutencao`, `.dormir`, `.banir`, `.desbanir`, `.whitelist`, `.blockgroup`, `.unblockgroup` | RPG administration, maintenance and access-control tools. |

Examples:

- `.dado` or `.roll`: a six-sided die. `.dado 20`, `.roll 20` and `.d20` use 20 sides. Accepted side counts are integers from 2 to 1000.
- `.pvp nickname` challenges a player and `.pvp aceitar` accepts an invitation. `.duelar` is a separate flow targeting the participant of the replied-to message.
- Reply to a regular image with `.fig` or to a regular audio message with `.grave`.

## Tests and CI

With Node.js 22.13+, run these commands at the repository root:

```sh
npm ci
npm test
npm run audit
```

The Node.js tests use a mock socket and synthetic data in temporary files, including SQLite, a 50-character migration, transaction rollback, backup and restore. They cover utilities such as dice rolls and RPG regressions involving the economy, potions, raids, dungeons, PvP and responses. Media tests exercise synthetic images with real Sharp; WhatsApp, FFmpeg and external requests are mocked. Running them does not require an account configuration, session creation or a WhatsApp connection.

The [CI workflow](.github/workflows/ci.yml) uses Node.js 22 to check syntax in `index.js` and the modules in `src/` and `scripts/`, install dependencies from the lockfile, audit production dependencies with `npm audit --omit=dev` (fails on alerts), and run `npm test` on pushes and PRs to `main`. Dependency auditing can be run separately with `npm run audit`.

The queue accepts new live and ephemeral messages with a command prefix, ignores history and view-once media, preserves order, and deduplicates recent IDs across reconnections within the same process. When overloaded, it asks the sender to retry. RPG features use SQLite player transactions and daily backups, raid/PvP limits, preserved dungeon progress, and textual responses when the image API fails.

The mock-socket suite does not establish that pairing, message delivery, permissions, reconnection or media processing work in real WhatsApp conversations. Validate real integrations only in an authorized test account and group.

[Public Trello board](https://trello.com/b/vBWJFeCv)
