import AppKit
import WebKit

// The desktop app uses WKWebView. The standalone Playwright browser can use a
// different media decoder, so check the decoded samples in a native web view.
final class WaveformProbe: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    var window: NSWindow!
    var view: WKWebView!

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        window = NSWindow(
            contentRect: NSRect(x: -14000, y: -14000, width: 1440, height: 900),
            styleMask: [.titled], backing: .buffered, defer: false
        )
        window.contentView = view
        window.orderBack(nil)
        view.load(URLRequest(url: URL(string: CommandLine.arguments[1])!))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.callAsyncJavaScript(Self.probe, arguments: ["trackData": CommandLine.arguments[2]],
                                    in: nil, in: .page) { result in
            switch result {
            case .success(let readings as String):
                print(readings)
                exit(0)
            case .failure(let error):
                fputs("\(error.localizedDescription)\n", stderr)
                exit(1)
            default:
                exit(2)
            }
        }
    }

    static let probe = """
    async function waitFor(condition) {
      const start = performance.now();
      while (!condition()) {
        if (performance.now() - start > 10000) throw Error("Native playback did not reach the target.");
        await new Promise(resolve => setTimeout(resolve, 30));
      }
    }
    await waitFor(() => document.querySelector("audio")?.dataset.id);
    const player = document.querySelector("audio");
    const [cape, ...others] = JSON.parse(trackData);
    const row = track => document.querySelector('[data-track-id="' + track.id + '"]');
    if (player.dataset.id !== cape.id) {
      row(cape).click();
      await waitFor(() => player.dataset.id === cape.id);
    }
    const context = new AudioContext({ sampleRate: 44100 });
    const source = context.createMediaElementSource(player);
    const channels = context.createChannelSplitter(2);
    const analyser = context.createAnalyser();
    const gain = context.createGain();
    analyser.fftSize = 4096;
    gain.gain.value = 0;
    source.connect(channels).connect(analyser);
    analyser.connect(gain).connect(context.destination);
    await context.resume();
    const readings = [];
    const seeks = [[76, true], [88.3, false], [130, false], [88.3, false], [76, true], [88.3, true]]
      .map(([target, pause]) => ({ track: cape, target, pause }));
    const switches = others.map((track, index) => ({ track, fraction: index === 0 ? 0.48 : 0.83 }));
    for (const { track, target, pause, fraction } of [...seeks, ...switches]) {
      let seconds = target;
      if (fraction) {
        document.querySelector('button[aria-label="Crate Table"]').click();
        const signal = () => row(track)?.querySelector(".col-signal");
        await waitFor(() => signal()?.getBoundingClientRect().width > 0);
        const box = signal().getBoundingClientRect();
        const x = Math.round(box.left + fraction * box.width);
        seconds = (x - box.left) / box.width * track.duration;
        signal().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, detail: 1 }));
      } else {
        if (pause) player.pause();
        player.currentTime = target;
        await player.play();
      }
      await waitFor(() => player.dataset.id === track.id && !player.paused && !player.seeking);
      const snapshots = [];
      for (const elapsed of [0.6, 0.8, 1]) {
        await waitFor(() => !player.seeking && player.currentTime >= seconds + elapsed);
        const data = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(data);
        snapshots.push({ samples: Array.from(data.subarray(-2048)), rate: context.sampleRate, time: player.currentTime });
      }
      readings.push({ id: track.id, target: seconds, snapshots });
    }
    player.pause();
    return JSON.stringify(readings);
    """
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let probe = WaveformProbe()
app.delegate = probe
app.run()
