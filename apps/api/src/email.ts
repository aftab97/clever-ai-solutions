// Sending email through Google Workspace (Gmail API), keyless:
//   1. the Cloud Run service account signs a JWT for itself with the IAM Credentials API (no key file),
//   2. Google's token endpoint swaps it for a Gmail token acting as EMAIL_SENDER_USER (domain-wide delegation,
//      scope gmail.send only, set once in the Workspace admin console),
//   3. Gmail sends from EMAIL_FROM (an alias of that user, e.g. bookings@cleveraisolutions.co.uk).
// Without EMAIL_SENDER_USER, or off GCP, nothing is sent and the caller of sendEmail gets { ok: false, reason }.

const METADATA = "http://metadata.google.internal/computeMetadata/v1";
const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.send";

export type EmailMessage = { to: string; subject: string; html: string; text: string; fromName?: string; replyTo?: string };
export type EmailResult = { ok: true; id: string } | { ok: false; reason: string };

const looksLikeEmail = (s: string) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(s);

/**
 * The Workspace mailbox to send as. EMAIL_SENDER (plain env, set by Terraform) wins; the older EMAIL_SENDER_USER
 * secret is used only if it actually holds an email address (it once held a pasted shell command, which made Google
 * refuse every token with "Invalid impersonation sub").
 */
function senderMailbox(): { user: string; problem?: string } {
  const plain = process.env.EMAIL_SENDER?.trim() ?? "";
  const secret = process.env.EMAIL_SENDER_USER?.trim() ?? "";
  if (looksLikeEmail(plain)) return { user: plain };
  if (looksLikeEmail(secret)) return { user: secret };
  if (plain || secret) return { user: "", problem: "The sender mailbox (EMAIL_SENDER / EMAIL_SENDER_USER) isn't an email address" };
  return { user: "", problem: "Email isn't set up (no EMAIL_SENDER)" };
}

export const emailConfig = () => {
  const sender = senderMailbox();
  return {
    senderUser: sender.user,
    senderProblem: sender.problem,
    fromAddress: process.env.EMAIL_FROM?.trim() || sender.user,
    fromName: process.env.EMAIL_FROM_NAME?.trim() || "Clever AI Solutions",
  };
};

export const emailConfigured = () => !!emailConfig().senderUser;

async function metadata(path: string): Promise<string> {
  const res = await fetch(`${METADATA}/${path}`, { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(3000) })
    .catch((err: Error) => { throw new Error(`Not on Google Cloud (${err.message})`); });
  if (!res.ok) throw new Error(`metadata ${path}: ${res.status}`);
  return res.text();
}

let gmailToken: { value: string; user: string; expires: number } | null = null;

async function gmailAccessToken(user: string): Promise<string> {
  if (gmailToken && gmailToken.user === user && gmailToken.expires > Date.now() + 60_000) return gmailToken.value;
  const serviceAccount = (await metadata("instance/service-accounts/default/email")).trim();
  const cloudToken = (JSON.parse(await metadata("instance/service-accounts/default/token")) as { access_token: string }).access_token;

  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: serviceAccount, sub: user, scope: GMAIL_SCOPE, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 };
  const signed = await fetch(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(serviceAccount)}:signJwt`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cloudToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ payload: JSON.stringify(claims) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!signed.ok) throw new Error(`Couldn't sign the Gmail token request (${signed.status}): ${(await signed.text()).slice(0, 200)}`);
  const { signedJwt } = (await signed.json()) as { signedJwt: string };

  const exchanged = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signedJwt }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await exchanged.json()) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!exchanged.ok || !body.access_token) {
    const hint = body.error === "unauthorized_client"
      ? " (domain-wide delegation isn't set up for this service account yet: see docs/email.md)"
      : "";
    throw new Error(`Google refused the Gmail token: ${body.error ?? exchanged.status} ${body.error_description ?? ""}${hint}`);
  }
  gmailToken = { value: body.access_token, user, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return body.access_token;
}

// ------------------------------------------------------------------ MIME
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const b64url = (s: string) => Buffer.from(s, "utf8").toString("base64url");
/** RFC 2047 encoded-word for non-ASCII header text (names, subjects with £ or –). */
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const wrap = (s: string) => s.replace(/.{1,76}/g, "$&\r\n").trimEnd();

export function buildMime(m: EmailMessage, from: { name: string; address: string }): string {
  const boundary = `cas_${Math.random().toString(36).slice(2)}`;
  return [
    `From: ${header(m.fromName ?? from.name)} <${from.address}>`,
    `To: ${m.to}`,
    ...(m.replyTo ? [`Reply-To: ${m.replyTo}`] : []),
    `Subject: ${header(m.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(m.text)),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(b64(m.html)),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

export async function sendEmail(m: EmailMessage): Promise<EmailResult> {
  const cfg = emailConfig();
  if (!cfg.senderUser) return { ok: false, reason: cfg.senderProblem ?? "Email isn't set up" };
  if (!EMAIL_RE.test(m.to)) return { ok: false, reason: `Not a valid email address: ${m.to}` };
  try {
    const token = await gmailAccessToken(cfg.senderUser);
    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: b64url(buildMime(m, { name: cfg.fromName, address: cfg.fromAddress })) }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json()) as { id?: string; error?: { message?: string } };
    if (!res.ok || !body.id) return { ok: false, reason: `Gmail: ${body.error?.message ?? res.statusText}` };
    return { ok: true, id: body.id };
  } catch (err) {
    return { ok: false, reason: (err as Error).message };
  }
}
