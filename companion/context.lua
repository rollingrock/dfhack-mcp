local gui, maps, world = dfhack.gui, dfhack.maps, dfhack.world
local utf = dfhack.df2utf

local function optional(fn, ...)
  local ok, value = pcall(fn, ...)
  if ok then return value end
end

local function point(x, y, z)
  if x and y and z and maps.isValidTilePos(x, y, z) then
    return {x=x, y=y, z=z}
  end
end

local function cursor(pos)
  if pos then return point(pos.x, pos.y, pos.z) end
end

local function visible(x, y, z)
  return x and y and z and maps.isValidTilePos(x, y, z) and maps.isTileVisible(x, y, z)
end

local function unitInfo(u)
  if not u or dfhack.units.isHidden(u) then return end
  local x, y, z = dfhack.units.getPosition(u)
  if not visible(x, y, z) then return end
  local name = dfhack.units.getVisibleName(u)
  return {
    id=u.id, pos=point(x, y, z),
    name=name and utf(dfhack.translation.translateName(name)) or nil,
    profession=utf(dfhack.units.getProfessionName(u)),
  }
end

local function itemVisible(item)
  for _ = 1, 16 do
    if item.flags.hidden or item.flags.removed then return false end
    local holder = dfhack.items.getHolderUnit(item)
    if holder then return not dfhack.units.isHidden(holder) end
    item = dfhack.items.getContainer(item)
    if not item then return true end
  end
  return false
end

local function itemInfo(item)
  if not item or not itemVisible(item) then return end
  local x, y, z = dfhack.items.getPosition(item)
  if not visible(x, y, z) then return end
  return {
    id=item.id, pos=point(x, y, z),
    name=utf(dfhack.items.getDescription(item, 0, true)),
    forbidden=item.flags.forbid, dump=item.flags.dump,
  }
end

local function visibleJob(job)
  if not job then return false end
  local p = job.pos
  if not visible(p.x, p.y, p.z) then return false end
  local worker = dfhack.job.getWorker(job)
  return not worker or (not dfhack.units.isHidden(worker) and visible(dfhack.units.getPosition(worker)))
end

local function jobInfo(job)
  if not visibleJob(job) then return end
  return {
    id=job.id, type=df.job_type[job.job_type], name=utf(dfhack.job.getName(job)),
    suspended=job.flags.suspend, repeating=job.flags['repeat'],
    priority=job.flags.do_now, working=job.flags.working,
  }
end

