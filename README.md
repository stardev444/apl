# Anime Pixel Legends - HUD Firehose + Discord Bot

Two parts that work together:

1. `roblox/AnimePixelLegends_Firehose.lua` - Delta Executor script. Reads the game HUD every 30 seconds and POSTs JSON to `http://localhost:3000/api/apl`.
2. `src/` - Node.js server (express) + Discord bot (discord.js v14). Saves the snapshot to `state.json`, posts change alerts to a Discord channel, keeps a self-updating Last-Seen board, and serves slash commands.

## Files

```
package.json
.env.example
roblox/AnimePixelLegends_Firehose.lua
src/index.js       express API + Discord bot
src/state.js       state.json load/save, diff, lastSeen timestamps, per-guild config
src/embeds.js      Discord embed builders
src/roles.js       auto-created ping roles and alert mentions
src/panels.js      ping panel, Last-Seen board, role toggle handler
src/commands.js    slash commands and /setup wizard
state.json         created automatically at runtime
```

## Setup

1. Install Node.js 18 or newer.
2. In this folder run:

   ```bash
   npm install
   ```

3. Create a Discord application at <https://discord.com/developers/applications>, add a Bot, and copy the token.
4. Message Content Intent is not needed. Only the `bot` and `applications.commands` scopes are needed. Give the bot role **Manage Roles** and put its role above the roles it should create.
5. Invite the bot to your server with those two scopes.
6. Copy `.env.example` to `.env` and fill in:

   | Variable | Required | Meaning |
   | --- | --- | --- |
   | `DISCORD_TOKEN` | yes | Bot token |
   | `GUILD_ID` | no | Set it to register slash commands in one server instantly. Leave empty for global commands (can take up to 1 hour). |
   | `PORT` | no | API port, default `3000` |
   | `HOST` | no | API bind address, default `127.0.0.1` |

7. Start the bot:

   ```bash
   npm start
   ```

   You should see `Listening on http://127.0.0.1:3000 (POST /api/apl)` and `Logged in as ...`.

8. Run `/setup` in your server (needs **Manage Channels** and **Manage Roles**):
   1. Pick the **Alerts Channel** (Featured Mythic, Limited Banner, Merchant/Stock, World Boss).
   2. Pick the **Last-Seen Board Channel**. The bot posts one message there and edits the same message on every data update, newest entry at the top.
   3. Pick the **Self-Roles Channel**.
   4. Press **Auto-Create Ping Roles** to create `@World Boss Ping`, `@Merchant Ping`, `@Limited Banner Ping` and a `Mythic: <Unit Name>` role for each current unit. New Featured Mythic units get a role automatically later.
   5. Press **Post Ping Panel** to post the self-assign role panel. Press **Done**.

   `/setchannel` and `/removechannel` still work as quick shortcuts for the Alerts Channel.

9. In Delta Executor, join Anime Pixel Legends, open the RollBrawl HUD once (so the labels load), then run `roblox/AnimePixelLegends_Firehose.lua`.
   The console prints `[APL Firehose] Snapshot sent` every 30 seconds.

## What the Lua script reads

All paths are read with `FindFirstChild`, so a missing or closed menu does not error.

| Payload key | HUD path |
| --- | --- |
| `worldBoss` | `HUD.WorldBossTimer.Label.Text` |
| `featuredBanner.current` | `HUD.Roll.panel.FeaturedPage.Cover.MythicName.Text` |
| `featuredBanner.timer` | `HUD.Roll.panel.FeaturedPage.Timer.Left.Text` |
| `featuredBanner.nextUp` | `HUD.Roll.panel.FeaturedPage.NextUp.NextName.Text` |
| `limitedBanner.title` | `HUD.Roll.panel.LimitedPage.Label.Text` |
| `limitedBanner.timer` | `HUD.Roll.panel.LimitedPage.Timer.Left.Text` |
| `raidBosses` | children named `tab_off` in `HUD.Raid.panel.Page.Frame`, each `.Label.Text` |
| `elemBosses` | `.Label.Text` of `ElemTab_er_puck`, `ElemTab_er_ifrit`, `ElemTab_er_adam`, `ElemTab_er_guanyin`, `ElemTab_er_statue` in `HUD.ElemRush.panel` |
| `merchant` | all `TextLabel` / `TextButton` / `ImageButton` text inside HUD frames whose name contains `TokenShop`, `Tavern`, or `Merchant` |

