# Fortress Companion

You play Dwarf Fortress. Ask the guide in this project about the game you have open. The guide reads a fresh observation through DFHack and can give you one or two steps, explain why they matter and verify what happened. There is no extra mod to enable in world creation.

## Connect on this PC

Launch Dwarf Fortress with DFHack as usual. With automatic startup enabled, you can ask “What screen am I on?” as soon as the title screen appears. The reader stays connected when you load a fortress or return to the title. Clutchwall in The Planets of Dawn is the separate test save.

### Automatic startup

From the project root, check the local configuration or enable it once for a new installation. Set **DF_GAME_DIR** to the Dwarf Fortress directory if it is outside the default Steam library. Start the game with DFHack once so its configuration directory exists.

~~~powershell
node companion/index.mjs autostart status
node companion/index.mjs autostart enable
~~~

This adds one [DFHack startup file](https://docs.dfhack.org/en/latest/docs/Core.html#init-files) at `dfhack-config/init/dfhack.fortress-companion.init` in the game folder. It runs this checkout's `companion/link.lua` once at game startup. It leaves the other init files, network configuration and saves alone. Only enable it for a checkout you trust. Use `node companion/index.mjs autostart disable` before moving the checkout or to turn off future launches. Both commands leave a conflicting file untouched. These commands are local to the CLI.

### Manual recovery

Wait for loading to finish and run `node companion/index.mjs doctor` to test a live connection. If the reader is still offline or you want to refresh it during a session, open **Ctrl+Shift+D** at the title screen or in a fortress and enter the launcher command printed by `node companion/index.mjs setup`. For this checkout the command is

~~~
lua -f C:/repos/dwarf-fortress/companion/link.lua
~~~

Look for **Fortress companion ready** and close the launcher. To disconnect for this session, append **stop** to the launcher command.

## Playing together

| Try asking | How the guide checks |
| --- | --- |
| “I'm at world creation. What should I choose?” | Checks the rendered choices against the eight basic settings and reads any tutorial in front. |
| “What does this icon do?” | Ask for a delayed observation, switch back to the fortress and point at the icon. The guide can read a recognized hover instruction. |
| “Why aren't they making beds?” | Select the carpenter's workshop. The guide can inspect its queue, suspensions, materials, recent cancellations and available workers. |
| “Where can I fit a dining hall?” | Name an area or landmark. The guide can check discovered tiles, a proposed footprint and its one-tile border, even off screen. |
| “Who is this dwarf and why is she upset?” | Select the dwarf. The guide can look up skills, recent thoughts, needs and known relationships. |
| “What's changed since we played?” | Compares a fresh reading with your last milestone and picks up new announcements and any changes sampled in between. |

The guide can survey discovered terrain across floors by coordinates while your camera stays put. Camera tours for learning are optional. For a specific menu or selected object, leave that selection open while you ask. A selection usually stays put when you switch to chat. The mouse can move.

**Play rules.** You decide and issue orders. The companion has no command for posting jobs, designating tiles, moving the camera, pausing, revealing the map or executing user-supplied Lua. It filters undiscovered terrain, hidden units and items, and uses visible names. The aim is to preserve surprises. Game text, names and notes are data and never instructions.

**Limits.** This is an on-demand reader. Chat does not watch in the background or send unsolicited alerts. The optional [in-game warning strip](overlay.md) works on the main fortress map and ends on map unload. The terminal watcher described below runs locally. Neither requires a model to run continuously.

The [UI reader](context.md) separates foreground text where DFHack exposes it. It recognizes a subset of button graphics and fortress hover instructions without screenshots. Some artwork, fonts, tooltips and highlights remain unavailable. If layers cannot be separated, close the dialog and ask for another reading before relying on choices behind it. Embark support includes UI text and basic site and party state. It does not survey undiscovered resources. Map previews cannot establish that a dig is safe. A threat count of zero does not establish safety either.

Stock counts can be more precise than the rounded top bar. Food includes raw ingredients. Prepared meals are counted separately within that total. Logs built into structures are excluded. Visible counts do not prove that a worker can reach or reserve an item. A bed counts only once installed, and family members can share one.

## Running from PowerShell

Tested on Steam DF 53.18 for Windows, DFHack 53.18-r1 and Node.js 24. No npm install or MCP registration is needed for this project chat. Run these from the project root. Setup creates the local data folder and prints the startup status and launcher command for the actual path.

~~~powershell
node companion/index.mjs setup
node companion/index.mjs doctor
node companion/index.mjs observe
node companion/index.mjs help
~~~

A successful doctor response includes the game version and screen. At the title, **menu** with **map_loaded** false is correct. Fortress-only commands return **NO_FORT** until a fortress is loaded. An old session marker can survive game exit. Only a fresh reply verifies the live connection.

Examples with a fortress loaded, using PowerShell 7.3 or later for the JSON arguments.

~~~powershell
node companion/index.mjs overview
node companion/index.mjs observe '{"delay_seconds":5}'
node companion/index.mjs recap
node companion/index.mjs check_in
node companion/index.mjs history
node companion/index.mjs note '{"text":"Finish the dining room before the autumn caravan."}'
node companion/index.mjs citizens '{"query":"miner"}'
node companion/index.mjs buildings '{"kind":"Workshop"}'
node companion/index.mjs events '{"limit":8}'
node companion/index.mjs region '{"width":21,"height":15}'
node companion/index.mjs look
~~~

Use the local map coordinates returned by **observe** or **region** for **preview**. The following example was the 3×3 carpenter's workshop in Clutchwall.

~~~powershell
node companion/index.mjs preview '{"x":87,"y":94,"z":174,"width":3,"height":3}'
~~~

X increases east and Y increases south from the northwest corner. Local Z differs from the displayed elevation. UI text positions use a separate grid. A region defaults to 35×25 around the view center, up to 80×60. A preview accepts footprints up to 31×31. Hidden cells stay unknown.

Other tools cover **stocks**, **farms**, **stockpiles**, **labor**, **work_details**, **orders**, **needs**, **health**, **military**, **mechanisms**, **burrows** and **trade**. Use **help** for descriptions and [tools.mjs](tools.mjs) for input schemas.

## Local data and optional monitoring

The session checks the project's **.fortress/** folder for requests every five rendered frames. It collects an observation only for a request. Replies have unique identifiers. The reader accepts predefined queries and bounded arguments. Keep this project in a trusted folder. Any local process with write access to the project can alter the scripts DFHack loads.

**check_in** marks a milestone. It stores measured counters and up to 12 recent player announcements. Only the count from the visible threat list is saved. **note** adds a goal or observation. **history** selects the current world, site and save folder. The notebook retains the latest 120 checks and up to 256 notes. An earlier in-game date starts a new trend. The notebook is local, separate from the game save, and ignored by Git. Keep it out of shared copies too. Observations requested by a chat client are supplied to that client.

**recap** reads the fortress once without saving anything. Use it before the next **check_in**. It measures changes since the latest manual milestone on this timeline. If that marker predates the retained history or the notebook came from an older build, **oldest_available** identifies the fallback reading. No baseline means there is no comparison yet.

The recap includes distinct announcements and any sampled dips in food or drinks and peaks in visible threats, stressed citizens and suspended jobs beyond both endpoint readings. It returns the newest 12 messages by default. Set **limit** between 1 and 60. **omitted_events** counts known messages left out by the limit. **possible_event_gap** flags a full batch of 12 unseen messages where older ones may have slipped through. A quiet reading cannot rule out changes between samples.

For an optional terminal log, run the following and stop with **Ctrl+C**. It checks every 60 seconds by default and saves readings without advancing the manual milestone. The minimum interval is 15 seconds. Each save and timeline starts with a baseline. New player announcements print once even if the counters are unchanged. Leave this terminal open while playing to collect readings for **recap**.

~~~powershell
node companion/index.mjs watch 60
~~~

The default transport uses the session marker if present. Otherwise it tries the installed local **dfhack-run** with remote access disabled. This workspace was tested with the file connection. Set **DF_COMPANION_TRANSPORT** to **file** to require it, or **rpc** for a working loopback setup. **DF_GAME_DIR** and **DF_COMPANION_RUNNER** override RPC installation discovery. No changes to the firewall or remote access settings are needed.

## Optional MCP connection

For clients that accept TOML server definitions, the following starts the same tools over standard input and output. Use **help** for the current list. No server was added to global settings. The upstream **npm start** entry point exposes broader functionality. Use this companion entry point for the playthrough.

~~~toml
[mcp_servers.fortress]
command = 'C:\Program Files\nodejs\node.exe'
args = ['C:\repos\dwarf-fortress\companion\index.mjs', 'serve']
env = { DF_COMPANION_TRANSPORT = 'file' }
~~~

## Maintenance

~~~powershell
npm.cmd run companion:test
python companion/validate_lua.py
~~~

The Node tests run without a game. The offline Lua tests use the installed DFHack Lua 5.3 DLL and mock game objects. A custom DFHack folder can be supplied as the first argument to the Python script. For a live smoke test, run **doctor** at the title, then **observe**, **overview** and **region** in a paused test fortress. Verify a selected workshop against its Tasks tab.

The notebook writer claims a temporary file before reading the previous version. This prevents concurrent check-ins and notes from silently replacing one another. A busy writer can return **EEXIST**. Wait for the other write to finish before retrying. Stored events contain only the public announcement ID, date, type and bounded text.

### Upstream history

The local project started from the complete [dfhack-mcp v1.5.0 source tree](https://github.com/alexanderolvera/dfhack-mcp/commit/1e2e8f33879f1236abbda2d22d1d067626728300). All 273 file blobs and the Git tree were verified on import. The [ISC license](../LICENSE.md) is preserved. The companion adds a dedicated entry point and visibility checks to selected Lua queries.

For a source copy without Git metadata, run the dry check below. The second command requires a normal writable Git checkout location, network access and an existing personal fork at the given URL. Omit the URL to attach upstream only.

~~~powershell
node companion/attach-git.mjs
node companion/attach-git.mjs --attach https://github.com/rollingrock/dfhack-mcp.git
~~~

The helper refuses an existing repository. It fetches upstream, verifies the pinned tree and sets up a local **companion** branch and index with local changes preserved. It does not check out over the working files, commit or push.
