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

// Guard against accidentally storing a User Access Token where a Page token is required.
const identityUrl = new URL(`https://graph.facebook.com/${graphVersion}/me`);
identityUrl.searchParams.set("fields", "id,name");
identityUrl.searchParams.set("access_token", pageToken);
const identityResponse = await fetch(identityUrl, { signal: AbortSignal.timeout(30000) });
const identityText = await identityResponse.text();
let identity;
try { identity = JSON.parse(identityText); }
catch { throw new Error(`Token identity check returned non-JSON (HTTP ${identityResponse.status}).`); }
if (!identityResponse.ok || identity.error || identity.id !== pageId) {
  const safeIdentity = typeof identity.id === "string" ? identity.id : "unknown";
  const safeName = typeof identity.name === "string" ? identity.name : "unknown";
  throw new Error(`META_PAGE_ACCESS_TOKEN is not verified as the target Page token. /me returned id=${safeIdentity}, name=${safeName}; expected Page ID=${pageId}. Obtain the Page Access Token for the AFRODAR Page from /me/accounts and replace the GitHub secret. No publish request was sent.`);
}
console.log("PAGE_TOKEN_IDENTITY_VERIFIED: " + identity.name + " (" + identity.id + ")");

if (!draft.image_file) {
  throw new Error("Image is required for AFRODAR Facebook posts. Draft was not sent; add image_file and retry after review.");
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
  let endpoint;
  let response;
  if (draft.image_file) {
    const imagePath = path.resolve(draft.image_file);
    const root = path.resolve("content/drafts");
    const repoRoot = path.resolve(".");
    if (!imagePath.startsWith(repoRoot + path.sep)) throw new Error("Image path must remain inside the repository.");
    const imageBytes = await fs.readFile(imagePath);
    const sharpModule = await import("sharp");
    const sharp = sharpModule.default;
    const pngBytes = await sharp(imageBytes, { density: 160 }).png().toBuffer();
    const form = new FormData();
    form.set("caption", message);
    form.set("published", "true");
    form.set("access_token", pageToken);
    form.set("source", new Blob([pngBytes], { type: "image/png" }), "afrodar-post.png");
    endpoint = `https://graph.facebook.com/${graphVersion}/${pageId}/photos`;
    response = await fetch(endpoint, { method: "POST", body: form, signal: AbortSignal.timeout(90000) });
  } else {
    endpoint = `https://graph.facebook.com/${graphVersion}/${pageId}/feed`;
    const form = new URLSearchParams({ message, access_token: pageToken });
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(45000)
    });
  }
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
  postId = typeof result.post_id === "string" && result.post_id ? result.post_id : result.id;
  if (draft.image_file) draft.facebook_photo_id = result.id;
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

// For image-backed drafts, independently verify the uploaded Page photo object.
// This prevents a text-only feed post from being marked published by mistake.
if (draft.image_file) {
  if (!draft.facebook_photo_id) throw new Error("Facebook returned no photo ID; image publication cannot be verified.");
  const photoUrl = new URL(`https://graph.facebook.com/${graphVersion}/${encodeURIComponent(draft.facebook_photo_id)}`);
  photoUrl.searchParams.set("fields", "id,link");
  photoUrl.searchParams.set("access_token", pageToken);
  const photoResponse = await fetch(photoUrl, { signal: AbortSignal.timeout(45000) });
  const photoText = await photoResponse.text();
  let photo;
  try { photo = JSON.parse(photoText); } catch {
    throw new Error(`Facebook photo verification returned non-JSON (HTTP ${photoResponse.status}). Draft remains pending verification.`);
  }
  if (!photoResponse.ok || photo.error || photo.id !== draft.facebook_photo_id) {
    const detail = (photo.error?.message || `HTTP ${photoResponse.status}`).replaceAll(pageToken, "[REDACTED]");
    throw new Error(`Facebook photo verification failed: ${detail}. Draft remains pending verification.`);
  }
  draft.facebook_photo_verified_at = new Date().toISOString();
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
