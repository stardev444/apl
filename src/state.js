"use strict";

const fsp = require("fs").promises;
const path = require("path");

const STATE_PATH = path.join(__dirname, "..", "state.json");

function emptyGuild() {
  return {
    setupChannelId: null,
    lastSeenChannelId: null,
    lastSeenMessageId: null,
    lastBoardKey: null,
    pingPanelChannelId: null,
    pingPanelMessageId: null,
    autoRoles: false,
    initialAlertSent: false,
    pingRoles: { worldBoss: null, merchant: null, limited: null, mythics: {} },
  };
}

function emptyState() {
  return { snapshot: null, receivedAt: null, worldBossLastSeenAt: null, lastSeen: {}, alertChannels: {}, guilds: {} };
}

function cleanId(value) {
  const text = cleanText(value);
  return /^\d+$/.test(text) ? text : null;
}

function cleanChannelMap(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [guildId, channelId] of Object.entries(value)) {
    const id = cleanText(channelId);
    if (/^\d+$/.test(guildId) && /^\d+$/.test(id)) out[guildId] = id;
  }
  return out;
}

function cleanPingRoles(value) {
  const raw = value && typeof value === "object" ? value : {};
  const mythics = {};
  if (raw.mythics && typeof raw.mythics === "object" && !Array.isArray(raw.mythics)) {
    for (const [name, id] of Object.entries(raw.mythics)) {
      const key = cleanText(name);
      const roleId = cleanId(id);
      if (key && roleId) mythics[key] = roleId;
    }
  }
  return {
    worldBoss: cleanId(raw.worldBoss),
    merchant: cleanId(raw.merchant),
    limited: cleanId(raw.limited),
    mythics,
  };
}

function cleanGuilds(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [guildId, raw] of Object.entries(value)) {
    if (!/^\d+$/.test(guildId) || !raw || typeof raw !== "object") continue;
    out[guildId] = {
      setupChannelId: cleanId(raw.setupChannelId),
      lastSeenChannelId: cleanId(raw.lastSeenChannelId),
      lastSeenMessageId: cleanId(raw.lastSeenMessageId),
      lastBoardKey: typeof raw.lastBoardKey === "string" ? raw.lastBoardKey : null,
      pingPanelChannelId: cleanId(raw.pingPanelChannelId),
      pingPanelMessageId: cleanId(raw.pingPanelMessageId),
      autoRoles: Boolean(raw.autoRoles),
      initialAlertSent: Boolean(raw.initialAlertSent),
      pingRoles: cleanPingRoles(raw.pingRoles),
    };
  }
  return out;
}

function ensureGuild(state, guildId) {
  if (!state.guilds || typeof state.guilds !== "object") state.guilds = {};
  if (!state.guilds[guildId]) state.guilds[guildId] = emptyGuild();
  const gs = state.guilds[guildId];
  if (!gs.pingRoles) gs.pingRoles = { worldBoss: null, merchant: null, limited: null, mythics: {} };
  if (!gs.pingRoles.mythics) gs.pingRoles.mythics = {};
  return gs;
}

function cleanText(value) {
  if (typeof value === "number") value = String(value);
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim();
}

