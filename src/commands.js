"use strict";

const {
  SlashCommandBuilder,
  MessageFlags,
  PermissionFlagsBits,
  ChannelType,
  ChannelSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  EmbedBuilder,
} = require("discord.js");
const { bossesEmbed, bannerEmbed, merchantEmbed, lastSeenEmbed } = require("./embeds");
const { saveState, ensureGuild } = require("./state");
const { ensureBaseRoles, ensureKnownMythicRoles } = require("./roles");
const { postOrUpdatePingPanel, updateLastSeenBoard } = require("./panels");
const { sendLiveAlert } = require("./alerts");
const { reportChannelProblem } = require("./notify");

const MAX_LASTSEEN_RESULTS = 15;

const TEXT_CHANNELS = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

function channelRow(customId, placeholder) {
  return new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .setChannelTypes(...TEXT_CHANNELS)
      .setMinValues(1)
      .setMaxValues(1),
  );
}

function stepEmbed(step, description) {
  return new EmbedBuilder()
    .setTitle(`Setup Wizard • Step ${step} of 3`)
    .setColor(0xffffff)
    .setDescription(description);
}

function finalSetupPayload(state, guildId, note = "") {
  const gs = ensureGuild(state, guildId);
  const alerts = state.alertChannels[guildId];
  const baseCount = ["worldBoss", "merchant", "limited"].filter((key) => gs.pingRoles[key]).length;
  const mythicCount = Object.keys(gs.pingRoles.mythics || {}).length;
  const lines = [
    alerts ? `Alerts Channel: <#${alerts}>` : "Alerts Channel: not set",
    gs.lastSeenChannelId ? `Last-Seen Board Channel: <#${gs.lastSeenChannelId}>` : "Last-Seen Board Channel: not set",
    gs.pingPanelChannelId ? `Self-Roles Channel: <#${gs.pingPanelChannelId}>` : "Self-Roles Channel: not set",
    `Auto-Create Ping Roles: **${gs.autoRoles ? "on" : "off"}** (${baseCount} basic, ${mythicCount} Mythic)`,
  ];
  if (note) lines.push("", note);

  const embed = new EmbedBuilder()
    .setTitle("Setup Wizard • 3 of 3")
    .setColor(0xffffff)
    .setDescription(lines.join("\n"));

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("setup:autoroles")
      .setLabel("Auto-Create Ping Roles")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId("setup:panel")
      .setLabel("Post Ping Panel")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("setup:done").setLabel("Done").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

function checkChannelAccess(interaction, channel) {
  if (!channel || channel.guildId !== interaction.guildId) return "Pick a channel from this server.";
  const me = interaction.guild && interaction.guild.members.me;
  const perms = me ? channel.permissionsFor(me) : null;
  if (!perms || !perms.has(PermissionFlagsBits.SendMessages)) {
    return `I cannot send messages in <#${channel.id}>. Pick another channel or give me Send Messages there.`;
  }
  return null;
}

async function findChannel(interaction, channelId) {
  const guild = interaction.guild;
  if (!guild) return null;
  const cached = guild.channels.cache.get(channelId);
  if (cached) return cached;
  return guild.channels.fetch(channelId).catch(() => null);
}

const commands = [
  {
    data: new SlashCommandBuilder().setName("bosses").setDescription("Show the World Boss timer and Raid / Elemental bosses"),
    async execute(interaction, ctx) {
      await interaction.reply({ embeds: [bossesEmbed(ctx.state.snapshot, ctx.state.receivedAt)] });
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("banner")
      .setDescription("Show the current and next Featured Mythic plus the Limited banner"),
    async execute(interaction, ctx) {
      await interaction.reply({ embeds: [bannerEmbed(ctx.state.snapshot, ctx.state.receivedAt)] });
    },
  },
  {
    data: new SlashCommandBuilder().setName("merchant").setDescription("Show the latest scraped shop / merchant items"),
    async execute(interaction, ctx) {
      await interaction.reply({ embeds: [merchantEmbed(ctx.state.snapshot, ctx.state.receivedAt)] });
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("setchannel")
      .setDescription("Set the channel where change alerts are posted for this server")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
      .addChannelOption((option) =>
        option
          .setName("channel")
          .setDescription("Channel for alerts. Default: the current channel")
          .addChannelTypes(
            ChannelType.GuildText,
            ChannelType.GuildAnnouncement,
            ChannelType.PublicThread,
            ChannelType.PrivateThread,
            ChannelType.AnnouncementThread,
          )
          .setRequired(false),
      ),
    async execute(interaction, ctx) {
      if (!interaction.inGuild() || !interaction.guild) {
        await interaction.reply({ content: "Use this command in a server.", flags: MessageFlags.Ephemeral });
        return;
      }
      const channel = interaction.options.getChannel("channel") || interaction.channel;
      if (!channel || channel.guildId !== interaction.guildId) {
        await interaction.reply({
          content: "Pick a channel from this server.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const me = interaction.guild.members.me;
      const perms = me ? channel.permissionsFor(me) : null;
      if (!perms || !perms.has(PermissionFlagsBits.SendMessages)) {
        await reportChannelProblem(ctx.client, ctx.state, interaction.guildId, {
          channelId: channel.id,
          action: "send messages",
          err: { code: 50001, message: "Missing Send Messages" },
        }).catch(() => {});
        await interaction.reply({
          content: `I cannot send messages in <#${channel.id}>. Pick another channel or give me Send Messages there.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      ctx.state.alertChannels[interaction.guildId] = channel.id;
      await saveState(ctx.state);
      await interaction.reply({
        content: `Change alerts for this server will now be posted in <#${channel.id}>.`,
        flags: MessageFlags.Ephemeral,
      });
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("removechannel")
      .setDescription("Stop posting change alerts in this server")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
    async execute(interaction, ctx) {
      if (!interaction.inGuild() || !interaction.guild) {
        await interaction.reply({ content: "Use this command in a server.", flags: MessageFlags.Ephemeral });
        return;
      }
      const had = Boolean(ctx.state.alertChannels[interaction.guildId]);
      delete ctx.state.alertChannels[interaction.guildId];
      await saveState(ctx.state);
      await interaction.reply({
        content: had ? "Change alerts are now off for this server." : "No alert channel was set for this server.",
        flags: MessageFlags.Ephemeral,
      });
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("lastseen")
      .setDescription("Find when a unit, boss or item was last seen")
      .addStringOption((option) =>
        option.setName("name").setDescription("Name (or part of a name) to search for").setRequired(true).setMaxLength(100),
      ),
    async execute(interaction, ctx) {
      const raw = interaction.options.getString("name", true).trim();
      const query = raw.toLowerCase();
      const lastSeen = ctx.state.lastSeen || {};
      const matches = Object.entries(lastSeen)
        .filter(([name, ts]) => name.toLowerCase().includes(query) && typeof ts === "number")
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_LASTSEEN_RESULTS);

      if (matches.length === 0) {
        await interaction.reply({
          content: `No record of "${raw}" in state.json.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await interaction.reply({ embeds: [lastSeenEmbed(raw, matches)] });
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("setup")
      .setDescription("Interactive setup wizard: alerts, Last-Seen board, ping roles and self-role panel")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels | PermissionFlagsBits.ManageRoles)
      .setDMPermission(false),
    async execute(interaction, ctx) {
      if (!interaction.inGuild() || !interaction.guild) {
        await interaction.reply({ content: "Use this command in a server.", flags: MessageFlags.Ephemeral });
        return;
      }
      const perms = interaction.memberPermissions;
      if (
        !perms ||
        !perms.has(PermissionFlagsBits.ManageChannels) ||
        !perms.has(PermissionFlagsBits.ManageRoles)
      ) {
        await interaction.reply({
          content: "You need **Manage Channels** and **Manage Roles** to run /setup.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      const guildId = interaction.guildId;
      const setupGuild = ensureGuild(ctx.state, guildId);
      setupGuild.setupChannelId = interaction.channelId;
      await saveState(ctx.state);
      let finished = false;

      const reply = await interaction.reply({
        embeds: [
          stepEmbed(
            1,
            "Pick the **Alerts Channel**.\nFeatured Mythic, Limited Banner, Merchant/Stock and World Boss alerts go there.",
          ),
        ],
        components: [channelRow("setup:alerts", "Select Alerts channel")],
        flags: MessageFlags.Ephemeral,
        fetchReply: true,
      });

      const collector = reply.createMessageComponentCollector({ time: 300000 });

      collector.on("collect", async (i) => {
        if (i.user.id !== interaction.user.id) {
          await i
            .reply({ content: "Only the admin who started /setup can use this wizard.", flags: MessageFlags.Ephemeral })
            .catch(() => {});
          return;
        }
        try {
          if (i.customId === "setup:alerts") {
            const channel = await findChannel(i, i.values[0]);
            const problem = checkChannelAccess(i, channel);
            if (problem) {
              await i.reply({ content: problem, flags: MessageFlags.Ephemeral });
              if (channel) {
                await reportChannelProblem(ctx.client, ctx.state, guildId, {
                  channelId: channel.id,
                  action: "send messages",
                  err: { code: 50001, message: "Missing Send Messages" },
                }).catch(() => {});
              }
              return;
            }
            ctx.state.alertChannels[guildId] = channel.id;
            ensureGuild(ctx.state, guildId);
            await saveState(ctx.state);
            await i.update({
              embeds: [
                stepEmbed(
                  2,
                  "Pick the **Last-Seen Board Channel**.\nThe bot posts one message there and edits that same message every time data updates. Newest entries stay at the top.",
                ),
              ],
              components: [channelRow("setup:board", "Select Last-Seen board channel")],
            });
            return;
          }

          if (i.customId === "setup:board") {
            const channel = await findChannel(i, i.values[0]);
            const problem = checkChannelAccess(i, channel);
            if (problem) {
              await i.reply({ content: problem, flags: MessageFlags.Ephemeral });
              if (channel) {
                await reportChannelProblem(ctx.client, ctx.state, guildId, {
                  channelId: channel.id,
                  action: "send messages",
                  err: { code: 50001, message: "Missing Send Messages" },
                }).catch(() => {});
              }
              return;
            }
            const gs = ensureGuild(ctx.state, guildId);
            if (gs.lastSeenChannelId !== channel.id) {
              gs.lastSeenChannelId = channel.id;
              gs.lastSeenMessageId = null;
              gs.lastBoardKey = null;
            }
            await saveState(ctx.state);
            await i.deferUpdate();
            await updateLastSeenBoard(ctx.client, ctx.state, guildId).catch(() => {});
            await i.editReply({
              embeds: [
                stepEmbed(
                  3,
                  "Pick the **Self-Roles Channel**.\nThe ping panel with buttons and a role menu goes there so members can pick their own ping roles.",
                ),
              ],
              components: [channelRow("setup:roles", "Select Self-Roles channel")],
            });
            return;
          }

          if (i.customId === "setup:roles") {
            const channel = await findChannel(i, i.values[0]);
            const problem = checkChannelAccess(i, channel);
            if (problem) {
              await i.reply({ content: problem, flags: MessageFlags.Ephemeral });
              if (channel) {
                await reportChannelProblem(ctx.client, ctx.state, guildId, {
                  channelId: channel.id,
                  action: "send messages",
                  err: { code: 50001, message: "Missing Send Messages" },
                }).catch(() => {});
              }
              return;
            }
            const gs = ensureGuild(ctx.state, guildId);
            if (gs.pingPanelChannelId !== channel.id) {
              gs.pingPanelChannelId = channel.id;
              gs.pingPanelMessageId = null;
            }
            await saveState(ctx.state);
            await i.update(
              finalSetupPayload(
                ctx.state,
                guildId,
                "Channels saved. Use the buttons below to create ping roles and post the ping panel.",
              ),
            );
            return;
          }

          if (i.customId === "setup:autoroles") {
            await i.deferUpdate();
            const gs = ensureGuild(ctx.state, guildId);
            await i.guild.roles.fetch().catch(() => {});
            const createdBase = await ensureBaseRoles(i.guild, gs);
            const createdMythics = await ensureKnownMythicRoles(i.guild, gs, ctx.state.snapshot);
            gs.autoRoles = true;
            await saveState(ctx.state);
            const created = [...createdBase, ...createdMythics];
            let note =
              created.length > 0
                ? `Created ${created.length} ping role(s): ${created.map((name) => `**${name}**`).join(", ")}. New Featured Mythics get a role automatically later.`
                : "Ping roles already exist, or I lack **Manage Roles**. Check my role permissions.";
            if (gs.pingPanelChannelId) {
              try {
                await postOrUpdatePingPanel(ctx.client, ctx.state, guildId, gs.pingPanelChannelId);
                await saveState(ctx.state);
                note += ` Self-assign ping panel posted in <#${gs.pingPanelChannelId}>.`;
              } catch (err) {
                note += ` Could not post the ping panel: ${err.message}`;
                await reportChannelProblem(ctx.client, ctx.state, guildId, {
                  channelId: gs.pingPanelChannelId,
                  action: "post the ping panel",
                  err,
                });
              }
            }
            await i.editReply(finalSetupPayload(ctx.state, guildId, note));
            return;
          }

          if (i.customId === "setup:panel") {
            await i.deferUpdate();
            const gs = ensureGuild(ctx.state, guildId);
            if (!gs.pingPanelChannelId) {
              await i.editReply(finalSetupPayload(ctx.state, guildId, "Pick a Self-Roles channel first."));
              return;
            }
            await i.guild.roles.fetch().catch(() => {});
            await ensureBaseRoles(i.guild, gs);
            await ensureKnownMythicRoles(i.guild, gs, ctx.state.snapshot);
            try {
              await postOrUpdatePingPanel(ctx.client, ctx.state, guildId, gs.pingPanelChannelId);
              await saveState(ctx.state);
              if (gs.lastSeenChannelId) {
                await updateLastSeenBoard(ctx.client, ctx.state, guildId).catch(() => {});
              }
              await i.editReply(
                finalSetupPayload(ctx.state, guildId, `Ping panel posted in <#${gs.pingPanelChannelId}>.`),
              );
            } catch (err) {
              await reportChannelProblem(ctx.client, ctx.state, guildId, {
                channelId: gs.pingPanelChannelId,
                action: "post the ping panel",
                err,
              });
              await i.editReply(
                finalSetupPayload(
                  ctx.state,
                  guildId,
                  `Could not post the ping panel in <#${gs.pingPanelChannelId}>: ${err.message}`,
                ),
              );
            }
            return;
          }

          if (i.customId === "setup:done") {
            finished = true;
            collector.stop("done");
            await i.deferUpdate();
            const gs = ensureGuild(ctx.state, guildId);
            const notes = [];

            if (gs.pingPanelChannelId) {
              try {
                await i.guild.roles.fetch().catch(() => {});
                await ensureBaseRoles(i.guild, gs);
                await ensureKnownMythicRoles(i.guild, gs, ctx.state.snapshot);
                await postOrUpdatePingPanel(ctx.client, ctx.state, guildId, gs.pingPanelChannelId);
                await saveState(ctx.state);
                notes.push(`Self-assign ping panel posted in <#${gs.pingPanelChannelId}>.`);
              } catch (err) {
                notes.push(`Could not post the ping panel: ${err.message}`);
                await reportChannelProblem(ctx.client, ctx.state, guildId, {
                  channelId: gs.pingPanelChannelId,
                  action: "post the ping panel",
                  err,
                });
              }
            }

            if (ctx.state.snapshot) {
              const sent = await sendLiveAlert(ctx.client, ctx.state, guildId);
              if (sent) {
                notes.push(`Live alerts posted in <#${ctx.state.alertChannels[guildId]}>.`);
              }
            } else {
              notes.push("Live alerts will be posted on the first data update from the game.");
            }

            const description = [
              "Your server is ready. Run /setup again any time to change channels.",
              ...(notes.length > 0 ? ["", ...notes] : []),
            ].join("\n");

            await i.editReply({
              embeds: [
                new EmbedBuilder()
                  .setTitle("Setup Complete")
                  .setColor(0xffffff)
                  .setDescription(description),
              ],
              components: [],
            });
            return;
          }
        } catch (err) {
          console.error(`[setup] Wizard step ${i.customId} failed: ${err.message}`);
          const payload = { content: `Setup step failed: ${err.message}`, flags: MessageFlags.Ephemeral };
          if (i.deferred || i.replied) await i.followUp(payload).catch(() => {});
          else await i.reply(payload).catch(() => {});
        }
      });

      collector.on("end", async (_collected, reason) => {
        if (finished || reason === "done") return;
        try {
          await interaction.editReply({
            content: "Setup timed out. Run /setup again to continue.",
            embeds: [],
            components: [],
          });
        } catch (_err) {
        }
      });
    },
  },
  {
    data: new SlashCommandBuilder()
      .setName("ping-panel")
      .setDescription("Post or refresh the self-assign ping roles panel in this server")
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
      .setDMPermission(false),
    async execute(interaction, ctx) {
      if (!interaction.inGuild() || !interaction.guild) {
        await interaction.reply({ content: "Use this command in a server.", flags: MessageFlags.Ephemeral });
        return;
      }
      const guildId = interaction.guildId;
      const gs = ensureGuild(ctx.state, guildId);
      const channelId = gs.pingPanelChannelId || interaction.channelId;
      const channel = await findChannel(interaction, channelId);
      const problem = checkChannelAccess(interaction, channel);
      if (problem) {
        await reportChannelProblem(ctx.client, ctx.state, guildId, {
          channelId: channel ? channel.id : channelId,
          action: "send messages",
          err: { code: 50001, message: "Missing Send Messages" },
        }).catch(() => {});
        await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
        return;
      }

      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        await interaction.guild.roles.fetch().catch(() => {});
        gs.autoRoles = true;
        const createdBase = await ensureBaseRoles(interaction.guild, gs);
        const createdMythics = await ensureKnownMythicRoles(interaction.guild, gs, ctx.state.snapshot);
        await postOrUpdatePingPanel(ctx.client, ctx.state, guildId, channelId);
        await saveState(ctx.state);
        const created = [...createdBase, ...createdMythics];
        const extra =
          created.length > 0 ? ` Created ${created.length} ping role(s): ${created.join(", ")}.` : "";
        await interaction.editReply({
          content: `Ping panel posted in <#${channelId}>. It is edited in place when you run /ping-panel again.${extra}`,
        });
      } catch (err) {
        await reportChannelProblem(ctx.client, ctx.state, guildId, {
          channelId,
          action: "post the ping panel",
          err,
        });
        await interaction.editReply({ content: `Could not post the ping panel: ${err.message}` });
      }
    },
  },
];

module.exports = commands;
