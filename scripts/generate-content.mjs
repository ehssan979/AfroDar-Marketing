import fs from "node:fs/promises";
import path from "node:path";

const profile = await fs.readFile("content/company-profile.md", "utf8");
const sectorSection = profile.split(/^## Official 12 business sectors\s*$/m)[1]?.split(/^## /m)[0] || "";
const sectors = sectorSection.split(/\r?\n/)
  .filter(line => /^\s*\d+\.\s+/.test(line))
  .map(line => line.replace(/^\s*\d+\.\s+/, "").trim())
  .map(line => line.match(/^\*\*(.*?)\*\*/)?.[1]?.trim() || line);

const incomplete =
  !sectorSection ||
  /\[ADD OFFICIAL SECTOR/i.test(profile) ||
  /Paste the approved company profile here/i.test(profile) ||
  sectors.length !== 12 ||
  sectors.some(sector => !sector || /\[.*\]/.test(sector));

if (incomplete) {
  console.log("SETUP_REQUIRED: add the approved company profile and exactly 12 official sectors. No AI request was sent.");
  process.exit(1);
}

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.log("SETUP_REQUIRED: add GEMINI_API_KEY to GitHub Actions repository secrets. No AI request was sent.");
  process.exit(1);
}

const outputDir = "content/drafts";
await fs.mkdir(outputDir, { recursive: true });
const files = (await fs.readdir(outputDir)).filter(file => file.endsWith(".json")).sort();

if (files.length) {
  const latest = JSON.parse(await fs.readFile(path.join(outputDir, files.at(-1)), "utf8"));
  const lastTime = Date.parse(latest.created_at || "");
  if (Number.isFinite(lastTime) && Date.now() - lastTime < 48 * 60 * 60 * 1000) {
    console.log("SKIPPED: a draft was generated less than 48 hours ago.");
    process.exit(0);
  }
}

let previousSector = "";
if (files.length) {
  const latest = JSON.parse(await fs.readFile(path.join(outputDir, files.at(-1)), "utf8"));
  previousSector = latest.sector || "";
}
const previousIndex = sectors.indexOf(previousSector);
const sector = sectors[(previousIndex + 1 + sectors.length) % sectors.length];

const prompt = "You are the bilingual corporate marketing writer for AFRODAR FOR MULTI ACTIVITIES CO. LTD.\n" +
"Create one publication-ready DRAFT for the official sector: " + sector + ".\n" +
"Return ONLY valid JSON with these keys: title_ar, body_ar, title_en, body_en, visual_brief, hashtags_ar, hashtags_en, factual_basis. Do NOT return a sector field; the application assigns the official sector.\n" +
"Write natural professional Arabic and English suitable for Facebook.\n" +
"Use only facts in the approved company profile below. Do not invent projects, customers, statistics, certifications, locations, awards, contact details, or capabilities.\n" +
"Do not add any sector outside the official twelve. Do not describe procurement as a department or sector.\n" +
"The visual_brief describes a realistic image/video concept; do not claim media was generated.\n" +
"This is a draft requiring human review. Do not claim it was published.\n\nApproved company profile:\n" + profile;

const models = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const requestBody = JSON.stringify({
  contents: [{ role: "user", parts: [{ text: prompt }] }],
  generationConfig: { responseMimeType: "application/json", temperature: 0.7, maxOutputTokens: 2600 }
});
let response;
let raw = "";
let selectedModel = "";
let lastError = "";

for (const model of models) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  console.log(`Trying Gemini model: ${model}`);
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: requestBody,
        signal: AbortSignal.timeout(45000)
      });
      raw = await response.text();
      if (response.ok) {
        selectedModel = model;
        break;
      }
      lastError = `HTTP ${response.status}: ${raw.slice(0, 1000)}`;
      if ([401, 403].includes(response.status)) break;
      if (![404, 429, 500, 502, 503, 504].includes(response.status)) break;
      if (attempt < 2 && [429, 500, 502, 503, 504].includes(response.status)) {
        const delay = 8000 * attempt;
        console.log(`Gemini ${model} returned HTTP ${response.status}; retrying in ${delay / 1000}s.`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    } catch (error) {
      lastError = error.message;
      if (attempt === 1) {
        console.log(`Network issue with ${model}; retrying once.`);
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
  }
  if (selectedModel) break;
  if (response && [401, 403].includes(response.status)) break;
  console.log(`Model ${model} unavailable; checking fallback model.`);
}

if (!selectedModel) {
  console.error("All configured Gemini models failed. Last error: " + lastError);
  process.exit(1);
}

const result = JSON.parse(raw);
const generated = result.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
if (!generated) throw new Error("Gemini returned no text content.");

let draft;
try { draft = JSON.parse(generated); }
catch { throw new Error("Gemini response was not valid JSON; refusing to save an unstructured draft."); }

for (const field of ["title_ar", "body_ar", "title_en", "body_en", "visual_brief"]) {
  if (typeof draft[field] !== "string" || !draft[field].trim()) {
    throw new Error("Gemini draft is missing required field: " + field);
  }
}
if (Object.hasOwn(draft, "sector")) delete draft.sector; // Ignore model-provided sector labels; use the locally assigned official sector.
for (const field of ["hashtags_ar", "hashtags_en"]) {
  if (!Array.isArray(draft[field]) || !draft[field].every(tag => typeof tag === "string")) {
    throw new Error("Gemini draft has invalid hashtag field: " + field);
  }
}

const createdAt = new Date().toISOString();
const filename = createdAt.replace(/[:.]/g, "-") + ".json";
const record = {
  id: createdAt.replace(/[:.]/g, "-"),
  created_at: createdAt,
  provider: "Google Gemini API",
  model: selectedModel,
  status: "pending_review",
  ...draft,
  sector, // Assign after spreading model output so the official sector cannot be overwritten.
  image_prompt: draft.visual_brief,
  image_generated_by: null,
  image_file: null,
  image_type: null
};
await fs.writeFile(path.join(outputDir, filename), JSON.stringify(record, null, 2) + "\n", "utf8");
console.log("DRAFT_CREATED: " + path.join(outputDir, filename));
console.log("IMAGE_PROMPT_READY: " + (record.image_prompt ? "yes" : "no"));
