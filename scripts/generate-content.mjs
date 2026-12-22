import fs from "node:fs/promises";
import path from "node:path";

const profilePath = "content/company-profile.md";
const profile = await fs.readFile(profilePath, "utf8");

const sectorLines = profile.split(/\r?\n/)
  .filter((line) => /^\s*\d+\.\s+/.test(line))
  .map((line) => line.replace(/^\s*\d+\.\s+/, "").trim());

const hasPlaceholders =
  /\[ADD OFFICIAL SECTOR/i.test(profile) ||
  /Paste the approved company profile here/i.test(profile) ||
  sectorLines.some((sector) => !sector || /\[.*\]/.test(sector));

if (hasPlaceholders || sectorLines.length !== 12) {
  console.log("Setup required: complete the approved company profile and provide exactly 12 official sectors. No content prompt was created.");
  process.exit(0);
}

const outDir = "content/prompts";
await fs.mkdir(outDir, { recursive: true });

const files = (await fs.readdir(outDir))
  .filter((file) => file.endsWith(".md"))
  .sort();

if (files.length) {
  const latestPath = path.join(outDir, files.at(-1));
  const latestText = await fs.readFile(latestPath, "utf8");
  const match = latestText.match(/^created_at:\s*(.+)$/m);
  const lastTime = match ? Date.parse(match[1].trim()) : NaN;
  if (Number.isFinite(lastTime) && Date.now() - lastTime < 48 * 60 * 60 * 1000) {
    console.log("Skipped: a content prompt was prepared less than 48 hours ago.");
    process.exit(0);
  }
}

let previousSector = "";
if (files.length) {
  const latestText = await fs.readFile(path.join(outDir, files.at(-1)), "utf8");
  const match = latestText.match(/^sector:\s*(.+)$/m);
  previousSector = match ? match[1].trim() : "";
}
const previousIndex = sectorLines.indexOf(previousSector);
const sector = sectorLines[(previousIndex + 1 + sectorLines.length) % sectorLines.length];

const createdAt = new Date().toISOString();
const prompt = `أنت كاتب التسويق المؤسسي لشركة AFRODAR FOR MULTI ACTIVITIES CO. LTD.

أنشئ مسودة منشور احترافي عن القطاع الرسمي التالي فقط: ${sector}

التزم بالتعليمات:
- اكتب المنشور بالعربية والإنجليزية.
- اجعل النص مناسباً لصفحة Facebook، واضحاً ومهنياً وغير مبالغ فيه.
- اقترح فكرة صورة أو فيديو قصير يمكن إنتاجه، مع وصف بصري واضح.
- اقترح هاشتاقات مناسبة باللغتين.
- استخدم الحقائق الواردة في ملف الشركة أدناه فقط.
- لا تخترع مشاريع أو عملاء أو أرقاماً أو شهادات أو مواقع أو إنجازات أو قدرات غير مذكورة.
- لا تضف أي قطاع غير القطاعات الاثني عشر المعتمدة.
- لا تذكر المشتريات كإدارة أو قطاع.
- لا تدّع أن المنشور نُشر. أخرج مسودة للمراجعة والاعتماد فقط.
- أعد النتيجة بعناوين: القطاع، العنوان العربي، النص العربي، العنوان الإنجليزي، النص الإنجليزي، فكرة الصورة/الفيديو، الهاشتاقات، الحقائق المرجعية.

ملف الشركة المعتمد:
${profile}`;

const stamp = createdAt.replace(/[:.]/g, "-");
const outputPath = path.join(outDir, `${stamp}.md`);
const content = `---
created_at: ${createdAt}
sector: ${sector}
status: prompt_ready_for_claude_free
---

# AFRODAR content request

**Selected official sector:** ${sector}

انسخ الطلب التالي إلى Claude Free لإنتاج مسودة المحتوى:

---

${prompt}
`;

await fs.writeFile(outputPath, content, "utf8");
console.log(`Created free Claude prompt: ${outputPath}`);
