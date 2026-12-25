# Live server

One Linux server runs HTTPS (Caddy), the API, the worker and the nightly backup in Docker. The database is MongoDB Atlas. The three websites are on Cloudflare Pages.

| File | For |
|---|---|
| `compose.yml`, `Caddyfile` | What runs |
| `deploy.sh` | New version; goes back on its own when it does not become healthy |
| `backup/` | Nightly encrypted backup, and restore |
| `*.example` | Settings to copy |
| `test/test.sh` | Tries all of this on a computer with Docker. GitHub runs it for every change |

## First time

**1. Accounts.** Domain at Cloudflare, a server, MongoDB Atlas (a paid tier, because only those have backups), an email sender, a storage bucket at a **different** provider than the server, healthchecks.io, and an uptime check.

**2. Server.** Ubuntu 24.04 with 2 CPUs and 4 GB memory, and a fixed IP address.

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo apt install -y unattended-upgrades ufw
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp && sudo ufw enable
```

Sign in with a key only: `PasswordAuthentication no` in `/etc/ssh/sshd_config`. Docker opens its ports past `ufw`, so `compose.yml` opens nothing but 80 and 443.

**3. DNS.** `api` points to the server, set to **DNS only** (grey cloud). Caddy fetches the certificate itself. With the orange cloud every visitor would have the address of Cloudflare, and the limit for sign-in attempts would count them together.

**4. Atlas.** Allow only the IP address of the server. Make two users: one that reads and writes, for the API, and one that only reads, for the backup. The address must name the platform database: `...mongodb.net/retovix_platform?...`

**5. Key for the backups, on your own computer.** Not on the server: whoever breaks into it must not be able to read old backups.

```bash
age-keygen -o retovix-backup-key.txt     # prints the public key
```

Keep this file in two safe places. **Without it no backup can be opened.**

**6. Files.**

```bash
git clone https://github.com/Niralyx/retovix-api.git && cd retovix-api/deploy
for f in .env api.env backup.env; do cp $f.example $f; done
chmod 600 .env api.env backup.env
nano .env api.env backup.env
```

Write values without quotes. Keep a copy of the four secrets of `api.env` in a password manager. If `DATA_ENCRYPTION_KEY` is lost, waiting emails and the authenticator apps of the owner console are lost too.

**7. Start.** The images are private, so the server needs a GitHub token that may only read packages.

```bash
docker login ghcr.io -u Niralyx
bash deploy.sh <commit>          # the full id of a commit on main whose check is green
docker compose run --rm api node dist/admin-accounts.js save you@example.com "Your Name"
docker compose exec backup ./backup.sh
```

**8. Websites.** In Cloudflare Pages, one project for each repository, branch `main`, output `dist`, build command `npm run build:live`.

| Project | Address | Settings |
|---|---|---|
| `retovix-public-site` | `retovix.com` | `VITE_API_URL=https://api.retovix.com/v1`, `VITE_APP_URL=https://app.retovix.com` |
| `retovix-web` | `app.retovix.com` | `VITE_API_URL=https://api.retovix.com/v1`, `VITE_SITE_URL=https://retovix.com` |
| `retovix-admin` | `admin.retovix.com` | `VITE_API_URL=https://api.retovix.com/v1`. Add Cloudflare Access in front |

All must be under one domain. Otherwise browsers do not send the sign-in cookie.

**9. Alarms.**

| Watches | Where | Alarm |
|---|---|---|
| `https://api.retovix.com/health/ready` | Uptime service, every minute | API or database down |
| `https://app.retovix.com` | Uptime service | Website down |
| `HEARTBEAT_URL` | healthchecks.io, period 5 minutes | Worker stopped, work waits over 10 minutes, a job failed, or no email gets through |
| `BACKUP_HEARTBEAT_URL` | healthchecks.io, period 1 day, grace 2 hours | Backup missing |
| `ALERT_EMAIL` | Your inbox | The server had an error; at most one email in an hour |

Test them: `docker compose stop worker` must raise an alarm after a few minutes. Then `docker compose start worker`.

## New version

```bash
git pull && bash deploy.sh <commit>
```

The API is away for a few seconds. If a bill is being saved in that moment, the cashier sees an error and presses the button again; it is saved only once. To go back by hand: `bash deploy.sh <older commit>`.

## Backups

```bash
docker compose run --rm -T backup ./restore.sh                                                   # list
docker compose run --rm -T backup ./restore.sh <folder> <database> <new name> < key.txt          # restore
```

It restores under a new name and never writes over a database. The user in `backup.env` may only read, so give one that may write with `-e PLATFORM_DB_URI=...`. How to bring one shop back: chapter 11 of the documentation, "Restore one tenant". Delete `key.txt` from the server afterwards.

Each database is one file, taken a few seconds apart. For a disaster use the backup of Atlas, which is one exact moment. Practise a restore before the first shop starts, and every three months.

## Look inside

```bash
docker compose ps
docker compose logs --since 1h api | grep '"error"'
docker compose logs api | grep <requestId>       # the id is in the alert, and in every answer
```
