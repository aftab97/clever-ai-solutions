// Reads the base CVs from the private storage bucket (JOBSERVE_CV_BUCKET, jobserve.tf): every Word file whose name starts
// with the prefix ("Aftab Alam CV", then a hint such as "React"). Tailored copies go back in, one folder per job id.
// This service's account can read files and add new ones, never change or delete one, so the originals are safe.
const TOKEN_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

export interface StoredCv { sourceId: string; name: string; modified: string; docx: Buffer }

async function ownToken(): Promise<string> {
  const r = await fetch(TOKEN_URL, { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(3000) });
  if (!r.ok) throw new Error(`metadata token: ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

/** "Aftab_Alam_CV_AI_Developer_.docx" → "Aftab Alam CV AI Developer": some apps swap spaces and brackets for underscores. */
const tidy = (file: string) => file.split("/").pop()!.replace(/\.docx$/i, "").replace(/[_\s]+/g, " ").trim();

export async function loadBucketCvs(prefix: string, bucket = process.env.JOBSERVE_CV_BUCKET ?? "", token = ownToken, get: typeof fetch = fetch): Promise<StoredCv[]> {
  if (!bucket) throw new Error("JOBSERVE_CV_BUCKET isn't set");
  const headers = { Authorization: `Bearer ${await token()}` };
  const api = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o`;
  const found: { name: string; updated: string }[] = [];
  let pageToken = "";
  do {
    const q = new URLSearchParams({ fields: "nextPageToken,items(name,updated)", ...(pageToken ? { pageToken } : {}) });
    const r = await get(`${api}?${q}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`The CV bucket wouldn't list its files (${r.status}): ${(await r.text()).slice(0, 200)}`);
    const page = (await r.json()) as { items?: typeof found; nextPageToken?: string };
    found.push(...(page.items ?? []));
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);

  const cvs: StoredCv[] = [];
  for (const f of found.filter((x) => !/^(applied|tested)\//.test(x.name) && /\.docx$/i.test(x.name) && tidy(x.name).toLowerCase().startsWith(tidy(prefix).toLowerCase()))) {
    const r = await get(`${api}/${encodeURIComponent(f.name)}?alt=media`, { headers, signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`The CV bucket wouldn't give "${f.name}" (${r.status})`);
    cvs.push({ sourceId: f.name, name: tidy(f.name), modified: f.updated, docx: Buffer.from(await r.arrayBuffer()) });
  }
  return cvs;
}

/** Keep the exact CV used for a job: applied/<job id>/… once sent, tested/<job id>/… for a test. Returns where it went. */
export async function saveTailoredCv(
  cv: { folder: "applied" | "tested"; jobId: string; title: string; agency: string | null; docx: Buffer },
  bucket = process.env.JOBSERVE_CV_BUCKET ?? "", token = ownToken, get: typeof fetch = fetch, now = new Date(),
): Promise<string> {
  if (!bucket) throw new Error("JOBSERVE_CV_BUCKET isn't set");
  const when = now.toLocaleString("sv-SE", { timeZone: "Europe/London" }).replace(/:/g, "."); // in the name, so a repeat test adds a file
  const what = [cv.title, cv.agency].filter(Boolean).join(" - ").replace(/[^\p{L}\p{N} .-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  const name = `${cv.folder}/${cv.jobId}/${what} ${when}.docx`;
  const q = new URLSearchParams({ uploadType: "media", name, ifGenerationMatch: "0" });
  const r = await get(`https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o?${q}`, {
    method: "POST", headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
    body: new Uint8Array(cv.docx), signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) throw new Error(`The CV bucket wouldn't take the file (${r.status}): ${(await r.text()).slice(0, 200)}`);
  return name;
}
