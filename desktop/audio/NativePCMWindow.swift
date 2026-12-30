import AVFoundation
import Foundation

struct PCMWindowError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

// This source owns one prepared window of the canonical interleaved Float32
// file. All disk reads and gain calculations finish before rendering begins.
final class NativePCMWindow: @unchecked Sendable {
    let format: AVAudioFormat
    let length: AVAudioFrameCount
    private let buffer: AVAudioPCMBuffer
    // Only the render callback accesses this cursor after makeNode().
    private var position = 0

    init(file: URL, rate: Double, channels: Int, firstFrame: Int, frames: Int,
         padding: Int, fade: Int) throws {
        guard rate.isFinite, rate > 0, firstFrame >= 0, fade > 0, fade <= frames / 2,
              let frameCount = AVAudioFrameCount(exactly: frames),
              let padCount = AVAudioFrameCount(exactly: padding),
              let channelCount = AVAudioChannelCount(exactly: channels), channelCount > 0,
              let frameCapacity = AVAudioFrameCount(exactly: UInt64(frameCount) + 2 * UInt64(padCount)),
              let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: channelCount),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frameCapacity),
              let planes = buffer.floatChannelData else {
            throw PCMWindowError("Cannot prepare the native PCM window.")
        }
        let stride = channels * MemoryLayout<Float>.stride
        let (offset, overflow) = UInt64(firstFrame).multipliedReportingOverflow(by: UInt64(stride))
        guard !overflow else { throw PCMWindowError("The PCM frame offset exceeds the file address range.") }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        try handle.seek(toOffset: offset)
        guard let pcm = try handle.read(upToCount: frames * stride), pcm.count == frames * stride else {
            throw PCMWindowError("The requested PCM window extends past the file.")
        }
        for channel in 0..<channels {
            planes[channel].update(repeating: 0, count: Int(frameCapacity))
        }
        pcm.withUnsafeBytes { raw in
            for frame in 0..<frames {
                let edge = min(frame, frames - 1 - frame)
                let gain: Float = edge < fade ? Float((1 - cos(.pi * Double(edge) / Double(fade))) / 2) : 1
                for channel in 0..<channels {
                    let offset = frame * stride + channel * MemoryLayout<Float>.stride
                    planes[channel][padding + frame] = raw.loadUnaligned(fromByteOffset: offset, as: Float.self) * gain
                }
            }
        }
        buffer.frameLength = frameCapacity
        self.format = format
        self.length = frameCapacity
        self.buffer = buffer
    }

    func makeNode() -> AVAudioSourceNode {
        AVAudioSourceNode(format: format) { [self] silence, _, frameCount, output in
            let count = Int(frameCount)
            let remaining = min(count, Int(length) - position)
            let buffers = UnsafeMutableAudioBufferListPointer(output)
            guard let planes = buffer.floatChannelData, buffers.count == format.channelCount else {
                return kAudioUnitErr_FormatNotSupported
            }
            for (channel, destination) in buffers.enumerated() {
                guard let data = destination.mData else { return kAudioUnitErr_InvalidPropertyValue }
                if remaining > 0 {
                    memcpy(data, planes[channel].advanced(by: position), remaining * MemoryLayout<Float>.stride)
                }
                if remaining < count {
                    memset(data.advanced(by: remaining * MemoryLayout<Float>.stride),
                           0, (count - remaining) * MemoryLayout<Float>.stride)
                }
            }
            position += remaining
            silence.pointee = ObjCBool(remaining == 0)
            return noErr
        }
    }
}
