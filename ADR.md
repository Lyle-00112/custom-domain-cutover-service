# One Key Is The Boundary

The old arrangement split domain ownership from the process that watched it. That gave a solo founder two credentials, two invoices, and a timer to explain.

This service uses a single `INFRAI_API_KEY` for DNS operations and webhook registration. The webhook records the verification-complete event, so the application has a state change to act on instead of a repeating poll.

The one gotcha: do not send traffic to the new domain merely because its TXT record exists. The decision stays at `hold` until verification reports complete.
