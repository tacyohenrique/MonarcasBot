# MonarcasBot

[Português](README.md) · **English**

WhatsApp RPG bot with character creation, quests, duels, dungeons, raids and an in-game economy. It also supports stickers, media effects, raffles and dice rolls.

## Run locally

Use Node.js 22 or later. Copy `.env.example` to `.env` and set `NUMERO_DONO` to the full WhatsApp identifier of the bot owner.

```sh
npm ci
npm start
```

Pair the bot through **Linked devices** in WhatsApp and enter `.menu` to see the commands. Session files go in `auth_info/`. Game data and permissions are stored in `src/dados/`.

| Command | Action |
| --- | --- |
| `.menu` | List available commands |
| `.classe` | Pick a character class |
| `.perfil` | Show status and attributes |
| `.inv` | View inventory |
| `.dungeon` | Enter a dungeon |
| `.fig` | Convert a regular image or video into a sticker |
| `.dado` | Roll a die |

The RPG engine lives in `src/engine/` and commands in `src/comandos/`. Some battles use [Monarcas API](https://github.com/tacyohenrique/monarcas-api) for rendering. Media commands exclude view-once messages.

## Dice and local testing

Use `.dado` or `.roll` for a six-sided die. For a different number of sides, use `.dado 20`, `.roll 20` or `.d20`. Each accepts integers from 2 to 1000.

Run `npm test` at the root with Node.js 22. Tests use a mock socket and require no WhatsApp dependencies, session or pairing. GitHub Actions also checks syntax in `index.js` and the modules in `src/`.

[Public Trello board](https://trello.com/b/vBWJFeCv)
