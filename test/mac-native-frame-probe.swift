import AVFoundation
import CoreAudio
import Foundation

private func check(_ status: OSStatus, _ operation: String) throws {
    guard status == noErr else {
        throw PCMWindowError("\(operation) failed with Core Audio status \(status).")
    }
}

private func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
                               mElement: kAudioObjectPropertyElementMain)
}

private func property<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector,
                         _ initial: T) throws -> T {
    var result = initial
    var size = UInt32(MemoryLayout<T>.size)
    var query = address(selector)
    let status = withUnsafeMutablePointer(to: &result) {
        AudioObjectGetPropertyData(object, &query, 0, nil, &size, $0)
    }
    try check(status, "Read audio property \(selector)")
    return result
}

private func processAudioObject(_ processID: pid_t) throws -> AudioObjectID {
    var pid = processID
    var process = AudioObjectID(kAudioObjectUnknown)
    var size = UInt32(MemoryLayout<AudioObjectID>.size)
    var query = address(kAudioHardwarePropertyTranslatePIDToProcessObject)
    try check(AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &query,
                                        UInt32(MemoryLayout<pid_t>.size), &pid, &size, &process),
              "Find the probe audio process")
    guard process != kAudioObjectUnknown else {
        throw PCMWindowError("Core Audio has no object for the probe process.")
    }
    return process
}

// The I/O queue is the only writer. Read the data after the device stops and
// the queue drains. Store interleaved Float32 for comparison by the test.
private final class OutputCapture: @unchecked Sendable {
    let data: UnsafeMutablePointer<Float>
    let capacity: Int
    var count = 0
    var incompatibleFormat = false

    init(capacity: Int) {
        self.capacity = capacity
        self.data = .allocate(capacity: capacity)
        data.initialize(repeating: 0, count: capacity)
    }

    deinit { data.deallocate() }

    func append(_ input: UnsafePointer<AudioBufferList>) {
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
        guard let first = buffers.first else { return }
        if buffers.count == 1, first.mNumberChannels == 2,
           let samples = first.mData?.assumingMemoryBound(to: Float.self) {
            let size = min(capacity - count, Int(first.mDataByteSize) / MemoryLayout<Float>.stride)
            data.advanced(by: count).update(from: samples, count: size)
            count += size
        } else if buffers.count == 2, first.mNumberChannels == 1, buffers[1].mNumberChannels == 1,
                  let left = first.mData?.assumingMemoryBound(to: Float.self),
                  let right = buffers[1].mData?.assumingMemoryBound(to: Float.self) {
            let frames = min((capacity - count) / 2,
                             Int(min(first.mDataByteSize, buffers[1].mDataByteSize)) / MemoryLayout<Float>.stride)
            for i in 0..<frames {
                data[count + i * 2] = left[i]
                data[count + i * 2 + 1] = right[i]
            }
            count += frames * 2
        } else {
            incompatibleFormat = true
        }
    }
}

private func renderSource(_ window: NativePCMWindow, to file: URL) throws {
    let engine = AVAudioEngine()
    let source = window.makeNode()
    engine.attach(source)
    engine.connect(source, to: engine.mainMixerNode, format: window.format)
    let blockSize: AVAudioFrameCount = 1024
    try engine.enableManualRenderingMode(.offline, format: window.format, maximumFrameCount: blockSize)
    guard let block = AVAudioPCMBuffer(pcmFormat: window.format, frameCapacity: blockSize),
          let planes = block.floatChannelData else {
        throw PCMWindowError("Cannot allocate the native reference render buffer.")
    }
    try engine.start()
    defer { engine.stop() }
    var samples = [Float]()
    samples.reserveCapacity(Int(window.length * window.format.channelCount))
    while engine.manualRenderingSampleTime < window.length {
        let count = min(blockSize, window.length - AVAudioFrameCount(engine.manualRenderingSampleTime))
        guard try engine.renderOffline(count, to: block) == .success, block.frameLength == count else {
            throw PCMWindowError("The native source did not render a complete block.")
        }
        for i in 0..<Int(count) {
            for channel in 0..<Int(window.format.channelCount) { samples.append(planes[channel][i]) }
        }
    }
    try samples.withUnsafeBytes { try Data($0).write(to: file) }
}

@available(macOS 14.2, *)
private func captureMacOutput(_ window: NativePCMWindow, to file: URL) throws -> [String: Any] {
    let system = AudioObjectID(kAudioObjectSystemObject)
    // Use the Mac's system output for this engine only. Do not change the
    // default route or the volume of the user's apps.
    var device = try property(system, kAudioHardwarePropertyDefaultSystemOutputDevice,
                              AudioObjectID(kAudioObjectUnknown))
    let engine = AVAudioEngine()
    guard let unit = engine.outputNode.audioUnit else {
        throw PCMWindowError("Cannot open the Mac audio output unit.")
    }
    var deviceSize = UInt32(MemoryLayout<AudioObjectID>.size)
    try check(AudioUnitSetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global,
                                  0, &device, deviceSize), "Select the output for the proof")
    var activeDevice = AudioObjectID(kAudioObjectUnknown)
    try check(AudioUnitGetProperty(unit, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global,
                                  0, &activeDevice, &deviceSize), "Verify the output route")
    guard activeDevice == device else { throw PCMWindowError("The proof output route changed.") }
    let source = window.makeNode()
    engine.attach(source)
    engine.connect(source, to: engine.mainMixerNode, format: window.format)
    engine.prepare()
    defer { engine.stop() }

    return try captureOutput(processID: ProcessInfo.processInfo.processIdentifier, device: device,
                             seconds: Double(window.length) / window.format.sampleRate + 0.65, to: file) {
        try engine.start()
        Thread.sleep(forTimeInterval: Double(window.length) / window.format.sampleRate + 0.65)
        engine.stop()
    }
}

