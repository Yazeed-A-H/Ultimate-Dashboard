# Ultimate Dashboard

A customizable dashboard for Hermes Desktop and the Webapp. It follows the Hermes theme, language and direction (English and Arabic, RTL).

Cards: approvals waiting for you, running sessions, scheduled jobs (with a 7-day timeline), plan usage per provider, spare quota (big tasks you saved, shown when part of a plan is about to go unused), spend (tokens and estimated cost), the Hermes Inbox (results of scheduled jobs delivered there), your Hermes projects, services, health, machine stats, logs, agent memory, skills, tool activity, files made in sessions, Worker history, live tasks (what the main agent and each Worker are doing now), the latest result of any scheduled job you pick (Job result, add one card per job), and Quick launch shortcuts. You arrange them in views, and the layout is shared between Desktop and the Webapp. A button in the Hermes status bar shows a health light and how many approvals and questions wait for you, and in the redesigned Hermes the dashboard also opens in the side panel beside a chat.

## Install

The plugin is the `plugin/` subfolder of the repo (`Yazeed-A-H/Ultimate-Dashboard`), not the repo root. Requires Hermes 1.1.0 or later.

**Option A: install from Git.** `hermes plugins install` accepts `owner/repo/subdirectory`:

```
hermes plugins install Yazeed-A-H/Ultimate-Dashboard/plugin
```

Add `--enable` to skip the enable prompt.

