import { createServer, type IncomingMessage } from "node:http";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { chooseCutover } from "./cutover_decision.ts";

const baseUrl = "https://api.infrai.cc";
const apiKey = process.env.INFRAI_API_KEY;

type Envelope<T> = { ok: true; data: T; metadata?: unknown } | {
  ok: false;
  error: { code?: string; message?: string };
  metadata?: unknown;
};

class InfraiError extends Error {
  readonly status: number;
  readonly detail: { code?: string; message?: string };

  constructor(status: number, detail: { code?: string; message?: string }) {
    super(detail.message ?? "Infrai rejected the request");
    this.status = status;
    this.detail = detail;
  }
}

async function call<T>(path: string, method: "GET" | "POST" | "PUT", body?: Record<string, unknown>): Promise<T> {
  if (!apiKey) throw new Error("INFRAI_API_KEY is required");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID()
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const envelope = await response.json() as Envelope<T>;
    if (response.status === 429 && attempt < 2) {
      const retryAfter = Number(response.headers.get("Retry-After"));
      const delay = Number.isFinite(retryAfter) ? retryAfter * 1000 : 250 * 2 ** attempt;
      await new Promise((resolve) => setTimeout(resolve, delay));
      continue;
    }
    if (!envelope.ok) throw new InfraiError(response.status, envelope.error);
    if (response.status >= 500) throw new Error(`transport status ${response.status}`);
    return envelope.data;
  }
  throw new Error("retry limit reached");
}

const infrai = {
  dns: {
    domain: {
      add: (input: { domain: string; metadata: Record<string, string> }) =>
        call<{ zone_id: string }>("/v1/dns/domain/add", "POST", input),
      verify: (input: { domain: string }) =>
        call<{ verified: boolean }>("/v1/dns/domain/verify", "POST", input)
    },
    record: {
      upsert: (input: { zone_id: string; record_type: "TXT"; name: string; content: string }) =>
        call<{ record_id: string }>("/v1/dns/record/upsert", "PUT", input)
    }
  },
  account: {
    webhooks: {
      register: (input: { url: string; events: string[]; secret: string }) =>
        call<{ id: string }>("/v1/account/webhooks/register", "POST", input)
    }
  }
};

const onboardingInput = z.object({
  domain: z.string().min(1),
  callbackUrl: z.string().url(),
  webhookSecret: z.string().min(16)
});

export async function onboardCustomDomain(raw: unknown) {
  const input = onboardingInput.parse(raw);
  const zone = await infrai.dns.domain.add({ domain: input.domain, metadata: { owner: "developer-tools" } });
  await infrai.dns.record.upsert({
    zone_id: zone.zone_id,
    record_type: "TXT",
    name: `_devtools.${input.domain}`,
    content: "domain-onboarding"
  });
  const verification = await infrai.dns.domain.verify({ domain: input.domain });
  const webhook = await infrai.account.webhooks.register({
    url: input.callbackUrl,
    events: ["dns.domain.verified"],
    secret: input.webhookSecret
  });
  return {
    domain: input.domain,
    zoneId: zone.zone_id,
    webhookId: webhook.id,
    cutover: chooseCutover(verification.verified, true)
  };
}

async function readBody(request: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text;
}

function signatureMatches(body: string, signature: string | undefined): boolean {
  const secret = process.env.INFRAI_WEBHOOK_SECRET;
  if (!secret || !signature) return false;
  const expected = createHmac("sha256", secret).update(body).digest("hex");
  return signature.length === expected.length && timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

const port = Number(process.env.PORT ?? "3000");
createServer(async (request, response) => {
  if (request.method !== "POST") {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readBody(request);
    if (request.url === "/custom-domains") {
      const result = await onboardCustomDomain(JSON.parse(body));
      response.writeHead(201, { "Content-Type": "application/json" }).end(JSON.stringify(result));
      return;
    }
    if (request.url === "/verification-events") {
      const signature = request.headers["x-infrai-signature"];
      if (!signatureMatches(body, Array.isArray(signature) ? signature[0] : signature)) {
        response.writeHead(401).end();
        return;
      }
      const event = z.object({ domain: z.string().min(1) }).parse(JSON.parse(body));
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        domain: event.domain,
        cutover: chooseCutover(true, true)
      }));
      return;
    }
    response.writeHead(404).end();
  } catch (error) {
    const status = error instanceof z.ZodError ? 400 : error instanceof InfraiError ? error.status : 502;
    response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify({ error: (error as Error).message }));
  }
}).listen(port, () => console.log(`custom-domain service listening on ${port}`));
