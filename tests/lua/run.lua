-- Lua side of the test suite (0.2.0).
--
-- Runs without Millennium: every backend module has to byte-compile, the transport
-- module has to load with stub dependencies, and the endpoint whitelist has to
-- refuse a request before it is made.
--
-- Usage: luajit tests/lua/run.lua

local failures = 0
local total = 0

local function report(name, passed, detail)
    total = total + 1
    if passed then
        print("ok - " .. name)
    else
        failures = failures + 1
        local suffix = ""
        if detail ~= nil and tostring(detail) ~= "" then
            suffix = " (" .. tostring(detail) .. ")"
        end
        print("not ok - " .. name .. suffix)
    end
end

---One shell command, one path per line, CRLF-safe.
local function read_command(command)
    local files = {}
    local opened, handle = pcall(io.popen, command)
    if not opened or not handle then
        return files
    end
    for line in handle:lines() do
        line = line:gsub("\r$", "")
        if line ~= "" then
            files[#files + 1] = line
        end
    end
    handle:close()
    return files
end

---Backend files via the shell, with a fixed fallback when io.popen is unavailable.
local function backend_files()
    local files = read_command("ls backend/*.lua")
    if #files == 0 then
        files = read_command("dir /b backend\\*.lua 2>nul")
    end
    if #files == 0 then
        -- Every backend module, so a build without io.popen still compiles them all.
        files = {
            "backend/main.lua",
            "backend/steam.lua",
            "backend/emulator_formats.lua",
            "backend/emulators.lua",
        }
    end
    return files
end

-- 1. every backend module compiles, including the ones the 0.3.0 wave adds.
for _, path in ipairs(backend_files()) do
    local chunk, err = loadfile(path)
    report("compiles: " .. path, chunk ~= nil, err)
end

-- 2. the transport module loads and refuses out-of-contract requests before fetching.
local http_calls = 0

package.preload["http"] = function()
    return {
        get = function()
            http_calls = http_calls + 1
            return { status = 200, body = "{}" }
        end,
    }
end
package.preload["json"] = function()
    return {
        encode = function()
            return "{}"
        end,
        decode = function()
            return {}
        end,
    }
end
package.preload["logger"] = function()
    return { info = function() end, error = function() end, warn = function() end, debug = function() end }
end
package.preload["fs"] = function()
    return {
        join = function(a, b)
            return tostring(a) .. "/" .. tostring(b)
        end,
        exists = function()
            return false
        end,
        list = function()
            return {}
        end,
    }
end
package.preload["millennium"] = function()
    return { ready = function() end, steam_path = function() return "" end }
end

package.path = "backend/?.lua;" .. package.path

local loaded, transport = pcall(require, "steam")
report("loads: backend/steam.lua with stub dependencies", loaded and type(transport) == "table", loaded and "" or transport)

if loaded and type(transport) == "table" then
    report("transport exposes get()", type(transport.get) == "function", type(transport.get))

    if type(transport.get) == "function" then
        local before = http_calls
        pcall(transport.get, "http://example.com/anything")
        report("refuses plain http without a request", http_calls == before, "requests made: " .. (http_calls - before))

        before = http_calls
        pcall(transport.get, "https://example.com/steam/api")
        report("refuses a host outside the whitelist", http_calls == before, "requests made: " .. (http_calls - before))

        before = http_calls
        pcall(transport.get, "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=10")
        report("allows the news endpoint", http_calls == before + 1, "requests made: " .. (http_calls - before))
    end
end

-- 3. pure emulator parsers, the store reader and the backend method's answer shape.
package.path = "tests/lua/?.lua;" .. package.path
local parser_loaded, parser_tests = pcall(require, "emulator_formats_test")
if parser_loaded and type(parser_tests) == "table" and type(parser_tests.run) == "function" then
    parser_tests.run(report)
else
    report("loads: tests/lua/emulator_formats_test.lua", false, parser_tests)
end

print(string.format("-- %d checks, %d failed", total, failures))
os.exit(failures == 0 and 0 or 1)
