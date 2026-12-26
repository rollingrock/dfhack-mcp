--@ module = true

local overlay = require('plugins.overlay')
local key = 'fortress_companion.session'
local name = 'overlay.fortress_companion'

local function on_map()
    if not dfhack.isMapLoaded() or not dfhack.world.isFortressMode() then return false end
    local view = dfhack.gui.getDFViewscreen(true)
    return view and view._type == df.viewscreen_dwarfmodest
end

local function warnings(data)
    local supplies, work = {}, {}
    local n = data.population
    local threats = data.visible_threats_total or #data.visible_threats
    if threats > 0 then table.insert(supplies, 'Threats '..threats) end
    if data.drinks < n then table.insert(supplies, 'Drinks '..data.drinks) end
    if data.food < n then table.insert(supplies, 'Food '..data.food) end
    if data.beds < n then table.insert(work, ('Beds %d/%d'):format(data.beds, n)) end
    if data.stressed > 0 then table.insert(work, 'Stressed '..data.stressed) end
    if data.suspendedJobs > 0 then table.insert(work, 'Suspended '..data.suspendedJobs) end
    local first, second = table.concat(supplies, ' | '), table.concat(work, ' | ')
    if first == '' then first, second = second, '' end
    if first == '' then return end
    local empty = n > 0 and (data.food == 0 or data.drinks == 0)
    return 'DFHack | '..first, second, (empty or threats>0) and COLOR_LIGHTRED or COLOR_YELLOW
end

if dfhack_flags and dfhack_flags.module then
    local Hud = defclass(nil, overlay.OverlayWidget)
    Hud.ATTRS{
        desc='Fortress companion. Visible threats, supplies, housing, stress and suspended jobs.',
        viewscreens='dwarfmode/Default',
        default_pos={x=8, y=6},
        default_enabled=true,
        frame={w=52, h=2},
        overlay_onupdate_max_freq_seconds=30,
    }

    function Hud:onInput() return false end

    function Hud:overlay_onupdate()
        self.visible = false
        local session = package.loaded[key]
        if not session or not on_map() then return end
        local ok, first, second, pen = pcall(function()
            local reply = session.read(session.root, 'overview', {})
            if not reply.state or not reply.state.identity or reply.state.ui.mode ~= 'fortress' then return end
            return warnings(reply.data)
        end)
        if not ok then
            first, second, pen = 'DFHack | Companion reading unavailable', '', COLOR_GREY
        end
        self.first, self.second, self.pen = first, second, pen
        self.visible = first ~= nil
    end

    function Hud:onRenderBody(dc)
        if not package.loaded[key] or not self.first then return end
        dc:seek(0, 0):string(self.first, self.pen)
        if self.second ~= '' then dc:seek(9, 1):string(self.second, COLOR_YELLOW) end
    end

    OVERLAY_WIDGETS = {fortress_companion=Hud}
    return
end

local function stop()
    package.loaded[key] = nil
    dfhack.onStateChange[key] = nil
end

local command = (...) or 'start'
if command == 'stop' then
    if package.loaded[key] then
        stop()
        overlay.rescan()
    end
    print('Fortress companion HUD stopped.')
    return
end
assert(command == 'start', 'Choose start or stop.')
assert(on_map(), 'Open a fortress map before starting the companion HUD.')
if package.loaded[key] and overlay.isOverlayEnabled(name) then
    print('Fortress companion HUD already active.')
    return
end

local source = debug.getinfo(1, 'S').source:gsub('\\', '/')
local root = assert(source:match('^@(.+)/companion/overlay%.lua$'), 'Run overlay.lua using its full path.')
local path = root..'/companion'
local read = assert(loadfile(path..'/sensors.lua', 't'))()
assert(dfhack.internal.addScriptPath(path, false), 'Companion path is unavailable or already registered.')
package.loaded[key] = {root=root, read=read}
local ok, err = pcall(overlay.rescan)
dfhack.internal.removeScriptPath(path)
if not ok or not overlay.isOverlayEnabled(name) then
    stop()
    error(err or 'DFHack did not enable the companion overlay.')
end
dfhack.onStateChange[key] = function(sc)
    if sc == SC_MAP_UNLOADED or sc == SC_WORLD_UNLOADED then stop() end
end
print('Fortress companion HUD active. It appears only when there are warnings.')
