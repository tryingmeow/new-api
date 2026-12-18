# Development log

## 2026-12-18 — Merge upstream rc.53 and deploy

- Committed the uncommitted tree already live in production first: `29af9609c` (chat audit re-encodes large inline images as JPEG) and `bc14dc64d` (compact icon actions in the multi-key dialog). Then merged upstream `v1.0.0-rc.53` as `a5f0dc798`; the running build reports `v1.0.0-rc.53-31-ga5f0dc798`. No schema changes upstream (no new tables, columns or migrations outside tests).
- `service/channel_select.go`: took upstream's auto-group walk (a group whose lookup fails no longer ends the walk; its error is returned only when no group yields a channel; a nil channel with no error now lets `SelectChannelForRequest` answer 404 for a model no eligible group configures, 503 otherwise) and re-applied the local retry bound on it unchanged in behavior: `priorityRetry` from the request context, a group given up once its candidate count is used, and the given-up group resumed when no other group serves the model. `model/channel_cache.go` keeps returning the candidate count around upstream's new `PickWeightedChannel`.
- `router/chat_audit_router_test.go` seeds disabled abilities: with upstream's 404 for unconfigured models, its "no 404" guard would otherwise fail without meaning a route lost the audit hook.
- Other conflicts were additive: `key_quota` next to upstream `plugin_routes` in `relaykit/dto/channel_settings.go` and the web channel form; an import union in `controller/misc.go`.
- Verified before deploy: `go build`, `go vet ./...`, `go test ./...` (all packages), `GOWORK=off go build ./...` in `relaykit`, `tokenkit`, `pluginkit`; frontend `bun check -b` and the full vitest suite (245 files, 2997 tests) under `oven/bun:1.4.4`.
- Backups in `/tmp/newapi-backups/`: `one-api-20261218-pre-rc53-final.db.gz` (online `.backup`, taken right before restart, `integrity_check` ok), `options-20261218-pre-rc53.json` (whole options table), `/api/pricing` anonymous and as the test user. Admin login needs a second factor, so the admin view of `/api/pricing` was not captured.
- Rollback points: branch `pre-upstream-sync-20261218` and image `local/new-api:rollback-20261218` (the previous `-dirty` build).
- Verified after deploy: healthy, migration clean, `journal_mode=wal`; channels, abilities, users and tokens counts and every channel status unchanged; options table byte-identical; `/api/pricing` same 232 models with identical ratios (only `enable_groups` order differs); chat completion, streaming and Claude-native `/v1/messages` returned 200 through an auto-group token (routed to `official`) and a chat token; an unknown model now returns 404; chat audit recorded each request.
- The build plus backups pushed the root disk to 94%, one point below NewAPI's 95% request guard; `make disk-clean` brought it to 88% before the restart.
- Not pushed.

## 2026-11-20 — Per-key amount caps with per-key refresh day for multi-key channels

- Channel `settings.key_quota` caps each key of a channel: every key gets an optional name, refresh day and amount (`channel_info.key_meta`, keyed by key fingerprint). Usage is tracked per key and period in `channel_key_usages`. When a key reaches its stop line, it cools to status 4. The per-minute resumer brings it back at the key's own next refresh.
- An upstream quota/credit exhaustion error (`isUpstreamQuotaExhausted`) on a capped channel cools only that key, with reason "Upstream quota exhausted", instead of auto-disabling the channel. Upstreams can credit a renewed account hours after the refresh. So a key cooled within the first 24h of its period is retried hourly through that day; a later cooling holds until the next refresh. Pause and resume notices go out at most once per period.
- The stop-line default is 100% and the warn default is 80%. A key without an amount is never capped by usage, but still cools on upstream exhaustion.
- Production channel 22 is configured through the admin API: 8 named keys, each with its own refresh day, $40 per key, stop 100%. Refresh time is server time (UTC).
- Not pushed.

## 2026-11-09 — Repoint chat audit archive from OneDrive to Google Drive (`gdrive:`)

