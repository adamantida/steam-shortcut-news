---Tests for the pure emulator parsers (backend/emulator_formats.lua) and the
---read-only reader contract (backend/emulators.lua).
---
---Covered here: BOM/CRLF INI files, comments, quoted values, metadata sections,
---locked entries (they are real entries, not "no data"), the RUNE time-only row,
---the OnlineFix timestamp key, invalid AppIDs and the empty-result shape.
---
---Run through the main suite:   luajit tests/lua/run.lua
---Run alone from the repo root: luajit tests/lua/emulator_formats_test.lua

package.path = "backend/?.lua;" .. package.path

local formats = require("emulator_formats")

local M = {}

---A realistic CODEX/RUNE file: UTF-8 BOM, CRLF line endings, a comment, two
---metadata sections, quoted values, one time-only row and one locked row.
local CODEX_INI = table.concat({
    "\239\187\191; CODEX achievement file",
    "[SteamAchievements]",
    "AchCount=3",
    "[STEAMSTATS]",
    "stats=false",
    "[ACH_WIN]",
    "Achieved=1",
    "UnlockTime=1700000000",
    "[ACH_LOCKED]",
    "Achieved=0",
    "UnlockTime=0",
    "[ACH_TIME_ONLY]",
    "UnlockTime=1650000000",
    "",
}, "\r\n")

local function read_fixture(name)
    -- io may be trimmed in some embedded Lua builds; a missing fixture then fails
    -- its own check instead of taking the whole suite down.
    if type(io) ~= "table" or type(io.open) ~= "function" then
        return nil
    end
    local called, handle = pcall(io.open, "tests/lua/fixtures/" .. name, "rb")
    if not called or not handle then
        return nil
    end
    local contents = handle:read("*a")
    handle:close()
    return contents
end

