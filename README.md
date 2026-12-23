# TraceLens

*AI request tracing for the AI Assistant.*

A visual debugging and monitoring tool that reconstructs how a user prompt travels through
**AGW → AGS (guardrail) → AOS → MCP servers → LLM**, plus chat attachments through **CAS**, from the
real log files on the service server.

Built for QA engineers and developers who need to answer: *what actually happened to this AI
Assistant request — and if the AI did not answer, why not?*

---

## What it does

- Reads the logs of all four services over SSH: every rotated day in each `archive/` folder plus
  the live file. Archives are read once; the live files are read **incrementally** (only the bytes
  appended since the last read), so a refresh takes ~0.1 s.
- Parses each line into a structured record and classifies it into a semantic event.
- Correlates AGW, AGS, AOS and CAS lines into one record per request using the shared
  correlation id, and folds CAS attachment fetches into the chat turn that used them.
- Draws an interactive swimlane diagram — **User · AGW · AGS · Guardrail · AOS · MCP · LLM · CAS** —
  from the **actual** event sequence.
- States the **outcome** of every turn in plain words, with a jump to the deciding step:
  answered, **AI refused to answer** (guardrail / screening judge / language / AOS / AGW), **AI
  stopped responding** (run failed, LLM error, no answer ever logged), or response stopped
  (client disconnected).
- Lists every record newest first, with outcome and type filters (with live counts), search,
  service/tool/date filters, manual refresh and auto refresh (5 s … 10 min).
- Steps through the workflow with Previous/Next (or ← / → keys) with full details per step,
  errors, token usage per LLM call, and the exact source log line(s).
- Ships a **demo mode** with synthetic sample logs (one per scenario) so the UI runs without SSH.

---

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│  web/   React 18 · TypeScript · Vite · Tailwind          │
│         React Flow diagram · Zustand store               │
└───────────────────────────┬──────────────────────────────┘
                            │  REST  (/api, same-origin via Vite proxy)
┌───────────────────────────┴──────────────────────────────┐
│  server/  Node · TypeScript · Express                    │
│    transport (SSH pool) → logStore (incremental files)   │
│    lineParser → patterns → correlate → workflow/outcome  │
└───────────────────────────┬──────────────────────────────┘
                            │  SSH (ssh2), read-only stat / find / tail
┌───────────────────────────┴──────────────────────────────┐
│  Service server 10.15.22.100:22311 — one account each    │
│   AGW agw  /home/agw/log/agw-io-core1-qa-QA-1.log + archive/
│   AGS ags  /home/ags/log/ags-io-core1-qa-ags.log  + archive/
│   AOS aos  /home/aos/agent-orchestration/logs/uvicorn.log │
│   CAS cas  /home/cas/log/cas.log                  + archive/
└──────────────────────────────────────────────────────────┘
```

| Service | Role | Log format |
| --- | --- | --- |
| **AGW** Agent Gateway | Edge: every client request (`[CLIENT-REQ]` / `[CLIENT-RES]`) | Java, `TID[corr]` |
| **AGS** Agent Governance | User context, **guardrail** (`Guard verdict=…`), refusals, approvals, AOS stream | Java, `CID[corr]` |
| **AOS** Orchestration | Screening (language check, judge), agent selection, LLM ↔ MCP loop | Python, `[TID=… CID=corr]` |
| **CAS** Chat Attachments | Upload, parsing, vision model, content guard, content fetch | Java, `TID[…]` (own ids) |

SSH credentials live only in `server/.env`. The browser never sees them and never talks to the
log server directly.

### Folder structure

```
server/src/
  config/env.ts          env loading, credentials, per-service file allow-list
  services/sshClient.ts  pooled ssh2 connections, fixed read-only commands
  services/transport.ts  stat / list / read-from-offset (SSH or local demo files)
  services/logStore.ts   archive + live file tracking, incremental reads, caching
  parser/patterns.ts     line formats + event matchers (guardrail, refusals, …)
  parser/lineParser.ts   text → LogRecord[] (Java + uvicorn formats, multi-line)
  parser/correlate.ts    correlation-id grouping, system events, CAS linking
  parser/errors.ts       error/warning detection, known-harmless warnings
  parser/workflow.ts     events → steps, outcome (answered/refused/stopped/failed)
  mock/{agw,ags,aos,cas} synthetic demo logs in the real layout
