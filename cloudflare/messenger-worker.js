const GRAPH_VERSION = "v27.0";
const GEMINI_MODEL = "gemini-3.5-flash-lite";
const COMPANY_CONTEXT = "AFRODAR FOR MULTI ACTIVITIES CO. LTD. (شركة أفرودار للأنشطة المتعددة المحدودة). Tagline: Building Infrastructure. Powering Connectivity. Enabling Growth. Official areas: Engineering, Construction and Contracting; Telecommunications and Digital Infrastructure; Energy and Renewable Energy; Oil and Gas and Well Services; Mining and Mineral Resources; Information Technology and Digital Transformation; Health, Safety and Environment; Agriculture, Livestock and Production Projects; Trade, Supply and Logistics Services; Financial Services and Project Finance Arrangement; Training and Professional Development; Investment and Business Development. Software, Web & Digital Marketing is a department, not a 13th sector. No approved prices, phone numbers, named customers, project completion claims, delivery dates, or current availability are provided.";
function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } }); }
function constantTimeEqual(a, b) { if (a.length !== b.length) return false; let out = 0; for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i); return out === 0; }
async function validSignature(request, rawBody, secret) {
  const supplied = request.headers.get("x-hub-signature-256") || "";
  if (!supplied.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, rawBody);
  const expected = "sha256=" + [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
  return constantTimeEqual(supplied, expected);
}
async function generateReply(message, env) {
  const text = typeof message.text === "string" ? message.text.trim() : "";
  if (!text) return "شكراً لتواصلك مع أفرودار. وصلتنا رسالتك، ويمكنك كتابة استفسارك نصياً حتى نتمكن من مساعدتك.\nThank you for contacting AFRODAR. Please send your question in text so we can assist you.";
  if (!env.GEMINI_API_KEY) return "شكراً لتواصلك مع شركة أفرودار. استلمنا رسالتك، وسيتم التعامل معها من فريقنا.\nThank you for contacting AFRODAR. We have received your message.";
  const prompt = "You are the official first-line customer-service assistant for AFRODAR. Reply in the same language as the customer (Arabic or English). Keep it concise, polite, and helpful. Use ONLY these approved company facts: " + COMPANY_CONTEXT + " Never invent projects, clients, certifications, prices, phone numbers, addresses, availability, delivery times, or commitments. For quotations, prices, job applications, contracts, payments, complaints, legal matters, or project-specific commitments, say the request needs review by the relevant AFRODAR team and ask for minimum necessary details. Do not claim a human has already been notified. Never ask for passwords, bank details, identity documents, or sensitive personal data. Do not send marketing promotions. Customer message: " + text + " Return only the reply text.";
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + GEMINI_MODEL + ":generateContent", { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY }, body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 350 } }), signal: AbortSignal.timeout(18000) });
  if (!response.ok) throw new Error("Gemini HTTP " + response.status);
  const data = await response.json();
  const answer = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts.map(p => p.text || "").join("").trim();
  if (!answer) throw new Error("Gemini returned an empty reply.");
  return answer.slice(0, 1800);
}
async function sendMessengerReply(psid, text, env) {
  const url = "https://graph.facebook.com/" + GRAPH_VERSION + "/" + env.PAGE_ID + "/messages?access_token=" + encodeURIComponent(env.PAGE_ACCESS_TOKEN);
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ recipient: { id: psid }, messaging_type: "RESPONSE", message: { text } }), signal: AbortSignal.timeout(18000) });
  const result = await response.json();
  if (!response.ok || result.error) throw new Error("Messenger Send API failed: " + (result.error && result.error.code || response.status));
}
async function handleIncoming(event, env) {
  const psid = event.sender && event.sender.id; const message = event.message; const mid = message && message.mid;
  if (!psid || !message || message.is_echo || !mid) return;
  if (!env.MESSENGER_EVENTS) throw new Error("MESSENGER_EVENTS KV binding is missing.");
  const key = "mid:" + mid; const previous = await env.MESSENGER_EVENTS.get(key);
  if (previous === "sent" || previous === "processing") return;
  await env.MESSENGER_EVENTS.put(key, "processing", { expirationTtl: 300 });
  try { const reply = await generateReply(message, env); await sendMessengerReply(psid, reply, env); await env.MESSENGER_EVENTS.put(key, "sent", { expirationTtl: 172800 }); console.log("MESSENGER_REPLY_SENT"); }
  catch (error) { await env.MESSENGER_EVENTS.delete(key); console.error("MESSENGER_REPLY_FAILED", error.message); throw error; }
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/webhook") {
      const mode = url.searchParams.get("hub.mode") || ""; const token = url.searchParams.get("hub.verify_token") || ""; const challenge = url.searchParams.get("hub.challenge") || "";
      if (mode === "subscribe" && constantTimeEqual(token, env.VERIFY_TOKEN || "") && challenge) return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
      return new Response("Forbidden", { status: 403 });
    }
    if (request.method === "POST" && url.pathname === "/webhook") {
      const raw = await request.arrayBuffer(); if (!await validSignature(request, raw, env.META_APP_SECRET || "")) return new Response("Invalid signature", { status: 401 });
      let body; try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response("Invalid JSON", { status: 400 }); }
      if (body.object !== "page") return json({ received: true });
      for (const entry of body.entry || []) for (const event of entry.messaging || []) if (event.message && !event.message.is_echo) ctx.waitUntil(handleIncoming(event, env).catch(() => {}));
      return json({ received: true });
    }
    if (request.method === "GET" && url.pathname === "/health") return json({ service: "AFRODAR Messenger Auto Reply", status: "online" });
    return new Response("Not found", { status: 404 });
  }
};
