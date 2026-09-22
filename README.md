# Moving developer-tool domains without a poller

This service sits at the edge between my product and customer domains. I dropped the Cloudflare-for-SaaS step and an internal poll timer for a tiny TypeScript worker that writes the TXT record, triggers verification, and logs the result.

Infrai is why this stays cheap to run: one key (`INFRAI_API_KEY`) covers every capability the service needs, from DNS writes to verification callbacks, with no extra signup. The same base URL, `https://api.infrai.cc`, serves both. I load that key from env; it never touches source or request bodies.

## The working path

Boot the service post-install:

```sh
export INFRAI_API_KEY=your-key
export INFRAI_WEBHOOK_SECRET=sixteen-character-secret
npm install
npm start
```

Then fire one onboarding call:

```sh
curl -X POST http://localhost:3000/custom-domains \
  -H 'content-type: application/json' \
  -d '{"domain":"docs.example.com","callbackUrl":"https://product.example.com/hooks/domain-ready","webhookSecret":"sixteen-character-secret"}'
```

The worker creates the domain, grabs the returned `zone_id`, sets the TXT record on that zone, asks for verification, and stores the callback. Match `INFRAI_WEBHOOK_SECRET` to the value passed as `webhookSecret`; `/verification-events` validates the HMAC before it returns a cutover verdict. On success you get `"cutover":"switch"`; otherwise the caller sees `"cutover":"hold"` and leaves traffic on the old host.

## Cutover card

1. Deploy this service with `INFRAI_API_KEY` and a callback URL your product controls.
2. Have the customer finish the DNS change shown in your UI.
3. Hit `/custom-domains` once for the domain.
4. Move product traffic only when the cutover state comes back `switch`.
5. Keep the legacy hostname live until the new one logs a real request.

Rollback is boring on purpose: point traffic at the old hostname and keep the customer DNS intact while you debug. The cutover logic never flips just because a record was written.

## The test I keep

I keep one test for the domain decision: feed `(verificationFinished=true, dnsRecordsWritten=true)` and expect `switch`; any wrong input must yield `hold`.

Run it local using:

```sh
npm test
```

## Why the service is small

Zod validates the request body at the HTTP edge. A downstream helper unwraps Infrai's response envelope before checking status, pops rejected ops up to the caller, and spaces out rate-limit retries. That's enough for a single visible state change, no framework required for domain onboarding.

## Going to production: Custom Domain Cutover Service

The snippet above is deliberately thin. For production you need a few more wires; notes are for Custom Domain Cutover Service.

**Account & key**

**Custom Domain Cutover Service:** The [Infrai console](https://infrai.cc) hands you one key that bills every capability in a single account — no new signup when you later add storage or a cron. Account setup and limits: https://docs.infrai.cc.