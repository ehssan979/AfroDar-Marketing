import fs from "node:fs/promises";
import path from "node:path";

const filename = process.env.DRAFT_FILE || "";
const confirmation = process.env.CONFIRM_PUBLISH || "";
const pageToken = process.env.META_PAGE_ACCESS_TOKEN || "";
const pageId = "1481084605092136";

if (!/^[0-9A-Za-zT._-]+\.json$/.test(filename) || filename.includes("..")) {
  throw new Error("Invalid draft filename.");
}
if (confirmation !== "publish") {
  throw new Error("Publishing not confirmed. No Facebook request was sent.");
}
if (!pageToken) {
  throw new Error("META_PAGE_ACCESS_TOKEN is missing from GitHub Actions secrets.");
}

const file = path.join("content", "drafts", filename);
const draft = JSON.parse(await fs.readFile(file, "utf8"));
if (!draft || typeof draft !== "object" || Array.isArray(draft)) {
  throw new Error("Draft JSON must be an object.");
}
if (draft.status !== "approved") {
  throw new Error(`Only approved drafts can be published. Current status: ${draft.status}`);
}
if (draft.facebook_post_id || draft.status === "published") {
  throw new Error("This draft is already marked as published; refusing duplicate publication.");
}

const hashtags = [...(draft.hashtags_ar || []), ...(draft.hashtags_en || [])].join(" ");
const message = [
  draft.title_ar,
  draft.body_ar,
  "",
  draft.title_en,
  draft.body_en,
  "",
  hashtags
].filter(Boolean).join("\n").trim();

if (!message) throw new Error("Draft has no publishable text.");

const endpoint = `https://graph.facebook.com/v27.0/${pageId}/feed`;
const form = new URLSearchParams({ message, access_token: pageToken });
const response = await fetch(endpoint, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: form,
  signal: AbortSignal.timeout(45000)
});
const responseText = await response.text();
let result;
try { result = JSON.parse(responseText); }
catch { throw new Error(`Facebook returned a non-JSON response (HTTP ${response.status}).`); }

if (!response.ok || result.error || !result.id) {
  const detail = result.error?.message || `HTTP ${response.status}`;
  throw new Error(`Facebook publication failed: ${detail}`);
}

draft.status = "published";
draft.published_at = new Date().toISOString();
draft.facebook_post_id = result.id;
draft.facebook_permalink = `https://www.facebook.com/${result.id}`;
await fs.writeFile(file, JSON.stringify(draft, null, 2) + "\n", "utf8");

console.log("PUBLISHED_SUCCESSFULLY");
console.log("Facebook post ID: " + result.id);
