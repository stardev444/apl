"use strict";

const { PermissionFlagsBits } = require("discord.js");

const BASE_ROLES = [
  { key: "worldBoss", name: "World Boss Ping", color: 0xe74c3c, label: "World Boss" },
  { key: "merchant", name: "Merchant Ping", color: 0x2ecc71, label: "Merchant" },
  { key: "limited", name: "Limited Banner Ping", color: 0x9b59b6, label: "Limited Banner" },
];

function cleanUnitName(name) {
  return String(name ?? "")
    .replace(/@/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^mythic:\s*/i, "")
    .slice(0, 88);
}

function mythicRoleName(unitName) {
  const clean = cleanUnitName(unitName);
  return clean ? `Mythic: ${clean}`.slice(0, 100) : "";
}

async function findOrCreateRole(guild, name, color) {
  const roleName = String(name || "").slice(0, 100);
  if (!roleName) return { role: null, created: false };
  const existing = guild.roles.cache.find((role) => role.name === roleName);
  if (existing) return { role: existing, created: false };
  const me = guild.members.me;
  if (!me || !me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    console.error(`[roles] Missing Manage Roles in server ${guild.id}; cannot create "${roleName}".`);
    return { role: null, created: false };
  }
  try {
    const role = await guild.roles.create({
      name: roleName,
      color: color ?? null,
      reason: "Anime Pixel Legends auto ping role",
    });
    return { role, created: true };
  } catch (err) {
    console.error(`[roles] Could not create role "${roleName}" in server ${guild.id}: ${err.message}`);
    return { role: null, created: false };
  }
}

function ensureRoleMaps(gs) {
  if (!gs.pingRoles) gs.pingRoles = { worldBoss: null, merchant: null, limited: null, mythics: {} };
  if (!gs.pingRoles.mythics) gs.pingRoles.mythics = {};
  return gs.pingRoles;
}

async function ensureBaseRoles(guild, gs) {
  const roles = ensureRoleMaps(gs);
  const created = [];
  for (const base of BASE_ROLES) {
    const mapped = roles[base.key];
    if (mapped && guild.roles.cache.has(mapped)) continue;
    const { role, created: isNew } = await findOrCreateRole(guild, base.name, base.color);
    if (role) {
      roles[base.key] = role.id;
      if (isNew) created.push(role.name);
    }
  }
  return created;
}

async function ensureMythicRole(guild, gs, unitName) {
  const clean = cleanUnitName(unitName);
  if (!clean) return null;
  const roles = ensureRoleMaps(gs);
  const mapped = roles.mythics[clean];
  if (mapped && guild.roles.cache.has(mapped)) return { id: mapped, created: false };
  const { role, created } = await findOrCreateRole(guild, mythicRoleName(clean), 0xf5c542);
  if (!role) return null;
  roles.mythics[clean] = role.id;
  return { id: role.id, created };
}

async function ensureKnownMythicRoles(guild, gs, snapshot) {
  const created = [];
  if (!snapshot) return created;
  const names = [
    snapshot.featuredBanner && snapshot.featuredBanner.current,
    snapshot.featuredBanner && snapshot.featuredBanner.nextUp,
    snapshot.limitedBanner && snapshot.limitedBanner.title,
  ].filter(Boolean);
  for (const name of names) {
    const res = await ensureMythicRole(guild, gs, name);
    if (res && res.created) created.push(mythicRoleName(name));
  }
  return created;
}

function alertMentions(diff, snapshot, gs) {
  const mentions = {};
  const roles = (gs && gs.pingRoles) || {};
  const mythics = roles.mythics || {};
  const merchantChanged =
    (diff.merchantAdded && diff.merchantAdded.length > 0) ||
    (diff.merchantRemoved && diff.merchantRemoved.length > 0);

  if (diff.worldChanged && roles.worldBoss) mentions.worldBoss = roles.worldBoss;
  if (merchantChanged && roles.merchant) mentions.merchant = roles.merchant;
  if (diff.featuredChanged) {
    const key = cleanUnitName(snapshot.featuredBanner && snapshot.featuredBanner.current);
    if (key && mythics[key]) mentions.featuredMythic = mythics[key];
  }
  if (diff.limitedChanged) {
    if (roles.limited) mentions.limited = roles.limited;
    const key = cleanUnitName(snapshot.limitedBanner && snapshot.limitedBanner.title);
    if (key && mythics[key]) mentions.limitedMythic = mythics[key];
  }
  return mentions;
}

function liveMentions(snapshot, gs) {
  const mentions = {};
  const roles = (gs && gs.pingRoles) || {};
  const mythics = roles.mythics || {};
  const s = snapshot || {};

  if (s.worldBoss && roles.worldBoss) mentions.worldBoss = roles.worldBoss;
  if (Array.isArray(s.merchant) && s.merchant.length > 0 && roles.merchant) {
    mentions.merchant = roles.merchant;
  }
  const featuredKey = cleanUnitName(s.featuredBanner && s.featuredBanner.current);
  if (featuredKey && mythics[featuredKey]) mentions.featuredMythic = mythics[featuredKey];
  if (s.limitedBanner && s.limitedBanner.title) {
    if (roles.limited) mentions.limited = roles.limited;
    const key = cleanUnitName(s.limitedBanner.title);
    if (key && mythics[key]) mentions.limitedMythic = mythics[key];
  }
  return mentions;
}

module.exports = {
  BASE_ROLES,
  cleanUnitName,
  mythicRoleName,
  ensureBaseRoles,
  ensureMythicRole,
  ensureKnownMythicRoles,
  alertMentions,
  liveMentions,
};
