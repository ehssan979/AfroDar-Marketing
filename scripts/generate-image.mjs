import fs from "node:fs/promises";
import path from "node:path";

const filename = process.env.DRAFT_FILE || "";
if (!/^[0-9A-Za-zT._-]+\.json$/.test(filename) || filename.includes("..")) throw new Error("Invalid draft filename.");
const draftPath = path.join("content", "drafts", filename);
const draft = JSON.parse(await fs.readFile(draftPath, "utf8"));
if (draft.status !== "approved") throw new Error("Only approved drafts can receive media.");
if (draft.image_file) {
  try { await fs.access(draft.image_file); console.log("IMAGE_ALREADY_PRESENT: " + draft.image_file); process.exit(0); } catch {}
}

const query = draft.image_search_query || "construction site tower crane building under construction";
const api = new URL("https://commons.wikimedia.org/w/api.php");
api.searchParams.set("action", "query");
api.searchParams.set("generator", "search");
api.searchParams.set("gsrsearch", query + " filetype:bitmap");
api.searchParams.set("gsrnamespace", "6");
api.searchParams.set("gsrlimit", "20");
api.searchParams.set("prop", "imageinfo");
api.searchParams.set("iiprop", "url|size|mime|extmetadata");
api.searchParams.set("iiurlwidth", "1800");
api.searchParams.set("format", "json");
api.searchParams.set("origin", "*");
const response = await fetch(api, { headers: { "User-Agent": "AFRODAR-MarketingBot/1.0 (corporate social publishing; contact: ehssan.979@gmail.com)" }, signal: AbortSignal.timeout(45000) });
if (!response.ok) throw new Error("Wikimedia Commons search failed: HTTP " + response.status);
const data = await response.json();
const pages = Object.values(data.query?.pages || {});
const usable = pages.filter(p => {
  const i = p.imageinfo?.[0], m = i?.mime || "";
  const ext = i?.extmetadata || {};
  const license = (ext.LicenseShortName?.value || "").toLowerCase();
  const title = (p.title || "").toLowerCase();
  return i && (m === "image/jpeg" || m === "image/png") && i.width >= 1200 && i.height >= 800 &&
    (license.includes("cc") || license.includes("public domain") || license.includes("pd")) &&
    !/(diagram|drawing|map|logo|icon|illustration|scheme|plan view)/i.test(title);
});
if (!usable.length) throw new Error("No suitably licensed high-resolution construction photograph found on Wikimedia Commons. Refusing to publish without an image.");
const chosen = usable.sort((a,b) => (b.imageinfo[0].width*b.imageinfo[0].height)-(a.imageinfo[0].width*a.imageinfo[0].height))[0];
const info = chosen.imageinfo[0], meta = info.extmetadata || {};
const fileUrl = info.thumburl || info.url;
const imageResponse = await fetch(fileUrl, { headers: { "User-Agent": "AFRODAR-MarketingBot/1.0" }, signal: AbortSignal.timeout(90000) });
if (!imageResponse.ok) throw new Error("Could not download selected Commons photo.");
const bytes = Buffer.from(await imageResponse.arrayBuffer());
if (bytes.length < 50000) throw new Error("Downloaded image is unexpectedly small.");
const outputDir = "assets/generated";
await fs.mkdir(outputDir, { recursive: true });
const imagePath = path.join(outputDir, filename.replace(/\.json$/, ".jpg"));
const sharpModule = await import("sharp");
const sharp = sharpModule.default;
await sharp(bytes).rotate().resize(1200, 1500, { fit: "cover", position: "attention" }).jpeg({ quality: 88, mozjpeg: true }).toFile(imagePath);
draft.image_file = imagePath;
draft.image_type = "image/jpeg";
draft.image_generated_by = "Wikimedia Commons";
draft.image_source_url = info.descriptionurl || info.url;
draft.image_source_title = chosen.title;
draft.image_license = meta.LicenseShortName?.value || "See source page";
draft.image_license_url = meta.LicenseUrl?.value || "";
draft.image_attribution = meta.Artist?.value || meta.Credit?.value || "Wikimedia Commons contributor";
draft.image_generated_at = new Date().toISOString();
await fs.writeFile(draftPath, JSON.stringify(draft, null, 2) + "\n", "utf8");
console.log("LICENSED_PHOTO_DOWNLOADED: " + imagePath);
console.log("SOURCE: " + draft.image_source_url);
console.log("LICENSE: " + draft.image_license);
