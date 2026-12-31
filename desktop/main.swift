import AppKit
import AuthenticationServices
import UniformTypeIdentifiers
import WebKit

let smoke = CommandLine.arguments.contains("--smoke-test")
#if TAAL_MAC_QA
let studioSmoke: URL? = {
    guard smoke, let option = CommandLine.arguments.firstIndex(of: "--studio-smoke"),
          CommandLine.arguments.indices.contains(option + 1) else { return nil }
    return URL(fileURLWithPath: CommandLine.arguments[option + 1], isDirectory: true)
}()
#endif
final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply, WKDownloadDelegate, ASWebAuthenticationPresentationContextProviding {
    var window: NSWindow!
    var web: WKWebView!
    let server = Process()
    let input = Pipe()
    let output = Pipe()
    var origin: URL?
    private var outputBuffer = Data()
    private var authentication: ASWebAuthenticationSession?
    private var authID: UUID?
    private var pendingBillingReturn = false
    var closing = false
    var rendererReloads: [TimeInterval] = []
    var downloads: [ObjectIdentifier: (temporary: URL, destination: URL)] = [:]
    var smokeHome: URL?
    let pickerToken = UUID().uuidString
    private var nativeAudio: AnyObject?
    var headerHeight: CGFloat = 44
    let shellKey = "SravaShellPreferencesV1"
    let titlebarButtons: [NSWindow.ButtonType] = [.closeButton, .miniaturizeButton, .zoomButton]
    #if TAAL_MAC_QA
    var studioSmokeStarted = false
    #endif
    #if TAAL_TRIAL
    let licenseSize = NSSize(width: 500, height: 405)
    var showingLicense = true
    #endif
    func fail(_ reason: String) {
        if smoke { fputs(reason+"\n", stderr); exit(1) }
        let alert = NSAlert()
        alert.messageText = "Srāva could not start."
        alert.informativeText = reason
        alert.runModal()
        NSApp.terminate(nil)
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit Srāva", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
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
        config.userContentController.add(self, name:"dragWindow")
        config.userContentController.add(self, name:"shellPreferences")
        // The local server has a new port on each launch. Restore only UI preferences.
        if !smoke, let json = UserDefaults.standard.string(forKey: shellKey) {
            let encoded = Data(json.utf8).base64EncodedString()
            config.userContentController.addUserScript(WKUserScript(
                source: "window.sravaShell = atob('\(encoded)')",
                injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        config.userContentController.addUserScript(WKUserScript(
            source: "document.documentElement.classList.add('native-mac')",
            injectionTime: .atDocumentEnd, forMainFrameOnly: true))

        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "pick")
        #if !TAAL_TRIAL
        let audioMode = ProcessInfo.processInfo.environment["SVARA_MAC_AUDIO"]
        if #available(macOS 15.0, *), audioMode == nil || audioMode == "native" {
            nativeAudio = MacTransport()
            config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "transport")
        }
        #endif
        #if TAAL_MAC_QA
        if studioSmoke != nil {
            config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "qaCapture")
        }
        #endif
        web = WKWebView(frame:.zero,configuration:config)
        web.uiDelegate = self
        web.navigationDelegate = self
        #if TAAL_TRIAL
        let initialSize = licenseSize
        #else
        let frame = NSScreen.main?.visibleFrame ?? NSRect(x:0,y:0,width:1440,height:900)
        let initialSize = NSSize(width: frame.width - 36, height: frame.height - 64)
        #endif
        window = NSWindow(contentRect:NSRect(origin: .zero, size: initialSize), styleMask:[.titled,.closable,.resizable,.miniaturizable,.fullSizeContentView], backing:.buffered, defer:false)
        #if TAAL_TRIAL
        window.title = "Srāva Pilot"
        #else
        window.title = "Srāva"
        #endif
        window.appearance = NSAppearance(named:.darkAqua)
        #if TAAL_TRIAL
        window.contentMinSize = NSSize(width: 355, height: 340)
        #else
        window.minSize = NSSize(width:940,height:620)
        #endif
        window.delegate = self
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = false
        window.contentView = web
        window.center()
        #if !TAAL_TRIAL
        if !smoke { window.setFrameAutosaveName("SvaraStudio") }
        #endif
        var showWindow = !smoke
        #if TAAL_MAC_QA
        showWindow = showWindow || studioSmoke != nil
        #endif
        if showWindow {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps:true)
        }
        alignWindowButtons()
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
        env["SVARA_NATIVE_GOOGLE"] = "1"
        env["TAAL_PARENT"] = "1"
        env["TAAL_MAC_PICKER_TOKEN"] = pickerToken
        env["TAAL_MAC_NATIVE_AUDIO"] = nativeAudio != nil ? "1" : "0"
        if smoke {
            var fixtureHome: URL?
            #if TAAL_MAC_QA
            fixtureHome = studioSmoke
            #endif
            if let fixtureHome {
                env["HOME"] = fixtureHome.path
                env["TAAL_HOME"] = fixtureHome.appendingPathComponent("Svara data").path
            } else {
                let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                smokeHome = home
                env["TAAL_HOME"] = home.path
            }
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
            DispatchQueue.main.async { self.receiveServerOutput(data) }
        }
        do {try server.run()} catch {fail(error.localizedDescription)}
        DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
            if self.origin == nil && !self.closing {
                self.fail("The local library did not start. Open Srāva again.")
            }
        }
        if smoke {
            var timeout: TimeInterval = 15
            #if TAAL_MAC_QA
            if studioSmoke != nil { timeout = 75 }
            #endif
            DispatchQueue.main.asyncAfter(deadline: .now() + timeout) {
                self.fail("Native smoke test timed out.")
            }
        }
    }
    private func receiveServerOutput(_ data: Data) {
        outputBuffer.append(data)
        if outputBuffer.count > 32768 {
            outputBuffer.removeAll()
            return
        }
        while let newline = outputBuffer.firstIndex(of: 10) {
            let line = String(decoding: outputBuffer[..<newline], as: UTF8.self)
            outputBuffer.removeSubrange(...newline)
            if origin == nil, let url = URL(string: line), url.scheme == "http",
               url.host == "127.0.0.1", url.port != nil {
                origin = url
                web.load(URLRequest(url: url))
            } else if line.hasPrefix("oauth-start "), let google = URL(string: String(line.dropFirst(12))) {
                startAuthentication(google)
            } else if line == "oauth-cancel" {
                cancelAuthentication()
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window }

    private func cancelAuthentication() {
        authID = nil
        authentication?.cancel()
        authentication = nil
    }

    private func startAuthentication(_ url: URL) {
        guard url.scheme == "https", url.host == "accounts.google.com",
              url.port == nil, url.user == nil, url.password == nil,
              url.path == "/o/oauth2/v2/auth" else { return }
        cancelAuthentication()
        let id = UUID()
        authID = id
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "srava-google-auth") {
            [weak self] _, error in
            DispatchQueue.main.async {
                guard let self, self.authID == id else { return }
                self.authentication = nil
                self.authID = nil
                if let failure = error as? ASWebAuthenticationSessionError, failure.code != .canceledLogin {
                    self.googleFallback()
                } else if error != nil {
                    self.web.evaluateJavaScript("window.dispatchEvent(new Event('srava:oauth-cancel'))")
                }
            }
        }
        session.presentationContextProvider = self
        authentication = session
        if !session.start() {
            cancelAuthentication()
            googleFallback()
        }
    }

    private func googleFallback() {
        guard let url = origin?.appendingPathComponent("account/google/fallback") else { return }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("1", forHTTPHeaderField: "X-Taal")
        request.setValue(pickerToken, forHTTPHeaderField: "X-Taal-Picker-Token")
        request.httpBody = Data("{}".utf8)
        URLSession.shared.dataTask(with: request).resume()
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard urls.contains(where: { $0.absoluteString == "srava://billing/return" }) else { return }
        if let window {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }
        pendingBillingReturn = true
        deliverBillingReturn()
    }

    private func deliverBillingReturn() {
        guard pendingBillingReturn, let web, web.url != nil, !web.isLoading else { return }
        pendingBillingReturn = false
        web.evaluateJavaScript("window.sravaBillingReturn = true; window.dispatchEvent(new Event('srava:billing-return'))")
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
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if #available(macOS 15.0, *) { (nativeAudio as? MacTransport)?.reset() }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if #available(macOS 15.0, *) { (nativeAudio as? MacTransport)?.reset() }
        let now = ProcessInfo.processInfo.systemUptime
        rendererReloads.removeAll { now - $0 > 60 }
        if rendererReloads.count >= 3 {
            fail("The display service stopped. Open Srāva again.")
        } else if let origin {
            rendererReloads.append(now)
            webView.load(URLRequest(url: origin))
        }
    }
    func alignWindowButtons() {
        guard !window.styleMask.contains(.fullScreen) else { return }
        // Window coordinates start at the bottom. WKWebView can use a flipped origin.
        let centerY = window.frame.height - headerHeight / 2
        for (index, kind) in titlebarButtons.enumerated() {
            guard let button = window.standardWindowButton(kind), let holder = button.superview else { continue }
            let left = CGFloat(16 + index * 20)
            let center = holder.convert(NSPoint(x: left, y: centerY), from: nil)
            let origin = NSPoint(x: center.x, y: center.y - button.frame.height / 2)
            if button.frame.origin != origin { button.setFrameOrigin(origin) }
        }
    }
    func windowDidUpdate(_ notification: Notification) {
        alignWindowButtons()
    }
    func windowDidResize(_ notification: Notification) {
        alignWindowButtons()
    }
    func windowDidExitFullScreen(_ notification: Notification) {
        alignWindowButtons()
    }
    func webView(_ webView: WKWebView,didFinish navigation: WKNavigation!) {
        deliverBillingReturn()
        #if TAAL_MAC_QA
        if let studioSmoke {
            runStudioSmoke(in: studioSmoke)
            return
        }
        #endif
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
                webView.evaluateJavaScript("document.querySelector('.start-screen input[type=email]') ? 'account' : document.querySelector('input#invite') ? 'trial' : ''") { value,error in
                    guard let mode = value as? String, !mode.isEmpty else {return self.fail(error?.localizedDescription ?? "Sign-in did not load.")}
                    print(mode == "trial" ? "Native WebKit loaded trial invite" : "Native WebKit loaded account sign-in")
                    NSApp.terminate(nil)
                }
                #else
                webView.evaluateJavaScript("document.querySelectorAll('.getting-started-step').length === 4 && document.documentElement.dataset.style === 'srava'") { value,error in
                    guard value as? Bool == true else {return self.fail(error?.localizedDescription ?? "Library setup did not load.")}
                    webView.evaluateJavaScript("Array.from(document.querySelectorAll('button')).find(button => button.textContent.trim() === 'Skip for now').click()")
                    DispatchQueue.main.asyncAfter(deadline:.now()+0.8) {
                        webView.evaluateJavaScript("""
                            (() => {
                              const bar = document.querySelector('.top')?.getBoundingClientRect();
                              return document.body.textContent.includes('Import music to start your library.')
                                && !document.querySelector('.trackrow') && bar?.top === 0 && bar?.height === (document.documentElement.dataset.uiShell === "linear" ? 40 : 44)
                                && bar.height === \(self.headerHeight)
                                && getComputedStyle(document.querySelector('.top')).paddingLeft === '76px';
                            })()
                            """) { value,error in
                            guard value as? Bool == true else {
                                return self.fail(error?.localizedDescription ?? "The library or window bar did not load.")
                            }
                            let aligned = self.titlebarButtons.enumerated().allSatisfy { index, kind in
                                guard let button = self.window.standardWindowButton(kind) else { return false }
                                let frame = button.convert(button.bounds, to: nil)
                                return abs(self.window.frame.height - frame.midY - self.headerHeight / 2) <= 0.5
                                    && abs(frame.minX - CGFloat(16 + index * 20)) <= 0.5
                            }
                            guard aligned else { return self.fail("The native window buttons are out of alignment.") }
                            print("Native WebKit opened the library with the unified window bar")
                            NSApp.terminate(nil)
                        }
                    }
                }
                #endif
            }
        }
    }
    #if TAAL_MAC_QA
    func runStudioSmoke(in folder: URL) {
        web.evaluateJavaScript("!!document.querySelector('#invite')") { result, error in
            if let error { return self.fail(error.localizedDescription) }
            if result as? Bool == true {
                guard let code = try? String(contentsOf: folder.appendingPathComponent("code"), encoding: .utf8) else {
                    return self.fail("The native studio test needs a QA access code.")
                }
                self.web.callAsyncJavaScript(
                    "document.querySelector('#invite').value = code.trim(); document.querySelector('#license-form').requestSubmit()",
                    arguments: ["code": code], in: nil, in: .page
                ) { result in
                    if case .failure(let error) = result { self.fail(error.localizedDescription) }
                }
            } else if !self.studioSmokeStarted {
                self.studioSmokeStarted = true
                guard let script = try? String(contentsOf: folder.appendingPathComponent("studio.js"), encoding: .utf8) else {
                    return self.fail("The native studio test script is missing.")
                }
                self.web.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
                    switch result {
                    case .success(let summary):
                        print(summary as? String ?? "Native studio test passed.")
                        NSApp.terminate(nil)
                    case .failure(let error):
                        let details = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
                        self.fail(details ?? error.localizedDescription)
                    }
                }
            }
        }
    }
    #endif
    func webView(_ webView: WKWebView,runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for:window) { response in completionHandler(response == .OK ? panel.urls : nil) }
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let sender = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, let origin,
              sender.host == origin.host, sender.port == origin.port, sender.protocol == origin.scheme
        else { return replyHandler(nil, "The native interface is unavailable.") }
        #if TAAL_MAC_QA
        if message.name == "qaCapture", let studioSmoke {
            if message.body as? String == "interrupt-output", #available(macOS 15.0, *),
               let transport = nativeAudio as? MacTransport {
                transport.interruptOutputForQA()
                return replyHandler(true, nil)
            }
            return replyHandler(FileManager.default.fileExists(atPath:
                studioSmoke.appendingPathComponent("capture-ready").path), nil)
        }
        #endif
        if message.name == "transport" {
            guard #available(macOS 15.0, *), let transport = nativeAudio as? MacTransport
            else { return replyHandler(nil, "Native audio is unavailable.") }
            if let data = message.body as? [String: Any] {
                transport.update(data, origin: origin, token: pickerToken)
            }
            return replyHandler(transport.snapshot(), nil)
        }
        guard let mode = message.body as? String, ["music-folder", "folder", "rekordbox-xml", "library-backup", "files"].contains(mode)
        else { return replyHandler(nil, "The file chooser is unavailable.") }
        guard window.attachedSheet == nil else {
            return replyHandler(["error": "Close the open dialog and try again."], nil)
        }

        let panel = NSOpenPanel()
        let folder = mode == "music-folder" || mode == "folder"
        panel.canChooseFiles = !folder
        panel.canChooseDirectories = folder
        panel.allowsMultipleSelection = mode == "folder" || mode == "files"
        switch mode {
        case "rekordbox-xml":
            panel.message = "Select a Rekordbox XML file."
            panel.allowedContentTypes = [.xml]
        case "library-backup":
            panel.message = "Select a Srāva library backup."
            if let type = UTType(filenameExtension: "svara") { panel.allowedContentTypes = [type] }
        default:
            panel.message = folder ? "Select a music folder." : "Select files for Srāva."
        }
        #if TAAL_MAC_QA
        let fixture = studioSmoke?.appendingPathComponent("Pick").appendingPathComponent(mode)
        let smokePick = fixture.flatMap { try? String(contentsOf: $0, encoding: .utf8) }
        #endif
        panel.beginSheetModal(for: window) { response in
            #if TAAL_MAC_QA
            if let smokePick {
                let path = smokePick.trimmingCharacters(in: .newlines)
                if !path.isEmpty {
                    return self.submitPick(mode, urls: [URL(fileURLWithPath: path)], origin: origin, reply: replyHandler)
                }
            }
            #endif
            guard response == .OK else { return replyHandler([String: Any](), nil) }
            self.submitPick(mode, urls: panel.urls, origin: origin, reply: replyHandler)
        }
        #if TAAL_MAC_QA
        // The studio smoke test opens the native sheet, then supplies a selection from its isolated fixtures.
        if studioSmoke != nil {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                guard self.window.attachedSheet != nil else { return self.fail("The native file chooser did not open.") }
                panel.cancel(nil)
            }
        }
        #endif
    }
    func submitPick(_ mode: String, urls: [URL], origin: URL, reply: @escaping (Any?, String?) -> Void) {
        var request = URLRequest(url: origin.appendingPathComponent("pick"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("1", forHTTPHeaderField: "X-Taal")
        request.setValue(pickerToken, forHTTPHeaderField: "X-Taal-Picker-Token")
        do {
            request.httpBody = try JSONSerialization.data(withJSONObject: ["mode": mode, "paths": urls.map(\.path)])
        } catch {
            return reply(["error": "Srāva could not read the selection. Try again."], nil)
        }
        URLSession.shared.dataTask(with: request) { data, _, _ in
            let result = data.flatMap { try? JSONSerialization.jsonObject(with: $0) }
            DispatchQueue.main.async {
                reply(result ?? ["error": "Srāva could not read the selection. Try again."], nil)
            }
        }.resume()
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "shellPreferences" {
            let sender = message.frameInfo.securityOrigin
            guard message.frameInfo.isMainFrame, let origin,
                  sender.host == origin.host, sender.port == origin.port, sender.protocol == origin.scheme,
                  let prefs = message.body as? [String: Any],
                  let mode = prefs["mode"] as? String, ["linear", "legacy"].contains(mode),
                  let json = prefs["json"] as? String, json.utf8.count < 1024 else { return }
            headerHeight = mode == "linear" ? 40 : 44
            window.appearance = NSAppearance(named: (prefs["light"] as? Bool == true) ? .aqua : .darkAqua)
            alignWindowButtons()
            if !smoke { UserDefaults.standard.set(json, forKey: shellKey) }
            return
        }
        if message.name == "dragWindow" {
            let sender = message.frameInfo.securityOrigin
            guard message.frameInfo.isMainFrame, let origin,
                  sender.host == origin.host, sender.port == origin.port, sender.protocol == origin.scheme,
                  let event = NSApp.currentEvent, event.type == .leftMouseDown,
                  event.window == window else { return }
            window.performDrag(with: event)
            return
        }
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
        if #available(macOS 15.0, *) { (nativeAudio as? MacTransport)?.reset() }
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
