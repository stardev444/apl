"use strict";

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  MessageFlags,
} = require("discord.js");

const { pingPanelEmbed, lastSeenBoardEmbed } = require("./embeds");
const { ensureGuild, saveState } = require("./state");
const { BASE_ROLES, mythicRoleName } = require("./roles");
const { reportChannelProblem, isPermissionError } = require("./notify");

function buildPingPanel(guild, gs) {
  const roles = (gs && gs.pingRoles) || {};
  const mythics = roles.mythics || {};

  const buttons = BASE_ROLES.map((base) => {
    const id = roles[base.key];
    const role = id ? guild.roles.cache.get(id) : null;
    return new ButtonBuilder()
      .setCustomId(`ping:base:${base.key}`)
      .setLabel(base.label)
      .setStyle(role ? ButtonStyle.Primary : ButtonStyle.Secondary)
      .setDisabled(!role);
  });
  const components = [new ActionRowBuilder().addComponents(buttons)];

  const options = [];
  const seen = new Set();
  for (const base of BASE_ROLES) {
    const id = roles[base.key];
    if (id && guild.roles.cache.has(id) && !seen.has(id)) {
      seen.add(id);
      options.push({ label: base.name, value: id, description: "Add or remove this ping role" });
    }
  }
  for (const [name, id] of Object.entries(mythics)) {
    if (!guild.roles.cache.has(id) || seen.has(id)) continue;
    seen.add(id);
    options.push({
      label: mythicRoleName(name).slice(0, 100),
      value: id,
      description: "Add or remove this Mythic ping role",
    });
  }

  const sliced = options.slice(0, 25);
  if (sliced.length > 0) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId("ping:select")
      .setPlaceholder("Pick ping roles to add or remove")
      .setMinValues(1)
      .setMaxValues(sliced.length)
      .addOptions(sliced);
    components.push(new ActionRowBuilder().addComponents(menu));
  }

  return { embeds: [pingPanelEmbed(gs)], components };
}

async function postOrUpdatePingPanel(client, state, guildId, channelId) {
  const gs = ensureGuild(state, guildId);
  const guild = await client.guilds.fetch(guildId);
  await guild.roles.fetch().catch(() => {});
  const channel = await client.channels.fetch(channelId);
  if (!channel || typeof channel.send !== "function") {
    throw new Error(`Channel ${channelId} cannot receive messages.`);
  }
  const payload = buildPingPanel(guild, gs);

  if (gs.pingPanelMessageId) {
    try {
      const old = await channel.messages.fetch(gs.pingPanelMessageId);
      if (old && client.user && old.author && old.author.id === client.user.id) {
        await old.edit(payload);
        return old;
      }
    } catch (_err) {
    }
  }

  const msg = await channel.send(payload);
  gs.pingPanelMessageId = msg.id;
  gs.pingPanelChannelId = channelId;
  return msg;
}

async function refreshPingPanel(client, state, guildId) {
  const gs = state.guilds && state.guilds[guildId];
  if (!gs || !gs.pingPanelChannelId || !gs.pingPanelMessageId) return false;
  try {
    await postOrUpdatePingPanel(client, state, guildId, gs.pingPanelChannelId);
    await saveState(state);
    return true;
  } catch (err) {
    console.error(`[panels] Failed to refresh ping panel for server ${guildId}: ${err.message}`);
    if (isPermissionError(err) || err.code === 10003) {
      await reportChannelProblem(client, state, guildId, {
        channelId: gs.pingPanelChannelId,
        action: "post the ping panel",
        err,
      });
    }
    return false;
  }
}

async function updateLastSeenBoard(client, state, onlyGuildId) {
  const guildIds = onlyGuildId ? [onlyGuildId] : Object.keys(state.guilds || {});
  for (const guildId of guildIds) {
    const gs = state.guilds && state.guilds[guildId];
    if (!gs || !gs.lastSeenChannelId) continue;
    const board = lastSeenBoardEmbed(state);
    const boardKey = JSON.stringify(board.toJSON());
    if (gs.lastSeenMessageId && gs.lastBoardKey === boardKey) continue;
    const channelId = gs.lastSeenChannelId;
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel || typeof channel.send !== "function") {
        await reportChannelProblem(client, state, guildId, {
          channelId,
          action: "post the Last-Seen board",
          err: { code: 50001, message: "Channel cannot receive messages" },
        });
        continue;
      }
      const payload = { embeds: [board] };
      if (gs.lastSeenMessageId) {
        try {
          const old = await channel.messages.fetch(gs.lastSeenMessageId);
          await old.delete();
        } catch (_err) {
        }
      }
      const msg = await channel.send(payload);
      gs.lastSeenMessageId = msg.id;
      gs.lastBoardKey = boardKey;
      await saveState(state);
    } catch (err) {
      console.error(`[board] Failed to update Last-Seen board for server ${guildId}: ${err.message}`);
      if (err.code === 10003) {
        gs.lastSeenChannelId = null;
        gs.lastSeenMessageId = null;
        await saveState(state);
      }
      if (isPermissionError(err) || err.code === 10003) {
        await reportChannelProblem(client, state, guildId, {
          channelId,
          action: "post the Last-Seen board",
          err,
        });
      }
    }
  }
}

async function handlePingComponent(interaction, ctx) {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({ content: "Use this in a server.", flags: MessageFlags.Ephemeral });
    return;
  }
  const guild = interaction.guild;
  const gs = ensureGuild(ctx.state, interaction.guildId);
  const roles = gs.pingRoles || {};
  const member = interaction.member;

  const targetIds = [];
  if (interaction.isButton()) {
    const key = interaction.customId.split(":")[2];
    const id = roles[key];
    if (id) targetIds.push(id);
  } else if (interaction.isStringSelectMenu()) {
    for (const value of interaction.values || []) {
      if (/^\d+$/.test(value)) targetIds.push(value);
    }
  }

  const uniqueIds = [...new Set(targetIds)];
  if (uniqueIds.length === 0) {
    await interaction.reply({
      content: "That ping role no longer exists. Ask an admin to run /setup again.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const current = new Set(member.roles.cache.keys());
  const added = [];
  const removed = [];
  const failed = [];

  for (const roleId of uniqueIds) {
    let role = guild.roles.cache.get(roleId);
    if (!role) {
      await guild.roles.fetch(roleId).catch(() => null);
      role = guild.roles.cache.get(roleId);
    }
    if (!role) {
      failed.push(roleId);
      continue;
    }
    const has = current.has(roleId);
    try {
      if (has) await member.roles.remove(roleId, "Self-assigned ping role");
      else await member.roles.add(roleId, "Self-assigned ping role");
      current.delete(roleId);
      if (has) removed.push(role.name);
      else current.add(roleId), added.push(role.name);
    } catch (err) {
      failed.push(role.name);
    }
  }

  const lines = [];
  if (added.length > 0) lines.push(`Added: ${added.map((n) => `**${n}**`).join(", ")}`);
  if (removed.length > 0) lines.push(`Removed: ${removed.map((n) => `**${n}**`).join(", ")}`);
  if (failed.length > 0) {
    lines.push(`Could not change: ${failed.join(", ")}. Check the bot's role position and Manage Roles permission.`);
  }
  await interaction.reply({ content: lines.join("\n") || "No changes.", flags: MessageFlags.Ephemeral });
}

module.exports = {
  buildPingPanel,
  postOrUpdatePingPanel,
  refreshPingPanel,
  updateLastSeenBoard,
  handlePingComponent,
};
