import fs from "node:fs/promises";
import path from "node:path";

const apiKey = process.env.ANTHROPIC_API_KEY;
const model = process.env.CLAUDE_MODEL || "claude-sonnet-4-5";
if (!apiKey) {
  console.log("Setup required: add ANTHROPIC_API_KEY in GitHub Actions Secrets.");
  process.exit(0);
}

const profilePath = "content/company-profile.md";
const profile = await fs.readFile(profilePath, "utf8");
if (/\[ADD OFFICIAL SECTOR/i.test(profile) || /Paste the approved company profile here/i.test(profile)) {
  console.log("Setup required: complete content/company-profile.md with the approved profile and exact 12 sectors.");
  process.exit(0);
}

const outDir = "content/drafts";
await fs.mkdir(outDir, { recursive: true });
const files = (await fs.readdir(outDir)).filter((f) => f.endsWith(".json")).sort();
if (files.length) {
  const latest = JSON.parse(await fs.readFile(path.join(outDir, files.at(-1)), "utf8"));
  const lastTime = Date.parse(latest.created_at || "");
  if (Number.isFinite(lastTime) && Date.now() - lastTime < 48 * 60 * 60 * 1000) {
    console.log("Skipped: the previous draft was created less than 48 hours ago.");
    process.exit(0);
  }
}

const prompt = `You are AFRODAR's professional bilingual marketing writer.
Use ONLY the approved facts in the company profile below. Never invent clients, projects, numbers, certifications, locations, awards, or claims.
Choose one of the listed official sectors, rotate away from the most recently used sector when possible, and create ONE useful social-media draft.
Return valid JSON only, with exactly these keys:
sector, title_ar, body_ar, title_en, body_en, hashtags_ar, hashtags_en, visual_brief, factual_basis.
hashtags_ar and hashtags_en must be arrays. factual_basis must briefly identify which source facts support the post.
Do not claim the post is published. Do not include phone numbers, email addresses, or URLs unless present in the source.
APPROVED COMPANY PROFILE:
${profile}`;

const response = await fetch("https://api.anthropic.com/v1/messages", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": "2023-06-01"
  },
  body: JSON.stringify({
    model,
    max_tokens: 1400,
    messages: [{ role: "user", content: prompt }]
  })
});
if (!response.ok) {
  const detail = await response.text();
  throw new Error(`Claude API request failed (${response.status}): ${detail.slice(0, 700)}`);
}
const data = await response.json();
const raw = (data.content || []).filter((part) => part.type === "text").map((part) => part.text).join("\n").trim();
const cleaned = raw.replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/i, "");
const draft = JSON.parse(cleaned);
for (const key of ["sector", "title_ar", "body_ar", "title_en", "body_en", "visual_brief", "factual_basis"]) {
  if (!draft[key] || typeof draft[key] !== "string") throw new Error(`Claude response missing valid field: ${key}`);
}
draft.status = "pending_review";
draft.created_at = new Date().toISOString();
draft.generated_by = "Claude";
const stamp = draft.created_at.replace(/[:.]/g, "-");
const outputPath = path.join(outDir, `${stamp}.json`);
await fs.writeFile(outputPath, JSON.stringify(draft, null, 2) + "\n", "utf8");
console.log(`Created draft: ${outputPath}`);
