# Configure VidBee MCP with a service-account credential

Quit VidBee, then run this one-time setup command:

```sh
bash ~/YeeBois/workstation-apps/VidBee/scripts/setup-vidbee-mcp.sh --install
```

Run the same command without `--install` (or with `--dry-run`) to preview the
configuration paths without creating a vault item or editing settings.

The script creates a fresh 64-character hexadecimal MCP token, sends it to
`op item create` over stdin, and creates an API Credential named
**VidBee MCP** in **BEEP_SECRETS**. Both the one-time creation and the check
use the workstation service account through the PATH `op` shim
(`OP_AGENT_BACKEND=sa`); the token never appears in an argument. It verifies the
new secret through `OP_AGENT_BACKEND=sa op read` before configuring any
harness. The script does not change service-account grants.

VidBee must be closed because its current MCP implementation caches one bearer
credential for the lifetime of the app. The script does not stop the app,
interrupt jobs, or modify the running process. It writes the new token to
VidBee's owner-only MCP credential file so the next launch accepts it.

The script backs up and merges these user-level harness configurations:

| Harness | Configuration |
| --- | --- |
| Claude Desktop | `~/.config/Claude/claude_desktop_config.json` |
| Claude Code | `~/.claude.json` |
| ChatGPT Desktop / Codex | `~/.codex/config.toml` |
| Kimi Code | `~/.kimi-code/mcp.json` |
| Grok | `~/.grok/config.toml` |
| Junie | `~/.junie/mcp/mcp.json` |
| Cursor Agent | `~/.cursor/mcp.json` |
| Muse | `~/.config/muse/settings.json` |

