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
   `npx wrangler pages project create gridfinity-studio --production-branch main`
3. From a clean `main` in `web/`: `npm run build && find dist -size +25M` (must print nothing), then
   `npx wrangler pages deploy dist --project-name gridfinity-studio --branch main`.
   CONTRIBUTING adds `--force` to this command; Wrangler 4.171.1 does not list that flag, so the first
   deploy is tried without it and its output checked for a Pages (not Workers) deployment.
4. Erik adds the domain in the dashboard: Workers & Pages → gridfinity-studio → Custom domains → Set up a
   custom domain → `gridfinity-studio.erik.build`. Cloudflare adds the DNS record because the zone is on
   the same account. Wrangler has no command for a Pages custom domain.
5. Check the live site: `BASE_URL=https://gridfinity-studio.erik.build/ npx playwright test` (runs
   `e2e/live.spec.ts`: headers, a preset build and export, and a real upload with the model download).

## Fix found on the way

`web/e2e/live.spec.ts` expected four demo tools; the app has shipped two since upstream's commit `b2ec2b7`,
so the live check failed against any deployment. Seen failing (Expected: 4, Received: 2) and then passing
against `wrangler pages dev dist`, which applies the production `_headers`.

## Tasks

- [x] Push `main` to the fork.
- [x] Fix the demo tool count in `web/e2e/live.spec.ts`.
- [ ] Erik signs in to Wrangler.
- [ ] Create the project and deploy `main`.
- [ ] Erik adds the custom domain.
- [ ] Live check against `https://gridfinity-studio.erik.build/`.
