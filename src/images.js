"use strict";

const fs = require("fs");
const path = require("path");

const IMAGE_DIR = path.join(__dirname, "..", "assets", "mythics");
const ALLOWED_EXT = [".png", ".jpg", ".jpeg", ".webp", ".gif"];

const UNIT_IMAGES = {};

const SPECIAL_IMAGES = {
  "world boss": "world-boss",
  merchant: "merchant",
};

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch (_err) {
    return false;
  }
}

function slug(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function findNamedFile(base) {
  if (!base) return null;
  const full = path.join(IMAGE_DIR, path.basename(base));
  if (path.extname(full) && isFile(full)) return full;
  for (const ext of ALLOWED_EXT) {
    if (isFile(full + ext)) return full + ext;
  }
  return null;
}

function resolveImage(name) {
  const key = String(name ?? "").trim().toLowerCase();
  const mapped = UNIT_IMAGES[key];
  if (mapped) {
    const fromMap = findNamedFile(mapped);
    if (fromMap) return fromMap;
  }
  const base = slug(SPECIAL_IMAGES[key] || key);
  if (base) {
    const fromSlug = findNamedFile(base);
    if (fromSlug) return fromSlug;
  }
  return findNamedFile("sample");
}

function createImageHelper() {
  const files = [];
  const byPath = new Map();
  function urlFor(name) {
    const filePath = resolveImage(name);
    if (!filePath) return null;
    if (!byPath.has(filePath)) {
      const ext = path.extname(filePath).toLowerCase() || ".png";
      const attachmentName = `image-${files.length + 1}${ext}`;
      byPath.set(filePath, `attachment://${attachmentName}`);
      files.push({ attachment: filePath, name: attachmentName });
    }
    return byPath.get(filePath);
  }
  return { urlFor, files: () => files };
}

module.exports = { IMAGE_DIR, createImageHelper, resolveImage };