@available(macOS 14.2, *)
private func captureOutput(processID: pid_t, device: AudioObjectID, seconds: Double, to file: URL,
                           whileRecording: () throws -> Void) throws -> [String: Any] {
    let uid = try property(device, kAudioDevicePropertyDeviceUID, "" as CFString) as String
    let name = try property(device, kAudioObjectPropertyName, "" as CFString) as String
    let deadline = Date().addingTimeInterval(45)
    var process = try? processAudioObject(processID)
    while process == nil && Date() < deadline {
        Thread.sleep(forTimeInterval: 0.05)
        process = try? processAudioObject(processID)
    }
    guard let process else { throw PCMWindowError("The test app did not open a Core Audio output.") }
    let description = CATapDescription(stereoMixdownOfProcesses: [process])
    description.name = "Srāva native frame proof"
    description.isPrivate = true
    description.deviceUID = uid
    var tap = AudioObjectID(kAudioObjectUnknown)
    try check(AudioHardwareCreateProcessTap(description, &tap), "Create the probe-only audio tap")
    defer { AudioHardwareDestroyProcessTap(tap) }
    let format = try property(tap, kAudioTapPropertyFormat, AudioStreamBasicDescription())
    guard format.mFormatID == kAudioFormatLinearPCM, format.mFormatFlags & kAudioFormatFlagIsFloat != 0,
          format.mBitsPerChannel == 32, format.mChannelsPerFrame == 2, format.mSampleRate > 0 else {
        throw PCMWindowError("The Core Audio tap did not provide stereo Float32 PCM.")
    }

    let aggregateConfig: [String: Any] = [
        kAudioAggregateDeviceNameKey: "Srāva native frame proof",
        kAudioAggregateDeviceUIDKey: UUID().uuidString,
        kAudioAggregateDeviceIsPrivateKey: true,
        kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: description.uuid.uuidString]],
    ]
    var aggregate = AudioObjectID(kAudioObjectUnknown)
    try check(AudioHardwareCreateAggregateDevice(aggregateConfig as CFDictionary, &aggregate),
              "Create the private tap device")
    defer { AudioHardwareDestroyAggregateDevice(aggregate) }
    let capture = OutputCapture(capacity: Int(format.mSampleRate * (seconds + 1)) * 2)
    let captureQueue = DispatchQueue(label: "srava.native-frame-proof")
    var io: AudioDeviceIOProcID?
    try check(AudioDeviceCreateIOProcIDWithBlock(&io, aggregate, captureQueue) { _, input, _, _, _ in
        capture.append(input)
    }, "Set the tap callback")
    guard let io else { throw PCMWindowError("The tap did not create a callback.") }
    defer { AudioDeviceDestroyIOProcID(aggregate, io) }
    try check(AudioDeviceStart(aggregate, io), "Start the tap. Check macOS System Audio Recording permission")
    var recording = true
    defer { if recording { AudioDeviceStop(aggregate, io) } }
    try whileRecording()
    try check(AudioDeviceStop(aggregate, io), "Stop recording the probe")
    recording = false
    captureQueue.sync {}
    guard !capture.incompatibleFormat, capture.count > 0 else {
        throw PCMWindowError("The tap did not record usable stereo PCM.")
    }
    try Data(bytes: capture.data, count: capture.count * MemoryLayout<Float>.stride).write(to: file)
    return ["captureRate": format.mSampleRate, "device": name, "captureFrames": capture.count / 2]
}

@main
enum NativeFrameProbe {
    static func main() {
        do {
            try probe()
        } catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }

    private static func probe() throws {
        let args = Array(CommandLine.arguments.dropFirst())
        if #available(macOS 14.2, *), args.count == 4, args[0] == "--process", let pid = pid_t(args[1]) {
            let system = AudioObjectID(kAudioObjectSystemObject)
            let device = try property(system, kAudioHardwarePropertyDefaultOutputDevice,
                                      AudioObjectID(kAudioObjectUnknown))
            let seconds = 7.0
            let info = try captureOutput(processID: pid, device: device, seconds: seconds,
                                         to: URL(fileURLWithPath: args[2])) {
                try Data().write(to: URL(fileURLWithPath: args[3]))
                Thread.sleep(forTimeInterval: seconds)
            }
            print(String(decoding: try JSONSerialization.data(withJSONObject: info), as: UTF8.self))
            return
        }
        guard #available(macOS 14.2, *), args.count == 8, let rate = Double(args[1]),
              let first = Int(args[2]), let frames = Int(args[3]), let padding = Int(args[4]),
              let fade = Int(args[5]) else {
            throw PCMWindowError("Pass the PCM file, rate, seek frame, window, padding, fade, and two output paths.")
        }
        func window() throws -> NativePCMWindow {
            try NativePCMWindow(file: URL(fileURLWithPath: args[0]), rate: rate, channels: 2,
                                firstFrame: first, frames: frames, padding: padding, fade: fade)
        }
        try renderSource(window(), to: URL(fileURLWithPath: args[6]))
        let result = try captureMacOutput(window(), to: URL(fileURLWithPath: args[7]))
        let json = try JSONSerialization.data(withJSONObject: result)
        print(String(decoding: json, as: UTF8.self))
    }
}