function cleanList(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const item of value) {
    const text = cleanText(item);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function pick(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function normalizePayload(body) {
  const raw = body && typeof body === "object" ? body : {};
  const featured =
    raw.featuredBanner && typeof raw.featuredBanner === "object" ? raw.featuredBanner : {};
  const limited =
    raw.limitedBanner && typeof raw.limitedBanner === "object" ? raw.limitedBanner : {};

  return {
    worldBoss: cleanText(raw.worldBoss),
    featuredBanner: {
      current: cleanText(pick(featured.current, featured.name)),
      timer: cleanText(featured.timer),
      nextUp: cleanText(pick(featured.nextUp, featured.next)),
    },
    limitedBanner: {
      title: cleanText(pick(limited.title, limited.name)),
      timer: cleanText(limited.timer),
    },
    raidBosses: cleanList(pick(raw.raidBosses, raw.raids)),
    elemBosses: cleanList(pick(raw.elemBosses, raw.elementalBosses, raw.elemBoss)),
    merchant: cleanList(pick(raw.merchant, raw.merchants, raw.tokenShopAndVillage, raw.tokenShop)),
    source: cleanText(raw.source) || "AnimePixelLegends",
  };
}

function mergeSnapshot(prev, next) {
  const p = prev || {};
  const pf = p.featuredBanner || {};
  const pl = p.limitedBanner || {};

  return {
    worldBoss: next.worldBoss || p.worldBoss || "",
    featuredBanner: {
      current: next.featuredBanner.current || pf.current || "",
      timer: next.featuredBanner.timer || pf.timer || "",
      nextUp: next.featuredBanner.nextUp || pf.nextUp || "",
    },
    limitedBanner: {
      title: next.limitedBanner.title || pl.title || "",
      timer: next.limitedBanner.timer || pl.timer || "",
    },
    raidBosses: next.raidBosses.length ? next.raidBosses : Array.isArray(p.raidBosses) ? p.raidBosses : [],
    elemBosses: next.elemBosses.length ? next.elemBosses : Array.isArray(p.elemBosses) ? p.elemBosses : [],
    merchant: next.merchant.length ? next.merchant : Array.isArray(p.merchant) ? p.merchant : [],
    source: next.source || p.source || "AnimePixelLegends",
  };
}

function worldBossState(text) {
  const s = String(text || "").trim();
  if (!s) return "";
  return /defeat/i.test(s) ? "defeated" : "active";
}

function diffSnapshots(prev, next) {
  const diff = {
    featuredChanged: false,
    limitedChanged: false,
    worldChanged: false,
    merchantAdded: [],
    merchantRemoved: [],
    newUnits: [],
    prevCurrent: "",
    prevLimited: "",
    hasChanges: false,
  };
  if (!prev) return diff;

  const prevCurrent = (prev.featuredBanner && prev.featuredBanner.current) || "";
  const nextCurrent = (next.featuredBanner && next.featuredBanner.current) || "";
  diff.prevCurrent = prevCurrent;
  diff.featuredChanged = Boolean(nextCurrent) && prevCurrent !== nextCurrent;

  const prevLimited = (prev.limitedBanner && prev.limitedBanner.title) || "";
  const nextLimited = (next.limitedBanner && next.limitedBanner.title) || "";
  diff.prevLimited = prevLimited;
  diff.limitedChanged = Boolean(nextLimited) && prevLimited !== nextLimited;

  const prevState = worldBossState(prev.worldBoss);
  const nextState = worldBossState(next.worldBoss);
  diff.worldChanged = Boolean(prevState) && Boolean(nextState) && prevState !== nextState;

  const prevItems = new Set(Array.isArray(prev.merchant) ? prev.merchant : []);
  const nextItems = new Set(Array.isArray(next.merchant) ? next.merchant : []);
  diff.merchantAdded = [...nextItems].filter((item) => !prevItems.has(item));
  diff.merchantRemoved = [...prevItems].filter((item) => !nextItems.has(item));

  const prevUnits = new Set([
    ...(Array.isArray(prev.raidBosses) ? prev.raidBosses : []),
    ...(Array.isArray(prev.elemBosses) ? prev.elemBosses : []),
  ]);
  const nextUnits = [
    ...(Array.isArray(next.raidBosses) ? next.raidBosses : []),
    ...(Array.isArray(next.elemBosses) ? next.elemBosses : []),
  ];
  diff.newUnits = [...new Set(nextUnits)].filter((name) => name && !prevUnits.has(name));

  diff.hasChanges =
    diff.featuredChanged ||
    diff.limitedChanged ||
    diff.worldChanged ||
    diff.merchantAdded.length > 0 ||
    diff.merchantRemoved.length > 0 ||
    diff.newUnits.length > 0;

  return diff;
}

function snapshotNames(snapshot) {
  const s = snapshot || {};
  const featured = s.featuredBanner || {};
  const limited = s.limitedBanner || {};
  return [
    featured.current,
    featured.nextUp,
    limited.title,
    ...(Array.isArray(s.raidBosses) ? s.raidBosses : []),
    ...(Array.isArray(s.elemBosses) ? s.elemBosses : []),
    ...(Array.isArray(s.merchant) ? s.merchant : []),
  ].filter(Boolean);
}

function updateLastSeen(lastSeen, snapshot, now, prev) {
  const prevNames = new Set(snapshotNames(prev));
  for (const name of snapshotNames(snapshot)) {
    if (lastSeen[name] && prevNames.has(name)) continue;
    lastSeen[name] = now;
  }
  return lastSeen;
}

async function loadState() {
  try {
    const raw = await fsp.readFile(STATE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return {
      snapshot: parsed.snapshot && typeof parsed.snapshot === "object" ? parsed.snapshot : null,
      receivedAt: typeof parsed.receivedAt === "number" ? parsed.receivedAt : null,
      worldBossLastSeenAt: typeof parsed.worldBossLastSeenAt === "number" ? parsed.worldBossLastSeenAt : null,
      lastSeen:
        parsed.lastSeen && typeof parsed.lastSeen === "object" && !Array.isArray(parsed.lastSeen)
          ? parsed.lastSeen
          : {},
      alertChannels: cleanChannelMap(parsed.alertChannels),
      guilds: cleanGuilds(parsed.guilds),
    };
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn(`[state] Could not read ${STATE_PATH}: ${err.message}. Starting fresh.`);
    }
    return emptyState();
  }
}

let writeChain = Promise.resolve();

function saveState(state) {
  const json = JSON.stringify(state, null, 2);
  writeChain = writeChain
    .then(async () => {
      const tmp = `${STATE_PATH}.tmp`;
      await fsp.writeFile(tmp, json, "utf8");
      await fsp.rename(tmp, STATE_PATH);
    })
    .catch((err) => {
      console.error(`[state] Save failed: ${err.message}`);
    });
  return writeChain;
}

module.exports = {
  STATE_PATH,
  emptyState,
  ensureGuild,
  normalizePayload,
  mergeSnapshot,
  diffSnapshots,
  updateLastSeen,
  worldBossState,
  loadState,
  saveState,
};
