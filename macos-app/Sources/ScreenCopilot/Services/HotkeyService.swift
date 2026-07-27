import AppKit
import Carbon.HIToolbox

final class HotkeyService {
    var onAction: ((String) -> Void)?

    private static let panelHotkeyActions: Set<String> = [
        "focus", "codePrev", "codeNext",
    ]

    private var handlers: [String: EventHotKeyRef?] = [:]
    private var ids: [UInt32: String] = [:]
    private var nextID: UInt32 = 1
    private var eventHandler: EventHandlerRef?

    func register(defaults: [String: String] = AppConfig.hotkeys) {
        unregisterAll()
        installHandler()
        for (action, combo) in defaults where !Self.panelHotkeyActions.contains(action) {
            register(action: action, combo: combo)
        }
    }

    func matches(event: NSEvent, combo: String) -> Bool {
        guard let (keyCode, modifiers) = Self.parseCombo(combo) else { return false }
        return UInt32(event.keyCode) == keyCode && Self.carbonModifiers(from: event) == modifiers
    }

    func action(for event: NSEvent, in hotkeys: [String: String]) -> String? {
        for (action, combo) in hotkeys where Self.panelHotkeyActions.contains(action) {
            if matches(event: event, combo: combo) {
                return action
            }
        }
        return nil
    }

    func unregisterAll() {
        for (_, ref) in handlers {
            if let ref { UnregisterEventHotKey(ref) }
        }
        handlers.removeAll()
        ids.removeAll()
    }

    private func installHandler() {
        guard eventHandler == nil else { return }
        var eventType = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(
            GetApplicationEventTarget(),
            { _, event, userData -> OSStatus in
                guard let userData else { return noErr }
                let service = Unmanaged<HotkeyService>.fromOpaque(userData).takeUnretainedValue()
                var hotKeyID = EventHotKeyID()
                GetEventParameter(
                    event,
                    EventParamName(kEventParamDirectObject),
                    EventParamType(typeEventHotKeyID),
                    nil,
                    MemoryLayout<EventHotKeyID>.size,
                    nil,
                    &hotKeyID
                )
                if let action = service.ids[hotKeyID.id] {
                    DispatchQueue.main.async {
                        service.onAction?(action)
                    }
                }
                return noErr
            },
            1,
            &eventType,
            Unmanaged.passUnretained(self).toOpaque(),
            &eventHandler
        )
    }

    private func register(action: String, combo: String) {
        guard let (keyCode, modifiers) = Self.parseCombo(combo) else { return }
        let id = nextID
        nextID += 1
        let hotKeyID = EventHotKeyID(signature: OSType(0x5343_504C), id: id)
        var ref: EventHotKeyRef?
        let status = RegisterEventHotKey(
            keyCode,
            modifiers,
            hotKeyID,
            GetApplicationEventTarget(),
            0,
            &ref
        )
        guard status == noErr else { return }
        handlers[action] = ref
        ids[id] = action
    }

    private static func carbonModifiers(from event: NSEvent) -> UInt32 {
        var modifiers: UInt32 = 0
        if event.modifierFlags.contains(.command) { modifiers |= UInt32(cmdKey) }
        if event.modifierFlags.contains(.shift) { modifiers |= UInt32(shiftKey) }
        if event.modifierFlags.contains(.option) { modifiers |= UInt32(optionKey) }
        if event.modifierFlags.contains(.control) { modifiers |= UInt32(controlKey) }
        return modifiers
    }

    private static func parseCombo(_ combo: String) -> (UInt32, UInt32)? {
        let parts = combo.split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces) }
        var modifiers: UInt32 = 0
        var keyPart: String?

        for part in parts {
            switch part.lowercased() {
            case "meta", "command", "cmd":
                modifiers |= UInt32(cmdKey)
            case "shift":
                modifiers |= UInt32(shiftKey)
            case "alt", "option":
                modifiers |= UInt32(optionKey)
            case "ctrl", "control":
                modifiers |= UInt32(controlKey)
            default:
                keyPart = part
            }
        }

        guard let keyPart, let keyCode = keyCode(for: keyPart) else { return nil }
        return (keyCode, modifiers)
    }

    private static func keyCode(for part: String) -> UInt32? {
        switch part {
        case "Backslash", "\\":
            return UInt32(kVK_ANSI_Backslash)
        case "ArrowLeft":
            return UInt32(kVK_LeftArrow)
        case "ArrowRight":
            return UInt32(kVK_RightArrow)
        case "ArrowUp":
            return UInt32(kVK_UpArrow)
        case "ArrowDown":
            return UInt32(kVK_DownArrow)
        case "[", "LeftBracket":
            return UInt32(kVK_ANSI_LeftBracket)
        case "]", "RightBracket":
            return UInt32(kVK_ANSI_RightBracket)
        case "<", "Comma":
            return UInt32(kVK_ANSI_Comma)
        case ">", "Period":
            return UInt32(kVK_ANSI_Period)
        default:
            if part.count == 1, let char = part.lowercased().first {
                switch char {
                case "a": return UInt32(kVK_ANSI_A)
                case "d": return UInt32(kVK_ANSI_D)
                case "f": return UInt32(kVK_ANSI_F)
                case "j": return UInt32(kVK_ANSI_J)
                case "k": return UInt32(kVK_ANSI_K)
                case "o": return UInt32(kVK_ANSI_O)
                case "p": return UInt32(kVK_ANSI_P)
                case "s": return UInt32(kVK_ANSI_S)
                case "w": return UInt32(kVK_ANSI_W)
                default: break
                }
            }
            return nil
        }
    }
}
