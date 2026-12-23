# Telephony: Twilio, Vapi and the number pool

## One-time setup

1. **Twilio:** create the account and submit the **UK regulatory bundle** (business name and UK address).
   Approval can take a few days; you can't buy UK local numbers until it's approved. Note the
   bundle SID and address SID (`TWILIO_BUNDLE_SID`, `TWILIO_ADDRESS_SID`) if you want to buy from the console.
2. **Vapi:** create a private API key (`VAPI_API_KEY`). Add your LLM/voice provider keys in Vapi.
3. Set `VAPI_WEBHOOK_TOKEN` to a long random string. We send it on every webhook Vapi makes to us
   (as `Authorization: Bearer …`) and reject requests without it.
4. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM_NUMBER` (the number texts and alert
   calls come from).

## How numbers get set up

**Phone numbers → Sync from Twilio** (or a business's *Provision* run):

1. **Sync:** lists every number on the Twilio account and adds new ones to the pool as unassigned demo numbers.
2. **Register:** imports each unregistered number into Vapi (`POST /phone-number`, provider `twilio`) with
   **no assistant**, and our webhook as the server URL. Every call then triggers `assistant-request`.
3. **Assign** (Provision on a business): gives the business a number.

**Buy UK number** searches Twilio for a UK local number and buys it. It charges your Twilio account, so it
asks for confirmation. Run Sync afterwards to register it with Vapi.

## Which number gets assigned

1. A never-assigned (or released) number
2. A demo number whose demo has expired
3. A demo number that hasn't been called for **14+ days** (`INACTIVE_DAYS`, matching the 14-day demo), oldest first (reclaimed; the step output says from whom)

Client numbers and the public demo line are never reclaimed. A demo business's number expires with its
demo (14 days by default, `DEMO_DAYS`); an active client's number never expires.

`last_called_at` and `call_count` are updated on every incoming call (at `assistant-request`), so
"inactive" is based on real calls.

## How many numbers to buy

- 3–5 UK numbers for the demo pool (with 7-day reuse, enough for 3–5 live demos at a time)
- 1 per paying branch, bought as you sign each client (the agency forwards its line to it)
- 1 public demo line (the fictional Hartwell & Co) for your website

## Client numbers in production

The agency keeps its existing number and forwards calls to its dedicated Twilio number: all calls,
out of hours, or on no answer. The called number (ours) is what identifies the business, so forwarding
works whatever their phone provider does with the original dialled number.

## Testing without a phone

Each business has a **Test agent** tab that runs the agent's tools against its live data. To test a real
call, assign a number and ring it, or use Vapi's web call with the assistant JSON from
**Overview → Preview assistant config**.
