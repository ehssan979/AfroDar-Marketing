import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const filename = process.env.DRAFT_FILE || "";
const confirmation = process.env.CONFIRM_PUBLISH || "";
const phase = process.env.PUBLISH_PHASE || "";
const pageToken = process.env.META_PAGE_ACCESS_TOKEN || "";
const pageId = process.env.META_PAGE_ID || "";
const graphVersion = process.env.META_GRAPH_API_VERSION || "v27.0";

if (!/^[0-9A-Za-zT._-]+\.json$/.test(filename) || filename.includes("..")) {
  throw new Error("Invalid draft filename.");
}
if (confirmation !== "publish") {
  throw new Error("Publishing not confirmed. No Facebook request was sent.");
}
if (!/^\d+$/.test(pageId)) {
  throw new Error("META_PAGE_ID is missing or invalid in GitHub Actions secrets.");
}
if (!pageToken) {
  throw new Error("META_PAGE_ACCESS_TOKEN is missing from GitHub Actions secrets.");
}
if (!/^v\d+\.\d+$/.test(graphVersion)) {
  throw new Error("META_GRAPH_API_VERSION is invalid.");
}
if (!["reserve", "publish"].includes(phase)) {
  throw new Error("PUBLISH_PHASE must be reserve or publish.");
}

const file = path.join("content", "drafts", filename);
const draft = JSON.parse(await fs.readFile(file, "utf8"));
if (!draft || typeof draft !== "object" || Array.isArray(draft)) {
  throw new Error("Draft JSON must be an object.");
}

function buildMessage(item) {
  const ar = Array.isArray(item.hashtags_ar) ? item.hashtags_ar : [];
  const en = Array.isArray(item.hashtags_en) ? item.hashtags_en : [];
  if (![...ar, ...en].every(tag => typeof tag === "string")) {
    throw new Error("Draft hashtags must be arrays of text values.");
  }
  const message = [
    item.title_ar,
    item.body_ar,
    "",
    item.title_en,
    item.body_en,
    "",
    [...ar, ...en].join(" ")
  ].filter(value => typeof value === "string" && value.trim()).join("\n").trim();
  if (!message) throw new Error("Draft has no publishable text.");
  return message;
}

if (phase === "reserve") {
  // Reuse an existing reservation after a confirmed pre-publication failure.
  if (draft.status === "publishing" && draft.publish_attempt_id && draft.publish_page_id === pageId && !draft.facebook_post_id) {
    buildMessage(draft);
    console.log("EXISTING_PUBLICATION_RESERVATION_REUSED");
    console.log("Existing attempt ID retained; proceeding to publication.");
    process.exit(0);
  }
  if (draft.status !== "approved") {
    throw new Error(`Only approved drafts can be reserved. Current status: ${draft.status}`);
  }
  if (draft.facebook_post_id || draft.publish_attempt_id) {
    throw new Error("This draft already has a publication record or attempt; refusing duplicate publication.");
  }

  buildMessage(draft);
  draft.status = "publishing";
  draft.publish_attempt_id = randomUUID();
  draft.publish_attempted_at = new Date().toISOString();
  draft.publish_page_id = pageId;
  await fs.writeFile(file, JSON.stringify(draft, null, 2) + "\n", "utf8");

  console.log("PUBLICATION_RESERVED");
  console.log("Draft: " + filename);
  console.log("Page ID: " + pageId);
  console.log("A committed reservation is required before Facebook is contacted.");
  process.exit(0);
}

if (!["publishing", "verification_pending"].includes(draft.status) || !draft.publish_attempt_id) {
  throw new Error("Draft has no valid committed publishing reservation. Refusing to contact Facebook.");
}
if (draft.publish_page_id !== pageId) {
  throw new Error("The reserved Page ID does not match META_PAGE_ID. Manual review is required.");
}
let postId = draft.facebook_post_id || "";

// If a prior attempt created the post but verification failed, resume verification
// without sending a second POST to Facebook.
if (!postId) {
  if (draft.status !== "publishing") {
    throw new Error("Draft is not in the reserved publishing state.");
  }
  const message = buildMessage(draft);
  const endpoint = `https://graph.facebook.com/${graphVersion}/${pageId}/feed`;
  const form = new URLSearchParams({ message, access_token: pageToken });
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
    signal: AbortSignal.timeout(45000)
  });
  const responseText = await response.text();
  let result;
  try {
    result = JSON.parse(responseText);
  } catch {
    throw new Error(`Facebook returned a non-JSON response (HTTP ${response.status}). Draft remains reserved; inspect the Page before retrying.`);
  }

  if (!response.ok || result.error || typeof result.id !== "string" || !result.id) {
    const detail = (result.error?.message || `HTTP ${response.status}`).replaceAll(pageToken, "[REDACTED]");
    throw new Error(`Facebook publication failed: ${detail}. Draft remains reserved; inspect the Page before retrying.`);
  }

  // Persist the created post ID before verification. A later retry must never POST again.
  postId = result.id;
  draft.facebook_post_id = postId;
  draft.status = "verification_pending";
  draft.facebook_post_created_at = new Date().toISOString();
  await fs.writeFile(file, JSON.stringify(draft, null, 2) + "\n", "utf8");
  console.log("FACEBOOK_POST_CREATED_VERIFICATION_PENDING");
  console.log("Facebook post ID saved before verification.");
} else if (draft.status !== "verification_pending") {
  throw new Error("This draft already has a Facebook post ID; refusing another publication.");
}

// Verify the existing/newly-created post and retrieve Facebook's canonical permalink.
const verifyUrl = new URL(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(postId)}`);
verifyUrl.searchParams.set("fields", "id,permalink_url");
verifyUrl.searchParams.set("access_token", pageToken);
const verifyResponse = await fetch(verifyUrl, { signal: AbortSignal.timeout(45000) });
const verifyText = await verifyResponse.text();
let verified;
try {
  verified = JSON.parse(verifyText);
} catch {
  throw new Error(`Facebook post verification returned non-JSON (HTTP ${verifyResponse.status}). Draft remains reserved; inspect the Page before retrying.`);
}
if (!verifyResponse.ok || verified.error || verified.id !== postId || typeof verified.permalink_url !== "string" || !verified.permalink_url.startsWith("https://")) {
  const detail = (verified.error?.message || `HTTP ${verifyResponse.status}`).replaceAll(pageToken, "[REDACTED]");
  throw new Error(`Facebook post verification failed: ${detail}. Draft remains reserved; inspect the Page before retrying.`);
}

draft.status = "published";
draft.published_at = new Date().toISOString();
draft.facebook_post_id = verified.id;
draft.facebook_permalink = verified.permalink_url;
draft.facebook_verified_at = new Date().toISOString();
await fs.writeFile(file, JSON.stringify(draft, null, 2) + "\n", "utf8");

console.log("PUBLISHED_AND_VERIFIED");
console.log("Facebook post ID: " + verified.id);
console.log("Facebook permalink: " + verified.permalink_url);
