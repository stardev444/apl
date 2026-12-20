local Players = game:GetService("Players")
local StarterGui = game:GetService("StarterGui")
local VirtualUser = game:GetService("VirtualUser")
local HttpService = game:GetService("HttpService")

local ENDPOINTS = {
  "http://127.0.0.1:3000/api/apl",
  "http://10.0.2.2:3000/api/apl",
  "http://192.168.0.103:3000/api/apl",
}
local INTERVAL = 30
local endpointIndex = 1

local LocalPlayer = Players.LocalPlayer
local PlayerGui = LocalPlayer:WaitForChild("PlayerGui", 30)
if not PlayerGui then
  LocalPlayer:WaitForChild("PlayerGui")
end

local cache = {
  worldBoss = "",
  featuredBanner = { current = "", timer = "", nextUp = "" },
  limitedBanner = { title = "", timer = "" },
  raidBosses = {},
  elemBosses = {},
  merchant = {},
}

local ELEM_TABS = {
  "ElemTab_er_puck",
  "ElemTab_er_ifrit",
  "ElemTab_er_adam",
  "ElemTab_er_guanyin",
  "ElemTab_er_statue",
}

local MERCHANT_KEYWORDS = { "tokenshop", "tavern", "merchant" }

local function clean(text)
  if type(text) ~= "string" then
    return nil
  end
  text = text:gsub("^%s+", ""):gsub("%s+$", "")
  text = text:gsub("%s+", " ")
  if text == "" then
    return nil
  end
  return text
end

local function getNode(root, ...)
  local node = root
  if not node then
    return nil
  end
  for _, name in ipairs({ ... }) do
    local ok, child = pcall(function()
      return node:FindFirstChild(name)
    end)
    if not ok or not child then
      return nil
    end
    node = child
  end
  return node
end

local function readLabelText(inst)
  if not inst then
    return nil
  end
  local ok, text = pcall(function()
    if inst:IsA("TextLabel") or inst:IsA("TextButton") or inst:IsA("ImageButton") then
      return inst.Text
    end
    return nil
  end)
  if not ok then
    return nil
  end
  return clean(text)
end

local function getText(root, ...)
  local node = getNode(root, ...)
  return readLabelText(node)
end

local function readHud()
  local pg = LocalPlayer:FindFirstChild("PlayerGui")
  local rollBrawl = pg and pg:FindFirstChild("RollBrawl")
  return rollBrawl and rollBrawl:FindFirstChild("HUD") or nil
end

local function readWorldBoss(hud)
  local primary = getText(hud, "WorldBossTimer", "Label")
  if primary then
    return primary
  end
  return getText(hud, "Hub_play", "panel", "Modes", "Tile_worldboss", "TileSub")
end

local function readFeaturedBanner(hud)
  return {
    current = getText(hud, "Roll", "panel", "FeaturedPage", "Cover", "MythicName"),
    timer = getText(hud, "Roll", "panel", "FeaturedPage", "Timer", "Left"),
    nextUp = getText(hud, "Roll", "panel", "FeaturedPage", "NextUp", "NextName"),
  }
end

local function readLimitedBanner(hud)
  return {
    title = getText(hud, "Roll", "panel", "LimitedPage", "Label"),
    timer = getText(hud, "Roll", "panel", "LimitedPage", "Timer", "Left"),
  }
end

local function readRaidBosses(hud)
  local out = {}
  local frame = getNode(hud, "Raid", "panel", "Page", "Frame")
  if not frame then
    return out
  end
  local ok, children = pcall(function()
    return frame:GetChildren()
  end)
  if not ok then
    return out
  end
  for _, child in ipairs(children) do
    if child.Name == "tab_off" then
      local text = readLabelText(child:FindFirstChild("Label"))
      if text then
        table.insert(out, text)
      end
    end
  end
  return out
end

local function readElemBosses(hud)
  local out = {}
  local panel = getNode(hud, "ElemRush", "panel")
  if not panel then
    return out
  end
  for _, tabName in ipairs(ELEM_TABS) do
    local tab = panel:FindFirstChild(tabName)
    local text = readLabelText(tab and tab:FindFirstChild("Label"))
    if text then
      table.insert(out, text)
    end
  end
  return out
end

local function nameMatchesMerchant(name)
  local lower = string.lower(name)
  for _, keyword in ipairs(MERCHANT_KEYWORDS) do
    if string.find(lower, keyword, 1, true) then
      return true
    end
  end
  return false
end

