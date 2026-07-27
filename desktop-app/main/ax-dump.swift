#!/usr/bin/swift
import Cocoa
import ApplicationServices

let maxDepth = 12
let maxNodes = 500
let maxChildrenPerNode = 60

var nodeCount = 0
var charBudget = 80_000

let browserBundles: Set<String> = [
  "com.brave.Browser",
  "com.google.Chrome",
  "com.google.Chrome.canary",
  "com.microsoft.edgemac",
  "com.operasoftware.Opera",
  "com.vivaldi.Vivaldi",
  "company.thebrowser.Browser",
  "org.mozilla.firefox",
  "com.apple.Safari",
  "com.apple.SafariTechnologyPreview",
]

func parseCsvEnv(_ key: String) -> Set<String> {
  guard let raw = ProcessInfo.processInfo.environment[key], !raw.isEmpty else { return [] }
  return Set(raw.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
}

let excludePids: Set<Int32> = Set(
  parseCsvEnv("EXCLUDE_PIDS").compactMap { Int32($0) }
    + (ProcessInfo.processInfo.environment["EXCLUDE_PID"].flatMap { Int32($0) }.map { [$0] } ?? [])
)
let excludeBundles = parseCsvEnv("EXCLUDE_BUNDLES")
let excludeNames = parseCsvEnv("EXCLUDE_NAMES")

func shouldExclude(_ app: NSRunningApplication) -> Bool {
  if excludePids.contains(app.processIdentifier) { return true }
  if let bundle = app.bundleIdentifier, excludeBundles.contains(bundle) { return true }
  if let name = app.localizedName {
    for excluded in excludeNames where !excluded.isEmpty {
      if name.localizedCaseInsensitiveContains(excluded) { return true }
    }
  }
  return false
}

func isBrowser(_ bundleId: String) -> Bool {
  browserBundles.contains(bundleId)
    || bundleId.localizedCaseInsensitiveContains("browser")
    || bundleId.localizedCaseInsensitiveContains("chrome")
}

func axString(_ element: AXUIElement, _ attribute: CFString) -> String? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, attribute, &value) == .success,
        let raw = value else { return nil }
  if let s = raw as? String { return s }
  if let n = raw as? NSNumber { return n.stringValue }
  if let attributed = raw as? NSAttributedString { return attributed.string }
  return nil
}

func axRole(_ element: AXUIElement) -> String {
  axString(element, kAXRoleAttribute as CFString)
    ?? axString(element, "AXRole" as CFString)
    ?? axString(element, kAXRoleDescriptionAttribute as CFString)
    ?? "unknown"
}

func axChildren(_ element: AXUIElement) -> [AXUIElement] {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &value) == .success,
        let arr = value as? [AXUIElement] else { return [] }
  return Array(arr.prefix(maxChildrenPerNode))
}

func indent(_ depth: Int) -> String {
  String(repeating: "  ", count: depth)
}

func dump(_ element: AXUIElement, depth: Int) -> String {
  guard depth <= maxDepth, nodeCount < maxNodes, charBudget > 0 else { return "" }
  nodeCount += 1

  let role = axRole(element)
  let title = axString(element, kAXTitleAttribute as CFString)
  let value = axString(element, kAXValueAttribute as CFString)
  let desc = axString(element, kAXDescriptionAttribute as CFString)
  let subrole = axString(element, kAXSubroleAttribute as CFString)

  var line = "\(indent(depth))[\(role)]"
  if let subrole, !subrole.isEmpty { line += " subrole=\"\(subrole.prefix(80))\"" }
  if let title, !title.isEmpty { line += " title=\"\(title.prefix(200))\"" }
  if let desc, !desc.isEmpty, desc != title { line += " desc=\"\(desc.prefix(200))\"" }
  if let value, !value.isEmpty { line += " value=\"\(value.prefix(400))\"" }
  line += "\n"
  charBudget -= line.count
  if charBudget <= 0 || nodeCount >= maxNodes { return line }

  for child in axChildren(element) {
    line += dump(child, depth: depth + 1)
    if nodeCount >= maxNodes || charBudget <= 0 { break }
  }
  return line
}

func appForPid(_ pid: pid_t) -> NSRunningApplication? {
  NSRunningApplication(processIdentifier: pid)
}

