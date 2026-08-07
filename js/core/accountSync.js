const ACCOUNT_KEY = "chromeLikePdf.account";
const CLOUD_KEY = "chromeLikePdf.cloud.projects";
const OUTBOX_KEY = "chromeLikePdf.cloud.outbox";

export function getCurrentAccount() {
  const raw = localStorage.getItem(ACCOUNT_KEY);
  return raw ? JSON.parse(raw) : null;
}

export function signInMock(email) {
  const account = { id: `acct-${Date.now()}`, email, provider: "email", signedInAt: new Date().toISOString() };
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
  return account;
}

export function signOut() {
  localStorage.removeItem(ACCOUNT_KEY);
  try {
    localStorage.removeItem("chromeLikePdf.drive.token");
    sessionStorage.removeItem("chromeLikePdf.drive.token");
  } catch {
    /* ignore */
  }
}

export function saveCloudProjectMock(project) {
  const cloud = JSON.parse(localStorage.getItem(CLOUD_KEY) || "[]");
  const idx = cloud.findIndex((p) => p.id === project.id);
  if (idx >= 0) cloud[idx] = project;
  else cloud.push(project);
  localStorage.setItem(CLOUD_KEY, JSON.stringify(cloud));
}

export function queueDraftForSync(project) {
  const outbox = JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]");
  outbox.push({ project, queuedAt: Date.now() });
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox));
}

export function flushDraftQueue() {
  const outbox = JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]");
  if (!outbox.length) return 0;
  for (const item of outbox) saveCloudProjectMock(item.project);
  localStorage.setItem(OUTBOX_KEY, "[]");
  return outbox.length;
}

export function makeCloudSyncAdapter(config = {}) {
  return {
    async saveProject(project) {
      if (!config.cloudApiBaseUrl) throw new Error("cloudApiBaseUrl is not configured.");
      const res = await fetch(`${config.cloudApiBaseUrl.replace(/\/$/, "")}/projects`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(config.authToken ? { Authorization: `Bearer ${config.authToken}` } : {}),
        },
        body: JSON.stringify(project),
      });
      if (!res.ok) throw new Error(`Cloud sync failed (${res.status})`);
      return res.json().catch(() => ({}));
    },
    async signInEmail(email) {
      if (!config.authApiUrl) throw new Error("authApiUrl is not configured.");
      const res = await fetch(`${config.authApiUrl.replace(/\/$/, "")}/email-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error(`Email sign-in failed (${res.status})`);
      return res.json();
    },
    async signInGoogle(idToken) {
      if (!config.authApiUrl) throw new Error("authApiUrl is not configured.");
      const res = await fetch(`${config.authApiUrl.replace(/\/$/, "")}/google-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      });
      if (!res.ok) throw new Error(`Google sign-in failed (${res.status})`);
      return res.json();
    },
  };
}
