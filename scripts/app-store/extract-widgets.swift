import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

// Usage:
//   swift scripts/app-store/extract-widgets.swift <home_widgets_1260x2736.png> [widget_config_1260x2736.png]
// Extracts clean, zero-wallpaper-bleed rounded cutouts into scripts/app-store/sources/

let args = CommandLine.arguments
guard args.count >= 2 else {
    print("Usage: swift scripts/app-store/extract-widgets.swift <home_widgets_1260x2736.png> [widget_config_1260x2736.png]")
    exit(1)
}

let scriptDir = URL(fileURLWithPath: args[0]).deletingLastPathComponent().path
let outDir = "\(scriptDir)/sources"
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

func loadImage(_ path: String) -> CGImage {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
        fatalError("Failed to load image: \(path)")
    }
    return img
}

func savePNG(_ img: CGImage, _ path: String) {
    let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, img, nil)
    CGImageDestinationFinalize(dest)
}

func extractWhiteWidget(_ img: CGImage, x: Int, y: Int, w: Int, h: Int, inset: Int = 3, clipRadius: CGFloat = 84) -> CGImage {
    let cw = w - inset * 2
    let ch = h - inset * 2
    let sub = img.cropping(to: CGRect(x: x + inset, y: y + inset, width: cw, height: ch))!
    let cs = CGColorSpaceCreateDeviceRGB()
    let ctx = CGContext(data: nil, width: cw, height: ch, bitsPerComponent: 8, bytesPerRow: cw * 4, space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let rect = CGRect(x: 0, y: 0, width: cw, height: ch)
    ctx.addPath(CGPath(roundedRect: rect, cornerWidth: clipRadius, cornerHeight: clipRadius, transform: nil))
    ctx.clip()
    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    ctx.fill(rect)
    ctx.saveGState()
    ctx.addPath(CGPath(roundedRect: rect.insetBy(dx: 2, dy: 2), cornerWidth: 112, cornerHeight: 112, transform: nil))
    ctx.clip()
    ctx.draw(sub, in: rect)
    ctx.restoreGState()
    return ctx.makeImage()!
}

func extractPosterWidget(_ img: CGImage, x: Int, y: Int, w: Int, h: Int, inset: Int = 8, clipRadius: CGFloat = 82) -> CGImage {
    let cw = w - inset * 2
    let ch = h - inset * 2
    let sub = img.cropping(to: CGRect(x: x + inset, y: y + inset, width: cw, height: ch))!
    let cs = CGColorSpaceCreateDeviceRGB()
    let ctx = CGContext(data: nil, width: cw, height: ch, bitsPerComponent: 8, bytesPerRow: cw * 4, space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let rect = CGRect(x: 0, y: 0, width: cw, height: ch)
    ctx.addPath(CGPath(roundedRect: rect, cornerWidth: clipRadius, cornerHeight: clipRadius, transform: nil))
    ctx.clip()
    ctx.draw(sub, in: rect)
    return ctx.makeImage()!
}

let wShot = loadImage(args[1])
savePNG(extractWhiteWidget(wShot, x: 82, y: 289, w: 1100, h: 518), "\(outDir)/widget_node_programmer.png")
savePNG(extractPosterWidget(wShot, x: 82, y: 917, w: 1100, h: 518), "\(outDir)/widget_hot_poster.png")
savePNG(extractWhiteWidget(wShot, x: 82, y: 1545, w: 1100, h: 518), "\(outDir)/widget_hot_tabs.png")
print("Extracted 3 home screen widgets to \(outDir)")

if args.count >= 3 {
    let cfgShot = loadImage(args[2])
    savePNG(extractWhiteWidget(cfgShot, x: 80, y: 821, w: 1100, h: 1030, inset: 3, clipRadius: 86), "\(outDir)/widget_cfg_card.png")
    print("Extracted widget config sheet to \(outDir)/widget_cfg_card.png")
}
