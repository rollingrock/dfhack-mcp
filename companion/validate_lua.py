"""Offline bridge smoke test. Run with Python 3 and the path to a DFHack install."""

import argparse
import ctypes as c
import json
import os
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT = Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Steam/steamapps/common/DFHack"


def run_lua(library, source):
    dll = c.CDLL(str(library))
    ptr, integer, string = c.c_void_p, c.c_int, c.c_char_p

    def bind(name, msvc_signature, result, *args):
        try:
            fn = getattr(dll, name)
        except AttributeError:
            fn = getattr(dll, f"?{name}@@{msvc_signature}")
        fn.restype, fn.argtypes = result, args
        return fn

    create = bind("luaL_newstate", "YAPEAUlua_State@@XZ", ptr)
    close = bind("lua_close", "YAXPEAUlua_State@@@Z", None, ptr)
    openlibs = bind("luaL_openlibs", "YAXPEAUlua_State@@@Z", None, ptr)
    load = bind("luaL_loadstring", "YAHPEAUlua_State@@PEBD@Z", integer, ptr, string)
    call = bind("lua_pcallk", "YAHPEAUlua_State@@HHH_JP6AH0H1@Z@Z", integer,
                ptr, integer, integer, integer, c.c_ssize_t, ptr)
    read = bind("lua_tolstring", "YAPEBDPEAUlua_State@@HPEA_K@Z", string, ptr, integer, ptr)
    state = create()
    if not state:
        raise MemoryError("Could not initialize Lua")
    try:
        openlibs(state)
        status = load(state, source.encode()) or call(state, 0, 1, 0, 0, None)
        output = read(state, -1, None)
        if status or output is None:
            raise RuntimeError((output or b"No Lua result").decode(errors="replace"))
        return output.decode()
    finally:
        close(state)


