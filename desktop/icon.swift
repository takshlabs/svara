import AppKit

let output = URL(fileURLWithPath: CommandLine.arguments[1])
for size in [16,32,128,256,512] {
    for scale in [1,2] {
        let pixels = size * scale
        guard let rep = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:pixels,pixelsHigh:pixels,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0),
              let context = NSGraphicsContext(bitmapImageRep:rep)?.cgContext else { continue }
        let factor = CGFloat(pixels)/128
        context.scaleBy(x:factor,y:factor)
        let tile = CGPath(roundedRect:CGRect(x:8,y:8,width:112,height:112),cornerWidth:26,cornerHeight:26,transform:nil)
        context.addPath(tile)
        context.saveGState()
        context.clip()
        let colors = [CGColor(red:1,green:0.45,blue:0.14,alpha:1),
                      CGColor(red:1,green:0.60,blue:0.41,alpha:1),
                      CGColor(red:1,green:0.94,blue:0.93,alpha:1)]
        let gradient = CGGradient(colorsSpace:CGColorSpaceCreateDeviceRGB(),colors:colors as CFArray,locations:nil)!
        context.drawLinearGradient(gradient,start:CGPoint(x:8,y:81),end:CGPoint(x:120,y:47),options:[.drawsBeforeStartLocation,.drawsAfterEndLocation])
        context.restoreGState()
        context.setLineCap(.round)
        context.setLineWidth(9)
        context.setStrokeColor(CGColor(red:0.145,green:0.063,blue:0.031,alpha:1))
        for (index,length) in [6,22,33,19,6].enumerated(){
            let x = CGFloat(32+16*index), y = CGFloat(length)
            context.move(to:CGPoint(x:x,y:64-y))
            context.addLine(to:CGPoint(x:x,y:64+y))
            context.strokePath()
        }
        let name = "icon_\(size)x\(size)" + (scale == 1 ? "" : "@2x") + ".png"
        try rep.representation(using:.png,properties:[:])?.write(to:output.appendingPathComponent(name))
    }
}
