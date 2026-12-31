# Omnigent statusline service

This service reads `~/.claude/statusline-data.json` and serves it as JSON at `http://127.0.0.1:6789/statusline`. It allows CORS requests from `http://localhost:6767` so the omnigent SPA can fetch business metrics across origins.

It also adds free disk space. The `linux` reading comes from a Linux server: `linux-record.sh` saves the server's record to `~/.claude/statusline-linux.json` once a minute, and the service leaves `linux` out when that record is more than 5 minutes old. Set `OMNI_LINUX_RECORD_HOST` (`user@host`) in `com.calvin.omni-linux-record.plist` to turn it on. `linux-disk.mjs` must be installed beside `serve-statusline.mjs`.

The files in this directory are the source of truth. The running copies are installed in `~/Library/Application Support/omni-statusline/` and `~/Library/LaunchAgents/`.

From the repository root, reinstall edited files with:

```sh
mkdir -p "$HOME/Library/Application Support/omni-statusline"
cp statusline-service/serve-statusline.mjs "$HOME/Library/Application Support/omni-statusline/serve-statusline.mjs"
cp statusline-service/linux-disk.mjs "$HOME/Library/Application Support/omni-statusline/linux-disk.mjs"
cp statusline-service/com.calvin.omni-statusline.plist "$HOME/Library/LaunchAgents/com.calvin.omni-statusline.plist"
```

Reload the service in this exact order:

```sh
launchctl bootout gui/$(id -u)/com.calvin.omni-statusline
sleep 3
launchctl bootstrap gui/$(id -u) "$HOME/Library/LaunchAgents/com.calvin.omni-statusline.plist"
```

The `sleep 3` is required. Running bootout and bootstrap back to back races and fails with `Bootstrap failed: 5: Input/output error`, which leaves the service down.

Do not re-point the plist at this repository because a branch checkout could delete the script out from under launchd.
