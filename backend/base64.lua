---Base64 for the custom notification sound (#28).
---
---The frontend sends the WAV bytes as base64 because Millennium's bridge
---carries JSON, not binary. This module is pure: no I/O, no globals, and both
---functions return nil for anything that is not a valid base64 string. Lua 5.1
---has no built-in codec, so the implementation lives here.

local M = {}

local ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

---Byte -> sextet value. Numeric keys keep the hot loop off string.sub.
local DECODE = {}
for index = 1, #ALPHABET do
    DECODE[string.byte(ALPHABET, index)] = index - 1
end

local PAD = 61 -- '='

---Encode raw bytes. Returns nil for a non-string so a broken payload never
---turns into the string "nil".
---@param bytes string|nil
---@return string|nil
function M.encode(bytes)
    if type(bytes) ~= "string" then
        return nil
    end

    local length = #bytes
    if length == 0 then
        return ""
    end

    local out = {}
    local index = 1
    while index <= length do
        local first = string.byte(bytes, index)
        local second = index + 1 <= length and string.byte(bytes, index + 1) or nil
        local third = index + 2 <= length and string.byte(bytes, index + 2) or nil

        local a = math.floor(first / 4)
        local b = (first % 4) * 16 + (second and math.floor(second / 16) or 0)
        local c = second and ((second % 16) * 4 + (third and math.floor(third / 64) or 0)) or nil
        local d = third and (third % 64) or nil

        out[#out + 1] = string.sub(ALPHABET, a + 1, a + 1)
        out[#out + 1] = string.sub(ALPHABET, b + 1, b + 1)
        out[#out + 1] = c and string.sub(ALPHABET, c + 1, c + 1) or "="
        out[#out + 1] = d and string.sub(ALPHABET, d + 1, d + 1) or "="
        index = index + 3
    end
    return table.concat(out)
end

---Walk a base64 string and validate it. When `emit` is true the decoded bytes
---are built as well; otherwise only the byte count is returned. Whitespace is
---ignored anywhere (the bridge may wrap a long body), but the alphabet, the
---4-character groups, the padding position and the unused tail bits are strict.
---@param text string|nil
---@param emit boolean
---@return number|nil bytes, string|nil decoded
local function parse(text, emit)
    if type(text) ~= "string" then
        return nil
    end
    local clean = string.gsub(text, "%s+", "")
    if clean == "" then
        return 0, ""
    end
    if #clean % 4 ~= 0 then
        return nil
    end

    local out = emit and {} or nil
    local count = 0
    local total = #clean
    for index = 1, total, 4 do
        local first = DECODE[string.byte(clean, index)]
        local second = DECODE[string.byte(clean, index + 1)]
        if not first or not second then
            return nil
        end

        local last = index + 4 > total
        local third_byte = string.byte(clean, index + 2)
        local fourth_byte = string.byte(clean, index + 3)

        if third_byte == PAD then
            -- "xx==": the last group, and the unused four bits must be zero.
            if not last or fourth_byte ~= PAD or second % 16 ~= 0 then
                return nil
            end
            if emit then
                out[#out + 1] = string.char(first * 4 + math.floor(second / 16))
            end
            count = count + 1
        elseif fourth_byte == PAD then
            -- "xxx=": the last group, and the unused two bits must be zero.
            local third = DECODE[third_byte]
            if not last or not third or third % 4 ~= 0 then
                return nil
            end
            if emit then
                out[#out + 1] = string.char(first * 4 + math.floor(second / 16))
                out[#out + 1] = string.char((second % 16) * 16 + math.floor(third / 4))
            end
            count = count + 2
        else
            local third = DECODE[third_byte]
            local fourth = DECODE[fourth_byte]
            if not third or not fourth then
                return nil
            end
            if emit then
                out[#out + 1] = string.char(first * 4 + math.floor(second / 16))
                out[#out + 1] = string.char((second % 16) * 16 + math.floor(third / 4))
                out[#out + 1] = string.char((third % 4) * 64 + fourth)
            end
            count = count + 3
        end
    end

    return count, emit and table.concat(out) or nil
end

---Decode base64 to raw bytes. Returns nil on any invalid character, length,
---padding or non-canonical tail.
---@param text string|nil
---@return string|nil
function M.decode(text)
    local count, decoded = parse(text, true)
    if not count then
        return nil
    end
    return decoded
end

---Size of the decoded payload without building it, for the 2 MB sound limit.
---Returns nil when the text is not valid base64.
---@param text string|nil
---@return number|nil
function M.decoded_length(text)
    local count = parse(text, false)
    return count
end

return M