local function readMerchantItems(hud)
  local items = {}
  local seen = {}
  if not hud then
    return items
  end

  local function add(text)
    if text and not seen[text] then
      seen[text] = true
      table.insert(items, text)
    end
  end

  local ok, descendants = pcall(function()
    return hud:GetDescendants()
  end)
  if not ok then
    return items
  end

  for _, obj in ipairs(descendants) do
    local okName, name = pcall(function()
      return obj.Name
    end)
    if okName and type(name) == "string" and nameMatchesMerchant(name) then
      local okType, isFrame = pcall(function()
        return obj:IsA("Frame") or obj:IsA("ScrollingFrame") or obj:IsA("CanvasGroup")
      end)
      if okType and isFrame then
        local okSub, sub = pcall(function()
          return obj:GetDescendants()
        end)
        if okSub then
          for _, d in ipairs(sub) do
            add(readLabelText(d))
          end
        end
      else
        add(readLabelText(obj))
      end
    end
  end

  return items
end

local function buildPayload()
  local hud = readHud()

  local worldBoss = readWorldBoss(hud)
  if worldBoss then
    cache.worldBoss = worldBoss
  end

  local featured = readFeaturedBanner(hud)
  if featured.current then cache.featuredBanner.current = featured.current end
  if featured.timer then cache.featuredBanner.timer = featured.timer end
  if featured.nextUp then cache.featuredBanner.nextUp = featured.nextUp end

  local limited = readLimitedBanner(hud)
  if limited.title then cache.limitedBanner.title = limited.title end
  if limited.timer then cache.limitedBanner.timer = limited.timer end

  local raids = readRaidBosses(hud)
  if #raids > 0 then
    cache.raidBosses = raids
  end

  local elems = readElemBosses(hud)
  if #elems > 0 then
    cache.elemBosses = elems
  end

  local merchant = readMerchantItems(hud)
  if #merchant > 0 then
    cache.merchant = merchant
  end

  return {
    worldBoss = cache.worldBoss,
    featuredBanner = {
      current = cache.featuredBanner.current,
      timer = cache.featuredBanner.timer,
      nextUp = cache.featuredBanner.nextUp,
    },
    limitedBanner = {
      title = cache.limitedBanner.title,
      timer = cache.limitedBanner.timer,
    },
    raidBosses = cache.raidBosses,
    elemBosses = cache.elemBosses,
    merchant = cache.merchant,
    source = "AnimePixelLegends",
    timestamp = os.time(),
  }
end

local function getRequestFunction()
  if type(request) == "function" then
    return request
  end
  if type(http_request) == "function" then
    return http_request
  end
  if syn and type(syn.request) == "function" then
    return syn.request
  end
  if fluxus and type(fluxus.request) == "function" then
    return fluxus.request
  end
  if krnl and type(krnl.request) == "function" then
    return krnl.request
  end
  return nil
end

local function postJson(payload, url)
  local body = HttpService:JSONEncode(payload)
  local req = getRequestFunction()

  if req then
    local ok, res = pcall(function()
      return req({
        Url = url,
        Method = "POST",
        Headers = { ["Content-Type"] = "application/json" },
        Body = body,
      })
    end)
    if not ok then
      return false, tostring(res)
    end
    if type(res) ~= "table" then
      return false, "empty response"
    end
    local status = tonumber(res.StatusCode or res.Status or 0) or 0
    if res.Success == false or (status ~= 0 and (status < 200 or status >= 300)) then
      return false, string.format("HTTP %s", tostring(status))
    end
    return true, status
  end

  local ok, res = pcall(function()
    return HttpService:RequestAsync({
      Url = url,
      Method = "POST",
      Headers = { ["Content-Type"] = "application/json" },
      Body = body,
    })
  end)
  if not ok then
    return false, tostring(res)
  end
  if res.Success then
    return true, res.StatusCode
  end
  return false, string.format("HTTP %s", tostring(res.StatusCode))
end

local function sendPayload(payload)
  local lastInfo = nil
  for _ = 1, #ENDPOINTS do
    local url = ENDPOINTS[endpointIndex]
    local sent, info = postJson(payload, url)
    if sent then
      return true, info .. " " .. url
    end
    lastInfo = info
    endpointIndex = endpointIndex % #ENDPOINTS + 1
  end
  return false, lastInfo
end

local function disableChat()
  pcall(function()
    StarterGui:SetCoreGuiEnabled(Enum.CoreGuiType.Chat, false)
  end)
end

disableChat()

LocalPlayer.Idled:Connect(function()
  pcall(function()
    VirtualUser:CaptureController()
    VirtualUser:ClickButton2(Vector2.new())
  end)
end)

task.spawn(function()
  while true do
    task.wait(60)
    pcall(function()
      VirtualUser:CaptureController()
    end)
  end
end)

print("[APL Firehose] Started. Trying " .. table.concat(ENDPOINTS, ", ") .. " every " .. INTERVAL .. "s.")

task.spawn(function()
  while true do
    disableChat()

    local ok, payload = pcall(buildPayload)
    if ok then
      local sent, info = sendPayload(payload)
      if sent then
        print("[APL Firehose] Snapshot sent (HTTP " .. tostring(info) .. ").")
      else
        warn("[APL Firehose] Send failed: " .. tostring(info))
      end
    else
      warn("[APL Firehose] Payload error: " .. tostring(payload))
    end

    task.wait(INTERVAL)
  end
end)
