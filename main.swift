import AppKit
import Foundation
import UniformTypeIdentifiers
import WebKit

// MARK: - Native <-> web bridge

final class MacBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var host: NSObject?

    private func loadText(_ text: String, name: String) {
        guard let host = host as? AppDelegate else { return }
        host.loadText(text, name: name)
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        switch message.name {
        case "macCopy":
            guard let body = message.body as? [String: Any], let text = body["text"] as? String else {
                replyHandler(false, "Invalid copy payload")
                return
            }
            let pasteboard = NSPasteboard.general
            pasteboard.clearContents()
            replyHandler(pasteboard.setString(text, forType: .string), nil)

        case "macPaste":
            replyHandler(NSPasteboard.general.string(forType: .string) ?? "", nil)

        case "macOpenLink":
            guard let body = message.body as? [String: Any],
                  let urlString = body["url"] as? String,
                  let url = URL(string: urlString) else {
                replyHandler(false, "Invalid link")
                return
            }
            replyHandler(NSWorkspace.shared.open(url), nil)

        case "macOpen":
            DispatchQueue.main.async {
                let panel = NSOpenPanel()
                panel.title = "Open Markdown or Text"
                panel.canChooseFiles = true
                panel.canChooseDirectories = false
                panel.allowsMultipleSelection = false
                panel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText, .plainText]
                panel.begin { result in
                    guard result == .OK, let url = panel.urls.first else {
                        replyHandler(false, nil)
                        return
                    }
                    let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
                    self.loadText(text, name: url.lastPathComponent)
                    replyHandler(true, nil)
                }
            }

        case "macSave":
            guard let body = message.body as? [String: Any], let text = body["text"] as? String else {
                replyHandler(false, "Invalid save payload")
                return
            }
            let suggested = body["filename"] as? String ?? "facebook-post.txt"
            DispatchQueue.main.async {
                let panel = NSSavePanel()
                panel.title = "Save Plain Text"
                panel.nameFieldStringValue = suggested
                panel.allowedContentTypes = [.plainText]
                panel.begin { result in
                    guard result == .OK, let url = panel.url else {
                        replyHandler(false, nil)
                        return
                    }
                    let ok = (try? text.write(to: url, atomically: true, encoding: .utf8)) != nil
                    replyHandler(ok, ok ? nil : "Could not write file")
                }
            }

        default:
            replyHandler(nil, "Unknown handler \(message.name)")
        }
    }
}

// MARK: - Web view that accepts dropped files

protocol FileDropDelegate: AnyObject {
    func openDroppedFile(_ url: URL)
}

final class DropWebView: WKWebView {
    weak var dropDelegate: FileDropDelegate?

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        registerForDraggedTypes([.fileURL])
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        registerForDraggedTypes([.fileURL])
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        sender.draggingSourceOperationMask.contains(.copy) ? .copy : .generic
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        guard let objects = sender.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: nil),
              let url = objects.first as? URL else { return false }
        dropDelegate?.openDroppedFile(url)
        return true
    }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, FileDropDelegate {
    private var window: NSWindow!
    private var webView: DropWebView!
    private let bridge = MacBridge()

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenus()

        let configuration = WKWebViewConfiguration()
        let controller = configuration.userContentController
        ["macCopy", "macPaste", "macOpen", "macSave", "macOpenLink"].forEach {
            controller.addScriptMessageHandler(bridge, contentWorld: .page, name: $0)
        }

        webView = DropWebView(frame: NSRect(x: 0, y: 0, width: 1180, height: 820),
                              configuration: configuration)
        webView.autoresizingMask = [.width, .height]
        webView.dropDelegate = self
        bridge.host = self

        window = NSWindow(contentRect: webView.frame,
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Markdown → Plain Text (Debug)"
        window.minSize = NSSize(width: 900, height: 600)
        window.center()
        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        loadBundledApp()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func openDroppedFile(_ url: URL) {
        let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        loadText(text, name: url.lastPathComponent)
    }

    // Called by the native bridge and by drag/drop.
    func loadText(_ text: String, name: String) {
        let payload: [String: String] = ["text": text, "name": name]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
           let json = String(data: data, encoding: .utf8) {
            webView.evaluateJavaScript("window.__md2plainLoadText && window.__md2plainLoadText(\(json))")
        }
    }

    private func loadBundledApp() {
        guard let htmlURL = Bundle.main.url(forResource: "index", withExtension: "html"),
              let cssURL = Bundle.main.url(forResource: "styles", withExtension: "css"),
              let jsURL = Bundle.main.url(forResource: "app", withExtension: "js"),
              let html = try? String(contentsOf: htmlURL, encoding: .utf8),
              let css = try? String(contentsOf: cssURL, encoding: .utf8),
              let js = try? String(contentsOf: jsURL, encoding: .utf8) else {
            webView.loadHTMLString("<h1>Missing bundled resources</h1>", baseURL: nil)
            return
        }

        // Inline the assets and use a synthetic https origin so localStorage works.
        let inlined = html
            .replacingOccurrences(of: "<link rel=\"stylesheet\" href=\"styles.css\" />",
                                  with: "<style>\n\(css)\n</style>")
            .replacingOccurrences(of: "<script src=\"app.js\"></script>",
                                  with: "<script>\n\(js)\n</script>")
        webView.loadHTMLString(inlined, baseURL: URL(string: "https://md2plain.local/"))
    }

    private func buildMenus() {
        let mainMenu = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(NSMenuItem(title: "About Content Creater",
                                   action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
                                   keyEquivalent: ""))
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(NSMenuItem(title: "Quit",
                                   action: #selector(NSApplication.terminate(_:)),
                                   keyEquivalent: "q"))
        appItem.submenu = appMenu
        mainMenu.addItem(appItem)

        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(NSMenuItem(title: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
        editMenu.addItem(NSMenuItem(title: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
        editMenu.addItem(NSMenuItem(title: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
        editMenu.addItem(NSMenuItem(title: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
        editItem.submenu = editMenu
        mainMenu.addItem(editItem)

        NSApp.mainMenu = mainMenu
    }
}

let application = NSApplication.shared
let delegate = AppDelegate()
application.delegate = delegate
application.setActivationPolicy(.regular)
application.run()
