# Developer-hosted currency cache (alternative B)
This optional branch replaces client-direct ExchangeRate-API retrieval (alternative A); choose **one** implementation, not both. All conversions are display-only; stored pricing and cost data remain USD. No new currency or account data is involved.

| | A: client direct | B: operator shared cache |
|---|---|---|
| Source | ExchangeRate-API open endpoint | ECB euro reference rates |
| Requests | per installation, no key, hourly attempts | single writer per dedicated volume, once per hour at most; GET clients never trigger upstream |
| Source date | explicit provider publication timestamp UTC | ECB reference date only; no fabricated publication hour |
| Offline | locally cached rate or bundled approximate rate | separate local ECB cache or bundled approximate rate |
| Operator obligations | none beyond attribution | maintain one small read-only public HTTPS endpoint, scheduler, cache volume, monitoring |

## Data source and rights
The ExchangeRate-API [open endpoint conditions](https://www.exchangerate-api.com/docs/free) allow conversion and caching but prohibit redistribution. Therefore B never fetches or republishes A's payload. It reads the [ECB reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) XML. ECB statistics are freely reusable subject to [reuse policy](https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html) and [disclaimer/copyright](https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html). The service publishes the original XML unmodified; clients derive USD cross-rates locally (units per EUR divided by USD per EUR). UI attribution explicitly identifies the ECB, explains the local derivation and links free public source. Keep the endpoint public and free to access. If an operator incorporates the statistics in a paid document, review the ECB's additional notice obligations before release. Rates are informational reference data, not live FX quotes or transaction prices.

## Optional self-host
No production service, credentials, or deployment is provided by this patch. By default the frontend has no service URL and displays the bundled fallback plus the unconfigured status. An operator can intentionally install the existing-free-runtime Node service on **one** host using one dedicated local directory, for example:
```shell
TOKENTRACKER_FX_CACHE_DIR=/var/lib/tokentracker-fx TOKENTRACKER_FX_PORT=8788 node scripts/fx-cache/ecb-server.mjs
```
The server binds loopback only; expose only exact `GET/HEAD /fx/ecb.xml` through an operator-controlled HTTPS reverse proxy with normal request/connection rate limits. Never proxy other paths. The service does not record user IP, authorization, cookies, browser header data or app usage. A configured web server still needs its own privacy and access-log settings. Frontend build-time setting: `VITE_FX_CACHE_URL=https://your-host.example/fx/ecb.xml npm run dashboard:build`. Do not point it to a provider A URL. No public route is activated in current production infrastructure.

The service caches one public raw document and last-attempt epoch atomically in the dedicated local volume. It takes an exclusive filesystem lock across processes and coalesces concurrent calls in-process; writes attempt before contacting the fixed origin, including failed attempts. Requests cannot trigger refresh. Use one writer on one dedicated filesystem, not an independent writer on every replica. A crashed process may leave `update.lock`; after confirming the writer is stopped, the operator can remove that exact lock and restart. Never remove the state file as a way around cooldown. Old or missing source dates are not updated by re-reading; weekend/holiday data can conservatively show stale. Local cache is provider-specific, so an A cache cannot be mislabelled as B data.

Run `node --test test/fx-ecb-cache.test.js`; this starts only loopback listeners and uses synthetic ECB fixtures. Dashboard tests use synthetic source fixtures. Native app and live ECB/service production deployment are intentionally not exercised.