**Option B: clone and link** (use this to track a checkout). Clone the repo, then link or copy its `plugin/` folder into the `plugins` folder of your Hermes home. macOS and Linux: `ln -s <clone>/plugin ~/.hermes/plugins/ultimate-dashboard`. Windows: copy the folder to `%LOCALAPPDATA%\hermes\plugins\ultimate-dashboard` (Hermes' default home on Windows; if you set `HERMES_HOME`, use that path).

Then enable it and restart the gateway. Your Hermes agent can run the enable; the restart has to come from a terminal, because Hermes does not restart its own gateway from inside a chat:

```
hermes plugins enable ultimate-dashboard
hermes gateway restart
```

A running gateway picks up a newly enabled plugin on its first request, so here the restart is a safety net; it is required after an update, because the backend module is cached (see Update). If the Machine, Files made, Workers, Spend, Activity, Memory, Skills, Job result and sync cards stay unavailable, restart. Hermes gates the backend per profile: enable the plugin in every profile that should show data (`hermes -p <profile> plugins enable ultimate-dashboard`).

In Hermes Desktop: **Capabilities → Plugins → Ultimate Dashboard** → turn on **Desktop**. If Dashboard is not in the sidebar, this switch is off.

**Check it worked:** in Hermes, open **Settings → Plugins → Ultimate Dashboard**. Under **Backend and sync** it shows **Connected**. The page appears in the sidebar as **Dashboard**, once the Desktop switch above is on.

Remote gateway: install, enable and restart on the gateway machine (the backend runs there).

## Platforms

Linux and Windows are tested by CI (GitHub-hosted runners) for each release; macOS is tested locally:

- **Backend on a running Hermes** (the stable version the official installer gives on that day): on Ubuntu (`install.sh`) and native Windows (`install.ps1`) the plugin installs, enables and validates, and its routes `/health`, `/machine`, `/files` and `/state` answer correctly (Windows file paths included).
- **Unit tests** (layout logic and backend) pass on Ubuntu (pull requests that change code; docs-only changes skip CI), Windows (each release) and macOS (local).
- **Not covered by CI:** the Desktop app and Webapp UI on Linux and Windows (the page was only exercised on macOS), and installing from Git with `hermes plugins install`.

## Update

`hermes plugins update ultimate-dashboard` (Git install), or `git pull` in your clone (linked install). Then `hermes gateway restart`, since the backend only reloads on restart.

## Disclosure: what the plugin reads, runs, stores and sends

**Network.** The plugin makes no request to any third party and has no telemetry or analytics. Its page talks only to your own Hermes gateway (Hermes RPC and the plugin's own routes). A web link in a job's output (Job result card) opens in your browser, only when you click it; images in that text are not loaded. Other outside contact is indirect, made by Hermes on the gateway machine:

- Plan usage. `model.options` answers from Hermes' own cache, and each call makes Hermes start a usage read in the background at the signed-in providers that report plan usage, except those it tried in the last 2 minutes or reads only on demand. The Providers choice on a Usage card does not limit this. For a provider that has no reading, the plugin runs `hermes usage`, and that command contacts the provider's usage endpoint (see Shell commands).
- Model lists. The same `model.options` call can make Hermes refresh its model lists and prices in the background, as opening Hermes' own model picker does.

The Usage, Spare quota and Health cards, the Usage card's settings and the Quick launch settings page call `model.options`. The model menu on that settings page is Hermes' own and makes its own `model.options` reads.

**Hermes RPC methods it calls** (through the plugin SDK, so Hermes applies its own auth):

| Method | Used for |
| --- | --- |
| `approval.pending` | List approvals waiting in running sessions |
| `approval.respond` | Answer an approval, only when you click Approve (`once`) or Reject (`deny`), for that one `request_id`. It never sends `always`. |
| `session.active_list` | Running sessions |
| `session.list` | Recent sessions (up to 60) |
| `session.create` | Only on a click, to create the chat with a model: for a Quick launch shortcut that has its own model, for a shortcut without one or Discuss on a Job result card when a default model is set here, and for a big task on the Spare quota card. Nothing is sent in that chat. |
| `cron.manage` | `list` (scheduled jobs); `pause` or `resume` for one job, only when you click the button and confirm. It never creates, edits, deletes or runs a job. |
| `session.interrupt` | Stop one running session, only when you click Stop and confirm. It also asks Hermes to keep that session's queued messages paused (`hold_queue`, see Actions). |
| `subagent.interrupt` | Stop one running Worker, only when you click Stop and confirm |
| `model.options` | Which providers are signed in, the model picker, the profile's default model for a big task, and plan usage per provider as Hermes last read it: up to 15 minutes old, or, after a failed read, the last good reading shown with its age, up to 6 hours old |
| `inbox.list` | Inbox card, the newest 50 results delivered to the Inbox: job name, time, read state and Hermes' one-line preview (up to 280 characters, masked again in the page), and the unread count. It never marks anything read; opening a result from the card opens that session, and Hermes then marks it read. |
| `projects.tree` | Projects card: name, colour, icon, last activity, session count, tokens and cost per project, and which one is active. The answer also holds folder paths, session titles and session ids, and the plugin drops them, with one exception: it keeps each project's id in memory to tell the rows apart, and for a project Hermes made from a repository folder that id is the folder's path. The id is never shown. The name shown for such a project is taken from the folder. |
| `delegation.status` | Live Worker (subagent) status, for the Workers card and for the Stop buttons on the Live tasks card |
| `mcp.servers.status` | Cached state of your MCP servers for the Services and Health cards: name, tool count and status only. It never connects to a server, and shows no URL, command or error text. |
| `cli.exec` | Runs `hermes usage` for a provider with no reading in `model.options` (below) |

It also reads, through the Desktop host (no plugin backend): `status` (gateway state, connected platforms, disk pressure, version) for the Services and Health cards and the status-bar button, and for the Hermes version before a Stop on a session (see Actions); `skills.list` for the Skills card and to offer skills in Quick launch; and `logs` for the Logs card, which shows the last lines of the `agent`, `errors`, `gateway` and `gui` logs. Log lines come back already redacted by Hermes, are masked again in the page, shown on screen only, and never stored or synced. The Health card combines `status`, `cron.manage`, `mcp.servers.status` and the same plan usage as the Usage card, so it triggers that read (`model.options`, and the command below for a provider with no reading) even if no Usage card is on the page. It stores nothing of its own. The Spare quota card reads the same plan usage, for every signed-in provider, also while it is hidden.

**Actions.** Apart from its own layout, the plugin changes something in Hermes only when you click a button: Approve or Reject on an approval (one click), and Pause, Resume or Stop (a click, then a confirm in a dialog).

- Pause and Resume send `cron.manage` with that job's id. If a run came due while the job was paused, Hermes may start it right after Resume.
- Stop on a session sends `session.interrupt` and asks Hermes to keep that session's queued messages paused; Hermes then also pauses the goal that session is working on, if it has one. If the Hermes version cannot be read within 2 seconds, the request only stops the current answer.
- Stop on a Worker sends `subagent.interrupt`.
- Each confirm sends one of these requests, and nothing is sent automatically. To stop a session, or answer an approval, in a session this window has not opened, Hermes first connects the window to it.
- Pause, Resume and Stop appear at Large and Full width only. Stop is not offered for the session open in this window, which has Hermes' own Stop; its Workers can be stopped.
- Two other clicks have an effect in Hermes: Quick launch, and Discuss on a Job result card, open a chat with text typed in it (see Quick launch), and opening a session from a card marks it read, as opening it anywhere in Hermes does.

**Shell commands.** The only command it runs is `hermes usage --provider <slug> --json`, with `slug` taken from `model.options`. It runs only for a signed-in provider that a Usage card shows or the Spare quota or Health card checks and that `model.options` gives no reading for; that includes a provider Hermes itself reads only on demand. When Hermes answers that its reading is still on the way, the plugin asks `model.options` once more after 5 seconds and runs the command only if there is still none. The command goes to `cli.exec` as an argument list (not through a shell) with a 60 second timeout. Hermes uses the sign-in it already holds for that provider, may renew its access token, and keeps the reading in its own usage cache. Providers that return no data are skipped for 60 minutes, and a card runs two at a time at most.

**Reads outside the plugin's own data** (backend `dashboard/plugin_api.py`):

- `state.db` in the Hermes home, opened **read-only**, never written, for: Files made (`MEDIA:` paths in the newest 300 assistant messages of the chosen range that name a file, subagent and tool sessions excluded; the count shows a `+` when that cap was hit); Worker history (subagent sessions); Spend (the token, estimated-cost, cost-status and model columns of `sessions`, plus session titles; no message text); and Activity (for tool results: the tool name, time, session title and an ok/failed outcome derived from the result's `exit_code`, `success`, `error`, `message` and `status` fields; never the arguments or the result text).
- Memory card: the size and modified time of `memories/MEMORY.md` and `memories/USER.md` in the Hermes home, counted in characters and entries against the limits in your Hermes memory config, plus the name of an external memory provider if one is set. The text is never returned.
- Skills card: the `last_used_at` and `created_at` dates per skill from `skills/.usage.json` in the Hermes home (read only, at most 1 MB). Counts, paths and the rest of the file are not returned.
- For each file path listed, one existence check on the gateway machine. Network (UNC) paths are not touched.
- The latest output of a scheduled job, for the Job result card: the newest `.md` file in `cron/output/<job id>/` in the Hermes home, read **only** (first 64 KB, at most one file per request). The job id must be letters, digits, `_` or `-`, and the folder must stay inside `cron/output`. Nothing there is written, run or deleted.
- Live tasks card: Hermes' own Worker delegation transcripts under `cache/delegation/live/<id>/` in the Hermes home (`manifest.json` and `task-N.log`), read **only**, never written: at most the last 256 KB of each log, and symlinks are refused. Hermes redacts credentials in these files before writing them. From them the card shows each Worker's goal (up to 500 characters), model, tool names, Hermes' one-line tool preview (up to 220 characters), ok/failed, durations and the final status. Result text, thinking and the final summary are never read into the page.
- Live tasks card, from `state.db` (read-only): for the chats involved, the chat title, tool names, times and step counts; never tool arguments or message content. To find which chat started a batch, the first message of a subagent session is compared with the goal on the gateway and is never returned.
- Machine stats with `psutil`: CPU, load, memory, uptime, disk usage of the volume holding the Hermes home, and the machine's hostname. Nothing else is read from the machine.

**What it stores.**

- The layout document at `plugin-data/ultimate-dashboard/state.json` in the Hermes home: one per Hermes profile, shared by Desktop and the Webapp, at most 256 KB. It holds views, card options, Quick launch shortcuts and big tasks (label, skill, prompt text, model), pinned job ids and your settings, including whether the status-bar button is shown.
- A copy of that document in the plugin's app storage (`ctx.storage`) on the device running Desktop or the Webapp, one for each profile and machine you used the dashboard with, plus a counter of Quick launch uses. With each copy it keeps a short hash made from the gateway machine's hostname and the path of the file the copy belongs to. The backend refuses a save meant for another file, so the layout of one profile is not written into another (a backend older than 0.7 does not check this).
- The history behind the Machine card's lines, in the same app storage: up to 60 CPU and memory readings from at most 6 hours, with the machine's hostname and the id Hermes gives its connection. It stays on that device and is never synced.
- The plugin stores no credentials and reads none itself. `hermes usage` (Shell commands above) runs on the gateway and uses the provider sign-ins Hermes already holds.

**Background activity.** The plugin starts no process of its own and calls no model. While Hermes is open it uses timers and event listeners owned by the plugin (they stop when the plugin is disabled). Hermes data is read only for what is on screen: the dashboard page or its settings, the side panel, or the status-bar button. The timers pause while the window is hidden.

- Approvals are checked at once when a session starts to wait, then every 15 seconds while a session is waiting and every minute otherwise, also with Refresh set to manual, while the Needs my approval card or the status-bar button is on screen. Only sessions that are not idle are asked, 20 at most. The list of running sessions is read at the refresh setting, never faster than every 15 seconds, and every minute with Refresh set to manual.
- Cards refresh at the interval you choose in Settings, or, with Refresh set to manual, only when you open the page or press Refresh (and on some of the events below). The Inbox is read at most once a minute and Projects at most every 2 minutes on the timer.
- Plan usage (Usage, Spare quota and Health cards) is read again every 10 minutes: `model.options`, then `hermes usage` for the providers that have no reading. With Refresh set to manual there is no timer.
- The Live tasks card asks the backend's `/live` route every 5 seconds while that route says a task runs, otherwise at the refresh setting (never faster than 15 seconds; Manually means no timer) and when chats change (`sessions.changed` below, at most once in 10 seconds), and reads the last 30 days of Workers at most every 5 minutes for the usual-duration estimate.
- The status-bar button (on by default) makes four reads, the same ones the cards use: `status`, the `cron.manage` list, `session.active_list`, and `approval.pending` for sessions that are not idle. They follow the refresh setting, the job list at most once a minute. At the default setting, with the page closed, that was measured as 6 calls in 2 minutes. With Refresh set to manual only the running sessions and the approvals are still checked, and the light turns to unknown once its last status read is more than 10 minutes old. Its timed reads pause while the window is hidden, and it reads nothing while it is not on screen (in the redesigned Hermes the status bar belongs to Advanced mode, and while it is collapsed the button is in Settings → System). The button does not check MCP servers or plan usage, so its light can be green while the Health card is not. To turn it off: **Settings → Plugins → Ultimate Dashboard → Show in the status bar**.
- An open side panel reads the same data as the page. It keeps reading while it is open, even when another page covers it, until you close its tab.
- A card set to "Only when needed" keeps reading at its usual pace while it is hidden. That is how it knows when to show.
- After a Stop, the lists that show the result are read at once and once more after 2 seconds.
- To keep your layout in sync, the plugin pulls its own `/state` route once when it loads, every 30 seconds while the dashboard page, its settings or the side panel is open, when the window regains focus if the last pull is more than 5 seconds old, shortly after a chat of another profile or machine comes to the front or the window moves to one, and after a save its backend refused.

**Gateway events.** The plugin listens to these Hermes events. An event re-reads only data that is on screen:

| Event | What the plugin does |
| --- | --- |
| `approval.request` | Re-reads the running sessions and approvals, and shows the optional "new approval" toast |
| `approval.cancelled`, `approval.settled` | Re-reads the running sessions and approvals |
| `clarify.request` | Keeps the question text of the waiting session in memory, and re-reads the running sessions |
| `clarify.settled`, `message.complete` | Clears that session's question, and re-reads the running sessions and approvals |
| `cron.changed` | Re-reads the job list, the Job result cards and the Inbox |
| `projects.changed` | Re-reads the projects |
| `subagent.spawn_requested`, `subagent.start`, `subagent.complete` | Re-reads the Live tasks card and the live Worker status, at once and then at most once a second |
| `sessions.changed` | Re-reads the running sessions while the page, its settings or the side panel is open (not for the status-bar button alone), and 10 seconds later the running sessions again with the recent sessions, the Inbox, the Live tasks card and the live Worker status, at most once in 10 seconds |

With Refresh set to manual, events do not re-read the Inbox, the projects, the recent sessions, the Live tasks card or the Worker status. Hermes sends the approval and Worker events only for sessions this window has open, Hermes Desktop asks its own questions without `clarify.request`, and the older gateway protocol does not send every event. The timed checks above still find a waiting session or approval then, later and without a toast.

**Who can see what.**

- Anyone who can sign in to your Hermes dashboard or Webapp can see, through this plugin, the session titles, file paths, scheduled job names and their latest output text (Job result card), approval commands, the Worker goals and command previews of the Live tasks card, the Inbox previews, the project names with their tokens and cost, and the machine hostname the cards show. They can change the shared layout, and with the buttons on the cards they can answer an approval, pause or resume a job, and stop a session or a Worker. The plugin adds no access check of its own beyond what the dashboard requires.
- Layout export (Settings → Layouts) copies the whole layout to your clipboard, **including the prompt text of your Quick launch shortcuts and big tasks**. Do not put secrets in prompts, and read an export before you share it.

**Quick launch** opens a new chat with the shortcut's text typed into the composer, or types it into the chat that is open now, in front of what you have written there. Nothing is sent until you press Send. When the shortcut has its own model, or a default model is set here, the new chat is created with that model (`session.create`), so it shows in your session list even if you send nothing. Discuss on a Job result card works like a shortcut without a model of its own, with the job's output as the text. To add to your text and to see that its own arrived, the plugin reads the composer of the chat it types into; it reads no other chat's composer and keeps nothing of it.

A big task on the Spare quota card opens the same way, always in a new chat, and always names the model: the task's own, else your default model here, else the profile's default (`model.options`). If Hermes cannot create the chat with it or the text cannot be typed there, a message says so and no plain chat is opened in its place. A chat that was already created then stays in your session list, empty.

## Troubleshooting

- Dashboard is not in the sidebar: the **Desktop** switch is off. Turn it on in **Capabilities → Plugins → Ultimate Dashboard**, in Desktop and in the Webapp.
- Cards say they are not available, or the page says it needs its backend: run `hermes plugins enable ultimate-dashboard` on the gateway machine, then `hermes gateway restart`. Do the same for every profile that should show data; for a named one the command is `hermes -p <profile> plugins enable ultimate-dashboard`.
- The page still shows the old version after an update: restart the gateway. The backend only reloads on restart.
- The Usage card is empty: no signed-in provider reports plan usage.
- A chat of another profile is in front, and the dashboard still shows the layout and data of the profile the window is on: that can happen on Hermes 1.1.0 to 1.1.2 (NousResearch/hermes-agent#174578, fixed in 1.1.3). A change you make then is saved in the layout you see, the one of the window's profile.

## Uninstall

`hermes plugins disable ultimate-dashboard`, then `hermes plugins remove ultimate-dashboard`, then `hermes gateway restart`. Linked install (Option B): `remove` refuses a symlink, so delete the link yourself instead (`rm ~/.hermes/plugins/ultimate-dashboard`; on Windows delete the copied folder under `%LOCALAPPDATA%\hermes\plugins`). Your layout stays in `plugin-data/ultimate-dashboard/` until you delete it.

## Licence

MIT, see `LICENSE`.
