local screen, utf = dfhack.screen, dfhack.df2utf

local function helpDialog()
  local help = df.global.game.main_interface.help
  if not help.open or (help.flag and help.flag.minimized) then return end
  local header = help.header
  return {open=true, context=df.help_context_type[help.context],
          header=header and header~='' and utf(header:sub(1,256)) or nil}
end

local function hover()
  local main = df.global.game.main_interface
  local id = main.current_hover
  if not id or id<0 then return end
  local control = df.main_hover_instruction[id]
  if not control or control=='NONE' then return end
  local attrs = df.main_hover_instruction.attrs[id]
  local caption = attrs and attrs.caption
  return {control=control, caption=caption and caption~='' and utf(caption) or nil}
end

local function topCells(width,height)
  local gps = df.global.gps
  if not gps or not gps.top_in_use or gps.dimx~=width or gps.dimy~=height then return end
  return gps.screen_top
end

local function buttons()
  local index = {}
  local init = df.global.init
  if not init or not screen.inGraphicsMode() then return index end
  for _,kind in ipairs{'neutral_intro','selected_intro','unselected_intro','confirm_intro','cancel_intro',
                        'open_list','increase','decrease','nullify','left_arrow','right_arrow','up_arrow','down_arrow'} do
    local tiles = init['texpos_'..kind..'_button']
    if tiles then
      local name = kind:gsub('_intro$','')
      for i=0,8 do
        local tile = tiles[i]
        if tile and tile>0 then
          if index[tile]==nil then index[tile]=name
          elseif index[tile]~=name then index[tile]=false end
        end
      end
    end
  end
  return index
end

local function appendRow(rows,text,y,layer)
  text = text:gsub(' +$','')
  local first = text:find('%S')
  if first and text:find('[%w\128-\165]') then
    rows[#rows+1]={x=first-1,y=y,text=utf(text:sub(first)),layer=layer}
  end
end

local function collectButtons(panel,runs,previous,y)
  local current = {}
  for _,run in ipairs(runs) do
    local above = previous[run.x]
    if above and above.kind==run.kind and above.x2==run.x2 then
      above.y2=y
      current[run.x]=above
    elseif run.kind~='unselected' then
      panel.controls=panel.controls or {}
      if #panel.controls>=80 then
        panel.controls_capped=true
        break
      end
      run.y,run.y2=y,y
      panel.controls[#panel.controls+1]=run
      current[run.x]=run
    end
  end
  return current
end

local function choiceRow(runs,text)
  local options,selected = {},nil
  for _,run in ipairs(runs) do
    if run.kind=='selected' or run.kind=='unselected' then
      local label = text:sub(run.x+1,run.x2+1):match('^%s*(.-)%s*$')
      if label=='' then return end
      options[#options+1]=label
      if run.kind=='selected' then
        if selected then return end
        selected=#options
      end
    end
  end
  if #options==5 and selected then return {index=selected-1,value=utf(options[selected])} end
end

local function worldOptions(view,choices)
  local names = {'world_size','history','civ_num','site_cap','beast','savagery','real_world_extinct','minerals'}
  if #choices~=#names then return end
  local settings = {}
  for i,name in ipairs(names) do
    local choice = choices[i]
    if view['simple_'..name]~=choice.index then return end
    settings[name]=choice.value
  end
  return settings
end

local function labels(ui,view,optional)
  local width,height = screen.getWindowSize()
  if width<1 or height<1 or width*height>60000 then return end
  local rows,front,choices = {},{},{}
  local panel = {width=width,height=height,rows=rows}
  local mx,my = screen.getMousePos()
  if mx and my and mx>=0 and my>=0 and mx<width and my<height then panel.mouse={x=mx,y=my} end
  local top = optional(topCells,width,height)
  local icons = optional(buttons) or {}
  local previous = {}
  local dialog = ui.help or ui.popup
  local basic = ui.mode=='worldgen' and ui.menu=='new_region/Basic' and not dialog
  for y=0,height-1 do
    local line,overlay,runs = {},{},{}
    local run
    for x=0,width-1 do
      local pen = screen.readTile(x,y,false)
      local ch = pen and pen.ch
      local printed = ch and ((ch>=33 and ch<=126) or (ch>=128 and ch<=165))
      local above = printed and top and top[(x*height+y)*8]==ch
      line[x+1] = printed and not above and string.char(ch) or ' '
      if top then overlay[x+1] = above and string.char(ch) or ' ' end
      local kind = not dialog and pen and icons[pen.tile]
      if not kind then run=nil
      elseif run and run.kind==kind then run.x2=x
      else
        run={kind=kind,x=x,x2=x}
        runs[#runs+1]=run
      end
    end
    previous=collectButtons(panel,runs,previous,y)
    local text = table.concat(line)
    appendRow(rows,text,y)
    if basic then choices[#choices+1]=choiceRow(runs,text) end
    if top then appendRow(front,table.concat(overlay),y,'top') end
  end
  if #front>0 then
    if not dialog then
      for _,row in ipairs(rows) do
        row.layer='base'
        front[#front+1]=row
      end
    end
    panel.rows=front
  elseif dialog then
    panel.layers_unresolved=true
  end
  if basic and #front==0 then ui.worldgen=optional(worldOptions,view,choices) end
  return panel
end

return function(ui,view,optional)
  ui.help=optional(helpDialog)
  if not screen then return end
  ui.labels=labels(ui,view,optional)
  if ui.mode=='fortress' and ui.labels and ui.labels.mouse and not ui.help and not ui.popup then
    ui.hover=optional(hover)
  end
end