- Repointed `/etc/newapi-audit.env`, `scripts/newapi-audit-archive`, and `docs/chat-audit-storage.md` from `e5onedrive:newapi-audit` to `gdrive:newapi-audit` (and added `--bind 0.0.0.0 --disable-http2` to `rclone_args`).
- Verified all 161 objects (`7,268,356,293` bytes) under `newapi-audit/` copied to `gdrive:newapi-audit/` with `rclone check` (`0 differences found`) and updated `/var/lib/newapi-audit/state/*.uploaded.json` remote references to `gdrive:newapi-audit/...`.
- Verified `newapi-audit-archive.service` via `make -C /home newapi-audit-archive-restart` (`status=0/SUCCESS`).

## 2026-10-30 — Merge upstream rc.47 and deploy

- Merged upstream `v1.0.0-rc.47` (`e835b1bfc`) as `e937bcfd9`; the running build reports `v1.0.0-rc.47-16-ge937bcfd9`. One conflict, in `router/task-plugin-protocol-router.go`: upstream renamed `PinTaskPluginEndpoint` to `RouteTaskPluginEndpoint` on the line where `ChatAudit()` was added; resolved by taking the rename and keeping `ChatAudit()` after rate limiting in the `openai_responses.create` chain, so `/v1/responses` stays audited (`router/chat_audit_router_test.go` guards this).
- Backup taken with the container stopped: `/home/new-api-backups/newapi-data-20261030-pre-upstream-sync.tar.gz` (whole data volume, 1.3G).
- Rollback points: branch `pre-upstream-sync-20261030` and image `local/new-api:rollback-20261030`. Restore path: tag the rollback image as `local/new-api:source`, `make newapi-stop`, restore the volume from the tarball, `make newapi-restart`.
- Verified after deploy: container healthy, migration log clean, no panics; row counts identical before/after (channels 16, abilities 710, users 2, tokens 6, logs 78645); channels 1,4,5,6,7,13,18,19,21 still enabled; `ModelRatio` for `gemini-3.8-flash` (0.375) and `gemini-3.5-flash` (0.75) unchanged; admin channel test of channel 21 with `gemini-3.5-flash` succeeded; a real `/v1/chat/completions` call (deepseek-v4-flash, token 4) returned a reply and the 2026-10-30 chat-audit file kept growing.
- The root disk hit 99-100% during the image build plus backup, and NewAPI's disk guard rejected requests until `make disk-clean` freed space.
- Not pushed.

## 2026-10-20 — Merge upstream rc.45 and cover Responses WebSocket audit

- Merged upstream `6cf0d90b5ff27f901697dddd61e0c28aba8efefc` with the local candidate-count return contract and auto-group retry state intact. Database routing now applies upstream normalized-model fallback before counting the filtered candidates, matching memory-cache routing.
- The new Responses WebSocket path records sanitized application events per turn, with separate configured request/response byte caps. A final bounded record contains frame/byte totals and terminal classification after the client terminal write and request middleware complete. Events outside an admitted turn flush at session close; headers, query credentials and upstream connection state are excluded.
- HTTP audit omits malformed/incomplete JSON rather than saving unredacted prefixes. SSE audit sanitizes each JSON data event, including credential-key variants, while retaining normal streaming content. Existing HTTP, Gemini and task-plugin hooks and encrypted archive scripts are preserved.
- Verified full migration twice on fresh databases and twice on a synthetic previous-release fixture with legacy tokens/quotas, token fingerprint uniqueness, and filtered normalized routing with cache on/off across SQLite, MySQL 8.0.46 and PostgreSQL 16.15. All root-module Go package suites passed, along with focused retry/audit/websocket regressions, the root server build, independent `relaykit` build, and frontend `build:check`.
- Audit security review references: OWASP [Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html), [Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), and [Logging — data to exclude](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude). Focused tests cover credential exclusion, malformed/truncated payloads, and per-turn capture bounds; this is not an application-wide compliance assessment.
- No deployment, production database/configuration change or remote push was performed.

## 2026-09-24 — Chat audit records `/v1/responses` again

