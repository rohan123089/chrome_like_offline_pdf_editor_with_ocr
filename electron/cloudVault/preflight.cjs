/**
 * Checks a pasted Cloudflare token BEFORE any setup work, and says in plain words what is wrong and what to click.
 * Talks to Cloudflare's REST API directly (no wrangler), one permission at a time, so the answer is specific:
 * "token rejected" vs "can't see your account" vs "missing KV permission" vs "R2 not turned on".
 * `fetchImpl` is injectable for tests.
 */
const API = "https://api.cloudflare.com/client/v4";
const TOKEN_PAGE = "https://dash.cloudflare.com/profile/api-tokens";
const R2_PAGE = "https://dash.cloudflare.com/?to=/:account/r2/overview";

const NEW_TOKEN_STEPS = `Make a new token: ${TOKEN_PAGE} → Create Token → "Edit Cloudflare Workers" template → Use template → pencil on the Account policy → open "Developer Platform" and tick Edit on "Workers R2 Storage" → Save → Continue to summary → Create Token. Copy it (shown once) and paste it here.`;

async function call(fetchImpl, token, p) {
  let res;
  try {
    res = await fetchImpl(`${API}${p}`, { headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  } catch (e) {
    return { network: true, error: String(e?.cause?.code || e?.message || e) };
  }
  const j = await res.json().catch(() => ({}));
  return { ok: Boolean(j.success), status: res.status, result: j.result, codes: (j.errors || []).map((x) => x.code), msg: (j.errors || []).map((x) => x.message).join("; ") };
}

/**
 * @returns {Promise<{ok:true, accountId:string, accountName:string} | {ok:false, problem:string, message:string}>}
 * problem: "empty" | "network" | "rejected" | "no-account" | "many-accounts" | "perm-kv" | "perm-workers" | "perm-r2" | "r2-off"
 */
async function checkToken({ apiToken, accountId, fetchImpl = globalThis.fetch }) {
  const token = String(apiToken || "").trim().replace(/^Bearer\s+/i, "");
  const bad = (problem, message) => ({ ok: false, problem, message });
  if (!token) return bad("empty", `Paste your Cloudflare token first. ${NEW_TOKEN_STEPS}`);
  if (/\s/.test(token) || token.length < 30) return bad("rejected", `That doesn't look like a Cloudflare token (they are one long string of about 40 letters and numbers, with no spaces). Copy the whole token again. ${NEW_TOKEN_STEPS}`);

  const accts = await call(fetchImpl, token, "/accounts?per_page=50");
  if (accts.network) return bad("network", `Couldn't reach Cloudflare (${accts.error}). Check your internet connection, VPN or firewall, then try again.`);
  if (!accts.ok) {
    if (accts.status === 401 || accts.status === 403 || accts.codes.some((c) => [10000, 9109, 6003, 6111].includes(c))) {
      return bad("rejected", `Cloudflare doesn't accept this token (${accts.msg || "authentication error"}). It was probably deleted, expired, or copied incompletely. ${NEW_TOKEN_STEPS}`);
    }
    return bad("rejected", `Cloudflare answered with an error (${accts.msg || accts.status}). ${NEW_TOKEN_STEPS}`);
  }
  const list = Array.isArray(accts.result) ? accts.result : [];
  let acct = String(accountId || "").trim();
  if (acct) {
    if (list.length && !list.some((a) => a.id === acct)) return bad("no-account", `This token can't see the account ID you typed. In the token's Account Resources, include that account, or clear the Account ID box if you only have one account.`);
  } else if (list.length === 1) acct = list[0].id;
  else if (list.length === 0) return bad("no-account", `The token is valid but it isn't allowed to see any account. When creating it, set Account Resources to "Include → your account". ${NEW_TOKEN_STEPS}`);
  else return bad("many-accounts", `You have ${list.length} Cloudflare accounts (${list.map((a) => a.name).slice(0, 4).join(", ")}). Type the Account ID of the one to use in the optional box below (Cloudflare dashboard → Workers & Pages → right side shows Account ID).`);
  const accountName = list.find((a) => a.id === acct)?.name || "";

  const kv = await call(fetchImpl, token, `/accounts/${acct}/storage/kv/namespaces?per_page=1`);
  if (!kv.ok && !kv.network) return bad("perm-kv", `The token works but isn't allowed to use Workers KV (${kv.msg || kv.status}). Use the "Edit Cloudflare Workers" template when creating it; it includes KV. ${NEW_TOKEN_STEPS}`);
  const wk = await call(fetchImpl, token, `/accounts/${acct}/workers/scripts`);
  if (!wk.ok && !wk.network) return bad("perm-workers", `The token works but isn't allowed to edit Workers (${wk.msg || wk.status}). Use the "Edit Cloudflare Workers" template. ${NEW_TOKEN_STEPS}`);
  const r2 = await call(fetchImpl, token, `/accounts/${acct}/r2/buckets?per_page=1`);
  if (!r2.ok && !r2.network) {
    if (r2.codes.includes(10042)) return bad("r2-off", `R2 file storage isn't turned on for your Cloudflare account yet. Open ${R2_PAGE}, click "Purchase R2 Plan" / "Get started" (the first 10 GB are free; it may ask for a card), then come back and press Check again.`);
    return bad("perm-r2", `The token is missing the R2 permission (${r2.msg || r2.status}). Edit the token (${TOKEN_PAGE}) and add "Account · Workers R2 Storage · Edit", or make a new one. ${NEW_TOKEN_STEPS}`);
  }
  return { ok: true, accountId: acct, accountName };
}

module.exports = { checkToken, TOKEN_PAGE, NEW_TOKEN_STEPS };