web/src/
  components/Header.tsx         refresh, auto refresh + countdown, service health
  components/LogFilters.tsx     outcome / type chips with counts, search, filters
  components/LogList.tsx        record cards with the outcome reason
  components/ExecutionHeader.tsx summary, outcome banner, raw log tabs
  components/WorkflowDiagram.tsx swimlane canvas
```

---

## Quick start

```bash
npm install          # installs both workspaces
npm run dev          # backend :4000 + frontend :5173
```

Open <http://localhost:5173>. Without `server/.env` the backend runs in **demo mode** on the
bundled sample logs.

### Connecting to the real server

`server/.env` (git-ignored) holds the real connection:

```ini
LOG_SOURCE=ssh
SSH_HOST=10.15.22.100
SSH_PORT=22311
SSH_PASSWORD=<password>      # shared by all four accounts
SSH_AGW_USER=agw
SSH_AGS_USER=ags
SSH_AOS_USER=aos
SSH_CAS_USER=cas
```

The default file locations match the server layout above; override them with
`<SERVICE>_LOG_PATH` / `<SERVICE>_ARCHIVE_DIR`. Restart the backend after changing `.env`. The first
read loads the full history (a few seconds); later refreshes only fetch what was appended.

### Production build

```bash
npm run build        # server → server/dist, web → web/dist
npm start            # runs the API from server/dist
```

Serve `web/dist` from any static host and point it at the API with `VITE_API_BASE_URL`.

---

## Configuration

All backend settings live in `server/.env` (see `server/.env.example` for the annotated list).

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `CORS_ORIGIN` | `4000` / `http://localhost:5173` | API port, allowed origins |
| `API_TOKEN` | *(empty)* | When set, `/api/logs/*` requires `x-api-key` |
| `LOG_SOURCE` | `mock` | `ssh` for the real server, `mock` for demo mode |
| `SSH_HOST` / `SSH_PORT` | `10.15.22.100` / `22311` | Log server |
| `SSH_PASSWORD` | — | Password for every account (or `SSH_<SVC>_PASSWORD` / `_PRIVATE_KEY_PATH`) |
| `SSH_<SVC>_USER` | `agw` `ags` `aos` `cas` | Account per service |
| `<SVC>_LOG_PATH` | see above | Live file (allow-listed) |
| `<SVC>_ARCHIVE_DIR` | `…/log/archive` (none for AOS) | Rotated days |
| `<SVC>_ARCHIVE_PATTERN` | `YYYY-MM-DD[-N].log$` | Which archive file names are read |
| `HISTORY_DAYS` | `0` | Days of history to load; `0` = everything |
| `LOG_TZ_OFFSET` | *(empty)* | Log server clock offset, e.g. `+06:00` |
| `STALL_AFTER_MS` | `120000` | Idle turn after this long = "AI stopped responding" |
| `ORPHAN_WINDOW_MS` | `120000` | Groups id-less service lines into one system record |
| `GROUP_GAP_MS` | `600000` | Internal gap that splits one group in two |
| `MAX_EXECUTIONS` | `0` | Ceiling on records returned; `0` = none |
| `CACHE_TTL_MS` / `MIN_REFRESH_GAP_MS` | `10000` / `2000` | Read reuse windows |
| `ERROR_PATTERNS` / `BENIGN_PATTERNS` | *(empty)* | Extra error regexes / harmless warnings to ignore |

---

## API

| Method | Route | Returns |
| --- | --- | --- |
| `POST` | `/api/auth/login` | `{email, password, remember}` → sets the session cookie |
| `POST` | `/api/auth/logout` | Clears the session cookie |
| `GET` | `/api/auth/me` | The signed-in user, or 401 |
| `GET` | `/api/health` | Liveness; per-service read status only when signed in |
| `GET` | `/api/logs/latest` | Record summaries (newest first) + facet counts |
| `POST` | `/api/logs/refresh` | Reads what was appended, then same as `latest` |
| `GET` | `/api/logs/:id` | Full record: steps, outcome, errors, tokens, raw logs |
| `GET` | `/api/logs/:id/workflow` | Steps + outcome + token summary |
| `GET` | `/api/logs/:id/errors` | Detected errors |
| `GET` | `/api/logs/:id/raw?component=AGW\|AGS\|AOS\|CAS` | Raw parsed lines |

Every `/api/logs/*` route needs a signed-in session (or `x-api-key` when `API_TOKEN` is set).

`latest` / `refresh` accept `limit`, `q`, `component`, `status` (comma list of `SUCCESS, REFUSED,
STOPPED, ERROR, PARTIAL, IN_PROGRESS`), `kind` (`CHAT, ATTACHMENT, APPROVAL, API, SYSTEM`), `tool`,
`from`, `to`.

