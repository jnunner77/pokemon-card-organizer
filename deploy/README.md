# Hosting the ledger for free

## Recommended: on the Boards server, at its own address

You already run [Boards](https://github.com/jnunner77/agile-development-operations) on a free
Google Cloud e2-micro VM at `nunner.duckdns.org`. The ledger runs best right next to it:

- **It costs nothing more.** The e2-micro, its 30 GB disk and DuckDNS are already free, and
  the ledger needs about 100 MB of memory and a few hundred MB of disk (photos included).
- **It has what the daily update needs**: a server that is always on, a disk that keeps the
  ledger and photos, and outbound internet access to PriceCharting's API, the TCGdex card
  database, Anthropic's API (only if Claude reading of scanned cards is set up), tcgcsv.com (TCGplayer's catalog) and the Bank of Canada.
- **No new accounts or DNS.** DuckDNS answers for any name under yours, so
  `binder.nunner.duckdns.org` already points at the VM; Boards' Caddy gets its certificate.
- **Separate from Boards.** Its own address, its own password, its own data volume and its
  own repository; Boards only gains one block in its Caddyfile.

Free alternatives considered:

| Option | Why not first choice |
| --- | --- |
| Cloudflare Workers + D1 + R2 (free) | Scheduled jobs and storage are free, but the server would have to be rewritten for Workers, and it needs a Cloudflare account and deploy token. A good second choice. |
| Oracle Cloud Always Free VM | Generous, but a new account with card verification, and capacity is often unavailable. |
| Render / Railway / Fly.io free tiers | Free web services sleep or have no lasting disk, so the daily job and photos don't survive. |
| GitHub Pages + Actions | Can run a daily job, but can't save the edits you make in the app. |
| Leave it as a claude.ai artifact | Free and signed-in, but an artifact can't run a daily job. |

Google's free tier includes 1 GB of outbound traffic a month. Card pictures are about
150 KB each and browsers keep them, so normal use stays well inside it.

### Steps

