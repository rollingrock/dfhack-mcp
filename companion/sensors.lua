return function(root,action,p)
local path = root .. '/src/dfhack-queries/'
local context = assert(loadfile(root..'/companion/context.lua','t'))()
local utf = dfhack.df2utf
local function textify(value)
  if type(value)=='string' then return utf(value) end
  if type(value)~='table' then return value end
  local out = {}
  for k,v in pairs(value) do out[k] = textify(v) end
  return out
end

local function visible(x,y,z)
  return x and y and z and dfhack.maps.isValidTilePos(x,y,z) and dfhack.maps.isTileVisible(x,y,z)
end

local function visibleItem(item)
  if item.flags.hidden or item.flags.removed then return false end
  if not visible(dfhack.items.getPosition(item)) then return false end
  local current = item
  for i=1,16 do
    if current.flags.hidden or current.flags.trader then return false end
    local holder = dfhack.items.getHolderUnit(current)
    if holder then return dfhack.units.isCitizen(holder) and not dfhack.units.isHidden(holder) end
    current = dfhack.items.getContainer(current)
    if not current then return true end
  end
  return false
end

local function visibleUnit(u)
  return u and not dfhack.units.isHidden(u) and visible(dfhack.units.getPosition(u))
end

-- isDanger can also describe a visitor with a secret identity.
local function overtDanger(u)
  local units=dfhack.units
  return units.isInvader(u) or units.isAgitated(u) or units.isGreatDanger(u)
end

local function visibleBuilding(b)
  return b and visible(b.centerx,b.centery,b.z)
end

local function citizenName(u)
  local name = dfhack.units.getVisibleName(u)
  local label = name and dfhack.translation.translateName(name)
  if label and label~='' then return label end
  return dfhack.units.getProfessionName(u)
end

local cache = {}
local function loadHelper(name)
  if name=='lever' then return {} end
  if cache[name] then return cache[name] end
  local modules = {mcp_readTerrain=true,mcp_unitVisibility=true,mcp_gameDate=true,mcp_identity=true}
  assert(modules[name], 'Unknown helper')
  local env = setmetatable({reqscript=loadHelper, dfhack_flags={module=true}}, {__index=_G})
  assert(loadfile(path .. name .. '.lua','t',env))()
  cache[name]=env
  return env
end

local function query(name,...)
  local result
  local function resolve(key)
    if key=='mcp_jsonOut' then return {emit=function(t) result=t end} end
    return loadHelper(key)
  end
  local env = setmetatable({reqscript=resolve,companion_visible=visibleItem,
    companion_name=citizenName,companion_building_visible=visibleBuilding,
    companion_unit_visible=visibleUnit,companion_danger=overtDanger}, {__index=_G})
  assert(loadfile(path .. 'mcp_' .. name .. '.lua','t',env))(...)
  assert(result and not result.error, result and result.error or 'Missing sensor result')
  assert(not result.fog_of_war or result.fog_of_war=='applied','Fog filter required')
  return result
end

