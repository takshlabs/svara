import AVFoundation
import Synchronization

// The load thread makes this buffer resident before it is handed to Core Audio.
@available(macOS 15.0, *)
final class MacPCMSource: @unchecked Sendable {
    static let keepFrame = UInt64(UInt32.max)
    let format: AVAudioFormat
    let length: Int
    private let pcm: AVAudioPCMBuffer
    private let ramp: [Float]
    private let command = Atomic<UInt64>(0)
    private let renderState = Atomic<UInt64>(0)
    private let renderHostTime = Atomic<UInt64>(0)
    private let loop = Atomic<Bool>(false)
    private let gain = Atomic<UInt32>(Float(0.72).bitPattern)

    // Only the audio render callback reads and writes these fields.
    private var applied: UInt64 = 0
    private var cursor = 0
    private var running = false
    private var envelope = 0
    private var volume: Float = 0

    init(file: URL, rate: Double, channels: Int, frames: Int) throws {
        guard (1...2).contains(channels), (8_000...384_000).contains(rate),
              frames > 0, frames <= 256 * 1024 * 1024 / (4 * channels),
              let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: UInt32(channels)),
              let pcm = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: UInt32(frames)),
              let planes = pcm.floatChannelData else {
            throw MacTransportError.preparation
        }
        let data = try Data(contentsOf: file, options: .mappedIfSafe)
        guard data.count == frames * channels * MemoryLayout<Float>.stride else {
            throw MacTransportError.preparation
        }
        data.withUnsafeBytes { raw in
            let samples = raw.bindMemory(to: Float.self)
            if channels == 1 {
                planes[0].update(from: samples.baseAddress!, count: frames)
            } else {
                for frame in 0..<frames {
                    planes[0][frame] = samples[2 * frame]
                    planes[1][frame] = samples[2 * frame + 1]
                }
            }
        }
        pcm.frameLength = UInt32(frames)
        self.pcm = pcm
        self.format = format
        self.length = frames
        let fade = Int((rate * 0.004).rounded())
        self.ramp = (0...fade).map { Float((1 - cos(.pi * Double($0) / Double(fade))) / 2) }
    }

    private static func pack(_ revision: UInt32, _ playing: Bool, _ frame: UInt64) -> UInt64 {
        (UInt64(revision & 0x7fff_ffff) << 33) | (playing ? 1 << 32 : 0) | frame
    }

    func request(revision: UInt32, playing: Bool, frame: Int?) {
        command.store(Self.pack(revision, playing, frame.map(UInt64.init) ?? Self.keepFrame), ordering: .releasing)
    }

    func configure(volume: Float, repeats: Bool) {
        gain.store(volume.bitPattern, ordering: .relaxed)
        loop.store(repeats, ordering: .relaxed)
    }

    func snapshot() -> (revision: UInt32, playing: Bool, frame: Int, hostTime: UInt64) {
        let state = renderState.load(ordering: .acquiring)
        return (UInt32(state >> 33), state & (1 << 32) != 0, Int(UInt32(truncatingIfNeeded: state)),
                renderHostTime.load(ordering: .relaxed))
    }

    func makeNode() -> AVAudioSourceNode {
        AVAudioSourceNode(format: format) { [self] silence, timestamp, frameCount, output in
            let buffers = UnsafeMutableAudioBufferListPointer(output)
            let count = Int(frameCount)
            guard let planes = pcm.floatChannelData,
                  let left = buffers[0].mData?.assumingMemoryBound(to: Float.self) else {
                return kAudioUnitErr_InvalidPropertyValue
            }
            let stereo = format.channelCount == 2
            let right = stereo ? buffers[1].mData?.assumingMemoryBound(to: Float.self) : nil
            let fade = ramp.count - 1
            let repeats = loop.load(ordering: .relaxed)
            let targetVolume = Float(bitPattern: gain.load(ordering: .relaxed))
            let volumeStep = 1 / Float(fade)
            var next = command.load(ordering: .acquiring)
            for i in 0..<count {
                if next != applied && (!running || envelope == 0 || cursor >= length) {
                    // Use the latest request after the release ramp.
                    next = command.load(ordering: .acquiring)
                    let target = UInt64(UInt32(truncatingIfNeeded: next))
                    let start = next & (1 << 32) != 0
                    if target != Self.keepFrame {
                        cursor = min(length, Int(target))
                    } else if start && cursor == length {
                        cursor = 0
                    }
                    applied = next
                    envelope = 0
                    running = start && cursor < length
                }
                if i == 0 {
                    if timestamp.pointee.mFlags.contains(.hostTimeValid) {
                        renderHostTime.store(timestamp.pointee.mHostTime, ordering: .relaxed)
                    }
                    renderState.store(Self.pack(UInt32(applied >> 33), running, UInt64(cursor)), ordering: .releasing)
                }
                var level: Float = 0
                if running {
                    if next != applied {
                        envelope = max(0, envelope - 1)
                    }
                    volume += min(volumeStep, max(-volumeStep, targetVolume - volume))
                    level = ramp[min(envelope, length - cursor - 1)] * volume
                    left[i] = planes[0][cursor] * level
                    if stereo { right?[i] = planes[1][cursor] * level }
                    if next == applied { envelope = min(fade, envelope + 1) }
                    cursor += 1
                    if cursor == length {
                        if repeats && next == applied {
                            cursor = 0
                            envelope = 0
                        } else {
                            running = false
                        }
                    }
                } else {
                    left[i] = 0
                    right?[i] = 0
                }
            }
            silence.pointee = false
            return noErr
        }
    }
}
