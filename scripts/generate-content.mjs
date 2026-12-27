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
const imageDir = "assets/generated";
await fs.mkdir(imageDir, { recursive: true });
const imageFile = path.join(imageDir, filename.replace(/\.json$/, ".svg"));
const xml = value => String(value || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const arTitle = xml(draft.title_ar).slice(0, 110);
const enTitle = xml(draft.title_en).slice(0, 125);
const sectorLabel = xml(sector).slice(0, 80);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 1200 1200">
<defs><linearGradient id="navy"><stop stop-color="#101e3b"/><stop offset="1" stop-color="#1d3765"/></linearGradient><linearGradient id="gold"><stop stop-color="#b78b25"/><stop offset="1" stop-color="#f0ce68"/></linearGradient><linearGradient id="light" x2="0" y2="1"><stop stop-color="#f7f4ec"/><stop offset="1" stop-color="#dce5ef"/></linearGradient></defs>
<rect width="1200" height="1200" fill="url(#light)"/><rect width="1200" height="205" fill="url(#navy)"/>
<path d="M62 125L118 36l56 89h-24l-32-51-31 51z" fill="#fff"/><path d="M92 139L202 62l-18 34-72 50z" fill="url(#gold)"/>
<text x="225" y="91" fill="#fff" font-family="Arial,sans-serif" font-size="58" font-weight="700">AFRODAR</text><text x="228" y="137" fill="#d9e2ef" font-family="Arial,sans-serif" font-size="25">FOR MULTI ACTIVITIES CO. LTD</text>
<text x="1135" y="78" text-anchor="end" fill="#f0ce68" font-family="Arial,sans-serif" font-size="26">نبني البنية التحتية</text><text x="1135" y="122" text-anchor="end" fill="#fff" font-family="Arial,sans-serif" font-size="23">ونمكّن الاتصال ونصنع فرص النمو</text>
<circle cx="930" cy="500" r="235" fill="#e9c76f" opacity=".35"/><circle cx="930" cy="500" r="175" fill="none" stroke="#b78b25" stroke-width="8" opacity=".7"/>
<g stroke="#233d63" stroke-width="22" fill="none" stroke-linecap="round"><path d="M660 740L830 520L1010 660L1080 390"/><path d="M830 520L1060 280"/><path d="M660 740L1000 850"/></g><g fill="#d4af37" stroke="#fff" stroke-width="8"><circle cx="660" cy="740" r="36"/><circle cx="830" cy="520" r="42"/><circle cx="1010" cy="660" r="38"/><circle cx="1080" cy="390" r="36"/><circle cx="1060" cy="280" r="32"/><circle cx="1000" cy="850" r="34"/></g>
<path d="M0 850H1200V1200H0Z" fill="url(#navy)"/><path d="M0 850H1200" stroke="url(#gold)" stroke-width="12"/>
<text x="600" y="930" fill="#f0ce68" font-family="Arial,sans-serif" font-size="28" text-anchor="middle">${sectorLabel}</text>
<text x="600" y="1010" fill="#fff" font-family="Arial,sans-serif" font-size="43" font-weight="700" text-anchor="middle">${arTitle}</text>
<text x="600" y="1080" fill="#e9edf4" font-family="Arial,sans-serif" font-size="30" text-anchor="middle">${enTitle}</text>
<text x="600" y="1160" fill="#f0ce68" font-family="Arial,sans-serif" font-size="24" text-anchor="middle">www.afrodarco.com • Quality | Integrity | Safety | Innovation</text></svg>`;
await fs.writeFile(imageFile, svg, "utf8");
const record = {
  id: createdAt.replace(/[:.]/g, "-"),
  created_at: createdAt,
  provider: "Google Gemini API",
  model: selectedModel,
  status: "pending_review",
  ...draft,
  sector, // Assign after spreading model output so the official sector cannot be overwritten.
  image_file: imageFile,
  image_type: "image/svg+xml"
};
await fs.writeFile(path.join(outputDir, filename), JSON.stringify(record, null, 2) + "\n", "utf8");
console.log("DRAFT_CREATED: " + path.join(outputDir, filename));
console.log("IMAGE_CREATED: " + imageFile);
