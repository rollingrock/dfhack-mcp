-- Session-only file transport. Invoke with lua -f and the full path to this file.
local json=require('json')
local source=debug.getinfo(1,'S').source:gsub('\\','/')
local root=assert(source:match('^@(.+)/companion/link%.lua$'),'Use the full path to link.lua')
local dir=root..'/.fortress/'
local key='fortress-companion.file-reader'
local command=(...) or 'start'

local function stop()
  local prior=package.loaded[key]
  if prior then
    package.loaded[key]=nil
    if prior.timer then dfhack.timeout_active(prior.timer,nil) end
    os.remove(prior.dir..'session')
  end
end

if command=='stop' then
  stop()
  print('Fortress companion disconnected.')
  return
end
assert(command=='start','Choose start or stop.')
local read=assert(loadfile(root..'/companion/sensors.lua','t'))()
local fields={
  x=65535,y=65535,z=65535,width=80,height=60,offset=200000,
  after=2147483647,unit_id=2147483647,limit=60,kind='string',query='string'
}

local function run(packet)
  local p=packet.params
  assert(type(p)=='table' and type(packet.action)=='string','Invalid request')
  for k,v in pairs(p) do
    local cap=fields[k]
    if cap=='string' then
      assert(type(v)=='string' and #v<=256,'Invalid text')
    else
      local min=(k=='width' or k=='height' or k=='limit') and 1 or 0
      assert(cap and type(v)=='number' and v%1==0 and v>=min and v<=cap,'Invalid argument')
    end
  end
  -- sensors dispatches only named observations. Request values never become paths or commands.
  return json.encode(read(root,packet.action,p),{pretty=false})
end

local function poll()
  local request=dir..'request.json'
  local f=io.open(request,'rb')
  if not f then return end
  local body=f:read(4097)
  f:close()
  if not os.remove(request) or not body or #body>4096 then return end
  local valid,packet=pcall(json.decode,body)
  if not valid or type(packet)~='table' or type(packet.id)~='string' or #packet.id~=32
      or not packet.id:match('^[0-9a-f]+$') then return end
  if type(packet.expires)~='number' or packet.expires<os.time() then return end
  local ok,result=pcall(run,packet)
  if not ok then result=json.encode({error=tostring(result),code='SENSOR_ERROR'},{pretty=false}) end
  local file=dir..'reply-'..packet.id..'.json'
  local out=assert(io.open(file..'.tmp','wb'))
  out:write('FORTRESS_JSON ',result)
  out:close()
  assert(os.rename(file..'.tmp',file))
end

stop()
if not dfhack.filesystem.isdir(dir) then dfhack.filesystem.mkdir(dir) end
local marker=assert(io.open(dir..'session','wb'),'Run node companion/index.mjs setup first.')
marker:write(tostring(os.time()))
marker:close()
local session={dir=dir}
package.loaded[key]=session
local function frame()
  if package.loaded[key]~=session then return end
  local ok,e=pcall(poll)
  if not ok then dfhack.printerr('Companion reader: '..tostring(e)) end
  session.timer=dfhack.timeout(5,'frames',frame)
end
frame()
print('Fortress companion ready. Local observations only. Use the same command with stop to disconnect.')
