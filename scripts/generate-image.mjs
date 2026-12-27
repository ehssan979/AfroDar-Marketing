import fs from "node:fs/promises";
import path from "node:path";

const filename = process.env.DRAFT_FILE || "";
const apiKey = process.env.GEMINI_API_KEY || "";
if (!/^[0-9A-Za-zT._-]+\.json$/.test(filename) || filename.includes("..")) throw new Error("Invalid draft filename.");
if (!apiKey) throw new Error("GEMINI_API_KEY is required for realistic image generation.");

const draftPath = path.join("content", "drafts", filename);
const draft = JSON.parse(await fs.readFile(draftPath, "utf8"));
if (draft.status !== "approved") throw new Error("Only an approved draft can receive generated media.");
if (draft.image_file) {
  await fs.access(draft.image_file);
  console.log("IMAGE_ALREADY_PRESENT: " + draft.image_file);
  process.exit(0);
}
if (typeof draft.image_prompt !== "string" || !draft.image_prompt.trim()) throw new Error("Draft is missing image_prompt.");

const model = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const request = {
  contents: [{ role: "user", parts: [{ text: draft.image_prompt }] }],
  generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "4:5", imageSize: "1K" } }
};
const response = await fetch(endpoint, {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
  body: JSON.stringify(request),
  signal: AbortSignal.timeout(180000)
});
const raw = await response.text();
let data;
try { data = JSON.parse(raw); } catch { throw new Error(`Gemini image API returned non-JSON (HTTP ${response.status}).`); }
if (!response.ok || data.error) {
  throw new Error(`Gemini image generation failed: ${data.error?.message || `HTTP ${response.status}`}`);
}
const part = data.candidates?.[0]?.content?.parts?.find(item => item.inlineData?.data);
if (!part) throw new Error("Gemini returned no image bytes; refusing to publish a text-only post.");
const mime = part.inlineData.mimeType || "image/png";
const extension = mime.includes("jpeg") ? "jpg" : "png";
const outputDir = "assets/generated";
await fs.mkdir(outputDir, { recursive: true });
const imagePath = path.join(outputDir, filename.replace(/\.json$/, `.${extension}`));
await fs.writeFile(imagePath, Buffer.from(part.inlineData.data, "base64"));
draft.image_file = imagePath;
draft.image_type = mime;
draft.image_generated_by = model;
draft.image_generated_at = new Date().toISOString();
await fs.writeFile(draftPath, JSON.stringify(draft, null, 2) + "\n", "utf8");
console.log("REALISTIC_IMAGE_CREATED: " + imagePath);
