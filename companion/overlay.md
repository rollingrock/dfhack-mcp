# Optional fortress warnings

Open your fortress map. Press **Ctrl+Shift+D** to open the DFHack launcher, enter this command, and close the launcher.

```text
lua -f C:/repos/dwarf-fortress/companion/overlay.lua start
```

The two-line display near the upper left stays blank when there are no warnings. It refreshes about every 30 seconds on the main fortress map. Menus and other modes hide it. The display leaves the mouse, keyboard and game speed alone.

| Reading | When it appears |
| --- | --- |
| Threats | At least one visible threat. The first line turns red. No names or positions appear. |
| Drinks or food | Fewer counted units than citizens. Red means either count reached zero. |
| Beds | Fewer built beds than citizens. The numbers show beds and population. Families can share a bed. |
| Stressed | At least one citizen in one of the three highest stress categories. |
| Suspended | At least one suspended building job. Some suspensions are intentional. |

These thresholds are reminders to check supplies and working conditions. They do not predict how long your supplies will last. The display uses only counts from the local companion. It omits creature names, hidden terrain and report text. The delay between samples can miss an encounter. A blank strip does not establish safety.

To turn it off, open the launcher and run

```text
lua -f C:/repos/dwarf-fortress/companion/overlay.lua stop
```

Leaving the map ends the session. Run the start command again after loading a fortress. If the display says a reading is unavailable, return to the main map and allow another refresh. If needed, stop and restart it.

## How it works

The launcher briefly registers the companion folder as a [DFHack script path](https://docs.dfhack.org/en/stable/docs/dev/Lua%20API.html) while the [overlay framework](https://docs.dfhack.org/en/stable/docs/dev/overlay-dev-guide.html) discovers the widget. The script then removes the path. The widget requests the same local overview used by the companion. It runs in the game session without a separate process, writes no settings or save data, and issues no gameplay commands.