The server has no runtime dependencies: the Docker image copies the app and installs nothing
(only the build stage for Scan a card's reader runs `npm ci`), so it needs no packages at run time.

On the VM (`gcloud compute ssh boards --zone=us-central1-a --tunnel-through-iap`):

1. **Get the code and set the first password.**

   ```bash
   cd ~
   git clone https://github.com/jnunner77/pokemon-card-organizer.git
   cd pokemon-card-organizer
   cp deploy/.env.example .env
   nano .env        # set BINDER_PASSWORD (long; only used to create "admin"), check TZ
   ```

2. **Start it on Boards' network** (Boards must be running):

   ```bash
   docker compose -f docker-compose.yml -f deploy/with-boards.yml up -d --build
   docker compose ps    # binder should become "healthy"
   ```

3. **Give it an address.** Boards' Caddyfile serves `binder.{$DOMAIN}` once
   [Boards PR #6](https://github.com/jnunner77/agile-development-operations/pull/6) is merged
   (it adds the block below with Boards' protections: body limit, allowed methods, scanner
   blocking, security headers). Then reload Caddy:
   `cd ~/agile-development-operations && git pull && docker compose restart caddy`.

   ```
   binder.{$DOMAIN} {
   	import protect
   	reverse_proxy binder:4100
   }
   ```

4. **Open `https://binder.nunner.duckdns.org` and sign in** as `admin` with the
   `BINDER_PASSWORD` from step 1. Then, under **Settings → Administration**:
   - **People:** add yourself as an administrator (and anyone else as editor or viewer), sign
     in as yourself, and deactivate `admin` or give it a new password. Remove `BINDER_PASSWORD`
     from `.env`; the **Overview** warns until it no longer works.
   - **Overview:** every check should be *Passing* or a *Note*; anything else says what to do.

   Load your collection with **Settings → Restore from backup** (or **Restore from a backup** on
   the empty first page), choosing the backup file exported from the artifact. With a
   PriceCharting subscription, paste its API token (PriceCharting's *Subscription* page → *API/Download*)
   under **Administration → Prices → PriceCharting**. To have Claude read scanned cards (the phone's reader is the backup; each editor's scan uses a reading, about $0.01, at most 100 a day by default),
   paste an Anthropic API key (the Claude Console's *API keys* page) under **Administration → Scan**. Then
   **Administration → Prices → Update all prices now** (about 5 minutes for 120 cards), or wait
   for the morning run.

   The token and the Anthropic API key are kept in their own Docker volume (`binder-secrets`, mounted
   at `/secrets`), not in the data volume, so backups, `deploy/backup.sh` archives and full backup
   downloads never contain them; the server never shows or logs them.

   *No `BINDER_PASSWORD`?* The first visit shows a setup form instead; it needs the one-time
   code printed by `docker compose logs binder`.

5. **Let the server look after it.** Set up Boards'
   [`deploy/ops`](https://github.com/jnunner77/agile-development-operations/blob/main/deploy/ops/README.md)
   once. Every night it backs up the ledger to `~/binder-backups` and copies the archive to
   Cloud Storage, which turns the Overview's *Copy off the server* check green. It also updates
   the ledger when `main` changes, rolling back a version that doesn't come up healthy, and
   checks the site. It reads this app's checks from `status.txt` in the data volume, which the
   app writes every five minutes, and emails you through healthchecks.io when a check fails or a
   card needs a match.

   Without it, back up nightly from cron (archives in `~/binder-backups`, newest 14 kept). An
   archive is the whole data volume except secrets, so unlike the ledger's copies and full backup
   downloads it holds the sign-in accounts, sessions and guests' contacts (`auth.json`,
   `sessions.json`, `guests.json`), which a restored server needs; the folder and archives are
   readable only by you, and the nightly job's Cloud Storage bucket is private:

   ```bash
   ( crontab -l; echo "0 3 * * * cd $HOME/pokemon-card-organizer && deploy/backup.sh >> $HOME/binder-backup.log 2>&1" ) | crontab -
   ```

   The app keeps running during a backup, so a `file changed as we read it` line in the log is
   normal. Each archive is read through before it's kept. A failed run says why on its last line
   and leaves nothing behind; `.partial` files over a day old, from runs that were killed, are
   removed by the next run.

**Upgrading** (Boards' `deploy/ops` does this every night): `cd ~/pokemon-card-organizer && git pull && docker compose -f docker-compose.yml -f deploy/with-boards.yml up -d --build`.

### Monthly traffic limit

Google bills the traffic the VM sends past its free allowance, so Boards'
[`deploy/ops`](https://github.com/jnunner77/agile-development-operations/blob/main/deploy/ops/README.md)
counts what the whole server sends each month (Boards, the binder and BC roads together, 20 GiB by
default, starting again on the 1st, US Pacific time). `deploy/with-boards.yml` lets the binder read
that count. It's managed in Boards, under **Project settings → Traffic**, by a Boards
administrator: usage, the limit, and lifting the cutoff (which allows another limit's worth this
month). The binder has no setting of its own.

Past the limit:

- Only the binder's **administrators**, signed in with their password, can use it. Editors,
  viewers, guests from a QR code and **API tokens** (an administrator's too) get a 503.
- Signed-out visitors get one small page with a sign-in form instead of the app. Each address can
  load it about 20 times a minute; going over that never blocks the address from signing in.
- Live updates and downloads open for anyone but an administrator are ended.
- Signing in and out and changing your own password (with the current one) still work, so an
  administrator with a temporary password can choose their own on the sign-in page and get in.
- `/api/health` keeps answering, so updates aren't rolled back.

This slows the cost down; it **isn't a maximum bill**. Refusals and the sign-in page still use
billed traffic, each address that asks gets its own allowance, and a large attack can keep adding
to it. Other requests have their own allowance of 20 a minute per address, after which they get a
shorter refusal that still costs a little. Boards' guide says how to stop the whole server by hand.

With `AUTH=off` there are no administrators, so past the limit nobody gets in and the sign-in
page's form can't succeed (the server warns about this when it starts with both `AUTH=off` and
`TRAFFIC_DIR`). The way out is to lift the limit in Boards, or on the VM:
`sudo ~/agile-development-operations/deploy/ops/traffic.sh --lift`.

Until the counter is installed (or if its file is removed) the binder stays open. If counting
stops, the last decision stands, also past the 1st: an open binder stays open, and a closed one
stays closed to everyone but administrators until counting works again or the limit is lifted. If
lifting in Boards has no effect, the counter isn't running: see Boards' guide.

**Logs:** *Administration → Logs* (filter by level and category, download a day's file), or
`docker compose logs -f binder`. Files are kept in the data volume under `logs/` for two weeks.

## On a server of its own

Point a host name at the server, open ports 80 and 443, then:

```bash
cp deploy/.env.example .env   # set BINDER_PASSWORD and DOMAIN
docker compose --profile caddy up -d --build
```

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `BINDER_PASSWORD` | | Creates the first administrator, `admin`, on the very first start only |
| `SECURITY_ALLOWLIST` | | Comma-separated IPs or IPv4 ranges never rate limited or blocked |
| `TRAFFIC_DIR` | `/traffic` with `deploy/with-boards.yml`, else unset | Folder with the server's traffic count, `usage.json` (see *Monthly traffic limit*). Unset: no cutoff, as on a server of its own |
| `AUTH` | | `off` turns sign-in off entirely: only for running on your own computer |
| `TZ` | `America/Vancouver` | Time zone for "today" in the price log and for the daily run |
| `PRICE_UPDATE_HOUR` | `5` | Starting hour for the daily update (then set under Administration → Prices) |
| `PRICE_UPDATES` | `on` | `off` starts with the daily update turned off (Administration → Prices turns it on) |
| `SECRETS_DIR` | `/secrets` in Docker, else `<DATA_DIR>/secrets` | Where PriceCharting's API token (Administration → Prices), the Anthropic API key for reading scanned cards (Administration → Scan) and the Gmail app password for price alerts (Administration → Alerts) are kept |
| `CARD_READER_MODEL` | `claude-sonnet-5-5` | The server's default for the Claude model that reads scanned cards first, used until an administrator chooses one under Administration → Scan; one of `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5` or `claude-fable-5-2`, anything else stops the server starting; the phone reads them when Claude can't |
| `CARD_READER_DAILY_LIMIT` | `100` | The server's default for the most readings with Claude a day (UTC), used until an administrator sets one under Administration → Scan; counted across restarts; about $0.01 each. `0` turns reading with Claude off; anything but a whole number stops the server starting |
| `DOMAIN` | | Host name, only with `--profile caddy` |
| `BOARDS_NETWORK` | `agile-development-operations_default` | Boards' Docker network, only with `deploy/with-boards.yml` |
