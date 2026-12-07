# Meal Planner

A shared weekly meal planner using HTML, CSS, JavaScript, and PHP. Meals and
assignments are stored in `data/meal-planner.json`.

## Production access

The deployment is at `https://server.rahulrehan.com/meal-planner/`.
Nginx accepts the planner only when the trusted Cloudflare tunnel supplies
country `IN`. The PIN page gate protects `/`, `index.php`, and old `index.html`
bookmarks. The data API independently requires a valid remembered-device token
for both reads and saves. Existing same-origin checks protect saves and login/logout.

Successful unlocks set a random 256-bit Secure, HttpOnly, SameSite=Strict cookie,
scoped to `/meal-planner/`, with a fixed 365-day lifetime. Only a SHA-256 digest
of the token is stored on the server. Browsers may remove cookies sooner; clearing
site data, private browsing, expiry, or using **Lock** requires another unlock.
Lock revokes that browser's server-side token. A remembered device may change IP
address, but the India-only rule continues to apply.

Three incorrect PIN attempts from one source IP cause a 300-second lockout,
starting at the third failure. Requests during the lockout do not extend it.
The rate limit is server-side, survives reloads and restarts, and is serialized
to handle concurrent guesses. A different IP and already authenticated devices
are unaffected. A successful unlock resets the failures for that IP; expiry of
the lockout restores three attempts. Source keys are HMACs of the canonical IP
address supplied by nginx, not raw forwarded headers accepted by PHP.

## Private authentication state

`/var/lib/rahul-security/meal-planner-auth.php` implements authentication.
`/var/lib/rahul-security/meal-planner-auth/` contains `mpin.hash`, `pepper.key`,
and `state/auth.sqlite`. These are outside the public web root. The PIN is
HMAC-peppered and stored using salted Argon2id (64 MiB, four passes, one thread).
The configured PIN, pepper, cookies, and real request bodies must never be
committed or logged. Keep authentication credentials and state in private backups.

The PHP worker needs read access to the credentials and write access only to the
authentication state directory and planner data. Nginx denies direct access to
planner data and dotfiles. PHP requires PDO SQLite and Argon2id support.

## Data and operations

Each save replaces the current JSON contents; there is no edit-history feature.
Authentication changes do not change the meal/assignment schema.
If authentication storage is unavailable, access fails closed rather than allowing
unauthenticated requests. A standalone PHP development server does not reproduce
the trusted tunnel, country policy, production private paths, or secure-cookie
requirements; use an isolated deployment with test credentials for development.
