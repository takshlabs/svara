import AVFoundation
import Foundation

enum MacTransportError: Error {
    case preparation
}

@available(macOS 15.0, *)
@MainActor
final class MacTransport {
    private let engine = AVAudioEngine()
    private let session = URLSession(configuration: .ephemeral)
    private var node: AVAudioSourceNode?
    private var source: MacPCMSource?
    private var waveform: String?
    private var loading: Task<Void, Never>?
    private var generation = -1
    private var revision: UInt32 = 0
    private var seekRevision = -1
    private var seconds: Double = 0
    private var wantsPlay = false
    private var repeats = false
    private var volume: Float = 0.72
    private var error: String?
    private var routeObserver: NSObjectProtocol?

    init() {
        routeObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in self?.startEngine() }
        }
    }

    deinit {
        if let routeObserver { NotificationCenter.default.removeObserver(routeObserver) }
        session.invalidateAndCancel()
    }

    func reset() {
        loading?.cancel()
        loading = nil
        clearSource()
        generation = -1
        revision = 0
        seekRevision = -1
        error = nil
    }

    func update(_ data: [String: Any], origin: URL, token: String) {
        guard let nextGeneration = data["generation"] as? Int, nextGeneration >= generation,
              let nextRevision = data["revision"] as? UInt32, nextRevision >= revision,
              nextRevision <= 0x7fff_ffff,
              let nextSeek = data["seekRevision"] as? Int,
              let nextTime = data["seconds"] as? Double, nextTime.isFinite,
              let play = data["playing"] as? Bool,
              let repeatTrack = data["loop"] as? Bool,
              let level = data["volume"] as? Double, level.isFinite,
              let id = data["id"] as? String, id.utf8.count <= 256 else { return }

        let changed = nextGeneration != generation
        let seek = nextSeek != seekRevision
        let control = nextRevision != revision
        generation = nextGeneration
        revision = nextRevision
        seekRevision = nextSeek
        seconds = max(0, nextTime)
        wantsPlay = play
        repeats = repeatTrack
        volume = Float(min(1, max(0, level)))

        if changed {
            loading?.cancel()
            loading = nil
            error = nil
            // Release the old track while its replacement prepares.
            source?.request(revision: revision, playing: false, frame: nil)
            if id.isEmpty { clearSource() }
            else { prepare(id, origin: origin, token: token, generation: generation) }
            return
        }
        guard loading == nil, error == nil, let source else { return }
        source.configure(volume: volume, repeats: repeats)
        if control {
            source.request(revision: revision, playing: wantsPlay, frame: seek ? selectedFrame(source) : nil)
        }
    }

    func snapshot() -> [String: Any] {
        var result: [String: Any] = ["generation": generation]
        if let error { result["error"] = error }
        guard loading == nil, error == nil, let source, let node else { return result }
        let state = source.snapshot()
        let rate = source.format.sampleRate
        let latency = node.outputPresentationLatency
        let now = AVAudioTime.seconds(forHostTime: mach_absolute_time())
        let renderTime = AVAudioTime.seconds(forHostTime: state.hostTime)
        let age = state.hostTime > 0 ? min(0.08, now - renderTime - latency) : 0
        result["frame"] = state.frame
        result["sampleRate"] = rate
        result["totalFrames"] = source.length
        result["waveform"] = waveform
        result["duration"] = Double(source.length) / rate
        result["revision"] = state.revision
        result["playing"] = state.playing && engine.isRunning
        result["ended"] = state.frame == source.length
        result["clockOffset"] = age
        return result
    }

    private func selectedFrame(_ source: MacPCMSource) -> Int {
        Int(min(Double(source.length), (seconds * source.format.sampleRate).rounded()))
    }

    private func prepare(_ id: String, origin: URL, token: String, generation current: Int) {
        var url = URLComponents(url: origin, resolvingAgainstBaseURL: false)!
        url.path = "/native-pcm"
        url.queryItems = [URLQueryItem(name: "id", value: id)]
        var request = URLRequest(url: url.url!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        request.setValue(token, forHTTPHeaderField: "X-Taal-Picker-Token")
        let session = self.session
        loading = Task { [weak self] in
            let work = Task.detached(priority: .userInitiated) {
                let (file, response) = try await session.download(for: request)
                defer { try? FileManager.default.removeItem(at: file) }
                try Task.checkCancellation()
                guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                      let rate = Double(http.value(forHTTPHeaderField: "X-Svara-Sample-Rate") ?? ""),
                      let channels = Int(http.value(forHTTPHeaderField: "X-Svara-Channels") ?? ""),
                      let frames = Int(http.value(forHTTPHeaderField: "X-Svara-Frames") ?? ""),
                      let wave = http.value(forHTTPHeaderField: "X-Svara-Waveform") else {
                    throw MacTransportError.preparation
                }
                return (try MacPCMSource(file: file, rate: rate, channels: channels, frames: frames), wave)
            }
            do {
                let prepared = try await withTaskCancellationHandler {
                    try await work.value
                } onCancel: { work.cancel() }
                guard let self, !Task.isCancelled, generation == current else { return }
                loading = nil
                install(prepared.0, waveform: prepared.1)
            } catch {
                guard let self, !Task.isCancelled, generation == current else { return }
                loading = nil
                clearSource()
                self.error = "Cannot prepare this track for native audio. Check the file and reopen with WebKit audio if needed."
            }
        }
    }

    private func install(_ prepared: MacPCMSource, waveform: String) {
        clearSource()
        let newNode = prepared.makeNode()
        engine.attach(newNode)
        engine.connect(newNode, to: engine.mainMixerNode, format: prepared.format)
        source = prepared
        self.waveform = waveform
        node = newNode
        prepared.configure(volume: volume, repeats: repeats)
        prepared.request(revision: revision, playing: wantsPlay, frame: selectedFrame(prepared))
        startEngine()
    }

    private func startEngine() {
        guard node != nil, !engine.isRunning else { return }
        do {
            engine.prepare()
            try engine.start()
        } catch {
            clearSource()
            self.error = "Cannot start the Mac audio output. Check the output device and reopen with WebKit audio if needed."
        }
    }

    #if TAAL_MAC_QA
    func interruptOutputForQA() {
        clearSource()
        error = "The test interrupted the Mac audio output."
    }
    #endif

    private func clearSource() {
        engine.stop()
        if let node { engine.detach(node) }
        node = nil
        source = nil
        waveform = nil
    }
}
