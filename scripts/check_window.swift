// Inspect window bounds only. No Screen Recording or Accessibility access is needed.
import AppKit
import CoreGraphics

guard CommandLine.arguments.count == 2, let pid = pid_t(CommandLine.arguments[1]) else {
    exit(2)
}

let deadline = Date().addingTimeInterval(45)
var firstSeen: Date?
while Date() < deadline {
    guard let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated else {
        print("::error title=macOS launch::The installed process exited.")
        exit(1)
    }
    let windows = CGWindowListCopyWindowInfo(
        [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID
    ) as? [[String: Any]] ?? []
    let visible = windows.contains { window in
        guard let owner = window[kCGWindowOwnerPID as String] as? NSNumber,
              owner.int32Value == pid,
              let layer = window[kCGWindowLayer as String] as? NSNumber,
              layer.intValue == 0,
              let rect = window[kCGWindowBounds as String] as? [String: NSNumber],
              let width = rect["Width"], let height = rect["Height"] else { return false }
        return width.intValue >= 800 && height.intValue >= 500
    }
    if visible && app.isFinishedLaunching {
        if let start = firstSeen, Date().timeIntervalSince(start) >= 3 {
            print("::notice title=macOS launch::The installed app finished launching and displayed a full-size window.")
            exit(0)
        }
        firstSeen = firstSeen ?? Date()
    } else {
        firstSeen = nil
    }
    Thread.sleep(forTimeInterval: 0.25)
}
print("::error title=macOS launch::No stable application window within 45 seconds.")
exit(1)
