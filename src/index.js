"use strict";

require("dotenv").config();

const express = require("express");
const { Client, GatewayIntentBits, Events, MessageFlags } = require("discord.js");

const {
  loadState,
  saveState,
  ensureGuild,
  normalizePayload,
  mergeSnapshot,
  diffSnapshots,
  updateLastSeen,
  worldBossState,
} = require("./state");
const { sendAlerts, sendLiveAlert } = require("./alerts");
const { updateLastSeenBoard, handlePingComponent } = require("./panels");
const commands = require("./commands");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const TOKEN = process.env.DISCORD_TOKEN;
const GUILD_ID = (process.env.GUILD_ID || "").trim() || null;

if (!TOKEN) {
  console.error("DISCORD_TOKEN is missing. Copy .env.example to .env and fill it in.");
  process.exit(1);
}
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
let state = { snapshot: null, receivedAt: null, lastSeen: {}, alertChannels: {}, guilds: {} };

const app = express();
app.use(express.json({ limit: "256kb" }));

app.get("/", (_req, res) => {
  res.json({ ok: true, service: "apl-firehose", lastSnapshotAt: state.receivedAt });
});

app.post("/api/apl", async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    res.status(400).json({ ok: false, error: "Body must be a JSON object." });
    return;
  }

  try {
    const now = Date.now();
    const prev = state.snapshot;
    const incoming = normalizePayload(body);
    const next = mergeSnapshot(prev, incoming);
    const diff = diffSnapshots(prev, next);

    state.snapshot = next;
    state.receivedAt = now;
    updateLastSeen(state.lastSeen, next, now, prev);
    if (next.worldBoss && worldBossState(prev && prev.worldBoss) !== worldBossState(next.worldBoss)) {
      state.worldBossLastSeenAt = now;
    }
    await saveState(state);

    res.json({ ok: true, changed: diff.hasChanges });

    const pendingLive = Object.keys(state.alertChannels || {}).filter((guildId) => {
      const gs = ensureGuild(state, guildId);
      return !gs.initialAlertSent;
    });
    for (const guildId of pendingLive) {
      await sendLiveAlert(client, state, guildId);
    }
    if (diff.hasChanges) sendAlerts(client, state, diff, next, new Set(pendingLive));
    updateLastSeenBoard(client, state).catch((err) => console.error(`[board] ${err.message}`));
  } catch (err) {
    console.error(`[api] Failed to process snapshot: ${err.message}`);
    if (!res.headersSent) res.status(500).json({ ok: false, error: "Failed to process snapshot." });
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand()) {
    const command = commands.find((cmd) => cmd.data.name === interaction.commandName);
    if (!command) return;
    try {
      await command.execute(interaction, { state, client });
    } catch (err) {
      console.error(`[commands] /${interaction.commandName} failed: ${err.message}`);
      const payload = {
        content: "Something went wrong while running this command.",
        flags: MessageFlags.Ephemeral,
      };
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(payload).catch(() => {});
      } else {
        await interaction.reply(payload).catch(() => {});
      }
    }
    return;
  }

  if (interaction.isButton() || interaction.isStringSelectMenu()) {
    if (interaction.customId.startsWith("ping:")) {
      try {
        await handlePingComponent(interaction, { state, client });
      } catch (err) {
        console.error(`[panel] ${interaction.customId} failed: ${err.message}`);
        const payload = {
          content: "Could not change your roles. Try again later.",
          flags: MessageFlags.Ephemeral,
        };
        if (interaction.deferred || interaction.replied) {
          await interaction.followUp(payload).catch(() => {});
        } else {
          await interaction.reply(payload).catch(() => {});
        }
      }
    }
  }
});

client.once(Events.ClientReady, async (c) => {
  console.log(`[discord] Logged in as ${c.user.tag}`);
  try {
    const body = commands.map((cmd) => cmd.data.toJSON());
    if (GUILD_ID) {
      await c.application.commands.set(body, GUILD_ID);
      console.log(`[discord] Registered ${body.length} guild slash commands in ${GUILD_ID}`);
    } else {
      await c.application.commands.set(body);
      console.log(`[discord] Registered ${body.length} global slash commands (can take up to 1 hour to appear)`);
    }
  } catch (err) {
    console.error(`[discord] Slash command registration failed: ${err.message}`);
  }
});

async function main() {
  state = await loadState();
  app.listen(PORT, HOST, () => {
    console.log(`[api] Listening on http://${HOST}:${PORT} (POST /api/apl)`);
  });
  await client.login(TOKEN);
}

main().catch((err) => {
  console.error(`[startup] ${err.message}`);
  process.exit(1);
});