local function cancellations(b)
  local reports, results = df.global.world.status.reports, {}
  for i = #reports - 1, math.max(0, #reports - 256), -1 do
    local r = reports[i]
    if r.type == df.announcement_type.CANCEL_JOB and r.flags.announcement then
      local p = r.pos
      if p.z == b.z and p.x >= b.x1 and p.x <= b.x2 and
         p.y >= b.y1 and p.y <= b.y2 and visible(p.x, p.y, p.z) then
        results[#results+1] = {id=r.id, year=r.year, time=r.time, text=utf(r.text)}
        if #results == 3 then break end
      end
    end
  end
  return results
end

local function buildingContents(b)
  local contents={}
  for _,ci in ipairs(b.contained_items or {}) do
    local item=ci.item
    if item and not item.flags.trader and itemVisible(item) and visible(dfhack.items.getPosition(item)) then
      contents[#contents+1]={id=item.id,name=utf(dfhack.items.getDescription(item,0,true)),
        built_in=item.flags.in_building,forbidden=item.flags.forbid,in_job=item.flags.in_job}
      if #contents>=40 then return {items=contents,capped=true} end
    end
  end
  if #contents>0 then return {items=contents} end
end

local function buildingInfo(b)
  if not b or not visible(b.centerx, b.centery, b.z) then return end
  local kind = df.building_type[b:getType()]
  local info = {
    id=b.id, name=utf(dfhack.buildings.getName(b)), type=kind,
    x1=b.x1, y1=b.y1, x2=b.x2, y2=b.y2, z=b.z,
  }
  if kind == 'Stockpile' then
    info.number = b.stockpile_number
    info.categories = {}
    for _, category in ipairs{
      'animals', 'food', 'furniture', 'corpses', 'refuse', 'stone', 'ammo', 'coins',
      'bars_blocks', 'gems', 'finished_goods', 'leather', 'cloth', 'wood', 'weapons',
      'armor', 'sheet',
    } do
      if b.settings.flags[category] then
        info.categories[#info.categories+1] = category
      end
    end
    info.links_only = b.stockpile_flag.use_links_only
    info.max_bins, info.max_barrels = b.storage.max_bins, b.storage.max_barrels
  else
    info.built = b:getBuildStage() == b:getMaxBuildStage()
    if kind=='Wagon' or kind=='Workshop' or kind=='Furnace' then
      info.contents=optional(buildingContents,b)
    end
    if kind == 'Workshop' or kind == 'Furnace' then
      info.queue = {}
      for _, job in ipairs(b.jobs) do
        local entry = optional(jobInfo, job)
        if entry then info.queue[#info.queue+1] = entry end
      end
      info.cancellations_at_location = optional(cancellations, b)
    end
  end
  return info
end

local function selected(getter, describe, fallback)
  local obj = optional(getter, true)
  if not obj and fallback then obj = optional(fallback, true) end
  if obj then return optional(describe, obj) end
end

local function selection()
  local s = {
    unit=selected(gui.getSelectedUnit, unitInfo),
    item=selected(gui.getSelectedItem, itemInfo),
    job=selected(gui.getSelectedWorkshopJob, jobInfo, gui.getSelectedJob),
    stockpile=selected(gui.getSelectedStockpile, buildingInfo),
    building=selected(gui.getSelectedBuilding, buildingInfo),
  }
  if s.building and s.building.type == 'Stockpile' then
    s.stockpile, s.building = s.building, nil
  end
  if next(s) then return s end
end

local function viewport(dm)
  local v = dm.Viewport.get()
  local c = v:getCenter()
  return {
    x1=v.x1, y1=v.y1, x2=v.x2, y2=v.y2, z=v.z,
    elevation=df.global.world.map.region_z + v.z - 100,
    center={x=c.x, y=c.y, z=c.z},
  }
end

local function embark(view)
  if view._type == df.viewscreen_choose_start_sitest then
    local site={stage=view.choosing_reclaim and 'reclaim' or 'site', civilizations=#view.start_civ}
    site.zoomed_in=optional(function() return view.zoomed_in end)
    site.choosing_embark=optional(function() return view.choosing_embark end)
    site.warning=optional(function() return view.choosing_embark and view.warn_flags.GENERIC end)
    return site
  end
  local info = {stage='preparation'}
  if gui.matchFocusString('setupdwarfgame/Dwarves', view) then
    info.party_size = #view.dwarf_info
    local i = view.selected_u
    if i >= 0 and i < info.party_size then
      info.dwarf_number = i + 1
      info.skill_picks_left = view.dwarf_info[i].skill_picks_left
    end
  end
  return info
end

local function popup()
  local popups = df.global.world.status.popups
  if not popups or #popups==0 then return end
  local p = popups[0]
  if p and p.text and #p.text>0 then
    local plain=p.text:sub(1,4000):gsub('%[C:%d+:%d+:%d+%]',''):gsub('%[B%]','\n')
    return {text=utf(plain),truncated=#p.text>4000}
  end
end

-- Read only the game's UI character cells. A graphical button, sprite or
-- TrueType cell need not have a character. Keep coordinates in UI units.
local function labels(result, view)
  local mode = result.mode
  if mode~='fortress' and mode~='menu' and mode~='worldgen' and mode~='embark' then return end
  if not dfhack.screen or gui.getCurViewscreen(true)~=view then return end
  for _,focus in ipairs(result.focus) do
    if focus:lower():match('^dfhack') then return end
  end
  local screen=dfhack.screen
  local width,height=screen.getWindowSize()
  if width<1 or height<1 or width*height>60000 then return end
  local x,y=screen.getMousePos()
  local rows={}
  local panel={width=width,height=height,rows=rows}
  if x and y and x>=0 and y>=0 and x<width and y<height then panel.mouse={x=x,y=y} end
  for row=0,height-1 do
    local line={}
    for col=0,width-1 do
      local pen=screen.readTile(col,row,false)
      local ch=pen and pen.ch
      -- Omit border drawing, nonprinting glyphs and empty graphic cells.
      if ch and ((ch>=33 and ch<=126) or (ch>=128 and ch<=165)) then
        line[col+1]=string.char(ch)
      else
        line[col+1]=' '
      end
    end
    local text=table.concat(line):gsub(' +$','')
    local first=text:find('%S')
    if first and text:find('[%w\128-\165]') then
      rows[#rows+1]={y=row,x=first-1,text=utf(text:sub(first))}
    end
  end
  return panel
end

local function read(include_labels)
  local view = gui.getDFViewscreen(true)
  local result = {mode='other', map_loaded=dfhack.isMapLoaded(), focus=gui.getCurFocus(true)}
  if result.map_loaded then result.paused = world.ReadPauseState() end
  if not view then return result end
  result.menu = gui.getFocusStrings(view)[1]
  local screen = view._type
  if screen == df.viewscreen_titlest then
    result.mode = 'menu'
  elseif screen == df.viewscreen_new_regionst then
    result.mode = 'worldgen'
  elseif screen == df.viewscreen_choose_start_sitest or screen == df.viewscreen_setupdwarfgamest then
    result.mode = 'embark'
    result.embark = optional(embark, view)
  elseif screen == df.viewscreen_legendsst then
    result.mode = 'legends'
  elseif screen == df.viewscreen_dungeonmodest then
    result.mode = 'adventure'
  elseif screen == df.viewscreen_dwarfmodest and result.map_loaded and world.isFortressMode() then
    result.mode = 'fortress'
    result.popup = optional(popup)
    local dm = require('gui.dwarfmode')
    result.viewport = optional(viewport, dm)
    result.mouse = cursor(gui.getMousePos())
    result.cursor = cursor(dm.getCursorPos())
    if result.cursor then
      result.cursor_source = 'keyboard'
    elseif result.mouse then
      result.cursor, result.cursor_source = result.mouse, 'mouse'
    end
    result.selection = selection()
  end
  if include_labels~=false then
    result.labels=optional(labels, result, view)
    result.help=optional(function()
      local help=df.global.game.main_interface.help
      if help.open and gui.getCurViewscreen(true)==view then
        return {open=true,context=df.help_context_type[help.context]}
      end
    end)
  end
  return result
end

return {read=read,visibleJob=visibleJob}