func focusedApplication() -> NSRunningApplication? {
  let systemWide = AXUIElementCreateSystemWide()
  var focusedApp: CFTypeRef?
  guard AXUIElementCopyAttributeValue(systemWide, kAXFocusedApplicationAttribute as CFString, &focusedApp) == .success,
        let raw = focusedApp else { return nil }
  let axApp = raw as! AXUIElement
  var pid: pid_t = 0
  guard AXUIElementGetPid(axApp, &pid) == .success, pid > 0 else { return nil }
  return appForPid(pid)
}

func frontmostWindowApplication() -> NSRunningApplication? {
  let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let windowList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
    return nil
  }

  for info in windowList {
    guard let pid = info[kCGWindowOwnerPID as String] as? Int32,
          let layer = info[kCGWindowLayer as String] as? Int,
          layer == 0,
          let app = appForPid(pid),
          app.activationPolicy == .regular,
          !shouldExclude(app) else { continue }

    if let name = info[kCGWindowName as String] as? String,
       name.localizedCaseInsensitiveContains("Page Notes") {
      continue
    }
    return app
  }
  return nil
}

func resolveTargetApplication() -> NSRunningApplication? {
  let candidates: [NSRunningApplication?] = [
    frontmostWindowApplication(),
    NSWorkspace.shared.frontmostApplication,
    focusedApplication(),
  ]

  for candidate in candidates {
    guard let app = candidate, !shouldExclude(app) else { continue }
    return app
  }

  for app in NSWorkspace.shared.runningApplications {
    guard app.activationPolicy == .regular, !shouldExclude(app), !app.isHidden else { continue }
    return app
  }

  return nil
}

func resolveCaptureApplication(windowId: String?) -> NSRunningApplication? {
  if let windowId, let parsed = parseWindowId(windowId), let app = appForPid(parsed.pid), !shouldExclude(app) {
    return app
  }
  return resolveTargetApplication()
}

func enableManualAccessibility(on element: AXUIElement) {
  _ = AXUIElementSetAttributeValue(element, "AXManualAccessibility" as CFString, kCFBooleanTrue)
  _ = AXUIElementSetAttributeValue(element, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
}

func axWindows(for axApp: AXUIElement) -> [AXUIElement] {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &value) == .success,
        let windows = value as? [AXUIElement] else { return [] }
  return windows
}

func focusedWindowElement(for axApp: AXUIElement) -> AXUIElement? {
  var value: CFTypeRef?
  if AXUIElementCopyAttributeValue(axApp, kAXFocusedWindowAttribute as CFString, &value) == .success,
     let raw = value {
    return (raw as! AXUIElement)
  }
  let windows = axWindows(for: axApp)
  return windows.first
}

func parseWindowId(_ windowId: String) -> (pid: pid_t, windowNumber: Int)? {
  let parts = windowId.split(separator: ":", maxSplits: 1).map(String.init)
  guard parts.count == 2,
        let pid = Int32(parts[0]),
        let windowNumber = Int(parts[1]) else { return nil }
  return (pid, windowNumber)
}

func axWindowNumber(_ window: AXUIElement) -> Int? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(window, "AXWindowNumber" as CFString, &value) == .success else {
    return nil
  }
  if let number = value as? NSNumber { return number.intValue }
  return nil
}

func cgWindowBounds(pid: pid_t, windowNumber: Int) -> CGRect? {
  let options: CGWindowListOption = [.optionIncludingWindow]
  guard let list = CGWindowListCopyWindowInfo(options, CGWindowID(windowNumber)) as? [[String: Any]] else {
    return nil
  }
  for info in list {
    guard let owner = info[kCGWindowOwnerPID as String] as? Int32, owner == pid,
          let boundsDict = info[kCGWindowBounds as String] as? [String: Any],
          let x = boundsDict["X"] as? CGFloat,
          let y = boundsDict["Y"] as? CGFloat,
          let width = boundsDict["Width"] as? CGFloat,
          let height = boundsDict["Height"] as? CGFloat else { continue }
    return CGRect(x: x, y: y, width: width, height: height)
  }
  return nil
}

