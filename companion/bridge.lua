local root, action, hex = ...
local json = require('json')
local function run()
  assert(hex and #hex<=4096 and #hex%2==0 and not hex:find('[^a-f0-9]'),'Invalid observation parameters')
  local params = json.decode((hex:gsub('..',function(pair) return string.char(tonumber(pair,16)) end)))
  local read = assert(loadfile(root..'/companion/sensors.lua'))()
  return read(root,action,params)
end
local ok,reply=pcall(run)
if not ok then reply={error=tostring(reply),code='SENSOR_ERROR'} end
print('FORTRESS_JSON '..json.encode(reply,{pretty=false}))
