# CITY EMPIRE — MoMo payment backend

This is a separate Cloudflare Worker + D1 backend for the GitHub Pages game. It does not use Floot and does not touch KIỆT WATCH.

## Important status
The code is a sandbox-ready integration scaffold. Real payments are NOT enabled until the owner registers/gets MoMo M4B integration credentials, creates the Cloudflare Worker and D1 database, configures secrets and completes MoMo's sandbox/UAT approval. Never publish MoMo secrets in GitHub or browser JavaScript.

## Payment flow
1. Browser creates an anonymous wallet once and stores its bearer token locally.
2. Worker creates a server-side pending order for one of the fixed packages.
3. Worker signs the MoMo `captureWallet` request using HMAC-SHA256 and returns MoMo's payUrl.
4. MoMo sends the server-to-server IPN callback.
5. Worker validates the callback signature, partner code and exact amount; D1 batch updates the order and credits the wallet exactly once.
6. Browser polls order status. Redirect parameters alone never grant Diamonds.

## Create D1 database
From Cloudflare dashboard, create a D1 database named `city-empire-wallet`. Run `migrations/0001_wallet.sql` in its console. Copy the database ID into `wrangler.toml`.

## Configure and deploy
Install Wrangler on a computer or use Cloudflare's supported deployment workflow:
- `wrangler login`
- `wrangler secret put MOMO_PARTNER_CODE`
- `wrangler secret put MOMO_ACCESS_KEY`
- `wrangler secret put MOMO_SECRET_KEY`
- Set `MOMO_IPN_URL` to `https://YOUR-WORKER.workers.dev/api/momo/ipn` as a Worker variable.
- Keep `MOMO_ENV=sandbox` while testing.
- `wrangler deploy`

The allowed browser origin is the GitHub Pages origin (not the game subpath): `https://tkiet9360-jpg.github.io`. The redirect URL is the full game URL.

## MoMo onboarding
Register/complete MoMo Business (M4B) onboarding and request payment integration credentials. Use sandbox credentials first. Production credentials are issued after MoMo's integration review/UAT. Official docs:
- https://developers.momo.vn/v3/vi/docs/payment/onboarding/integration-process/
- https://developers.momo.vn/v3/vi/docs/payment/api/credit/onetime/
- https://developers.momo.vn/v3/vi/docs/payment/api/other/signature/

## Security notes
- Never put Partner Code, Access Key or Secret Key in `index.html`.
- The account token is a bearer credential. It is stored on the current browser/device; clearing site data loses access unless account recovery is added.
- This anonymous wallet is an initial prototype, not a full account system. Before real-money public launch, add verified user login, account recovery, rate limiting, fraud monitoring, refunds and operational reconciliation.
- Package prices/credits are fixed server-side in `src/index.js`; the browser cannot choose an arbitrary amount or Diamond quantity.