FIXTURE = r"""
for _,path in ipairs(files) do assert(loadfile(path, 't')) end
function mkmodule() return setmetatable({}, {__index=_G}) end
function defclass() return {} end
local function none() end
local function value(s) return s end
local function name(o) return o.name end
local function position(o) return o.pos.x,o.pos.y,o.pos.z end
local loaded,screen = false,{_type='title',focus='title'}
local chosen,building,item,keyboard,job
local visible,hidden = {x=0,y=0,z=2},{x=1,y=0,z=2}
local world = {
  map={region_z=104,x_count=2,y_count=1,z_count=3}, world_data={name='Test World'},
  cur_savegame={save_dir='test'}, buildings={all={}}, items={other={IN_PLAY={}}},
  status={reports=setmetatable({
    [0]={id=1,type=8,pos=visible,flags={announcement=false},text='SECRET'},
    [1]={id=2,type=8,pos=visible,flags={announcement=true},text='Needs barrels'},
    [2]={id=3,type=8,pos=visible,flags={announcement=false},text='SECRET'},
  }, {__len=function() return 3 end})},
}
local block = {
  designation={[0]={[0]={hidden=false,flow_size=0,dig=0}},
               [1]={[0]={hidden=true,flow_size=7,liquid_type=true,dig=1}}},
  tiletype={[0]={[0]=0},[1]={[0]=0}},
}
local citizen={id=7,alias='M\129ller',name='SECRET',pos=visible,inventory={},job={},status={}}
local unseen={id=8,alias='SECRET',sneaking=true,pos=visible,inventory={},job={},status={}}
world.units={active={unseen,{id=9,alias='Wolf',pos=visible,flags1={}}}}
df={
  global={world=world,plotinfo={site_id=66,civ_id=4},cur_year=100,cur_year_tick=50,gamemode=1},
  game_mode={DWARF=1},world_site={find=function() return {name='Test Fort'} end},
  historical_entity={find=none},viewscreen_titlest='title',viewscreen_dwarfmodest='fort',
  viewscreen_choose_start_sitest='site',viewscreen_setupdwarfgamest='setup',
  viewscreen_new_regionst='worldgen',viewscreen_legendsst='legends',viewscreen_dungeonmodest='adv',
  building_type={[1]='Workshop',[2]='Stockpile'},job_type={[3]='BrewDrink'},item_type={},
  announcement_type={CANCEL_JOB=8,[8]='CANCEL_JOB'},tile_dig_designation={No=0,[1]='Default'},
  tiletype_shape={[0]='FLOOR'},tiletype={attrs={[0]={shape=0,material=0}}},tiletype_material={[0]='STONE'},
}
for i,t in ipairs{'FOOD','MEAT','FISH','CHEESE','EGG','PLANT','PLANT_GROWTH','DRINK'} do
  df.item_type[t],df.item_type[i-1],df.item_type._last_item=i-1,t,i-1
end
dfhack={
  getDFHackVersion=function() return '53.18-r1' end,getDFVersion=function() return '53.18' end,
  isMapLoaded=function() return loaded end,isWorldLoaded=function() return loaded end,
  df2utf=function(s) return (s:gsub('\129','ü')) end,
  gui={
    getDFViewscreen=function() return screen end,getCurFocus=function() return {'dfhack/test'} end,
    getFocusStrings=function(v) return {v.focus} end,getSelectedJob=function() return job end,getSelectedWorkshopJob=none,
    getMousePos=function() return visible end,getSelectedBuilding=function() return building end,
    getSelectedUnit=function() return chosen end,getSelectedItem=function() return item end,
    getSelectedStockpile=none,
  },
  maps={
    isValidTilePos=function(x,y,z) return x>=0 and x<2 and y==0 and z==2 end,
    isTileVisible=function(x) return x==0 end,getTileBlock=function() return block end,
  },
  world={ReadPauseState=function() return true end,isFortressMode=function() return true end},
  units={getPosition=position,isHidden=function(u) return u.sneaking or false end,
    isChild=none,isBaby=none,isActive=function() return true end,isDead=none,
    isCitizen=function(u) return u==citizen or u==unseen end,isDanger=function() return true end,
    isInvader=none,isAgitated=function(u) return u.id==9 end,isGreatDanger=none,
    getVisibleName=function(u) return u.alias end,getProfessionName=function() return 'Planter' end,
    getCitizens=function() return {citizen,unseen} end,getStressCategory=function() return 5 end},
  translation={translateName=value},buildings={getName=name},job={getName=name,getWorker=none},
  items={getDescription=name,getPosition=position,getHolderUnit=none,getContainer=function(i) return i.container end},
}
package.loaded['gui.dwarfmode']={getCursorPos=function() return keyboard end,
  Viewport={get=function() return {x1=0,y1=0,x2=1,y2=0,z=2,getCenter=function() return hidden end} end}}
local json=require('json')
local bridge=assert(loadfile(root..'/companion/bridge.lua'))
local lines={}
function print(line) lines[#lines+1]=line end
local function check(action, body, raw)
  local hex=raw or ((body or '{}'):gsub('.',function(s) return ('%02x'):format(s:byte()) end))
  local n=#lines
  bridge(root,action,hex)
  assert(#lines==n+1, action..' must produce one frame')
  local text=assert(lines[#lines]:match('^FORTRESS_JSON (.+)$'),action)
  assert(not text:find('SECRET',1,true),action..' leaked hidden information')
  local result=json.decode(text)
  if not raw and result.code=='SENSOR_ERROR' then error(action..' failed: '..result.error) end
  return result
end
assert(check('observe').ui.mode=='menu')
dfhack.gui.getCurViewscreen=function() return screen end
dfhack.gui.getCurFocus=function() return {screen.focus} end
dfhack.screen={getWindowSize=function() return 30,3 end,getMousePos=function() return 2,1 end,
  readTile=function(x,y,map)
    assert(map==false)
    if y==1 then return {ch=('  Create new world'):byte(x+1) or 0} end
  end}
local labels=check('observe').ui.labels
assert(labels.mouse.x==2 and #labels.rows==1 and labels.rows[1].text=='Create new world')
assert(labels.rows[1].x==2 and labels.rows[1].y==1)
screen.focus='dfhack/gui/launcher'
assert(not check('observe').ui.labels)
screen.focus='title'
assert(check('region').code=='NO_FORT')
assert(check('observe',nil,'not-hex').code=='SENSOR_ERROR')
assert(check('observe',nil,'a').code=='SENSOR_ERROR')
do
  local original=dfhack.screen
  local help={open=true,context=0,header='Welcome'}
  df.global.game={main_interface={help=help}}
  df.help_context_type={[0]='WORLD_GEN_MESSAGE'}
  screen={_type='worldgen',focus='new_region/Basic'}
  local foreground='process is complete, you can prepare a group'
  local composite=foreground:gsub('is complete','isgcomplete'):gsub(' a group','iahgroup')
  local top={}
  local width,height=70,3
  for i=1,#foreground do
    if foreground:byte(i)~=32 then top[((i+9)*height+1)*8]=foreground:byte(i) end
  end
  df.global.gps={dimx=width,dimy=height,top_in_use=true,screen_top=top}
  dfhack.screen={
    getWindowSize=function() return width,height end,
    getMousePos=function() return -1,-1 end,
    readTile=function(x,y,map)
      assert(map==false)
      local line=y==1 and ('Very low  '..composite) or ''
      return {ch=line:byte(x+1) or 0}
    end,
  }
  local ui=check('observe').ui
  assert(ui.help.header=='Welcome' and ui.help.context=='WORLD_GEN_MESSAGE')
  local rows=ui.labels.rows
  assert(#rows==1 and rows[1].layer=='top' and rows[1].x==10 and rows[1].y==1)
  assert(rows[1].text==foreground and not ui.labels.mouse and not ui.worldgen)
  help.open=false
  rows=check('observe').ui.labels.rows
  assert(#rows==2 and rows[1].text==foreground and rows[2].layer=='base')
  assert(rows[2].text:match('^Very low') and not rows[2].text:find('process'))
  help.open=true
  df.global.gps.dimy=height+1
  assert(check('observe').ui.labels.layers_unresolved)
  df.global.gps=nil
  help.open=false
  local options={'world_size','history','civ_num','site_cap','beast','savagery','real_world_extinct','minerals'}
  for _,name in ipairs(options) do screen['simple_'..name]=2 end
  screen.simple_world_size=3
  screen.simple_minerals=4
  df.global.init={texpos_selected_intro_button={[0]=92},texpos_unselected_intro_button={[0]=91},
                  texpos_left_arrow_button={[0]=83},texpos_right_arrow_button={[0]=84}}
  width,height=60,#options*4+2
  local captions={'Tiny','Small','Medium','Large','Huge'}
  local selected={3,2,2,2,2,2,2,4}
  dfhack.screen.inGraphicsMode=function() return true end
  dfhack.screen.readTile=function(x,y,map)
    assert(map==false)
    local row,col=y//4+1,x//12
    if row>#options then
      if x<2 then return {ch=0,tile=83} elseif x>57 then return {ch=0,tile=84} end
      return
    end
    if x%12==11 or y%4==3 then return end
    local text=(row==2 and col==2) and '100 years' or captions[col+1]
    return {ch=y%4==1 and text:byte(x%12+1) or 0,tile=selected[row]==col and 92 or 91}
  end
  local settings=check('observe').ui
  assert(settings.worldgen.world_size=='Large' and settings.worldgen.history=='100 years')
  assert(settings.worldgen.minerals=='Huge' and #settings.labels.controls==10)
  local button=settings.labels.controls[1]
  assert(button.kind=='selected' and button.x==36 and button.y==0 and button.x2==46 and button.y2==2)
  assert(settings.labels.controls[9].kind=='left_arrow' and settings.labels.controls[10].kind=='right_arrow')
  screen.simple_world_size=4
  assert(not check('observe').ui.worldgen)
  screen.simple_world_size=3
  height=20
  assert(not check('observe').ui.worldgen)
  height=34
  df.global.init.texpos_cancel_intro_button={[0]=92}
  assert(not check('observe').ui.worldgen)
  help.open=true
  assert(not check('observe').ui.labels.controls)
  dfhack.screen.getWindowSize=function() return 1000,1000 end
  assert(not check('observe').ui.labels)
  df.global.init=nil
  dfhack.screen=original
end
screen={_type='site',focus='choose_start_site',start_civ={1,2,3},zoomed_in=true,choosing_embark=true,
        warn_flags={GENERIC=true}}
df.global.game={main_interface={help={open=true,context=1}}}
df.help_context_type={[1]='EMBARK_TUTORIAL_CHOICE'}
local start=check('observe').ui
assert(start.embark.civilizations==3 and start.embark.zoomed_in and start.embark.warning)
assert(start.help.context=='EMBARK_TUTORIAL_CHOICE')
df.global.game.main_interface.help.open=false
screen,loaded={_type='fort',focus='dwarfmode/Default'},true
do
  local main=df.global.game.main_interface
  df.main_hover_instruction={[0]='DIG',attrs={[0]={caption='Dig a hallway.'}}}
  main.current_hover=0
  local hovered=check('observe').ui
  assert(hovered.hover.control=='DIG' and hovered.hover.caption=='Dig a hallway.')
  local mouse=dfhack.screen.getMousePos
  dfhack.screen.getMousePos=function() return -1,0 end
  assert(not check('observe').ui.hover)
  dfhack.screen.getMousePos=mouse
  main.help.open=true
  assert(not check('observe').ui.hover)
  main.help.open=false
  screen.focus='dfhack/gui/launcher'
  local launcher=check('observe').ui
  assert(not launcher.hover and not launcher.labels)
  screen.focus='dwarfmode/Default'
  main.current_hover=-1
  assert(not check('observe').ui.hover)
end
chosen=unseen
building={centerx=1,centery=0,z=2,name='SECRET'}
item={flags={hidden=true},pos=visible,name='SECRET'}
local ui=check('observe').ui
assert(ui.mode=='fortress' and ui.paused and not ui.selection)
assert(ui.viewport.elevation==6 and ui.cursor_source=='mouse' and ui.menu==screen.focus)
item.flags.hidden=false
item.container={flags={hidden=true}}
assert(not check('observe').ui.selection)
item.container,item.name,item.flags.forbid=nil,'Bucket',true
assert(check('observe').ui.selection.item.forbidden)
item=nil
do
  local viewport=require('gui.dwarfmode').Viewport
  local original=viewport.get
  local camera={x=1,y=0,z=1}
  viewport.get=function() return {x1=1,y1=0,x2=1,y2=0,z=1,getCenter=function() return camera end} end
  local reply=check('region','{"x":0,"y":0,"z":2,"width":2,"height":1}')
  local region=reply.data
  assert(reply.state.ui.viewport.elevation==5 and region.elevation==6)
  assert(region.fog_of_war=='applied' and region.grid[1]=='.?' and region.hidden_tiles==1)
  assert(#region.liquids==0 and #region.designations==0)
  assert(#region.units==1 and region.units[1].name=='Wolf')
  local view=check('observe').ui.viewport
  assert(view.center.x==1 and view.z==1 and view.center.z==1)
  viewport.get=original
end
assert(check('look','{"x":1,"y":0,"z":2}').code=='NOT_VISIBLE')
local tile=check('look','{"x":0,"y":0,"z":2}').data
assert(tile.shape=='FLOOR' and #tile.units==1 and tile.units[1].name=='Wolf')
local function drink(pos,container)
  return {flags={},pos=pos,container=container,getType=function() return df.item_type.DRINK end,
    getStackSize=function() return 5 end}
end
world.items.other.IN_PLAY={drink(visible),drink(hidden),drink(visible,{flags={hidden=true}})}
local built_in=drink(visible)
built_in.flags.in_building=true
table.insert(world.items.other.IN_PLAY,built_in)
assert(check('stocks').data.counts.drink==5)
assert(#check('events').data.events==1)
table.insert(world.units.active,{id=10,alias='Visitor',pos=visible,flags1={}})
local summary=check('overview').data
assert(summary.drinks==5 and summary.population==1 and #summary.visible_threats==1)
assert(summary.visible_threats[1].name=='Wolf' and summary.labor.cancellations.total==1)
do
  local original=world.units.active
  local danger=dfhack.units.isAgitated
  dfhack.units.isAgitated=function() return true end
  world.units.active={{id=22,alias='SECRET',pos=hidden,flags1={}},unseen}
  for i=1,21 do
    table.insert(world.units.active,{id=100+i,alias='Wolf',pos=visible,flags1={}})
  end
  local data=check('overview').data
  assert(data.visible_threats_total==21 and #data.visible_threats==20)
  world.units.active=original
  dfhack.units.isAgitated=danger
  package.loaded['plugins.overlay']={}
  local env=setmetatable({dfhack_flags={module=true},COLOR_LIGHTRED=12,COLOR_YELLOW=14,COLOR_GREY=8,
    defclass=function() return {ATTRS=function() end} end},{__index=_G})
  assert(loadfile(root..'/companion/overlay.lua','t',env))()
  local hud=env.OVERLAY_WIDGETS.fortress_companion
  local session={read=function(_,action)
    assert(action=='overview')
    return {state={identity={},ui={mode='fortress'}},data=data}
  end}
  package.loaded['fortress_companion.session']=session
  hud:overlay_onupdate()
  assert(hud.visible and hud.pen==12 and hud.first:find('Threats 21') and not hud.first:find('Wolf'))
  assert(hud:onInput()==false)
  data={population=7,beds=7,drinks=10,food=10,stressed=0,suspendedJobs=0,visible_threats={}}
  hud:overlay_onupdate()
  assert(not hud.visible)
  data.beds=3
  hud:overlay_onupdate()
  assert(hud.visible and hud.pen==14 and hud.first:find('Beds 3/7'))
  session.read=function() error('offline') end
  hud:overlay_onupdate()
  assert(hud.visible and hud.pen==8)
  package.loaded['fortress_companion.session']=nil
  hud:overlay_onupdate()
  assert(not hud.visible)
end
local people=check('citizens','{"query":"Müller"}').data
assert(people.total==1 and people.citizens[1].name=='Müller')
assert(check('citizens','{"unit_id":8}').code=='NOT_FOUND')
chosen,keyboard,item=citizen,visible,nil
building={id=9,name='Still',centerx=0,centery=0,z=2,x1=0,y1=0,x2=0,y2=0,
  getType=function() return 1 end,getBuildStage=function() return 3 end,getMaxBuildStage=function() return 3 end,
  jobs={{id=3,name='Brew drink',pos=visible,job_type=3,flags={suspend=true}},
        {id=4,name='SECRET',pos=hidden,job_type=3,flags={suspend=true}},
        {id=5,name='SECRET',pos=visible,job_type=3,worker=unseen,flags={suspend=true}}}}
dfhack.job.getWorker=function(j) return j.worker end
world.buildings.all={building}
local visibleShop=check('buildings').data
assert(visibleShop.suspended==1 and visibleShop.buildings[1].queued==1)
world.buildings.all={}
job=building.jobs[1]
ui=check('observe').ui
assert(ui.cursor_source=='keyboard' and ui.selection.unit.name=='Müller')
local shop=ui.selection.building
assert(ui.selection.job.id==3 and #shop.queue==1 and shop.queue[1].suspended)
assert(#shop.cancellations_at_location==1 and shop.cancellations_at_location[1].text=='Needs barrels')
building={id=10,name='Meals',centerx=0,centery=0,z=2,x1=0,y1=0,x2=0,y2=0,
  getType=function() return 2 end,stockpile_number=2,settings={flags={food=true}},
  stockpile_flag={use_links_only=true},storage={max_bins=0,max_barrels=4}}
local pile=check('observe').ui.selection.stockpile
assert(pile.categories[1]=='food' and pile.links_only and pile.max_barrels==4)

local function vec(...)
  local t = {...}
  local n = #t
  for i=1,n do t[i-1]=t[i] end
  t[n]=nil
  return setmetatable(t,{__len=function() return n end})
end

local function hiddenBld()
  return {id=80,name='SECRET',centerx=1,centery=0,z=2,getType=function() return 55 end}
end
local function visibleBld()
  return {id=29,name='Shown',centerx=0,centery=0,z=2,x1=0,x2=0,y1=0,y2=0,getType=function() return 1 end}
end
local function unit(i)
 if i==citizen.id then return citizen elseif i==unseen.id then return unseen end
end
df.unit={find=unit}
df.historical_figure={find=function(i) return {unit_id=i} end}
dfhack.units.getAge=function() return 36 end
df.personality_facet_type={[0]='CURIOSITY'}
df.unit_thought_type={attrs={[0]={caption='saw a waterfall'}},[0]='WATERFALL'}
df.emotion_type={[0]='JOY'}
citizen.status.current_soul={personality={traits=vec(90),emotions={{thought=0,type=0,severity=123,year=99}}}}
local detail=check('citizens','{"unit_id":7}').data
assert(detail.name==people.citizens[1].name and detail.age==36)
local facet=detail.personality.extremes[1]
assert(facet.facet=='curiosity' and facet.level=='very high' and facet.value==nil)
assert(detail.thoughts[1].emotion=='joy' and detail.thoughts[1].severity==nil)
df.building_type.Bridge=55; df.building_type[55]='Bridge'
df.building_type.Trap=56; df.building_type.Weapon=57
df.trap_type={[1]='Lever'}
df.general_ref_type={BUILDING_HOLDER=8}
local lever=visibleBld()
lever.getType=function() return 56 end
lever.jobs={}
lever.state=1
lever.trap_type=1
lever.linked_mechanisms={hiddenBld(),visibleBld()}
dfhack.items.getGeneralRef=function(target) return {getBuilding=function() return target end} end
world.buildings.all={hiddenBld(),lever}
local mechs=check('mechanisms').data
assert(mechs.lever_count==1 and mechs.bridge_count==0 and #mechs.levers[1].linked_targets==1)

local sp=visibleBld()
sp.room={}; sp.settings={flags={food=true}}; sp.stockpile_flag={}
sp.links={give_to_pile={hiddenBld(),visibleBld()},take_from_pile={}}
sp.storage={max_barrels=2,max_bins=1,max_wheelbarrows=0}
df.building_extents_type={Stockpile=1}
world.buildings.other={STOCKPILE={sp,hiddenBld()}}
local stocks=check('stockpiles').data
assert(stocks.piles_total==1 and #stocks.piles[1].give_to==1 and stocks.piles[1].give_to[1]==29)

local plot=visibleBld()
plot.plant_id=vec(-1,-1,-1,-1)
world.buildings.other.FARM_PLOT={hiddenBld(),plot}
world.raws={plants={all={}}}
world.items.other.SEEDS={}
assert(check('farms').data.plots_total==1)

local pi=df.global.plotinfo
df.work_detail_mode={[1]='EverybodyDoesThis'}
pi.labor_info={work_details=vec({name='Mining',assigned_units=vec(7,8,9),allowed_labors={},flags={mode=1}})}
local row=check('work_details').data.details[1]
assert(row.member_count==1 and row.members[1]==7 and row.member_names[1]=='Müller')
dfhack.burrows={listBlocks=function() return {} end}
package.loaded['utils']={}
pi.alerts={list={},civ_alert_idx=0}
pi.burrows={list={{id=3,name='Safe',units=vec(7,8,9)}}}
local b=check('burrows').data.burrows[1]
assert(b.assigned_units_total==1 and b.assigned_units[1]==7)

pi.main={fortress_entity={id=45}}
df.inv_item_role_type={Worn=1,Weapon=2,Strapped=3,Flask=4}
local function pos(i) return {occupant=i,equipment={uniform={},quiver=-1,backpack=-1,flask=-1}} end
dfhack.world.ReadCurrentMonth=function() return 3 end
dfhack.units.isGreatDanger=function() return false end
df.item={find=function(i) return world.items.other.IN_PLAY[i] end}
world.squads={all={{id=33,entity_id=45,name='Defenders',positions={pos(7),pos(8)},
  ammo={ammo_items=vec(1,2,3),ammunition={}},cur_routine_idx=-1,schedule={routine={}}}}}
local militia=check('military').data
local sq=militia.squads[1]
assert(militia.assigned_positions==1 and sq.filled==1)
assert(#sq.roster==1 and sq.roster[1].name=='Müller' and sq.ammo.ammo_items_assigned==5)
assert(militia.hostiles_on_map==1 and militia.adults==1)
assert(check('needs').data.population==1 and check('health').data.population==1)
assert(check('labor').data.workforce==1)

local cond={compare_type=0,compare_val=1,item_type=-1,item_subtype=-1,mat_type=-1,mat_index=-1,flags1={},flags2={},flags3={},
  reaction_class='',has_material_reaction_product='',metal_ore=-1,has_tool_use=-1,min_dimension=-1,reaction_id=-1,contains={}}
world.manager_orders={all=vec({id=89,job_type=3,item_type=-1,mat_type=-1,mat_index=-1,amount_total=5,amount_left=4,frequency=1,workshop_id=-1,status={},item_conditions=vec(cond),order_conditions={}})}
assert(check('orders').data.orders[1].item_conditions[1].value==1)

local function original(key,...)
  local out
  local function resolve(fn)
    if fn=='mcp_jsonOut' then return {emit=function(t) out=t end} end
    if fn=='lever' then return {} end
    error('unexpected helper')
  end
  local env=setmetatable({reqscript=resolve},{__index=_G})
  assert(loadfile(root..'/src/dfhack-queries/mcp_'..key..'.lua','t',env))(...)
  return out
end
dfhack.units.getReadableName=function(o) return o.name or 'SECRET' end
assert(original('workDetail','list').details[1].member_count==3)
assert(original('burrows').burrows[1].assigned_units_total==3)
assert(original('mechanisms').bridge_count==1)
assert(original('unmetNeeds').population==2 and original('injuriesAndHealth').population==2)
assert(original('jobsAndLabor').workforce==2)
assert(original('stocks').counts.drink==20)
return table.concat(lines,'\n')
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dfhack", nargs="?", type=Path, default=DEFAULT)
    args = parser.parse_args()
    hack = args.dfhack.resolve()
    if (hack / "hack").is_dir():
        hack /= "hack"
    if not (hack / "lua/json.lua").is_file():
        parser.error("Provide the installed DFHack folder containing hack/lua/json.lua")
    paths = sorted(p.as_posix() for base in (ROOT / "companion", ROOT / "src/dfhack-queries")
                   for p in base.rglob("*.lua"))
    def quote(value):
        return json.dumps(value, ensure_ascii=False)

    header = f"""
local root={quote(ROOT.as_posix())}
local files={{{','.join(map(quote, paths))}}}
package.path={quote((hack / 'lua/?.lua').as_posix())}
package.cpath=''
"""
    output = run_lua(hack / "lua53.dll", header + FIXTURE)
    lines = output.splitlines()
    for line in lines:
        prefix, payload = line.split(" ", 1)
        if prefix != "FORTRESS_JSON" or not isinstance(json.loads(payload), dict):
            raise ValueError("Invalid bridge response")
    print(f"Parsed {len(paths)} Lua files and verified {len(lines)} offline bridge responses.")


if __name__ == "__main__":
    main()
