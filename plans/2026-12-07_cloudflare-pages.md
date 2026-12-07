# Erik's deployment on Cloudflare Pages

## What Erik asked for

The app hosted on Cloudflare Pages under Erik's own Cloudflare account, at `gridfinity-studio.erik.build`
(`erik.build` is already a zone on that account). Deploys happen when Erik says so, from his Mac, the way
upstream deploys its own site. `main` is pushed to the GitHub fork as part of this.

## Decided

| What | Value | Whose call |
|---|---|---|
| Hosting | Cloudflare Pages, direct upload with Wrangler | Erik |
| Custom domain | `gridfinity-studio.erik.build` | Erik |
| Deploys | By hand from this Mac, when Erik asks | Erik |
| Push `main` to the fork | Yes | Erik |
| Pages project name | `gridfinity-studio` (names can't hold dots; upstream has `gridfinity-tool-studio`) | Claude |
| Wrangler version | 4.171.1, run with `WRANGLER_SEND_METRICS=false` | Claude |
| Web Analytics | Off: the privacy page promises no analytics scripts | Claude |
| README and CONTRIBUTING | Unchanged; they describe upstream's site | Claude |

Cloudflare recommends Workers static assets for new sites. Pages still takes direct uploads and the
repo's `web/public/_headers` works there as is, so this stays on Pages; moving later is one Wrangler config
file.

## Steps

1. Erik signs in once: `npx wrangler login` (browser sign-in to his Cloudflare account).
2. Create the project:
   `npx wrangler pages project create gridfinity-studio --production-branch main --force`
   Without `--force`, Wrangler 4.171.1 hands the command to Workers (`wrangler deploy`), which failed with
   "Missing entry-point" and created nothing (its log shows one GET and no writes). With `--force` the
   project was made on Pages at `https://gridfinity-studio-98z.pages.dev/` (the plain name was taken).
   Wrangler then said that later commands for an existing Pages project go to Pages without the flag.
3. From a clean `main` in `web/`: `npm run build && find dist -size +25M` (must print nothing), then
   `npx wrangler pages deploy dist --project-name gridfinity-studio --branch main`.
   This went to Pages without `--force`: it uploaded 34 files plus `_headers` and made production
   deployment `7294044f` from `ef5d3ce`.
4. Erik adds the domain in the dashboard: Workers & Pages → gridfinity-studio → Custom domains → Set up a
   custom domain → `gridfinity-studio.erik.build`. Cloudflare adds the DNS record because the zone is on
   the same account. Wrangler has no command for a Pages custom domain.
5. Check the live site: `BASE_URL=https://gridfinity-studio.erik.build/ npx playwright test` (runs
   `e2e/live.spec.ts`: headers, a preset build and export, and a real upload with the model download).

## Fix found on the way

`web/e2e/live.spec.ts` expected four demo tools; the app has shipped two since upstream's commit `b2ec2b7`,
so the live check failed against any deployment. Seen failing (Expected: 4, Received: 2) and then passing
against `wrangler pages dev dist`, which applies the production `_headers`.

## Seen once, cause unknown

The first run of the headers and preset checks against `gridfinity-studio-98z.pages.dev`, about a minute
after the first deploy, failed both: the headers request, and the demo tool count after the page loaded.
curl had just shown the right headers. The failure details were not kept. The next four runs of both
checks passed. A guess, not confirmed: the production address briefly served something other than the
deployment right after the first deploy.

## Tasks

- [x] Push `main` to the fork.
- [x] Fix the demo tool count in `web/e2e/live.spec.ts`.
- [x] Erik signs in to Wrangler.
- [x] Create the project and deploy `main`.
- [x] Erik adds the custom domain.
- [x] Live check against `https://gridfinity-studio.erik.build/`: all 3 tests passed (headers, preset build and
      STL export, JPEG and HEIC uploads with the real model). Hosts contacted: the site, `cdn.jsdelivr.net`,
      `huggingface.co` and `us.aws.cdn.hf.co`.