---

## How correlation works

Every service writes the same **correlation id** for one request — AGW `TID[x]`, AGS `CID[x]`,
AOS `CID=x`, CAS `TID[x]`. Records are grouped by it (AOS's own `TID=` is union-ed in), so one
record holds the gateway, governance, guardrail, orchestration and LLM/MCP lines of one turn.

- `conversationId` spans many turns and is shown, never used to merge.
- Lines with no id (`TID[]`, `TID=- CID=-`: start-up, registry reloads, scanners) become
  per-service **Service** records instead of being glued onto a nearby request.
- CAS creates its own ids. An upload is described per `fileId`; a content fetch
  (`GET /chat-attachments/{id}/content`) is folded into the chat turn whose AOS
  `get_attachment_content` tool call it answers, so the diagram shows the CAS hop in place.
- AOS logs whole seconds while the Java services log milliseconds, so lines are ordered in phases
  (AGW in → AGS checks and opens the stream → AOS run → AGS result → AGW out) rather than by a
  naive timestamp sort.

## Outcomes — why the AI did or did not answer

| Status | Outcome | Detected from |
| --- | --- | --- |
| Success | **Answered** | AOS `Finished orchestrated run`, final `finish=stop` answer, AGS `AOS stream completed` |
| Refused | **AI refused to answer — guardrail** | AGS `Question blocked by the guard, verdict=UNSAFE categories=…` |
| Refused | **AI refused to answer — screening** | AOS `Judge said BLOCK/timeout/unreadable…`, `Screening stopped the question…`, AGS `Question blocked by AOS's screening…` |
| Refused | **AI refused to answer — language** | `Question blocked for its language, language=BANGLISH…`, `wrong_language` |
| Refused | **AI refused to answer — AOS** | `AOS refused the caller, reason=unknown_asp`, `Refusing the request (…)` |
| Refused | **Refused — no guard verdict** | `Guard gave no verdict, failing closed`, `Turn refused for want of a guard verdict` |
| Refused | **Request rejected by AGW** | AGW `[CLIENT-RES] … 401/403/429` with nothing behind it |
| Error | **AI stopped responding — run failed** | `Orchestrated run failed`, `AOS ended the turn with an error event`, `LLM call failed: …` (root cause extracted, e.g. `APITimeoutError`, `PermissionDeniedError (HTTP 403)`), model returned no text |
| Stopped | **AI stopped responding — no answer logged** | Stream/run started but nothing finished and no new line for `STALL_AFTER_MS`; says where it stalled (waiting for LLM request #n, for MCP tool X, for screening) |
| Stopped | **Response stopped — client disconnected** | AGS `Downstream client went away`, AOS `Client stopped the stream … after N characters` |
| In progress | **AI is responding…** | Recent activity, not finished yet |

The guardrail lane shows each check with its verdict: AGS guard (`SAFE` / `CONTROVERSIAL` /
`UNSAFE` + categories), AOS screening LLM calls, the judge decision, the post-answer lookup check,
and CAS's content guard on attachments.

Known-harmless warnings logged on every request (`Roles header is not JSON`, `Ignoring
X-KM-User-Agent`, `HV000271`) stay in the raw tabs but are not reported as problems; add more
with `BENIGN_PATTERNS`. **To support a new log line, add a matcher to `server/src/parser/patterns.ts`.**

---

## Using the simulator

1. The left list shows every record, newest first. The outcome chips (**Success · Refused ·
   Stopped · Error**) and type chips (**Chat · Attachment · Approval · API call · Service**) show
   live counts; Chat, Attachment and Approval are selected by default.
2. Each card states the outcome and, for anything but success, the reason.
3. Selecting a record keeps the top to one slim row (title, outcome, log tabs) so the diagram gets
   the height. Everything else lives in the **bottom panel**: the selected step's details on the
   left, and the record on the right — outcome and reason (with **Show step**), **CID** (correlation
   id; AGW `TID[…]`, AGS/AOS `CID`) and **TID** (AOS trace id), conversation, user, ASP, timings,
   per-service line counts, tools, and **attachments** (file name, type, size in KB, content-guard
   verdict and, when CAS rejected it, *why*: too large with the limit, unsupported type, unsafe
   content, too large to check, no readable content). CAS logs a file's byte size only when it
   rejects it as oversized; otherwise the size shows as "not logged by CAS".
   The step column opens with **What entered this phase** and **What exited this phase**: a
   plain-language summary of the input and the output, the logged facts on each side (verdicts,
   status codes, tokens, tool arguments, file details, reasons), and a link to the step it came
   from / goes to. Prompt, answer and file text are never logged, and the panel says so. The
   step's raw fields remain under **All logged fields**.
4. The panel starts collapsed to a one-line bar that still shows the step and the outcome. Use
   **Expand details / Collapse**, or click a node: the panel opens a little, and dragging its top
   edge ("drag to resize") shows everything. Walk the flow with **Previous / Next**, ← / →, the
   progress rail, or by clicking nodes. The URL keeps the record id (`#cid:…`), so a link reopens it.
5. **Errors (n)** lists detected problems and jumps to the failing step.
6. The **AGW / AGS / AOS / CAS / All logs** tabs show the underlying lines with highlighting.
7. **Refresh Logs** reads new lines now; **Auto refresh** repeats it on the chosen interval
   (remembered, with a countdown) and keeps the open record and step in place.

Node colours: User grey · AGW purple · AGS teal · Guardrail pink · AOS blue · MCP server green ·
MCP tool orange · LLM yellow · CAS cyan · final answer green · errors red · blocked pink.

### Giving the diagram room

The diagram is the point of the tool, so how much of the screen it gets is under your control:

| Control | What it does |
| --- | --- |
| **Fullscreen** (toolbar) or <kbd>F</kbd> | The diagram takes the whole screen, keeping its toolbar, the details panel and the step navigator. <kbd>Esc</kbd> returns. Where the browser allows it, this is real fullscreen, not just a full-window overlay. |
| Divider between diagram and details | Drag it to resize the details panel; the diagram takes the rest. <kbd>↑</kbd>/<kbd>↓</kbd> move it when focused, <kbd>Home</kbd>/<kbd>End</kbd> jump to the limits, and double-click resets. |
| Chevron on the divider | Collapses the details panel to a one-line summary of the current step, and back. |
| Panel icon beside **Log Records** | Collapses the record list to a slim rail, giving the diagram the full width. |

The divider never lets the details panel squeeze the diagram below a usable height, and the panel
size, its collapsed state and the sidebar state are remembered between sessions. On a phone the
record list always stays available and the column scrolls instead.

At 1024px and up the app is a fixed-height dashboard with the record list beside the diagram. Below
that the layout stacks — the list is capped at 45vh, the diagram gets a usable fixed height, the
column scrolls, and the step navigator sticks to the bottom — so it stays workable on a tablet or
phone.

---


---

## Security notes

- SSH credentials are read from `server/.env` only, and `.env` is git-ignored.
- The frontend never receives credentials and never connects to the log server.
- Remote reads are limited to the configured files and to archive file names matching the archive
  pattern (and `^[A-Za-z0-9._-]+$`). The only commands issued are `stat`, `find -maxdepth 1` and
  `tail -c +<int>` on those paths — no user input reaches a command string.
- Log reads are read-only — nothing is ever written to the service server.
- **Sign-in.** The app opens on a sign-in page; every `/api/logs/*` route requires a session.
  - Accounts live in `server/data/users.json` as **scrypt hashes** — no plain-text passwords
    anywhere. Add or reset one with `npm run user:add -w server -- <email> [name] [role]` (it asks
    for the password without echoing it). Removing a user from the file revokes access at once.
  - The session is an HMAC-signed, **httpOnly**, `SameSite=Lax` cookie (Secure over HTTPS): 12 h,
    or 7 days with "Keep me signed in". Set `SESSION_SECRET` in `server/.env`, or every restart
    signs everyone out.
  - Wrong email and wrong password get the same message and take the same time. 5 failures for
    one email (or 20 from one address) in 15 minutes lock it out until the window passes.
  - A session that expires mid-use returns the app to the sign-in page.
- `API_TOKEN` lets scripts and probes call `/api/logs/*` with `x-api-key` instead of a session.

---

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| "Cannot reach the simulator API" | Backend not running — `npm run dev:server` |
| A service chip shows ✕ / `authentication failed for user "…"` | Wrong user/password in `server/.env` |
| Health shows `degraded` | One service could not be read; the message names it |
| Old days missing | `HISTORY_DAYS` set, or the archive file name does not match `<SVC>_ARCHIVE_PATTERN` |
| Times shifted by hours | Set `LOG_TZ_OFFSET` to the log server's offset |
| A turn shows "stopped responding" too early/late | Tune `STALL_AFTER_MS` |
| A known line isn't on the diagram | Add a matcher in `server/src/parser/patterns.ts` |
