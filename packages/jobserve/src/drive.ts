// Reads the base CVs from Google Drive: every Google Doc or Word file shared with this service's account whose name
// starts with the prefix ("Aftab Alam CV", then a hint such as "React"). Read-only scope: the originals can't be changed.
// Works with a folder in any Google account, because it's shared with the service account's email, not signed in to.
const METADATA = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const GDOC = "application/vnd.google-apps.document";

export interface DriveCv { driveId: string; name: string; modified: string; docx: Buffer }

async function meta(path: string) {
  const r = await fetch(`${METADATA}/${path}`, { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`metadata ${path}: ${r.status}`);
  return r.text();
}

/** A Drive token for the service's own account (it may mint tokens only for itself: jobserve.tf). */
async function driveToken(): Promise<{ token: string; email: string }> {
  const email = (await meta("email")).trim();
  const cloud = (JSON.parse(await meta("token")) as { access_token: string }).access_token;
  const r = await fetch(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(email)}:generateAccessToken`, {
    method: "POST", headers: { Authorization: `Bearer ${cloud}`, "Content-Type": "application/json" },
    body: JSON.stringify({ scope: ["https://www.googleapis.com/auth/drive.readonly"], lifetime: "1800s" }), signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) throw new Error(`Couldn't get a Drive token (${r.status}): ${(await r.text()).slice(0, 200)}`);
  return { token: ((await r.json()) as { accessToken: string }).accessToken, email };
}

export async function loadDriveCvs(prefix: string, auth = driveToken, get: typeof fetch = fetch): Promise<{ cvs: DriveCv[]; email: string }> {
  const { token, email } = await auth();
  const headers = { Authorization: `Bearer ${token}` };
  const api = "https://www.googleapis.com/drive/v3/files";
  const wanted = prefix.trim().toLowerCase();
  const found: { id: string; name: string; mimeType: string; modifiedTime: string }[] = [];
  let pageToken = "";
  do {
    const q = new URLSearchParams({
      q: `name contains '${prefix.trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' and trashed = false and (mimeType = '${GDOC}' or mimeType = '${DOCX}')`,
      fields: "nextPageToken,files(id,name,mimeType,modifiedTime)", pageSize: "100", supportsAllDrives: "true", includeItemsFromAllDrives: "true", ...(pageToken ? { pageToken } : {}),
    });
    const r = await get(`${api}?${q}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`Google Drive wouldn't list the CVs (${r.status}): ${(await r.text()).slice(0, 200)}`);
    const page = (await r.json()) as { files?: typeof found; nextPageToken?: string };
    found.push(...(page.files ?? []));
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);

  const cvs: DriveCv[] = [];
  for (const f of found.filter((x) => x.name.replace(/\s+/g, " ").trim().toLowerCase().startsWith(wanted))) {
    const url = f.mimeType === GDOC ? `${api}/${f.id}/export?mimeType=${encodeURIComponent(DOCX)}` : `${api}/${f.id}?alt=media&supportsAllDrives=true`;
    const r = await get(url, { headers, signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`Google Drive wouldn't give "${f.name}" (${r.status})`);
    cvs.push({ driveId: f.id, name: f.name.replace(/\.docx$/i, "").trim(), modified: f.modifiedTime, docx: Buffer.from(await r.arrayBuffer()) });
  }
  return { cvs, email };
}