The script disables chat with `StarterGui:SetCoreGuiEnabled(Enum.CoreGuiType.Chat, false)` and runs an anti-AFK loop with `VirtualUser` (`Idled` -> `CaptureController` + `ClickButton2`, plus a periodic `CaptureController`).

Missing labels keep the last known value on the Lua side. The server also keeps the last known value when a field arrives empty, so closing a menu does not erase data. A merchant item is reported as removed only when the list is still non-empty and the item is gone.

## State

`state.json` shape:

```json
{
  "snapshot": { "worldBoss": "...", "featuredBanner": {}, "limitedBanner": {}, "raidBosses": [], "elemBosses": [], "merchant": [], "source": "AnimePixelLegends" },
  "receivedAt": 1700000000000,
  "lastSeen": { "World Boss Name": 1700000000000, "Featured Mythic": 1700000000000 },
  "alertChannels": { "<guild id>": "<channel id>" },
  "guilds": {
    "<guild id>": {
      "lastSeenChannelId": "<channel id>",
      "lastSeenMessageId": "<message id>",
      "pingPanelChannelId": "<channel id>",
      "pingPanelMessageId": "<message id>",
      "autoRoles": true,
      "pingRoles": {
        "worldBoss": "<role id>",
        "merchant": "<role id>",
        "limited": "<role id>",
        "mythics": { "<Unit Name>": "<role id>" }
      }
    }
  }
}
```

- `lastSeen` stores the exact UNIX timestamp in milliseconds for each world boss value, featured current and next-up unit, limited banner title, raid boss, elemental boss and merchant item.
- `guilds` stores per-server channels, persistent message IDs and the role ID map.
- Alerts go to every channel in `alertChannels` as Discord embeds when, compared to the saved snapshot:
  - `worldBoss` changes (for example `DEFEATED` to a timer, or back),
  - `featuredBanner.current` changes,
  - `limitedBanner.title` changes,
  - merchant items are added or removed.
- Alert messages mention the matching ping role (`<@&roleId>`) and create a new `Mythic: <Unit Name>` role on the fly when auto-create is on.
- The Last-Seen board is one persistent message per server. The bot edits it after every snapshot, sorted newest at the top.
- The first snapshot only saves the baseline. It does not alert.

## Slash commands

| Command | Shows |
| --- | --- |
| `/setup` | Interactive wizard: alerts channel, Last-Seen board channel, self-roles channel, auto-create ping roles, post ping panel (needs Manage Channels and Manage Roles) |
| `/ping-panel` | Post or refresh the self-assign ping roles panel (needs Manage Roles) |
| `/bosses` | World Boss timer and the Raid / Elemental boss lists |
| `/banner` | Current and next Featured Mythic, featured timer, Limited banner and timer |
| `/merchant` | Latest merchant / Token Shop items |
| `/lastseen <name>` | Matches in `state.json` `lastSeen` (case-insensitive part of the name) with exact and relative time |
| `/setchannel [channel]` | Set this server's alert channel (needs Manage Channels). Uses the current channel when `channel` is left out. |
| `/removechannel` | Turn off alerts for this server (needs Manage Channels) |

## Quick API check

```bash
curl -X POST http://localhost:3000/api/apl -H "Content-Type: application/json" -d "{\"worldBoss\":\"DEFEATED\",\"featuredBanner\":{\"current\":\"Test Unit\",\"timer\":\"2d 4h\",\"nextUp\":\"Next Unit\"},\"limitedBanner\":{\"title\":\"Limited Unit\",\"timer\":\"1d\"},\"raidBosses\":[\"Raid A\"],\"elemBosses\":[\"Elem A\"],\"merchant\":[\"Token Pack\"]}"
```

The response is `{"ok":true,"changed":false}` on the first call. Send a second call with a different `worldBoss` or `featuredBanner.current` to see an alert.
