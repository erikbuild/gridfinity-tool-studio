# A missing file is a 404, never the app kept as that file

## Context

On 2026-12-09, after deploying `f82ef3c`, `https://gridfinity-studio.erik.build/` served the previous
deployment's `index.html` (status 200, `text/html`) as the worker script
`/assets/pipeline.worker-B4YYayNZ.js` from Cloudflare's Newark location, cached for a year. Visitors served
that copy get an empty tool menu. Three things combined:

1. For some minutes after a deploy, some edge locations still serve the old deployment.
2. The site has no `404.html`, so Pages answers an unknown path with `index.html` and status 200.
3. `web/public/_headers` gives everything under `/assets/*` `Cache-Control: public, max-age=31536000, immutable`,
   including that fallback, so the custom domain's cache keeps it.

Erik approved the fix proposed on 2026-12-09. The copy already cached needs a purge in the dashboard (Erik).

## Changes

1. `web/e2e/live.spec.ts`, written first and seen to fail against the current deployment:
   - a path with no file answers 404 and is not marked immutable;
   - every file under `/assets/` that the app loads is served with the type its name says, asked for several
     times so that more than one edge location answers.
2. `web/public/404.html`: a self-contained page (no stylesheet or script of the site's, since it is served at
   any path), which makes Pages answer unknown paths with it and status 404.
3. Check on a preview deployment (`wrangler pages deploy dist --branch missing-asset-404`) what headers the 404
   carries. If the `/assets/*` rule still marks it immutable, narrow `web/public/_headers` so that it cannot be
   kept, and check again.
4. `plans/2026-12-07_cloudflare-pages.md`: the cause of the failure it lists as unknown, a wait after a deploy
   before the live check, and what the live check now covers.

## Found

- Against today's deployment (`c800a209`) the 404 test failed: status 200 for `assets/no-such-file.js`.
- Against the custom domain the assets test named `/assets/pipeline.worker-B4YYayNZ.js`, served as `text/html`.
- On the preview deployment (`c31bf6c8`, with `404.html`) a missing path, under `/assets/` or not, answers 404
  with `Cache-Control: no-store`; real assets keep `public, max-age=31536000, immutable`. So step 3 needed no
  change to `_headers`. All five live tests passed there.

## Limits

- The deploy that first carries `404.html` runs the same race once more: an edge still on today's deployment
  has no `404.html`. Only files whose names change in that deploy are at risk.
- A purge is still the only cure for a copy already cached.

## Verification

- The two live tests fail against today's deployment address and pass against the preview deployment.
- `cd web && npm test && npx tsc --noEmit && npx playwright test` stay clean.
