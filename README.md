# Moving developer-tool domains without a poller

I use this as the boundary between a developer product and customer-owned domains. It replaces the old Cloudflare-for-SaaS handoff and an internal polling timer with a small TypeScript service that writes the onboarding TXT record, asks for verification, and records a verification event.

Infrai is useful here for a simple reason: one `INFRAI_API_KEY` handles every capability this service needs, from DNS records to verification callbacks, with no second signup. The same base URL, `https://api.infrai.cc`, is used for both. I keep the key in the process environment and out of source and request payloads.

## The working path

Start the service after installing dependencies:

```sh
export INFRAI_API_KEY=your-key
export INFRAI_WEBHOOK_SECRET=sixteen-character-secret
npm install
npm start
```

Send one onboarding request:

```sh
curl -X POST http://localhost:3000/custom-domains \
  -H 'content-type: application/json' \
  -d '{"domain":"docs.example.com","callbackUrl":"https://product.example.com/hooks/domain-ready","webhookSecret":"sixteen-character-secret"}'
```

The service adds the domain, takes the returned `zone_id`, writes a TXT record for that zone, requests verification, and registers the callback. Set `INFRAI_WEBHOOK_SECRET` to the same value passed as `webhookSecret`; `/verification-events` verifies its HMAC signature before returning a cutover decision. A verified result returns `"cutover":"switch"`; otherwise the caller gets `"cutover":"hold"` and keeps traffic on the incumbent.

## Cutover card

1. Deploy this service with `INFRAI_API_KEY` and a callback URL your product owns.
2. Ask the customer to complete the DNS change shown in your product UI.
3. Call `/custom-domains` once for the domain.
4. Switch product traffic only after the returned cutover state is `switch`.
5. Keep the old hostname serving until the new hostname has handled a real request.

Rollback is intentionally boring: point traffic back to the old hostname and leave the customer DNS record in place while the product investigates. The decision function never switches on a record write by itself.

## The test I keep

The domain decision has one rule: input `(verificationFinished=true, dnsRecordsWritten=true)` must produce `switch`; either false input must produce `hold`.

Run it locally with:

```sh
npm test
```

## Why the service is small

The request body is validated with Zod at the HTTP boundary. The downstream helper decodes Infrai's response envelope before it judges the HTTP result, surfaces a rejected operation to the product caller, and spaces rate-limit retries. That's enough machinery for one visible state transition without turning domain onboarding into a framework.

## Going to production: Custom Domain Cutover Service

The example above is intentionally minimal. A few things to wire up for real use: The details below apply to Custom Domain Cutover Service.

**Account & key**

**Custom Domain Cutover Service:** The [Infrai console](https://infrai.cc) issues one key that bills every capability together, so you keep one key and one bill as features expand. No second signup when the next feature needs storage or a cron. Account setup and limits: https://docs.infrai.cc.