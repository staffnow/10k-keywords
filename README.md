# Reddit Verification — implementation preview

This preview package is separate from the existing `index.html`, Supabase setup, and 10,000-keyword dataset.

## Intended flow

1. A user claims a keyword using the existing Supabase flow.
2. The page asks the user to sign in to Reddit (OAuth), rather than trusting a typed username.
3. The Cloudflare Worker retrieves the authenticated Reddit account's `total_karma`.
4. At 30+ total karma, the user is marked eligible and the existing prompt/workflow functions are unlocked.
5. Below 30, the page shows the ineligible popup. The keyword assignment remains reserved.
6. If Reddit cannot be reached or authorization fails, the page shows a retryable error; it never treats an unknown result as zero karma.

## Files

- `assets/css/reddit-verification.css` — verification panel and modal styles.
- `assets/js/reddit-verification.js` — frontend UI/controller. It expects a small integration hook from the existing page.
- `cloudflare-worker/worker.js` — OAuth callback, Reddit profile lookup, signed session and status API.
- `cloudflare-worker/schema.sql` — Cloudflare D1 tables for verification records and short-lived OAuth state.

## Required setup before production

**Reddit approval is a prerequisite.** Reddit currently requires explicit approval to access Reddit data, and commercial use requires written approval. Do not deploy the Reddit API calls for this business workflow until Reddit approves the use case. See:
- https://support.reddithelp.com/hc/en-us/articles/14945211791892-Developer-Platform-Accessing-Reddit-Data
- https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy

You will also need:
1. A Cloudflare Worker and D1 database.
2. A Reddit OAuth app configured as a web app.
3. A registered OAuth redirect URI matching `WORKER_ORIGIN/auth/reddit/callback`.
4. Worker secrets: `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `SESSION_SECRET`.
5. Worker variables: `FRONTEND_ORIGIN`, `FRONTEND_CALLBACK_URL`, `REDDIT_REDIRECT_URI`.
6. Bind the D1 database as `DB`.

No secrets belong in GitHub Pages JavaScript or the public repository.

## Important security notes

- OAuth verifies control of the Reddit account; a username text box alone does not.
- The D1 database stores the Reddit username, karma total at verification, eligibility, and timestamps. It does not store Reddit access tokens.
- The signed session is short-lived. The browser stores it in `sessionStorage`, not as a permanent approval flag.
- GitHub Pages is static hosting. This backend is required for trusted verification.
- This preview does not modify your existing Supabase project or keyword file.
- The current public HTML contains frontend code. Hiding prompt controls is a workflow gate, not strong content protection against someone inspecting source. If the prompt itself must be confidential, it must be served by an authenticated backend.

## Integration contract

After the existing `claim_next_keyword` call succeeds, call:

```js
window.RedditVerification.mount({
  apiBase: "https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev",
  onEligible: () => {
    // Reveal the existing prompt/workflow sections here.
  },
  onIneligible: () => {
    // Keep existing prompt/workflow sections hidden.
  }
});
```

The existing claim function and Supabase RPC are not changed by this preview. Integration into `index.html` should be a separate, reviewed step after the preview is approved.
