"use strict";

const { ensureGuild } = require("./state");

const COOLDOWN_MS = 60 * 60 * 1000;
const recent = new Map();

function isPermissionError(err) {
  return Boolean(err && (err.code === 50013 || err.code === 50001));
}

function reasonText(err) {
  if (isPermissionError(err)) {
    return "I do not have permission to send messages in that channel.";
  }
  if (err && err.code === 10003) return "That channel no longer exists.";
  if (err && err.code === 10008) return "That message no longer exists.";
  return `Discord returned an error: ${(err && err.message) || "unknown"}.`;
}

function reportText(botName, channelId, action, err) {
  return [
    `⚠️ I cannot ${action} in <#${channelId}>.`,
    `Reason: ${reasonText(err)}`,
    "",
    "**How to fix it**",
    "1. Open that channel and click **Edit Channel** → **Permissions**.",
    `2. Add **${botName}** (or its role) to the channel permissions.`,
    "3. Turn on **View Channel**, **Send Messages**, **Embed Links** and **Attach Files**.",
    "4. Check **Server Settings → Roles** too, in case a role blocks these permissions.",
    "5. If the channel is gone, pick a new one with `/setup` or `/setchannel`.",
  ].join("\n");
}

async function reportChannelProblem(client, state, guildId, { channelId, action, err }) {
  if (!guildId || !channelId) return false;
  const key = `${guildId}:${channelId}:${action}`;
  const now = Date.now();
  if (recent.has(key) && now - recent.get(key) < COOLDOWN_MS) return false;
  recent.set(key, now);

  const gs = ensureGuild(state, guildId);
  const botName = (client.user && client.user.username) || "the bot";
  const text = reportText(botName, channelId, action, err);
  let sent = false;

  if (gs.setupChannelId) {
    try {
      const setupChannel = await client.channels.fetch(gs.setupChannelId);
      if (setupChannel && typeof setupChannel.send === "function") {
        await setupChannel.send({ content: text, allowedMentions: { parse: [] } });
        sent = true;
      } else {
        console.error(`[notify] Setup channel ${gs.setupChannelId} cannot receive messages.`);
      }
    } catch (sendErr) {
      console.error(`[notify] Could not report in setup channel ${gs.setupChannelId}: ${sendErr.message}`);
    }
  }

  try {
    const guild = client.guilds.cache.get(guildId) || (await client.guilds.fetch(guildId));
    const owner = guild ? await guild.fetchOwner().catch(() => null) : null;
    if (owner && typeof owner.send === "function") {
      await owner.send({ content: text, allowedMentions: { parse: [] } });
      sent = true;
    } else {
      console.error(`[notify] Could not find the server owner of ${guildId} to DM.`);
    }
  } catch (dmErr) {
    console.error(`[notify] Could not DM the server owner of ${guildId}: ${dmErr.message}`);
  }

  return sent;
}

module.exports = { reportChannelProblem, isPermissionError };