local function events(limit)
  local list, reports = {}, df.global.world.status.reports
  for i=#reports-1,math.max(0,#reports-2048),-1 do
    local r = reports[i]
    if r.flags.announcement then
      list[#list+1] = {id=r.id,year=r.year,tick=r.time,type=df.announcement_type[r.type],text=r.text}
      if #list >= limit then break end
    end
  end
  return list
end

local function relationships(edges)
  local names, result = {}, {}
  for _,u in ipairs(dfhack.units.getCitizens(true,true)) do
    if visibleUnit(u) then names[u.id]=citizenName(u) end
  end
  local function known(edge)
    if edge and names[edge.unit_id] then
      return {unit_id=edge.unit_id,name=names[edge.unit_id],relation=edge.relation}
    end
  end
  result.spouse=known(edges.spouse)
  for _,key in ipairs{'parents','children','friends','grudges'} do
    local list={}
    for _,edge in ipairs(edges[key] or {}) do
      local row=known(edge)
      if row then list[#list+1]=row end
    end
    result[key]=list
  end
  return result
end

local function residents(p)
  local all, total = {}, 0
  for _,u in ipairs(dfhack.units.getCitizens(true,true)) do
    if visibleUnit(u) then
      local job = u.job.current_job
      local name = citizenName(u)
      local profession = dfhack.units.getProfessionName(u)
      if p.unit_id and u.id == p.unit_id then
        local info = query('citizen', tostring(u.id))
        for _,facet in ipairs(info.personality.extremes) do facet.value=nil end
        for _,thought in ipairs(info.thoughts) do thought.severity=nil end
        return {unit_id=u.id,name=name,profession=profession,age=math.floor(dfhack.units.getAge(u)),
          stress=info.stress and {level=info.stress.level},
          skills=info.skills,personality=info.personality,thoughts=info.thoughts,
          preferences=info.preferences,relationships=relationships(info.relationships or {})}
      end
      local key = string.lower(utf(name .. ' ' .. profession))
      if not p.query or key:find(string.lower(p.query),1,true) then
        total = total + 1
        if total > (p.offset or 0) and #all<50 then
          local x,y,z = dfhack.units.getPosition(u)
          all[#all+1]={unit_id=u.id,name=name,profession=profession,
            job=job and df.job_type[job.job_type] or 'idle',
            position=visible(x,y,z) and {x=x,y=y,z=z} or nil,
            stress_category=dfhack.units.getStressCategory(u)}
        end
      end
    end
  end
  if p.unit_id then return {error='No matching visible citizen',code='NOT_FOUND'} end
  return {citizens=all,total=total,offset=p.offset or 0}
end

local function buildings(p)
  local total,rows,beds,suspended=0,{},0,0
  for _,b in ipairs(df.global.world.buildings.all) do
    local x,y,z=b.centerx,b.centery,b.z
    if visible(x,y,z) and (p.z==nil or p.z==z) then
      local kind=df.building_type[b:getType()]
      local built=b:getBuildStage()==b:getMaxBuildStage()
      if kind=='Bed' and built then beds=beds+1 end
      local stalled,queued=0,0
      for _,job in ipairs(b.jobs) do
        if context.visibleJob(job) then
          queued=queued+1
          if job.flags.suspend then stalled=stalled+1 end
        end
      end
      suspended=suspended+stalled
      if not p.summary and (not p.kind or string.lower(kind):find(string.lower(p.kind),1,true)) then
        total=total+1
        if total>(p.offset or 0) and #rows<80 then
          rows[#rows+1]={id=b.id,kind=kind,name=dfhack.buildings.getName(b),
            built=built,suspended=stalled,queued=queued,x1=b.x1,y1=b.y1,x2=b.x2,y2=b.y2,z=z}
        end
      end
    end
  end
  return {buildings=rows,total=total,beds=beds,suspended=suspended,offset=p.offset or 0}
end

local function overview()
  local stocks=query('stocks')
  local needs=query('unmetNeeds')
  local b=buildings{summary=true}
  local stressed,visible_threats,population,threat_count=0,{},0,0
  for _,u in ipairs(dfhack.units.getCitizens(true,true)) do
    if visibleUnit(u) then
      population=population+1
      if dfhack.units.getStressCategory(u)<=2 then stressed=stressed+1 end
    end
  end
  for _,u in ipairs(df.global.world.units.active) do
    if not dfhack.units.isHidden(u) and dfhack.units.isActive(u) and not dfhack.units.isDead(u)
        and not dfhack.units.isCitizen(u) and not u.flags1.caged and not u.flags1.chained
        and overtDanger(u) then
      local x,y,z=dfhack.units.getPosition(u)
      if visible(x,y,z) then
        threat_count=threat_count+1
        if threat_count<=20 then
          visible_threats[#visible_threats+1]={name=citizenName(u),x=x,y=y,z=z}
        end
      end
    end
  end
  return {population=population,drinks=stocks.counts.drink,food=stocks.counts.food,
    prepared_meals=stocks.counts.prepared_meals,wood=stocks.counts.wood,beds=b.beds,stressed=stressed,
    unmetNeeds=needs.dwarves_with_unmet_need,suspendedJobs=b.suspended,events=events(12),
    visible_threats=visible_threats,visible_threats_total=threat_count>20 and threat_count or nil,
    labor=query('jobsAndLabor'),care=query('injuriesAndHealth')}
end

local function region(p,ui)
  local anchor=ui.viewport and ui.viewport.center or ui.cursor
  local m=df.global.world.map
  local w,h=p.width or 35,p.height or 25
  local x=p.x or (anchor and math.max(0,anchor.x-math.floor(w/2)))
  local y=p.y or (anchor and math.max(0,anchor.y-math.floor(h/2)))
  local z=p.z or (ui.viewport and ui.viewport.z) or (anchor and anchor.z)
  if not x or not y or not z or x<0 or y<0 or z<0 or x>=m.x_count or y>=m.y_count or z>=m.z_count then
    return {error='Missing viewport or invalid map coordinates',code='INVALID_REGION'}
  end
  local ex,ey=math.min(x+w-1,m.x_count-1),math.min(y+h-1,m.y_count-1)
  local result=query('tileRegion',tostring(z),tostring(x),tostring(y),tostring(ex),tostring(ey))
  result.elevation=m.region_z+z-100
  result.designations={}
  for yy=y,ey do
    for xx=x,ex do
      if visible(xx,yy,z) then
        local d=dfhack.maps.getTileBlock(xx,yy,z).designation[xx%16][yy%16]
        if d.dig~=df.tile_dig_designation.No and #result.designations<250 then
          result.designations[#result.designations+1]={x=xx,y=yy,type=df.tile_dig_designation[d.dig]}
        end
      end
    end
  end
  return result
end

local function look(p,ui)
  local pos=p.x and p or ui.cursor
  if not pos then return {error='Point at a tile or provide x, y and z.',code='NO_CURSOR'} end
  local x,y,z=pos.x,pos.y,pos.z
  if not visible(x,y,z) then return {error='Tile is not visible.',code='NOT_VISIBLE'} end
  local block=dfhack.maps.getTileBlock(x,y,z)
  if not block then return {error='Tile is not visible.',code='NOT_VISIBLE'} end
  local d=block.designation[x%16][y%16]
  local tile=df.tiletype.attrs[block.tiletype[x%16][y%16]]
  local res={x=x,y=y,z=z,shape=df.tiletype_shape[tile.shape],material=df.tiletype_material[tile.material],
    outside=d.outside,light=d.light,designation=df.tile_dig_designation[d.dig],
    units={},buildings={},ground_items={},fog_of_war='applied'}
  if d.flow_size>0 then res.liquid={type=d.liquid_type and 'magma' or 'water',depth=d.flow_size} end
  local function here(pt) return pt.x==x and pt.y==y and pt.z==z end
  for _,u in ipairs(df.global.world.units.active) do
    if here(u.pos) and visibleUnit(u) and dfhack.units.isActive(u) and not u.flags1.caged then
      res.units[#res.units+1]={id=u.id,name=citizenName(u),profession=dfhack.units.getProfessionName(u)}
      if #res.units>=40 then res.units_capped=true; break end
    end
  end
  for _,b in ipairs(df.global.world.buildings.all) do
    if b.z==z and x>=b.x1 and x<=b.x2 and y>=b.y1 and y<=b.y2 and visibleBuilding(b)
        and dfhack.buildings.containsTile(b,x,y) then
      res.buildings[#res.buildings+1]={id=b.id,name=dfhack.buildings.getName(b),type=df.building_type[b:getType()]}
    end
  end
  for _,id in ipairs(block.items or {}) do
    local item=df.item.find(id)
    if item and item.flags.on_ground and here(item.pos) and visibleItem(item) then
      res.ground_items[#res.ground_items+1]={id=id,name=dfhack.items.getDescription(item,0,true),forbidden=item.flags.forbid}
      if #res.ground_items>=40 then res.items_capped=true; break end
    end
  end
  return res
end

local simple={stocks='stocks',needs='unmetNeeds',health='injuriesAndHealth',labor='jobsAndLabor',
  military='military',farms='farming',stockpiles='stockpiles',trade='trade',
  mechanisms='mechanisms',burrows='burrows',work_details='workDetail',orders='workOrder'}

local function read()

  local state={dfhack_version=dfhack.getDFHackVersion(),df_version=dfhack.getDFVersion(),
    world_loaded=dfhack.isWorldLoaded(),map_loaded=dfhack.isMapLoaded()}
  state.ui=context.read(action=='observe')
  if state.ui.mode=='fortress' then
    state.clock=loadHelper('mcp_gameDate').current()
    local id=loadHelper('mcp_identity').read(true)
    local title=id.world_name and (id.world_name.english or id.world_name.dwarven)
    local site=id.site_name and (id.site_name.english or id.site_name.dwarven)
    state.identity={world=title and utf(title),site=tostring(id.site_id),
      save=title and id.site_id and id.site_id>=0 and id.save_folder and utf(id.save_folder) or nil}
    state.fort_name=site and utf(site)
  end
  if action=='observe' then return state end
  if not state.identity then return {error='Load a fortress and return to its map.',code='NO_FORT',state=state} end
  local result
  if action=='overview' then result=overview()
  elseif action=='events' then result={events=events(p.limit or 20)}
  elseif action=='citizens' then result=residents(p)
  elseif action=='buildings' then result=buildings(p)
  elseif action=='look' then result=look(p,state.ui)
  elseif action=='region' then result=region(p,state.ui)
  elseif action=='orders' then result=query('workOrder','list',p.after and tostring(p.after) or '')
  elseif action=='work_details' then result=query('workDetail','list')
  elseif simple[action] then result=query(simple[action])
  else error('Unknown observation') end
  if result.error then return result end
  return {state=state,data=textify(result)}
end
return read()
end