func windowBoundsMatch(_ window: AXUIElement, expected: CGRect) -> Bool {
  var positionValue: CFTypeRef?
  var sizeValue: CFTypeRef?
  guard AXUIElementCopyAttributeValue(window, kAXPositionAttribute as CFString, &positionValue) == .success,
        AXUIElementCopyAttributeValue(window, kAXSizeAttribute as CFString, &sizeValue) == .success,
        let positionRef = positionValue, let sizeRef = sizeValue,
        CFGetTypeID(positionRef) == AXValueGetTypeID(),
        CFGetTypeID(sizeRef) == AXValueGetTypeID() else {
    return false
  }
  var position = CGPoint.zero
  var size = CGSize.zero
  AXValueGetValue(positionRef as! AXValue, .cgPoint, &position)
  AXValueGetValue(sizeRef as! AXValue, .cgSize, &size)
  let actual = CGRect(origin: position, size: size)
  return abs(actual.origin.x - expected.origin.x) < 2
    && abs(actual.origin.y - expected.origin.y) < 2
    && abs(actual.size.width - expected.size.width) < 2
    && abs(actual.size.height - expected.size.height) < 2
}

func axWindowElement(pid: pid_t, windowNumber: Int, windowTitle: String?) -> AXUIElement? {
  let axApp = AXUIElementCreateApplication(pid)
  enableManualAccessibility(on: axApp)
  for window in axWindows(for: axApp) {
    if let number = axWindowNumber(window), number == windowNumber {
      return window
    }
  }
  if let windowTitle, !windowTitle.isEmpty {
    for window in axWindows(for: axApp) {
      if axString(window, kAXTitleAttribute as CFString) == windowTitle {
        return window
      }
    }
  }
  if let bounds = cgWindowBounds(pid: pid, windowNumber: windowNumber) {
    for window in axWindows(for: axApp) {
      if windowBoundsMatch(window, expected: bounds) {
        return window
      }
    }
  }
  return axWindows(for: axApp).first
}

struct TabElement {
  let element: AXUIElement
  let title: String
  let selected: Bool
}

func isSelected(_ element: AXUIElement) -> Bool {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, kAXSelectedAttribute as CFString, &value) == .success,
        let raw = value else { return false }
  if let selected = raw as? Bool { return selected }
  if let number = raw as? NSNumber { return number.boolValue }
  return false
}

func findTabElements(in window: AXUIElement) -> [TabElement] {
  var tabs: [TabElement] = []
  func walk(_ element: AXUIElement, depth: Int) {
    guard depth <= 10 else { return }
    let role = axRole(element)
    let subrole = axString(element, kAXSubroleAttribute as CFString) ?? ""
    let isTab = subrole == "AXTabButton"
      || role == "AXTab"
      || (role == "AXRadioButton" && subrole.localizedCaseInsensitiveContains("tab"))
    if isTab {
      let title = axString(element, kAXTitleAttribute as CFString)
        ?? axString(element, kAXDescriptionAttribute as CFString)
        ?? "Tab \(tabs.count + 1)"
      tabs.append(TabElement(element: element, title: title, selected: isSelected(element)))
    }
    for child in axChildren(element) {
      walk(child, depth: depth + 1)
    }
  }
  walk(window, depth: 0)
  return tabs
}

func selectTab(_ element: AXUIElement) {
  _ = AXUIElementPerformAction(element, kAXPressAction as CFString)
}

func jsonEscape(_ value: String) -> String {
  value
    .replacingOccurrences(of: "\\", with: "\\\\")
    .replacingOccurrences(of: "\"", with: "\\\"")
    .replacingOccurrences(of: "\n", with: "\\n")
}

func intValue(_ value: Any?) -> Int? {
  guard let value else { return nil }
  if let number = value as? Int { return number }
  if let number = value as? Int32 { return Int(number) }
  if let number = value as? NSNumber { return number.intValue }
  return nil
}

func int32Value(_ value: Any?) -> Int32? {
  guard let number = intValue(value) else { return nil }
  return Int32(number)
}

func cgFloatValue(_ value: Any?) -> CGFloat? {
  guard let value else { return nil }
  if let number = value as? CGFloat { return number }
  if let number = value as? Double { return CGFloat(number) }
  if let number = value as? Int { return CGFloat(number) }
  if let number = value as? NSNumber { return CGFloat(number.doubleValue) }
  return nil
}

