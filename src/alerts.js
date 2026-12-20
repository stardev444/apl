"use strict";

const { alertEmbeds, liveAlertEmbeds } = require("./embeds");
const { ensureBaseRoles, ensureMythicRole, alertMentions, liveMentions } = require("./roles");
const { ensureGuild, saveState } = require("./state");
const { refreshPingPanel } = require("./panels");
const { createImageHelper } = require("./images");
const { reportChannelProblem, isPermissionError } = require("./notify");

async function sendAlerts(client, state, diff, snapshot, skipGuilds = new Set()) {
  const entries = Object.entries(state.alertChannels || {});
  if (entries.length === 0) {
    console.log("[alerts] No alert channel is set. Run /setup or /setchannel in your server.");
    return;
  }

  for (const [guildId, channelId] of entries) {
    if (skipGuilds.has(guildId)) continue;
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel || typeof channel.send !== "function") {
        console.error(`[alerts] Channel ${channelId} cannot receive messages. Run /setchannel again.`);
        await reportChannelProblem(client, state, guildId, {
          channelId,
          action: "post change alerts",
          err: { code: 50001, message: "Channel cannot receive messages" },
        });
        continue;
      }

      const gs = ensureGuild(state, guildId);
      const guild =
        client.guilds.cache.get(guildId) ||
        (await client.guilds.fetch(guildId).catch(() => null));

      let rolesChanged = false;
      let newMythic = false;

      if (guild && gs.autoRoles) {
        await guild.roles.fetch().catch(() => {});
        const createdBase = await ensureBaseRoles(guild, gs);
        if (createdBase.length > 0) rolesChanged = true;

        const unitNames = [];
        if (diff.featuredChanged) {
          unitNames.push(snapshot.featuredBanner.current, snapshot.featuredBanner.nextUp);
        }
        if (diff.limitedChanged) unitNames.push(snapshot.limitedBanner.title);
        for (const name of unitNames.filter(Boolean)) {
          const res = await ensureMythicRole(guild, gs, name);
          if (res && res.created) {
            rolesChanged = true;
            newMythic = true;
          }
        }
      }
      if (rolesChanged) await saveState(state);

      const mentions = alertMentions(diff, snapshot, gs);
      const images = createImageHelper();
      const embeds = alertEmbeds(diff, snapshot, mentions, images.urlFor);
      if (embeds.length === 0) continue;

      const roleIds = [...new Set(Object.values(mentions).filter(Boolean))];
      await channel.send({
        content: roleIds.length > 0 ? roleIds.map((id) => `<@&${id}>`).join(" ") : undefined,
        embeds,
        files: images.files(),
        allowedMentions: { roles: roleIds },
      });

      if (newMythic && gs.pingPanelChannelId) {
        refreshPingPanel(client, state, guildId).catch(() => {});
      }
    } catch (err) {
      console.error(`[alerts] Failed to send alert to ${channelId} (server ${guildId}): ${err.message}`);
      if (err.code === 10003 && state.alertChannels[guildId] === channelId) {
        delete state.alertChannels[guildId];
        await saveState(state);
      }
      if (isPermissionError(err) || err.code === 10003) {
        await reportChannelProblem(client, state, guildId, { channelId, action: "post change alerts", err });
      }
    }
  }
}

async function sendLiveAlert(client, state, guildId) {
  const channelId = state.alertChannels && state.alertChannels[guildId];
  const snapshot = state.snapshot;
  if (!channelId || !snapshot) return false;

  const gs = ensureGuild(state, guildId);
  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel || typeof channel.send !== "function") {
      console.error(`[alerts] Channel ${channelId} cannot receive messages. Run /setup again.`);
      await reportChannelProblem(client, state, guildId, {
        channelId,
        action: "post live alerts",
        err: { code: 50001, message: "Channel cannot receive messages" },
      });
      return false;
    }

    const guild =
      client.guilds.cache.get(guildId) ||
      (await client.guilds.fetch(guildId).catch(() => null));

    let newMythic = false;
    if (guild && gs.autoRoles) {
      await guild.roles.fetch().catch(() => {});
      await ensureBaseRoles(guild, gs);
      const names = [
        snapshot.featuredBanner && snapshot.featuredBanner.current,
        snapshot.featuredBanner && snapshot.featuredBanner.nextUp,
        snapshot.limitedBanner && snapshot.limitedBanner.title,
      ].filter(Boolean);
      for (const name of names) {
        const res = await ensureMythicRole(guild, gs, name);
        if (res && res.created) newMythic = true;
      }
    }

    const mentions = liveMentions(snapshot, gs);
    const images = createImageHelper();
    const embeds = liveAlertEmbeds(snapshot, mentions, images.urlFor);
    if (embeds.length === 0) return false;

    const roleIds = [...new Set(Object.values(mentions).filter(Boolean))];
    await channel.send({
      content: roleIds.length > 0 ? roleIds.map((id) => `<@&${id}>`).join(" ") : undefined,
      embeds,
      files: images.files(),
      allowedMentions: { roles: roleIds },
    });

    gs.initialAlertSent = true;
    await saveState(state);

    if (newMythic && gs.pingPanelChannelId) {
      refreshPingPanel(client, state, guildId).catch(() => {});
    }
    return true;
  } catch (err) {
    console.error(`[alerts] Failed to send live alert to ${channelId} (server ${guildId}): ${err.message}`);
          if (err.code === 10003 && state.alertChannels[guildId] === channelId) {
        delete state.alertChannels[guildId];
        await saveState(state);
      }
      if (isPermissionError(err) || err.code === 10003) {
        await reportChannelProblem(client, state, guildId, { channelId, action: "post live alerts", err });
      }
      return false;
    }
}

module.exports = { sendAlerts, sendLiveAlert };