- From the 2026-09-12 deploy until this fix, chat audit recorded nothing. Upstream `eb48396d5` (sandboxed JS plugin system) moved `POST /v1/responses` out of the relay `httpRouter` group, which carries `ChatAudit()`, into an engine-level task-plugin chain in `router/task-plugin-protocol-router.go` that never had it. The hook lines in `relay-router.go` survived the merge unchanged; the route moved out from under them. Codex traffic is almost all `/v1/responses`, so the audit directory stayed empty and no error was logged, because the middleware never ran.
- `ChatAudit()` now sits in the `openai_responses.create` chain after auth and rate limiting and before channel selection, the same position it held before the merge.
- `router/chat_audit_router_test.go` builds the engine the way `SetRouter` does and posts to every `isChatAuditPath` path, plus `/v1/embeddings` as a negative control. It fails if upstream moves a chat route out of audit again. It lives in its own file so upstream merges do not conflict on it.
- Records from 2026-09-12 to 2026-09-24 do not exist and cannot be recovered. The OneDrive archive covers 2026-08-29 to 2026-09-12.
- Rollback image: `local/new-api:pre-chataudit-fix-20260924`. Verified after deploy: container healthy, one authenticated `/v1/responses` call produced a record with request, response, token name and status 200, and no bearer key in the file.

## 2026-09-12 — Synced with upstream and shipped

