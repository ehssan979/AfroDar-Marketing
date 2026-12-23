const pageId = process.env.META_PAGE_ID || "";
const token = process.env.META_PAGE_ACCESS_TOKEN || "";
const businessId = process.env.META_BUSINESS_ID || "";
const version = process.env.META_GRAPH_API_VERSION || "v27.0";

if (!/^\d+$/.test(pageId)) throw new Error("META_PAGE_ID is missing or invalid.");
if (!token) throw new Error("META_PAGE_ACCESS_TOKEN is missing.");
if (!/^\d+$/.test(businessId)) throw new Error("Business Portfolio ID is missing or invalid.");
if (!/^v\d+\.\d+$/.test(version)) throw new Error("Graph API version is invalid.");

async function graphGet(path, params = {}) {
  const url = new URL(`https://graph.facebook.com/${version}/${path}`);
  for (const [key, value] of Object.entries({ ...params, access_token: token })) {
    url.searchParams.set(key, value);
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch {
    throw new Error(`Meta returned non-JSON data (HTTP ${response.status}).`);
  }
  if (!response.ok || data.error) {
    const code = data.error?.code ?? "unknown";
    const subcode = data.error?.error_subcode ?? "none";
    const message = data.error?.message ?? `HTTP ${response.status}`;
    throw new Error(`Meta API error code=${code}, subcode=${subcode}: ${message}`);
  }
  return data;
}

// Read-only checks: no Page settings are changed and no post is created.
console.log("DIAGNOSTIC_MODE=READ_ONLY");
console.log("EXPECTED_PAGE_ID=" + pageId);

const me = await graphGet("me", { fields: "id,name" });
console.log("TOKEN_ID=" + (me.id || "not_returned"));
console.log("TOKEN_NAME=" + (me.name || "not_returned"));
console.log("TOKEN_MATCHES_EXPECTED_PAGE=" + String(me.id === pageId));

const page = await graphGet(pageId, { fields: "id,name" });
console.log("PAGE_ID=" + (page.id || "not_returned"));
console.log("PAGE_NAME=" + (page.name || "not_returned"));
console.log("PAGE_READ_CHECK=success");

// Meta documents this edge as requiring MANAGE on the Page and pages_manage_metadata.
const assigned = await graphGet(`${pageId}/assigned_users`, {
  business: businessId,
  fields: "tasks,permitted_tasks"
});
const entries = Array.isArray(assigned.data) ? assigned.data : [];
const taskSets = entries.map((entry, index) => ({
  entry: index + 1,
  tasks: Array.isArray(entry.tasks) ? entry.tasks : [],
  permitted_tasks: Array.isArray(entry.permitted_tasks) ? entry.permitted_tasks : []
}));
console.log("ASSIGNED_USERS_COUNT=" + entries.length);
console.log("ASSIGNED_USER_TASKS=" + JSON.stringify(taskSets));
console.log("ANY_ASSIGNED_USER_HAS_MANAGE=" + String(taskSets.some(item => item.tasks.includes("MANAGE"))));
console.log("ANY_ASSIGNED_USER_HAS_CREATE_CONTENT=" + String(taskSets.some(item => item.tasks.includes("CREATE_CONTENT"))));
console.log("DIAGNOSTIC_COMPLETE");