function M.run(report)
    -- parse_ini -----------------------------------------------------------
    local sections = formats.parse_ini(CODEX_INI)
    report(
        "parse_ini strips a BOM and reads CRLF lines",
        sections["ACH_WIN"] ~= nil and sections["ACH_WIN"]["achieved"] == "1" and sections["ACH_WIN"]["unlocktime"] == "1700000000"
    )
    report(
        "parse_ini skips SteamAchievements and SteamStats metadata",
        sections["SteamAchievements"] == nil and sections["STEAMSTATS"] == nil
    )
    report(
        "parse_ini keeps every achievement section",
        sections["ACH_WIN"] ~= nil and sections["ACH_LOCKED"] ~= nil and sections["ACH_TIME_ONLY"] ~= nil
    )

    local quoted = formats.parse_ini("[A]\r\nKey = \"quoted=value\"\r\n; comment\r\n# another\r\n")
    report(
        "parse_ini splits on the first =, trims and unquotes",
        quoted["A"] ~= nil and quoted["A"]["key"] == "quoted=value"
    )

    local orphan = formats.parse_ini("Achieved=1\r\n[A]\r\nAchieved=1\r\n")
    report(
        "parse_ini ignores keys that come before any section",
        orphan[""] == nil and orphan["A"] ~= nil and orphan["A"]["achieved"] == "1"
    )

    report(
        "parse_ini returns no sections for junk input",
        next(formats.parse_ini(nil)) == nil and next(formats.parse_ini("")) == nil and next(formats.parse_ini(42)) == nil
    )

    -- normalize_gse -------------------------------------------------------
    local gse = formats.normalize_gse({
        ACH_WIN = { earned = true, earned_time = 1700000000 },
        ACH_LOCKED = { earned = false },
        ACH_STRING = { earned = "1" },
        ACH_BOOL = true,
        ACH_NUMBER = 1,
        [""] = { earned = true },
    })
    report("normalize_gse counts locked entries too", gse.entries == 5, "entries=" .. tostring(gse.entries))
    report(
        "normalize_gse keeps the earned flag and time",
        gse.earned["ACH_WIN"].earned == true and gse.earned["ACH_WIN"].time == 1700000000
    )
    report(
        "normalize_gse keeps a locked row with time 0",
        gse.earned["ACH_LOCKED"].earned == false and gse.earned["ACH_LOCKED"].time == 0
    )
    report(
        "normalize_gse accepts string and scalar flags",
        gse.earned["ACH_STRING"].earned == true
            and gse.earned["ACH_BOOL"].earned == true
            and gse.earned["ACH_NUMBER"].earned == true
    )

    local bad_times = formats.normalize_gse({
        A = { earned = true, earned_time = -5 },
        B = { earned = true, earned_time = "not a number" },
    })
    report(
        "normalize_gse clamps a bad time to 0",
        bad_times.earned["A"].time == 0 and bad_times.earned["B"].time == 0
    )
    report(
        "normalize_gse ignores a non-table payload",
        formats.normalize_gse(nil).entries == 0 and formats.normalize_gse("junk").entries == 0
    )

    -- normalize_sections --------------------------------------------------
    local rune = formats.normalize_sections(sections, { achieved_key = "achieved", time_key = "unlocktime" })
    report("normalize_sections reads every section", rune.entries == 3, "entries=" .. tostring(rune.entries))
    report(
        "normalize_sections reads Achieved=1 and UnlockTime",
        rune.earned["ACH_WIN"].earned == true and rune.earned["ACH_WIN"].time == 1700000000
    )
    report(
        "normalize_sections keeps a locked row locked",
        rune.earned["ACH_LOCKED"].earned == false and rune.earned["ACH_LOCKED"].time == 0
    )
    report(
        "normalize_sections treats a RUNE time-only row as earned",
        rune.earned["ACH_TIME_ONLY"].earned == true and rune.earned["ACH_TIME_ONLY"].time == 1650000000
    )

    local online = formats.parse_ini("[ACH_ONE]\nachieved=true\ntimestamp=1600000000\n[EMPTY]\n")
    local online_result = formats.normalize_sections(online, { achieved_key = "achieved", time_key = "timestamp" })
    report(
        "normalize_sections reads the OnlineFix timestamp key",
        online_result.earned["ACH_ONE"].earned == true and online_result.earned["ACH_ONE"].time == 1600000000
    )
    report(
        "normalize_sections keeps an empty section as an unearned entry",
        online_result.earned["EMPTY"] ~= nil and online_result.earned["EMPTY"].earned == false
    )

    local no_meta = formats.normalize_sections(formats.parse_ini("[SteamAchievements]\nA=1\n[REAL]\nAchieved=1\n"), {})
    report(
        "normalize_sections skips metadata sections",
        no_meta.earned["SteamAchievements"] == nil and no_meta.earned["REAL"] ~= nil and no_meta.entries == 1
    )

    -- fixtures ------------------------------------------------------------
    local codex_text = read_fixture("codex_achievements.ini")
    if codex_text then
        local codex_sections = formats.parse_ini(codex_text)
        local codex = formats.normalize_sections(codex_sections, { achieved_key = "achieved", time_key = "unlocktime" })
        report("fixture CODEX: parses to three achievement entries", codex.entries == 3, "entries=" .. tostring(codex.entries))
        report(
            "fixture CODEX: metadata sections are skipped",
            codex_sections["SteamAchievements"] == nil and codex_sections["SteamStats"] == nil
        )
        report("fixture CODEX: a locked entry stays locked", codex.earned["ACH_CODEX_LOCKED"].earned == false)
    else
        report("fixture CODEX: file is readable", false, "tests/lua/fixtures/codex_achievements.ini missing")
    end

    local online_text = read_fixture("onlinefix_achievements.ini")
    if online_text then
        local online_sections = formats.parse_ini(online_text)
        local online_fix = formats.normalize_sections(online_sections, { achieved_key = "achieved", time_key = "timestamp" })
        report("fixture OnlineFix: parses to two achievement entries", online_fix.entries == 2, "entries=" .. tostring(online_fix.entries))
        report(
            "fixture OnlineFix: reads achieved + timestamp",
            online_fix.earned["ACH_ONLINE_FIRST"].earned == true and online_fix.earned["ACH_ONLINE_FIRST"].time == 1600000000
        )
    else
        report("fixture OnlineFix: file is readable", false, "tests/lua/fixtures/onlinefix_achievements.ini missing")
    end

    -- emulators.read contract ---------------------------------------------
    -- run.lua preloads rich fs/json/logger stubs. When this file is executed
    -- standalone, install inert stubs so the reader contract still runs.
    local function ensure_stub(name, factory)
        if package.loaded[name] == nil and package.preload[name] == nil then
            package.preload[name] = factory
        end
    end
    ensure_stub("fs", function()
        return { last_write_time = function()
            return nil
        end }
    end)
    ensure_stub("json", function()
        return { decode = function()
            return nil
        end }
    end)
    ensure_stub("logger", function()
        return {
            debug = function() end,
            info = function() end,
            error = function() end,
        }
    end)
    local emulators = require("emulators")

    local invalid_all_empty = true
    for _, value in ipairs({ 0, -3, 1.5, "12/../9", "abc", true, {}, 0.25 }) do
        local called, result = pcall(emulators.read, value)
        if not called or type(result) ~= "table" or result.source ~= "" or result.entries ~= 0 then
            invalid_all_empty = false
        end
    end
    report("emulators.read rejects invalid AppIDs without throwing", invalid_all_empty)

    -- Point APPDATA/PUBLIC at a directory that cannot exist, so the answer is
    -- deterministic and never depends on the machine that runs the suite.
    local real_getenv = os.getenv
    os.getenv = function(name)
        if name == "APPDATA" or name == "PUBLIC" then
            return "/shortcut-news-test-no-such-directory"
        end
        return real_getenv(name)
    end
    local called, empty = pcall(emulators.read, 730)
    os.getenv = real_getenv
    emulators.clear_cache()

    report(
        "emulators.read returns an empty result when no store exists",
        called and type(empty) == "table" and empty.source == "" and empty.entries == 0,
        called and tostring(empty.source) or tostring(empty)
    )
    report(
        "emulators.read keeps the documented result shape",
        called
            and type(empty.earned) == "table"
            and type(empty.sources) == "table"
            and type(empty.source) == "string"
            and type(empty.entries) == "number"
    )
    report("emulators.clear_cache returns a number", type(emulators.clear_cache()) == "number")

    -- main.lua must answer invalid input with the same empty shape.
    local main_loaded, main_module = pcall(require, "main")
    if main_loaded and type(main_module) == "table" and type(main_module.read_emulator_achievements) == "function" then
        local answered, payload = pcall(main_module.read_emulator_achievements, { appid = "not-an-appid" })
        report(
            "main.read_emulator_achievements answers invalid input without throwing",
            answered and payload ~= nil
        )
    else
        -- run.lua preloads millennium/steam/fs/json/logger; a standalone run has no
        -- Steam modules, so skip this check instead of reporting a false failure.
        local has_dependencies =
            package.preload["millennium"] ~= nil
            or package.loaded["millennium"] ~= nil
            or package.preload["steam"] ~= nil
            or package.loaded["steam"] ~= nil
        report(
            "loads: backend/main.lua with stub dependencies",
            not has_dependencies,
            has_dependencies and tostring(main_module) or "skipped: standalone mode has no Steam modules"
        )
    end
end

---Standalone mode: luajit tests/lua/emulator_formats_test.lua
if arg and arg[0] and string.match(arg[0], "emulator_formats_test") then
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
    M.run(report)
    print(string.format("-- %d checks, %d failed", total, failures))
    os.exit(failures == 0 and 0 or 1)
end

return M