func listWindowsJson() -> String {
  let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let windowList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
    return "[]"
  }
  var rows: [String] = []
  var seen = Set<String>()
  for info in windowList {
    guard let pid = int32Value(info[kCGWindowOwnerPID as String]),
          let windowNumber = intValue(info[kCGWindowNumber as String]),
          let layer = intValue(info[kCGWindowLayer as String]),
          layer == 0,
          let app = appForPid(pid),
          app.activationPolicy == .regular,
          !shouldExclude(app) else { continue }
    let title = (info[kCGWindowName as String] as? String) ?? ""
    if !title.isEmpty, title.localizedCaseInsensitiveContains("Page Notes") { continue }
    guard let bounds = info[kCGWindowBounds as String] as? [String: Any],
          let width = cgFloatValue(bounds["Width"]),
          let height = cgFloatValue(bounds["Height"]),
          width >= 120, height >= 80 else { continue }
    let id = "\(pid):\(windowNumber)"
    if seen.contains(id) { continue }
    seen.insert(id)
    let bundleId = app.bundleIdentifier ?? ""
    let appName = app.localizedName ?? "App"
    let displayTitle = title.isEmpty ? appName : title
    rows.append(
      """
      {"id":"\(jsonEscape(id))","pid":\(pid),"windowNumber":\(windowNumber),"title":"\(jsonEscape(displayTitle))","appName":"\(jsonEscape(appName))","bundleId":"\(jsonEscape(bundleId))","isBrowser":\(isBrowser(bundleId) ? "true" : "false")}
      """
    )
  }
  return "[\(rows.joined(separator: ","))]"
}

func listTabsJson(windowId: String) -> String {
  guard let parsed = parseWindowId(windowId),
        let app = appForPid(parsed.pid),
        isBrowser(app.bundleIdentifier ?? ""),
        let window = axWindowElement(pid: parsed.pid, windowNumber: parsed.windowNumber, windowTitle: nil) else {
    return "[]"
  }
  enableManualAccessibility(on: window)
  let tabs = findTabElements(in: window)
  let rows = tabs.enumerated().map { index, tab in
    """
    {"index":\(index),"title":"\(jsonEscape(tab.title))","selected":\(tab.selected ? "true" : "false")}
    """
  }
  return "[\(rows.joined(separator: ","))]"
}

let cliArgs = Array(CommandLine.arguments.dropFirst())

guard AXIsProcessTrusted() else {
  fputs("Accessibility permission required for Page Notes\n", stderr)
  exit(3)
}

if cliArgs.first == "--list-windows" {
  print(listWindowsJson())
  exit(0)
}

if cliArgs.first == "--list-tabs", cliArgs.count >= 2 {
  print(listTabsJson(windowId: cliArgs[1]))
  exit(0)
}

var targetWindowId: String? = nil
var targetTabIndex: Int? = nil
var index = 0
while index < cliArgs.count {
  let arg = cliArgs[index]
  if arg == "--window-id", index + 1 < cliArgs.count {
    targetWindowId = cliArgs[index + 1]
    index += 2
    continue
  }
  if arg == "--tab-index", index + 1 < cliArgs.count {
    targetTabIndex = Int(cliArgs[index + 1])
    index += 2
    continue
  }
  index += 1
}

guard let target = resolveCaptureApplication(windowId: targetWindowId) else {
  fputs("No suitable application found (overlay may be the only visible app)\n", stderr)
  exit(2)
}

let pid = target.processIdentifier
let appName = target.localizedName ?? "Unknown"
let bundleId = target.bundleIdentifier ?? ""
let axApp = AXUIElementCreateApplication(pid)

enableManualAccessibility(on: axApp)
for window in axWindows(for: axApp) {
  enableManualAccessibility(on: window)
}
Thread.sleep(forTimeInterval: 0.35)

var captureRoot: AXUIElement = axApp
if let targetWindowId, let parsed = parseWindowId(targetWindowId),
   let window = axWindowElement(pid: parsed.pid, windowNumber: parsed.windowNumber, windowTitle: nil) {
  captureRoot = window
} else if isBrowser(bundleId), let window = focusedWindowElement(for: axApp) {
  captureRoot = window
} else if let window = focusedWindowElement(for: axApp) {
  captureRoot = window
}

if let targetTabIndex {
  let tabs = findTabElements(in: captureRoot)
  if targetTabIndex >= 0, targetTabIndex < tabs.count {
    selectTab(tabs[targetTabIndex].element)
    Thread.sleep(forTimeInterval: 0.25)
  }
}

nodeCount = 0
charBudget = 80_000
let tree = dump(captureRoot, depth: 0)

print("APP: \(appName)")
print("BUNDLE: \(bundleId)")
print("PID: \(pid)")
print("---")
print(tree)
