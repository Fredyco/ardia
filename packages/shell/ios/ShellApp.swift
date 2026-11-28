import AppKit
import Carbon.HIToolbox
import ExpoModulesCore

public enum ShellApp {
  /// The name shown to the user. The executable keeps its original name, so processName is only the last fallback.
  static var displayName: String {
    for key in ["CFBundleDisplayName", "CFBundleName"] {
      if let name = Bundle.main.object(forInfoDictionaryKey: key) as? String, !name.isEmpty { return name }
    }
    return ProcessInfo.processInfo.processName
  }

  public static func shouldTerminate() -> NSApplication.TerminateReply { QuitFlow.shared.shouldTerminate() }
  public static func reopen(hasVisibleWindows: Bool) -> Bool {
    WindowManager.shared.reopenFromDock()
    return true
  }
  public static func dockMenu() -> NSMenu { MainMenu.dockMenu() }
}