Kimi and Junie's paths follow their [Kimi MCP documentation](https://moonshotai.github.io/kimi-code/en/customization/mcp.html)
and [Junie MCP documentation](https://junie.jetbrains.com/docs/junie-cli-mcp-configuration.html).
The installed Muse 1.4.14-R7309.1 uses `mcpServers`, as confirmed by its CLI
help and binary settings schema. Newer [Muse documentation](https://dev.meta.ai/docs/muse-code/extending)
uses `mcp_servers`; this installer targets the installed version.

Each entry launches `~/.local/libexec/vidbee-mcp/setup.sh --bridge`. The same
single script provides the installer and a line-delimited JSON stdio bridge to
VidBee's stateless JSON HTTP MCP endpoint. There are no downloaded runtime
packages. Python 3.11+ and Bash are required.

At each bridge start, `op` resolves the saved `op://BEEP_SECRETS/<item-id>/credential`
reference through the PATH `op` shim, which chooses the backend. Desktop fallback is
disabled.
The credential is held in memory, never passed as a command argument, printed,
or copied into harness settings. VidBee's own MCP credential file and its
rollback copy necessarily contain the server credential and are owner-only.
The bridge checks the published loopback endpoint on every request, disables
HTTP proxies, and refuses redirects. VidBee must be running when clients connect.

After installing, start VidBee and verify authentication and tool discovery:

```sh
~/.local/libexec/vidbee-mcp/setup.sh --check
```

Restart or reconnect harness sessions to load the new entry. Ordinary harness
MCP enablement/trust controls still apply; the installer preserves permissions,
model defaults, and unrelated server entries. It does not start inference or
verify every harness session automatically.

Enrollment state, the nonsecret vault reference, and config backups live under
`~/.local/share/vidbee-mcp/`. A rerun reuses the created item. If service-account
verification fails, the script runs `op-doctor` once and leaves the harnesses
unchanged; the saved pending enrollment allows a retry without duplicate items.
A configuration-write failure restores files already changed, provided they
have not been edited by another process. Full original config copies and a
manifest are retained in the timestamped backup directory.

Changing the MCP token later through VidBee Settings invalidates the vault
credential too. This setup script does not silently replace or rotate the vault
item to conceal that mismatch.

Tests use disposable homes, a stub `op` command, and a local HTTP
fixture. They do not create real credentials or change your live harness files:

```sh
python scripts/test-setup-vidbee-mcp.py
```

## Social profile mapping and gallery downloads

The Desktop MCP server exposes the same profile managers and authenticated
sessions as the application. `get_social_profile` returns categories and counts
for Facebook, X, TikTok, RedGIFs, VSCO, Threads, Pinterest and Snapchat. Start a
category with `map_social_profile`, poll `get_social_profile`, and follow
`nextOffset` on category item pages before claiming the complete map was read.
`stop_social_profile` retains collected items. Download up to 100 mapped IDs per
`download_social_profile_items` call; inspect the persistent queue using
`list_tasks` and `get_task`, and cancel downloads with `manage_task`.

Instagram uses `list_instagram_profiles`, `inspect_instagram_profile`,
`stop_instagram_profile` and `download_instagram_profile`. Omit `categories` from
inspection to read current progress; supply categories to scan them. The scan
call returns at once while the map runs. Poll without `categories` until
`mapping` is absent, then read the `state` and `errorCode` of each category. Stop
a map with `stop_instagram_profile`. With `wait=true` the call waits for the end
of the map instead, and cancelling the request cancels the map. OnlyFans and Fansly
use `list_browser_profiles`, `browser_profile_command` (get/open/map/stop) and
`download_browser_profile`; login remains in their dedicated Desktop browser
sessions and mapped locked/DRM states retain the existing download restrictions.

Use `inspect_social_media` and `download_social_media` for supported X, Reddit and
TikTok collections, including media/date/post filters. Other gallery-dl URLs use
`download_media`, which already selects the Desktop gallery executor. Credentials,
raw downloader flags and runtime settings are never accepted by these social
tools. Download destinations must be absolute paths. A client connected before an
upgrade may need to reconnect to refresh its tool inventory.

## Party library health and missing downloads

Use `get_party_health` to read mapped post counts, source breakdowns and scan
progress. Combine `partyId`, `accountId`, `listing`, `mappedId` and `itemId` to
narrow the scope. Omitting all five covers the entire library. The `state`
filter affects the rows and total only. Page with `offset` and `limit` (default
50, maximum 100).

To check local files, call `scan_party_health` with `action` set to `start`,
`pause` or `resume`. Poll `get_party_health` for progress. Scanning leaves the
download queue unchanged.

Call `preview_party_recovery` with the intended scope before queuing any
downloads. Review the task counts with the user. The eligible count includes
previously failed recoveries that can be retried. After confirmation, pass
only the returned `token` to `apply_party_recovery`. The token is single-use.
If it expires, preview again and confirm the new selection. Check the returned
admitted, skipped and failed counts. The separate `run_party_recovery` tool
handles library backups and restores.

## Party download batches

Use the sources in `get_party_health` to choose parties, accounts and listings.
Call `preview_party_downloads` with all five fields. For example, this selects
new videos from one party's posts.

```json
{
  "partyIds": ["party-id"],
  "accountIds": [],
  "listings": ["posts"],
  "policy": "new",
  "media": "video"
}
```

Each empty array accepts every value for that field. The three filters apply
together. Choose `new` for never-downloaded posts, `missing` for confirmed
loss, `partial` for incomplete galleries or `all` for outstanding work.
Use `media: "all"` to include mixed and unknown posts alongside images and
videos. The `image` and `video` filters select whole matching posts.

Preview stores a temporary selection and leaves the download queue unchanged.
Review eligible, excluded, duplicate and unavailable counts, known bytes,
unknown sizes and free space at each destination. After confirmation, pass
only the returned `token` to `start_party_downloads`. A stale or reused token
requires a fresh preview and confirmation.

Read progress and pause reasons with `list_party_download_batches` using
`{}` or a single `partyId`. Pass the batch `id` and an `action` to
`control_party_downloads`. Use `pause` or `cancel` to stop further admissions.
Tasks already queued stay in the download queue. Use `resume` to continue a
paused batch or `retry` to try failed downloads again.

A batch pauses with the reason `repeated` after five posts of one site failed in
a row for the same reason, for example a browser check. Read the error of a
failed post with `get_task`, solve it with the user, then use `retry`.

## Design servers in this repository

Separately from VidBee's own server, the repository configures two design servers
for agents that open it. Neither needs a key or the setup script above.

| Server | What it does | How it connects |
| --- | --- | --- |
| `ui-skills` | Finds and reads interface skills with `list_skills` and `get_skill` ([UI Skills](https://www.ui-skills.com/llms.txt)) | `https://www.ui-skills.com/mcp`, no sign-in |
| `paper` | Reads and edits designs on the [Paper](https://paper.design/docs/mcp) canvas | `~/.paper/bin/paper mcp`, installed by Paper Desktop |

| Harness | Configuration |
| --- | --- |
| Claude Code, Kimi Code, Muse | `.mcp.json` |
| Codex | `.codex/config.toml` |
| Cursor Agent | `.cursor/mcp.json` |
| Grok | `.grok/config.toml` |
| Junie | `.junie/mcp/mcp.json` |
| OpenCode | `opencode.jsonc` |

Kimi Code and Muse read the repository's `.mcp.json` only after you trust the
folder.
Cursor asks each machine to approve a server once with
`cursor-agent mcp enable ui-skills` and `cursor-agent mcp enable paper`.
Antigravity reads user-level settings only, so run
`agy mcp add --type http ui-skills https://www.ui-skills.com/mcp` once per
machine. Paper Desktop adds its own entry there. On a machine without Paper
Desktop only the `paper` server fails to start.
