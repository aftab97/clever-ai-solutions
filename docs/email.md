# Booking confirmation emails (Google Workspace, keyless)

Demo businesses (prospects' demo lines and the Hartwell public demo) email a viewing confirmation when the
caller confirmed their email address on the call. Emails are marked **DEMO ONLY** and say the agency hasn't
received the booking. Texts are sent only if the number can send SMS (London 020 numbers can't), also marked as demo.

How sending works: Cloud Run's `cas-api` service account signs a token request for itself (IAM Credentials API,
no key file), Google swaps it for a Gmail token acting as `EMAIL_SENDER_USER` (domain-wide delegation, scope
`gmail.send` only), and Gmail sends from `EMAIL_FROM` (`bookings@cleveraisolutions.co.uk` by default).

## One-time setup

1. **Alias.** Google Admin → Directory → Users → your user → User information → Alternate email addresses →
   add `bookings`. Then in Gmail (as that user) → Settings → Accounts → Send mail as → Add another email address
   → `bookings@cleveraisolutions.co.uk`. Without this, Gmail sends from your main address instead.
2. **Domain-wide delegation.** Google Admin → Security → Access and data control → API controls →
   Manage domain-wide delegation → Add new:
   - Client ID: Terraform output `email_delegation_client_id` (the `cas-api` service account's unique ID,
     shown at the end of every deploy's Terraform apply)
   - OAuth scope: `https://www.googleapis.com/auth/gmail.send`
3. **Sender mailbox.** Terraform variable `email_sender` (default `aftab@cleveraisolutions.co.uk`): the Workspace
   mailbox that owns the `bookings@` alias. It is a plain setting, not a secret. (The old `EMAIL_SENDER_USER`
   secret is only used if it holds a valid email address.)
4. **Redeploy** (Actions → Run workflow, or push).

Check: `/api/ops/status` shows `configured.emailSender` (the mailbox) and `emailProblem: null`; then
`POST /api/admin/email/test {"to": "you@example.com"}` sends a test email and returns Gmail's answer. Every email attempt is recorded in
`notifications` (channel `email`) with Gmail's error if it failed, e.g. "domain-wide delegation isn't set up".
