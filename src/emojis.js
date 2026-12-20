"use strict";

const fs = require("fs");
const path = require("path");

const MAP_PATH = path.join(__dirname, "..", "assets", "emojis", "emojis.json");
const SPECIAL_KEYS = { "world boss": "world-boss", merchant: "merchant" };

let cached = null;
let cachedMtime = 0;

function slug(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function loadMap() {
  try {
    const mtime = fs.statSync(MAP_PATH).mtimeMs;
    if (cached && cachedMtime === mtime) return cached;
    const parsed = JSON.parse(fs.readFileSync(MAP_PATH, "utf8"));
    cached = parsed && typeof parsed === "object" ? parsed : {};
    cachedMtime = mtime;
    return cached;
  } catch (_err) {
    cached = {};
    cachedMtime = 0;
    return cached;
  }
}

function emojiFor(name) {
  const key = String(name ?? "").trim().toLowerCase();
  if (!key) return "";
  const map = loadMap();
  const base = slug(SPECIAL_KEYS[key] || key);
  const entry = map[base];
  if (!entry || !entry.id || !entry.name) return "";
  return `<:${entry.name}:${entry.id}> `;
}

module.exports = { emojiFor, slug, MAP_PATH };