- Merged `origin/main` after being 107 commits behind (upstream head `385d2dfd1`, 2026-09-11). Conflicts were confined to the selection layer — `model/ability.go`, `model/channel_cache.go`, `service/channel_select.go` and `service/channel_select_test.go` — and were resolved by taking upstream wholesale; the local retry bound is re-applied as its own commit on top. The chat-audit middleware merged untouched and both router hook points survive upstream unchanged.
- Upstream fixes this sync was worth doing for: `1751f43ee` SQLite WAL + busy timeout + `_txlock=immediate` (the pure-Go driver silently ignored `_busy_timeout=`, leaving this deployment on SQLite's 5s default), `b518d0033` bounded wait for upstream response headers (an unbounded park pinned three copies of the request body per stuck request), `9a8674425` no redundant schema migrations on restart, `6b659fd61` reasoning effort no longer implicitly remapped, `b148af80` response-injection fix in the unroutable-model error body.
- `4fc9d1f1f` rebuilds the `options` primary key and dedupes last-wins. This instance had 15 rows and 15 distinct keys, so the migration was a detected no-op: no `options_legacy_*` table was created and the hand-written `ModelRatio`/`CompletionRatio`/`CacheRatio` blobs came through byte-identical.
- `3a9f41ee8` disables `/v1/messages/count_tokens` upstream. Not a regression here: the endpoint was added upstream after this fork's base and never existed in this tree.
- Backups taken before the migrations ran, all under `/home/new-api-backups/`: `one-api-20260912-pre-upstream-sync.db.gz` (online `.backup`, WAL-safe), the three pricing blobs, `channel_affinity_setting.rules`, and `pricing-20260912-pre-upstream-sync.json` from `/api/pricing`.
- Rollback points: branch `pre-upstream-sync-20260912` and image `local/new-api:known-good-20260827`. The shipped image is also tagged `local/new-api:source-20260912`.
- Verified after deploy: container healthy, no errors in the log, `journal_mode=wal`, `/api/pricing` identical at 61 models with zero ratio changes and nothing fallen to the `37.5` fallback, `channel_affinity_setting.rules` byte-identical with both CLI rules still at `skip_retry_on_failure=false`, and the 15 channels' enable/disable state preserved (channels 8 and 11 still disabled).

## 2026-09-12 — Re-applied the group retry bound on upstream's rewritten selection layer

- Merging 107 upstream commits took `model/ability.go`, `model/channel_cache.go` and `service/channel_select.go` wholesale, which dropped the 2026-07-28 fix. The clamp it removed was back: `retry >= len(priorities)` fell to the lowest priority tier and still returned a channel, so with `RetryTimes=3` a group holding one channel burned four attempts on it before the next auto-group was reached.
- The count now comes straight out of `GetChannel` and `GetRandomSatisfiedChannel`, which return `(*Channel, int, error)`. The 2026-07-28 entry's `getChannelQuery` mechanism no longer applies: upstream rewrote `GetChannel` to filter abilities in Go, and `getChannelQuery`/`getPriority` are dead code with no callers.
- Both paths count the same filtered candidate set the selection draws from, so the count and the selection cannot disagree: the SQL path counts filtered ability rows (one row per channel within a group and model), the cache path counts the filtered candidate id list.
- Auto-group selection keeps the same two bounds as before — a group is dialled no more times than it has channels for the model, and no more than `RetryTimes+1` times — and keeps the `givenUpChannel` fallback, so a model served by a single channel in a single group keeps its full retry budget instead of losing it.
- `priorityRetry` lives on the request context rather than on `RetryParam`, because the distributor and the relay retry loop each build their own param.

## 2026-08-27 — Synced with upstream and shipped the local fork

- Merged `origin/main` into the local fork after being 114 commits behind. No textual conflicts: the merge kept both the chat-audit hooks in `router/relay-router.go` and the channel-selection changes.
- Upstream's per-token Auto groups (#6590) added a third condition for a group to count as selectable — it must carry a group ratio, not just be usable and listed in Auto. Only the auto-group test fixture relied on the old two-condition rule, so the fixture now registers ratios; the production path needed no change.
- Backed up the SQLite volume before the upstream migrations ran, to `/home/new-api-backups/newapi-data-20260827-pre-upstream-sync.tar.gz`. Taken with the container stopped, so the WAL was already checkpointed into `one-api.db`.
- Rollback points: branch `pre-upstream-sync-20260827` and image `local/new-api:rollback-20260827`.
- Verified after deploy: 33 backend packages green, migration clean, container healthy, frontend serving, and the data intact at 15 channels, 2 users, 4 tokens, 338 abilities, 15824 logs.
- `/home/makefile` gained `newapi-build` and `newapi-deploy`; `newapi-restart` on its own reuses the existing image and does not pick up source changes.

## 2026-07-28 — Group retry budget bounded by channel count

- `getChannelQuery` now returns the candidate query together with the number of channels serving the group and model, and reports a group that no longer serves the model as an ordinary no-channel result instead of `数据库一致性被破坏`.
- `GetChannel` and `GetRandomSatisfiedChannel` carry that count to the caller: a retry past the priority ladder is clamped back to the lowest priority and still returns a channel, so callers cannot infer exhaustion from a nil result.
- Auto-group selection dials a group no more times than it has channels for the model, and no more than `RetryTimes+1` times. The channel bound is checked before selection, so an exhausted group costs no attempt; the retry bound is checked after, so the current attempt still uses the group it was chosen from.
- A walk that reaches the end without finding a successor group returns to the first group it gave up on, so a model served by a single channel keeps its retries instead of losing them entirely.
- `priorityRetry` lives on the request context rather than on `RetryParam`, because the distributor and the relay retry loop each build their own param.

## 2026-07-20 — Encrypted NewAPI chat audit archive

- Added authenticated text-chat request and response audit capture for OpenAI, Anthropic, Responses, and Gemini generation endpoints.
- Excluded request headers, query strings, and non-chat binary endpoints; redacted common credential-shaped JSON fields.
- Added bounded response capture with explicit truncation metadata and support for streaming SSE responses.
- Added daily UTC JSONL files containing request, response, user, token, IP, model, channel, status, timing, and correlated request IDs.
- Added a daily systemd archive job that compresses with zstd, encrypts to a single age recipient, uploads to a dedicated OneDrive prefix, verifies remote size, and retains three UTC days locally.
- Remote deletion is intentionally absent. Local deletion requires both a successful upload marker and a fresh remote-size verification.
- By operator choice, the recovery private key is retained in the root-only gateway-pool directory and mirrored to the dedicated OneDrive audit recovery prefix.
- Verified middleware tests, a local encrypted archive/upload/decrypt smoke test, production Docker build, local health, public health, and the active systemd timer.
