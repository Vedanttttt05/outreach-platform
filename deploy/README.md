# Sending from a server

The laptop only sends while it is awake, so with the lid shut during sending hours nothing goes out. With
a Linux box (or WSL on a PC that stays on), the server sends and checks the inbox and the laptop keeps
the work that needs its GPU (AI checks, opening lines, contacts, discovery). Both use the same database
(Neon), so the Review and Outreach pages on the laptop show everything the server does.

| Computer | `AUTOPILOT_TASKS` | Does |
| --- | --- | --- |
| Server | `send,inbox` | follow-ups and approved emails in SEND_HOURS, inbox every 2 hours |
| Laptop | `upkeep,discovery` | AI checks, opening lines, contacts daily; new companies weekly |

"Pause sending" and "They replied" on the laptop's Outreach page are stored in the database, so they apply
to the server too. A run already under way on the server stops before its next email. Only the server sends real
emails then, so **Send** is switched off on the laptop. The buttons for emails that need you ("It was sent",
"Resend", "Resume sending") work on both.

## Set up or update

From the laptop, in the repo, with the server reachable over SSH (home network or Tailscale):

```powershell
.\deploy\to-server.ps1 -Server you@your-server
```

It copies the last commit, your `.env` (with `AUTOPILOT_TASKS=send,inbox`) and your resume, runs
`deploy/server/setup.sh` there (Node.js, packages, database migration, a `cold-email` systemd service),
and checks that it answers. Only then does it set the laptop to `upkeep,discovery` and restart the laptop
app. If anything fails, the laptop keeps sending as before. Run it again after code changes.

## On the server

```bash
systemctl status cold-email            # running?
journalctl -u cold-email -f            # its log
curl -s localhost:3000/api/autopilot   # next send, sent today
```

To see the server's own web UI from the laptop: `ssh -L 3001:localhost:3000 you@server`, then open
http://localhost:3001.

## Keep WSL running

On WSL the Linux side only runs while Windows is awake and WSL is running:

1. **systemd** in WSL: `/etc/wsl.conf` needs `[boot]` and `systemd=true` (setup.sh says if it's missing),
   then `wsl --shutdown` in Windows.
2. **WSL keeps running with no terminal open.** In `%UserProfile%\.wslconfig` on the Windows PC:
   ```ini
   [wsl2]
   vmIdleTimeout=-1
   ```
   and a task that starts WSL at log-on and keeps it up (PowerShell on that PC; use your distro's name
   from `wsl -l`):
   ```powershell
   schtasks /create /tn "WSL keep alive" /sc onlogon /tr "wsl.exe -d Ubuntu --exec sleep infinity"
   ```
3. **Windows never sleeps** on that PC: Settings → System → Power → "When plugged in, put my device to
   sleep after" → Never.

Check it worked: close every WSL window, wait a few minutes, then on the laptop
`ssh you@server uptime` shows hours of uptime and `systemctl status cold-email` is active.
