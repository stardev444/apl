"use strict";

const { EmbedBuilder } = require("discord.js");
const { emojiFor } = require("./emojis");

const COLORS = {
  white: 0xffffff,
  gold: 0xffffff,
  red: 0xffffff,
  green: 0xffffff,
  blue: 0xffffff,
  orange: 0xffffff,
  gray: 0xffffff,
};

function truncate(text, max = 1024) {
  const s = String(text ?? "");
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

function codeList(items, empty = "None found yet") {
  if (!items || items.length === 0) return empty;
  return truncate(items.map((item) => `• ${item}`).join("\n"));
}

function unix(ms) {
  return Math.floor(ms / 1000);
}

function relative(ms) {
  return `<t:${unix(ms)}:R>`;
}

function absolute(ms) {
  return `<t:${unix(ms)}:f>`;
}

function pingRole(id) {
  return id ? `<@&${id}> ` : "";
}

function worldBossNextAt(text, now = Date.now()) {
  const match = String(text || "").match(/next\s*in\s*([0-9:dhms\s]+)/i);
  if (!match) return null;
  const raw = match[1].trim();
  let ms = 0;
  if (raw.includes(":")) {
    const parts = raw.split(":").map((part) => Number(part));
    if (parts.some((part) => Number.isNaN(part))) return null;
    if (parts.length === 3) ms = ((parts[0] * 60 + parts[1]) * 60 + parts[2]) * 1000;
    else if (parts.length === 2) ms = (parts[0] * 60 + parts[1]) * 1000;
    else return null;
  } else {
    const units = { d: 86400000, h: 3600000, m: 60000, s: 1000 };
    const pattern = /(\d+)\s*([dhms])/gi;
    let found = false;
    let part;
    while ((part = pattern.exec(raw))) {
      found = true;
      ms += Number(part[1]) * units[part[2].toLowerCase()];
    }
    if (!found) return null;
  }
  return ms > 0 ? now + ms : null;
}

function worldBossLine(text, now = Date.now()) {
  const defeated = /defeat/i.test(text);
  const nextAt = defeated ? worldBossNextAt(text, now) : null;
  const base = `${emojiFor("world boss") || "👹 "}**World Boss** · ${defeated ? "Defeated" : "Active"}`;
  return nextAt ? `${base} · Next ${relative(nextAt)}` : base;
}

function alertEmbeds(diff, next, mentions = {}, imageFor = () => null) {
  const embeds = [];

  if (diff.worldChanged) {
    const defeated = /defeat/i.test(next.worldBoss);
    const embed = new EmbedBuilder()
      .setTitle(defeated ? "World Boss Defeated" : "World Boss Spawned")
      .setColor(defeated ? COLORS.gray : COLORS.red)
      .setDescription(
        `${pingRole(mentions.worldBoss)}The World Boss is **${defeated ? "DEFEATED" : "active"}**.\n${worldBossLine(next.worldBoss)}`,
      )
      .setTimestamp();
    const img = imageFor("world boss");
    if (img) embed.setImage(img);
    embeds.push(embed);
  }

  if (diff.featuredChanged) {
    const featured = next.featuredBanner || {};
    const embed = new EmbedBuilder()
      .setTitle(`${truncate(featured.current, 250)} is featured`)
      .setColor(COLORS.gold)
      .setTimestamp();
    if (featured.nextUp) embed.setDescription(`Next up: **${truncate(featured.nextUp, 1000)}**`);
    const img = imageFor(featured.current);
    if (img) embed.setImage(img);
    embeds.push(embed);
  }

  if (diff.limitedChanged) {
    const limited = next.limitedBanner || {};
    const embed = new EmbedBuilder()
      .setTitle(`${truncate(limited.title, 250)} is limited`)
      .setColor(COLORS.gold)
      .setTimestamp();
    const img = imageFor(limited.title);
    if (img) embed.setImage(img);
    embeds.push(embed);
  }

  if (diff.merchantAdded.length > 0 || diff.merchantRemoved.length > 0) {
    const embed = new EmbedBuilder()
      .setTitle("Merchant / Token Shop Updated")
      .setColor(COLORS.green)
      .setDescription(`${pingRole(mentions.merchant)}Merchant / Token Shop changed.`)
      .setTimestamp();
    if (diff.merchantAdded.length > 0) {
      embed.addFields({ name: "Added", value: codeList(diff.merchantAdded) });
    }
    if (diff.merchantRemoved.length > 0) {
      embed.addFields({ name: "Removed", value: codeList(diff.merchantRemoved) });
    }
    embed.addFields({ name: "Now in shop", value: codeList(next.merchant) });
    const img = imageFor("merchant");
    if (img) embed.setImage(img);
    embeds.push(embed);
  }

  for (const name of diff.newUnits || []) {
    const embed = new EmbedBuilder()
      .setTitle(`${truncate(name, 250)} is available`)
      .setColor(COLORS.white)
      .setDescription(`${pingRole((mentions.units || {})[name])}**${truncate(name, 1000)}** is available now.`)
      .setTimestamp();
    const img = imageFor(name);
    if (img) embed.setImage(img);
    embeds.push(embed);
  }

  return embeds;
}

function liveAlertEmbeds(next, mentions = {}, imageFor = () => null) {
  const embeds = [];
  const s = next || {};
  const featured = s.featuredBanner || {};
  const limited = s.limitedBanner || {};

  if (featured.current) {
    const embed = new EmbedBuilder()
      .setTitle(`${truncate(featured.current, 250)} is featured`)
      .setColor(COLORS.gold)
      .setTimestamp();
    if (featured.nextUp) embed.setDescription(`Next up: **${truncate(featured.nextUp, 1000)}**`);
    const img = imageFor(featured.current);
    if (img) embed.setImage(img);
    embeds.push(embed);
  }

  if (limited.title) {
    const embed = new EmbedBuilder()
      .setTitle(`${truncate(limited.title, 250)} is limited`)
      .setColor(COLORS.gold)
      .setTimestamp();
    const img = imageFor(limited.title);
    if (img) embed.setImage(img);
    embeds.push(embed);
  }

  if (s.worldBoss) {
    const defeated = /defeat/i.test(s.worldBoss);
    const embed = new EmbedBuilder()
      .setTitle("World Boss")
      .setColor(defeated ? COLORS.gray : COLORS.red)
      .setDescription(
        `${pingRole(mentions.worldBoss)}The World Boss is **${defeated ? "DEFEATED" : "active"}**.\n${worldBossLine(s.worldBoss)}`,
      )
      .setTimestamp();
    const img = imageFor("world boss");
    if (img) embed.setImage(img);
    embeds.push(embed);
  }

  if (Array.isArray(s.merchant) && s.merchant.length > 0) {
    const embed = new EmbedBuilder()
      .setTitle("Merchant / Token Shop")
      .setColor(COLORS.green)
      .setDescription(`${pingRole(mentions.merchant)}Current Merchant / Token Shop items.`)
      .addFields({ name: "Now in shop", value: codeList(s.merchant) })
      .setTimestamp();
    const img = imageFor("merchant");
    if (img) embed.setImage(img);
    embeds.push(embed);
  }

  return embeds;
}

function bossesEmbed(snapshot, receivedAt) {
  const s = snapshot || {};
  const raids = Array.isArray(s.raidBosses) ? s.raidBosses : [];
  const elems = Array.isArray(s.elemBosses) ? s.elemBosses : [];
  return new EmbedBuilder()
    .setTitle("Bosses")
    .setColor(COLORS.red)
    .addFields(
      { name: "World Boss", value: truncate(s.worldBoss || "Unknown") },
      { name: `Raid Bosses (${raids.length})`, value: codeList(raids) },
      { name: `Elemental Bosses (${elems.length})`, value: codeList(elems) },
    );
}

function bannerEmbed(snapshot, receivedAt) {
  const s = snapshot || {};
  const featured = s.featuredBanner || {};
  const limited = s.limitedBanner || {};
  return new EmbedBuilder()
    .setTitle("Banners")
    .setColor(COLORS.gold)
    .addFields(
      { name: "Featured Mythic", value: truncate(featured.current || "Unknown"), inline: true },
      { name: "Featured Timer", value: truncate(featured.timer || "Unknown"), inline: true },
      { name: "Next Up", value: truncate(featured.nextUp || "Unknown"), inline: true },
      { name: "Limited Banner", value: truncate(limited.title || "Unknown"), inline: true },
      { name: "Limited Timer", value: truncate(limited.timer || "Unknown"), inline: true },
    );
}

function merchantEmbed(snapshot, receivedAt) {
  const s = snapshot || {};
  return new EmbedBuilder()
    .setTitle("Merchant / Token Shop")
    .setColor(COLORS.green)
    .setDescription(
      codeList(s.merchant, "No merchant items captured yet. Open the Token Shop, Tavern or Merchant menu in game."),
    );
}

function lastSeenEmbed(query, matches) {
  const embed = new EmbedBuilder()
    .setTitle(`Last seen: "${truncate(query, 200)}"`)
    .setColor(COLORS.blue);
  for (const [name, ts] of matches) {
    embed.addFields({
      name: truncate(name, 256),
      value: `${absolute(ts)} (${relative(ts)})`,
    });
  }
  return embed;
}

const BOARD_LIMIT = 20;

function lastSeenBoardEmbed(state) {
  const lastSeen = (state && state.lastSeen) || {};
  const snapshot = (state && state.snapshot) || {};
  const worldBoss = typeof snapshot.worldBoss === "string" ? snapshot.worldBoss : "";
  const entries = Object.entries(lastSeen)
    .filter(([name, ts]) => Boolean(name) && typeof ts === "number" && name !== worldBoss && !/^world boss/i.test(name))
    .sort((a, b) => b[1] - a[1]);
  const shown = entries.slice(0, BOARD_LIMIT);

  const embed = new EmbedBuilder()
    .setTitle("🕰️ Anime Pixel Legends · Last Seen")
    .setColor(COLORS.orange);

  if (shown.length === 0 && !worldBoss) {
    embed.setDescription("No data yet. Waiting for the first snapshot from the game.");
    return embed;
  }

  const lines = shown.map(([name, ts]) => `${emojiFor(name)}**${truncate(name, 100)}** · ${relative(ts)}`);
  if (worldBoss) {
    if (lines.length > 0) lines.push("", "────────────────────────", "");
    const bossTs =
      typeof (state && state.worldBossLastSeenAt) === "number"
        ? state.worldBossLastSeenAt
        : lastSeen[worldBoss];
    const status = /defeat/i.test(worldBoss) ? "Defeated" : "Active";
    const when = typeof bossTs === "number" ? ` · ${relative(bossTs)}` : "";
    lines.push(`${emojiFor("world boss") || "👹 "}**World Boss** · ${status}${when}`);
  }
  embed.setDescription(truncate(lines.join("\n"), 4096));

  return embed;
}

function pingPanelEmbed(gs) {
  const roles = (gs && gs.pingRoles) || {};
  const mythics = roles.mythics || {};
  const baseKeys = ["worldBoss", "merchant", "limited"];
  const baseCount = baseKeys.filter((key) => roles[key]).length;
  const mythicCount = Object.keys(mythics).length;
  const lines = [
    "Pick your ping roles below.",
    "Click a button or use the menu. Click again to remove the role.",
    "",
    `Basic ping roles: **${baseCount}**`,
    `Mythic ping roles: **${mythicCount}**`,
  ];
  return new EmbedBuilder()
    .setTitle("Anime Pixel Legends Ping Roles")
    .setColor(COLORS.gold)
    .setDescription(lines.join("\n"))
    .setFooter({ text: "Self-assign roles by Anime Pixel Legends bot" });
}

module.exports = {
  alertEmbeds,
  liveAlertEmbeds,
  bossesEmbed,
  bannerEmbed,
  merchantEmbed,
  lastSeenEmbed,
  lastSeenBoardEmbed,
  pingPanelEmbed,
};
