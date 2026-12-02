-- Lua side of the test suite (0.6.0).
--
-- Runs without Millennium: every backend module has to byte-compile, the transport
-- module has to load with stub dependencies, and the endpoint whitelist has to
-- refuse a request before it is made. backend_test.lua adds the stateful checks
-- (negative cache, eviction, store file times, account context, probe, io fallback).
--
-- Usage: lua tests/lua/run.lua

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

-- Shared support for backend_test.lua: a controllable clock, settable file
-- times and an http counter, so time-dependent paths can be asserted without
-- touching a real Steam install.
local support = {
    clock = { now = 1700000000 },
    fs_mtimes = {},
    http_calls = 0,
    last_http_url = nil,
    real_os_time = os.time,
}

function support.use_clock(now)
    if now ~= nil then
        support.clock.now = now
    end
    os.time = function()
        return support.clock.now
    end
end

function support.restore_clock()
    os.time = support.real_os_time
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

---A shell listing is not trusted blindly: some hosts echo bare file names or
---add carriage returns. Only paths that really load from the repo root count.
local function usable_path(path)
    if loadfile(path) then
        return path
    end
    local prefixed = "backend/" .. path
    if loadfile(prefixed) then
        return prefixed
    end
    return nil
end

---Backend files via the shell, with a fixed fallback when io.popen is unavailable.
local function backend_files()
    local files = read_command("ls backend/*.lua")
    if #files == 0 then
        files = read_command("dir /b backend\\*.lua 2>nul")
    end

    local resolved = {}
    for _, path in ipairs(files) do
        local usable = usable_path(path)
        if usable then
            resolved[#resolved + 1] = usable
        end
    end

    if #resolved == 0 then
        -- Every backend module, so a build without io.popen still compiles them all.
        resolved = {
            "backend/main.lua",
            "backend/steam.lua",
            "backend/emulator_formats.lua",
            "backend/emulators.lua",
            "backend/base64.lua",
            "backend/data.lua",
        }
    end
    return resolved
end

-- 1. every backend module compiles, including the ones the 0.3.0 wave adds.
for _, path in ipairs(backend_files()) do
    local chunk, err = loadfile(path)
    report("compiles: " .. path, chunk ~= nil, err)
end

-- 2. the transport module loads and refuses out-of-contract requests before fetching.
package.preload["http"] = function()
    return {
        get = function(url, options)
            support.http_calls = support.http_calls + 1
            support.last_http_url = url
            if type(support.http_handler) == "function" then
                return support.http_handler(url, options)
            end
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
        join = function(...)
            local parts = {}
            for index = 1, select("#", ...) do
                parts[index] = tostring(select(index, ...))
            end
            return table.concat(parts, "/")
        end,
        exists = function()
            return false
        end,
        is_directory = function()
            return false
        end,
        list = function()
            return {}
        end,
        -- Table path -> time, so tests can choose which store is newest (#19).
        last_write_time = function(path)
            return support.fs_mtimes[path]
        end,
    }
end
package.preload["utils"] = function()
    return {
        -- Delegates at call time, so a test that patches os.getenv still drives
        -- the ANSI fallback path of #15.
        getenv = function(name)
            return os.getenv(name)
        end,
        read_file = function()
            return nil
        end,
        write_file = function()
            return nil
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
    report("transport exposes request()", type(transport.request) == "function", type(transport.request))

    if type(transport.request) == "function" then
        local before = support.http_calls
        pcall(transport.request, "http://example.com/anything")
        report("refuses plain http without a request", support.http_calls == before, "requests made: " .. (support.http_calls - before))

        before = support.http_calls
        pcall(transport.request, "https://example.com/steam/api")
        report("refuses a host outside the whitelist", support.http_calls == before, "requests made: " .. (support.http_calls - before))

        before = support.http_calls
        pcall(transport.request, "https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=10")
        report("allows the news endpoint", support.http_calls == before + 1, "requests made: " .. (support.http_calls - before))
    end
end

-- 3. pure emulator parsers, the store reader and the backend method's answer shape.
package.path = "tests/lua/?.lua;" .. package.path
local parser_loaded, parser_tests = pcall(require, "emulator_formats_test")
if parser_loaded and type(parser_tests) == "table" and type(parser_tests.run) == "function" then
    parser_tests.run(report)
else
    report("loads: tests/lua/emulator_formats_test.lua", false, parser_loaded)
end

-- 4. stateful backend contracts: caches, store file times, account context,
-- the emulator probe and the UTF-8/io fallback (#15-#17, #19, #11 backend).
local backend_loaded, backend_tests = pcall(require, "backend_test")
if backend_loaded and type(backend_tests) == "table" and type(backend_tests.run) == "function" then
    local ran, problem = pcall(backend_tests.run, report, support)
    if not ran then
        report("tests/lua/backend_test.lua runs without an unexpected error", false, problem)
    end
else
    report("loads: tests/lua/backend_test.lua", false, backend_loaded and "no run function" or backend_tests)
end
support.restore_clock()

print(string.format("-- %d checks, %d failed", total, failures))
os.exit(failures == 0 and 0 or 1)
