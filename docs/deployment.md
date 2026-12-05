# Deployment and sign-in sessions

The client runs on Vercel at `https://cs5610.notch1p.xyz`, and this server on
Render at `https://cs5610-server-qdhu.onrender.com`.

## Why the second browser wasn't signed in

The server keeps one session per browser, identified by a cookie. On the
deployed site that cookie came from `onrender.com` while the page was on
`notch1p.xyz`, two different sites, so browsers treated it as a third-party
cookie. Several block those by default:

- Safari;
- Chrome in Incognito;
- Brave.

In those browsers, signing in returned the user, so the page looked signed in,
but the browser dropped the cookie. The next request (for example "my
courses") then arrived without a session and got a 401, and the dashboard
showed nothing. Chrome and Edge allow third-party cookies by default, so the
same steps worked there. That's why it looked like the first sign-in worked
and the second didn't.

Locally both run on `localhost`, which counts as one site, so it always worked.

The server itself was fine: checked on 2026-12-04 with two separate cookie
jars, two users stayed signed in side by side, locally and on Render.

## The fix: serve the API from a subdomain of notch1p.xyz

`api.notch1p.xyz` and `cs5610.notch1p.xyz` are the same site, so the session
cookie becomes first-party, and no browser blocks it. Any subdomain of
`notch1p.xyz` works; `api` is used below.

1. **Deploy the server change first.** Commit and push this server so Render
   deploys it. It works at the current `onrender.com` address too. Everyone is
   signed out once, because the cookie is renamed and sessions move to
   MongoDB (see below).
2. **Add the domain on Render.** In the service, open Settings, then Custom
   Domains, and add `api.notch1p.xyz`. Render shows the DNS record it expects.
3. **Add the DNS record** wherever `notch1p.xyz`'s DNS is managed (Vercel's
   Domains page, Cloudflare, or the registrar): a `CNAME` named `api` pointing
   to `cs5610-server-qdhu.onrender.com`.
   - On Cloudflare, set the record to "DNS only" (grey cloud), so Render can
     issue the certificate.
4. **Wait for Render to verify the domain** and issue its certificate. It
   usually takes a few minutes, and `https://api.notch1p.xyz/api/courses` then
   loads.
5. **Point the client at it.** In the Vercel project, open Settings, then
   Environment Variables, set `NEXT_PUBLIC_HTTP_SERVER` to
   `https://api.notch1p.xyz` for Production, and redeploy. `NEXT_PUBLIC_*`
   values are built into the client, so a redeploy is required.
6. **Check it** in Safari or a Chrome Incognito window:
   - Sign in, open the Dashboard, then reload.
   - In the developer tools, under storage, there should be a `kambaz.sid`
     cookie for `api.notch1p.xyz`, with no warning that it was blocked.

Render's environment needs no change for this:

- `CLIENT_URL` stays `https://cs5610.notch1p.xyz`; it's the client's address
  that CORS allows.
- `SERVER_URL` is no longer used, and can be deleted.

The `onrender.com` address keeps working, but only in browsers that allow
third-party cookies.

## How sessions work now (index.ts)

- **The cookie** is named `kambaz.sid`, not the default `connect.sid`.
  - Old `connect.sid` cookies were set with a `Domain` attribute. A browser
    still holding one would send it first, ahead of a new host-only cookie of
    the same name, and the server would keep reading the stale session.
- **Deployed cookie:** host-only (no `Domain`), `Secure`, `SameSite=None` and
  `HttpOnly`. It belongs to whichever host serves the API.
  - `SameSite=None` still lets the cookie work from another site, in browsers
    that allow third-party cookies.
  - `proxy: true` trusts Render's HTTPS proxy, which `Secure` needs.
- **Local cookie:** neither `SameSite` nor `Secure` is set, since `localhost`
  is plain HTTP.
- **Storage:** sessions are stored in MongoDB by `connect-mongo`, reusing
  Mongoose's connection.
  - The deployed server uses the `sessions` collection, and local servers
    (`SERVER_ENV=development`) use `sessions-dev`, so they don't mix.
  - Restarts and deploys no longer sign anyone out. That includes Render's
    free plan stopping the server when idle.
  - The cookie lasts until the browser closes, as before. The server keeps
    an unused session for 14 days, and MongoDB deletes expired ones through a
    TTL index.
  - An unchanged session is rewritten at most once a day.
  - If MongoDB can't be reached at startup, sessions fall back to memory, and
    `/lab6/status` reports the problem.
