local logger = require("logger")
local millennium = require("millennium")

---Log a message coming from the frontend into Millennium's plugin backend log.
---@param msg string
---@return string
function log_frontend(msg)
    logger:info("[shortcut-news] " .. tostring(msg))
    return "ok"
end

local function on_frontend_loaded()
    logger:info("Shortcut News: frontend loaded")
end

local function on_load()
    logger:info("Shortcut News: backend loaded")
    millennium.ready()
end

local function on_unload()
    logger:info("Shortcut News: backend unloaded")
end

return {
    log_frontend = log_frontend,
    on_frontend_loaded = on_frontend_loaded,
    on_load = on_load,
    on_unload = on_unload,
}
