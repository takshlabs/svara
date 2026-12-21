import AppKit
import WebKit

let smoke = CommandLine.arguments.contains("--smoke-test")
final class App: NSObject, NSApplicationDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKDownloadDelegate {
    var window: NSWindow!
    var web: WKWebView!
    let server = Process()
    let input = Pipe()
    let output = Pipe()
    var origin: URL?
    var closing = false
    var rendererReloads: [TimeInterval] = []
    var downloads: [ObjectIdentifier: (temporary: URL, destination: URL)] = [:]
    var smokeHome: URL?
    #if TAAL_TRIAL
    let licenseSize = NSSize(width: 500, height: 405)
    var showingLicense = true
    #endif
    func fail(_ reason: String) {
        if smoke { fputs(reason+"\n", stderr); exit(1) }
        let alert = NSAlert()
        alert.messageText = "Svara could not start."
        alert.informativeText = reason
        alert.runModal()
        NSApp.terminate(nil)
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit Svara", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let item = NSMenuItem()
        menu.addItem(item)
        item.submenu = appMenu
        let edit = NSMenu(title: "Edit")
        let editItem = NSMenuItem()
        menu.addItem(editItem)
        editItem.submenu = edit
        for (name,action,key) in [("Undo","undo:","z"),("Cut","cut:","x"),("Copy","copy:","c"),("Paste","paste:","v"),("Select All","selectAll:","a")] {
            edit.addItem(withTitle:name,action:NSSelectorFromString(action),keyEquivalent:key)
        }
        NSApp.mainMenu = menu
        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(self, name:"save")
        web = WKWebView(frame:.zero,configuration:config)
        web.uiDelegate = self
        web.navigationDelegate = self
        #if TAAL_TRIAL
        let initialSize = licenseSize
        #else
        let frame = NSScreen.main?.visibleFrame ?? NSRect(x:0,y:0,width:1440,height:900)
        let initialSize = NSSize(width: frame.width - 36, height: frame.height - 64)
        #endif
        window = NSWindow(contentRect:NSRect(origin: .zero, size: initialSize), styleMask:[.titled,.closable,.resizable,.miniaturizable], backing:.buffered, defer:false)
        #if TAAL_TRIAL
        window.title = "Svara Pilot"
        #else
        window.title = "Svara"
        #endif
        window.appearance = NSAppearance(named:.darkAqua)
        #if TAAL_TRIAL
        window.contentMinSize = NSSize(width: 355, height: 340)
        #else
        window.minSize = NSSize(width:940,height:620)
        #endif
        window.contentView = web
        window.center()
        #if !TAAL_TRIAL
        if !smoke { window.setFrameAutosaveName("SvaraStudio") }
        #endif
        if !smoke { window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps:true) }
        guard let resources = Bundle.main.resourceURL else { return fail("Missing resources.") }
        #if TAAL_TRIAL
        guard let bin = Bundle.main.executableURL?.deletingLastPathComponent().path,
              !bin.contains(":"), ["node", "ffmpeg", "ffprobe"].allSatisfy({
                  FileManager.default.isExecutableFile(atPath: bin + "/" + $0)
              }) else { return fail("Cannot locate the bundled trial tools. Reinstall the trial in Applications.") }
        let node = bin + "/node"
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let support = home + "/Library/Application Support/"
        let previous = support + "Taalsamhit Trial"
        let pilotHome = FileManager.default.fileExists(atPath: previous)
            ? previous : support + "Svara Pilot"
        var env = ["PATH": bin, "HOME": home, "TMPDIR": FileManager.default.temporaryDirectory.path,
                   "TAAL_HOME": pilotHome]
        server.currentDirectoryURL = resources
        #else
        let paths = [FileManager.default.homeDirectoryForCurrentUser.path+"/.local/bin","/opt/homebrew/bin","/usr/local/bin","/usr/bin","/bin"]
        guard let node = paths.map({$0+"/node"}).first(where:FileManager.default.isExecutableFile(atPath:)) else {return fail("Install Node.js 22.13 or later.")}
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = paths.joined(separator:":")
        #endif
        env["PORT"] = "0"
        env["TAAL_PARENT"] = "1"
        if smoke {
            let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            smokeHome = home
            env["TAAL_HOME"] = home.path
        }
        server.executableURL = URL(fileURLWithPath:node)
        server.arguments = [resources.appendingPathComponent("server/main.mjs").path]
        server.environment = env
        server.standardOutput = output
        server.standardInput = input
        server.terminationHandler = { _ in
            DispatchQueue.main.async {if !self.closing { self.fail("Local library service stopped. Check Node.js and the library folder.") }}
        }
        output.fileHandleForReading.readabilityHandler = { h in
            let data = h.availableData
            guard !data.isEmpty else {h.readabilityHandler = nil;return}
            guard let line = String(data:data,encoding:.utf8)?.trimmingCharacters(in:.whitespacesAndNewlines),let url = URL(string:line),url.host=="127.0.0.1" else {return}
            h.readabilityHandler = nil
            DispatchQueue.main.async {
                self.origin = url
                self.web.load(URLRequest(url:url))
            }
        }
        do {try server.run()} catch {fail(error.localizedDescription)}
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
            if self.origin == nil && !self.closing {
                self.fail("The local library did not start. Open Svara again.")
            }
        }
        if smoke { DispatchQueue.main.asyncAfter(deadline:.now()+15){ self.fail("Native smoke test timed out.") } }
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, url.scheme=="http",url.host=="127.0.0.1",url.port==origin?.port {
            decisionHandler(action.shouldPerformDownload ? .download : .allow)
            return
        }
        if let url = action.request.url, url.scheme == "https", action.navigationType == .linkActivated,
           url.host == "www.beatport.com" || (url.host == "www.chosic.com" && url.path == "/music-genre-finder") {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let http = response.response as? HTTPURLResponse
        let attachment = http?.value(forHTTPHeaderField: "Content-Disposition")?.hasPrefix("attachment;") == true
        decisionHandler(attachment ? .download : .allow)
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: window) { result in
            guard result == .OK, let destination = panel.url else {
                completionHandler(nil)
                return
            }
            let temporary = destination.deletingLastPathComponent().appendingPathComponent(".svara-" + UUID().uuidString)
            self.downloads[ObjectIdentifier(download)] = (temporary, destination)
            completionHandler(temporary)
        }
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let file = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let manager = FileManager.default
        do {
            if manager.fileExists(atPath: file.destination.path) {
                _ = try manager.replaceItemAt(file.destination, withItemAt: file.temporary)
            } else {
                try manager.moveItem(at: file.temporary, to: file.destination)
            }
        } catch {
            try? manager.removeItem(at: file.temporary)
            NSAlert(error: error).runModal()
        }
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = downloads.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.temporary)
            NSAlert(error: error).runModal()
        }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        let now = ProcessInfo.processInfo.systemUptime
        rendererReloads.removeAll { now - $0 > 60 }
        if rendererReloads.count >= 3 {
            fail("The display service stopped. Open Svara again.")
        } else if let origin {
            rendererReloads.append(now)
            webView.load(URLRequest(url: origin))
        }
    }
    func webView(_ webView: WKWebView,didFinish navigation: WKNavigation!) {
        #if TAAL_TRIAL
        if !smoke {
            webView.evaluateJavaScript("!!document.querySelector('[data-license-screen]')") { result, _ in
                guard let locked = result as? Bool, self.showingLicense != locked else { return }
                self.showingLicense = locked
                let frame = self.window.screen?.visibleFrame ?? NSRect(x:0,y:0,width:1440,height:900)
                self.window.contentMinSize = locked ? NSSize(width: 355, height: 340) : NSSize(width: 940, height: 590)
                self.window.setContentSize(locked ? self.licenseSize : NSSize(width: frame.width - 36, height: frame.height - 64))
                self.window.center()
            }
        }
        #endif
        if smoke {
            DispatchQueue.main.asyncAfter(deadline:.now()+1.5) {
                #if TAAL_TRIAL
                webView.evaluateJavaScript("!!document.querySelector('input#invite')?.getClientRects().length") { value,error in
                    guard value as? Bool == true else {return self.fail(error?.localizedDescription ?? "Trial invite did not load.")}
                    print("Native WebKit loaded trial invite")
                    NSApp.terminate(nil)
                }
                #else
                webView.evaluateJavaScript("document.querySelector('#setup-title')?.textContent === 'Set up your library' && document.documentElement.dataset.style === 'ink'") { value,error in
                    guard value as? Bool == true else {return self.fail(error?.localizedDescription ?? "Library setup did not load.")}
                    webView.evaluateJavaScript("Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Skip for now').click()")
                    DispatchQueue.main.asyncAfter(deadline:.now()+0.8) {
                        webView.evaluateJavaScript("document.querySelectorAll('.table.list .trackrow').length === 24") { value,error in
                            guard value as? Bool == true else {return self.fail(error?.localizedDescription ?? "Crate Table did not load.")}
                            print("Native WebKit loaded library setup and 24 tracks in Crate Table")
                            NSApp.terminate(nil)
                        }
                    }
                }
                #endif
            }
        }
    }
    func webView(_ webView: WKWebView,runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for:window) { response in completionHandler(response == .OK ? panel.urls : nil) }
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body=message.body as? [String:String],let data=body["data"],let name=body["filename"] else {return}
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.beginSheetModal(for:window) { response in
            guard response == .OK, let url=panel.url else {return}
            do {
                if name.hasSuffix(".crate"), let binary = Data(base64Encoded:data) {
                    try binary.write(to:url, options:.atomic)
                } else {try data.write(to:url,atomically:true,encoding:.utf8)}
            }
            catch { NSAlert(error:error).runModal() }
        }
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool {true}
    func applicationWillTerminate(_ notification: Notification) {
        closing = true
        input.fileHandleForWriting.closeFile()
        if server.isRunning {server.terminate()}
        for file in downloads.values {
            try? FileManager.default.removeItem(at: file.temporary)
        }
        if let smokeHome {
            if server.isRunning { server.waitUntilExit() }
            try? FileManager.default.removeItem(at: smokeHome)
        }
    }
}
let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(smoke ? .accessory : .regular)
app.run()
