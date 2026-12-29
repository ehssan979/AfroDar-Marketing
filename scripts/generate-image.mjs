import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const filename = process.env.DRAFT_FILE || "";
if (!/^[0-9A-Za-zT._-]+\.json$/.test(filename) || filename.includes("..")) {
  throw new Error("Invalid draft filename.");
}

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
if (!accountId || !apiToken) {
  throw new Error("Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN GitHub secret.");
}

const draftPath = path.join("content", "drafts", filename);
const draft = JSON.parse(await fs.readFile(draftPath, "utf8"));

// Safe retries: a reserved draft with its image already generated must skip
// media generation and continue to the publication/verification stages.
if (draft.image_file && ["approved", "publishing", "verification_pending"].includes(draft.status)) {
  try {
    await fs.access(draft.image_file);
    console.log("IMAGE_ALREADY_PRESENT: " + draft.image_file);
    process.exit(0);
  } catch {}
}
if (draft.status !== "approved") throw new Error("Only approved drafts can receive new media.");

const visualBrief = String(draft.image_prompt || draft.visual_brief || draft.image_search_query || "").trim();
if (!visualBrief) throw new Error("Draft has no visual_brief/image_prompt; refusing to generate a generic image.");

const prompt = [
  "Create a premium photorealistic corporate editorial photograph for a multinational engineering and infrastructure company.",
  "Subject and scene: " + visualBrief,
  "Sector: " + String(draft.sector || "Engineering, Construction and Contracting"),
  "Visual style: authentic professional on-location photography, realistic human proportions, natural daylight, physically accurate construction equipment and materials, crisp details, balanced cinematic composition, premium corporate annual-report photography.",
  "Composition: vertical 4:5 portrait, main subject clearly visible, enough uncluttered negative space near the upper edge, no typography.",
  "Authenticity: illustrative stock-style scene only; do not depict a recognizable real AFRODAR project, client, site, or completed company contract.",
  "Avoid: illustration, vector art, CGI look, 3D render, diagrams, maps, logos, watermarks, text, letters, numbers, fake signage, distorted hands, malformed machinery, unsafe work practices."
].join("\n");

const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
const response = await fetch(endpoint, {
  method: "POST",
  headers: {
    "Authorization": `Bearer ${apiToken}`,
    "Content-Type": "application/json"
  },
  body: JSON.stringify({ prompt, steps: 8 }),
  signal: AbortSignal.timeout(180000)
});

const raw = await response.text();
if (!response.ok) {
  throw new Error(`Cloudflare Workers AI failed: HTTP ${response.status}: ${raw.slice(0, 1200)}`);
}

let payload;
try { payload = JSON.parse(raw); }
catch { throw new Error("Cloudflare returned a non-JSON response."); }

const base64 = payload.result?.image;
if (payload.success === false || typeof base64 !== "string" || base64.length < 1000) {
  throw new Error("Cloudflare response did not contain a valid generated image: " + raw.slice(0, 1200));
}

const bytes = Buffer.from(base64, "base64");
if (bytes.length < 50000) throw new Error("Generated image is unexpectedly small.");
const metadata = await sharp(bytes).metadata();
if (!metadata.width || !metadata.height || !["jpeg", "png", "webp"].includes(metadata.format)) {
  throw new Error("Cloudflare returned an unsupported or invalid image.");
}

const outputDir = "assets/generated";
await fs.mkdir(outputDir, { recursive: true });
const imagePath = path.join(outputDir, filename.replace(/\.json$/, ".jpg"));
await sharp(bytes)
  .rotate()
  .resize(1200, 1500, { fit: "cover", position: "attention" })
  .jpeg({ quality: 90, mozjpeg: true })
  .toFile(imagePath);

draft.image_file = imagePath;
draft.image_type = "image/jpeg";
draft.image_generated_by = "Cloudflare Workers AI — FLUX.1 schnell";
draft.image_model = "@cf/black-forest-labs/flux-1-schnell";
draft.image_generated_at = new Date().toISOString();
draft.image_prompt_used = prompt;
delete draft.image_source_url;
delete draft.image_source_title;
delete draft.image_license;
delete draft.image_license_url;
delete draft.image_attribution;

await fs.writeFile(draftPath, JSON.stringify(draft, null, 2) + "\n", "utf8");
console.log("AI_IMAGE_GENERATED: " + imagePath);
console.log("MODEL: @cf/black-forest-labs/flux-1-schnell");
console.log(`IMAGE_DIMENSIONS: ${metadata.width}x${metadata.height}`);
