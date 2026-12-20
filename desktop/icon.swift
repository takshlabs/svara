import AppKit

let output = URL(fileURLWithPath: CommandLine.arguments[1])
guard let logo = NSImage(contentsOfFile: "public/logo.svg") else {
    fatalError("Could not read public/logo.svg")
}
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = size * scale
        guard let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
        ), let context = NSGraphicsContext(bitmapImageRep: rep) else {
            fatalError("Could not render an app icon")
        }
        let bounds = CGRect(x: 0, y: 0, width: pixels, height: pixels)
        let inset = CGFloat(pixels) / 16
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        logo.draw(in: bounds.insetBy(dx: inset, dy: inset))
        NSGraphicsContext.restoreGraphicsState()
        let suffix = scale == 1 ? "" : "@2x"
        let name = "icon_\(size)x\(size)\(suffix).png"
        guard let data = rep.representation(using: .png, properties: [:]) else {
            fatalError("Could not encode the app icon")
        }
        try data.write(to: output.appendingPathComponent(name))
    }
}
