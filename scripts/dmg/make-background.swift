// dmg 창 배경(640×400, 레티나 2배 포함)을 그린다. 결과: scripts/dmg/background.tiff
//   swift scripts/dmg/make-background.swift
// 배치는 scripts/package.sh 의 아이콘 위치(앱 170,200 · Applications 470,200)와 맞춘다.
import AppKit

let size = NSSize(width: 640, height: 400)
let dir = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()

func render(scale: CGFloat) -> NSBitmapImageRep {
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: Int(size.width * scale), pixelsHigh: Int(size.height * scale),
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  rep.size = size
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let ctx = NSGraphicsContext.current!.cgContext
  // 위에서 아래로 쓰기 쉽게 뒤집는다(y 는 창 위쪽부터).
  ctx.translateBy(x: 0, y: size.height)
  ctx.scaleBy(x: 1, y: -1)

  // 배경: 따뜻한 미색 세로 그라데이션(부엉이 오렌지와 어울리게).
  let bg = NSGradient(
    starting: NSColor(srgbRed: 0.995, green: 0.988, blue: 0.976, alpha: 1),
    ending: NSColor(srgbRed: 0.965, green: 0.945, blue: 0.918, alpha: 1))!
  bg.draw(in: NSRect(origin: .zero, size: size), angle: 90)

  func text(_ s: String, y: CGFloat, size: CGFloat, weight: NSFont.Weight, color: NSColor) {
    let style = NSMutableParagraphStyle()
    style.alignment = .center
    let attrs: [NSAttributedString.Key: Any] = [
      .font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color, .paragraphStyle: style,
    ]
    // 글자는 뒤집지 않은 좌표로 그린다.
    ctx.saveGState()
    ctx.translateBy(x: 0, y: y + size)
    ctx.scaleBy(x: 1, y: -1)
    (s as NSString).draw(in: NSRect(x: 0, y: 0, width: 640, height: size * 1.6), withAttributes: attrs)
    ctx.restoreGState()
  }

  text("Hoo", y: 44, size: 22, weight: .semibold, color: NSColor(white: 0.16, alpha: 1))

  // 화살표: 앱 → Applications, 살짝 위로 휘게(점선).
  let accent = NSColor(srgbRed: 0.88, green: 0.45, blue: 0.22, alpha: 0.9)
  ctx.setStrokeColor(accent.cgColor)
  ctx.setFillColor(accent.cgColor)
  ctx.setLineWidth(5)
  ctx.setLineCap(.round)
  ctx.setLineDash(phase: 0, lengths: [0.1, 11])
  ctx.move(to: CGPoint(x: 252, y: 196))
  ctx.addQuadCurve(to: CGPoint(x: 376, y: 196), control: CGPoint(x: 320, y: 168))
  ctx.strokePath()
  ctx.setLineDash(phase: 0, lengths: [])
  ctx.move(to: CGPoint(x: 394, y: 199))
  ctx.addLine(to: CGPoint(x: 372, y: 184))
  ctx.addLine(to: CGPoint(x: 376, y: 208))
  ctx.closePath()
  ctx.fillPath()

  text("Hoo 를 Applications 폴더로 끌어다 놓으면 설치됩니다", y: 310, size: 14, weight: .medium,
       color: NSColor(white: 0.28, alpha: 1))
  text("처음 열 때는 우클릭 → 열기 · 설치한 뒤에는 앱이 새 버전을 알려 줍니다", y: 336, size: 12, weight: .regular,
       color: NSColor(white: 0.5, alpha: 1))

  NSGraphicsContext.restoreGraphicsState()
  return rep
}

let tmp = FileManager.default.temporaryDirectory
for (scale, name) in [(CGFloat(1), "hoo-bg.png"), (CGFloat(2), "hoo-bg@2x.png")] {
  try! render(scale: scale).representation(using: .png, properties: [:])!.write(to: tmp.appendingPathComponent(name))
}
let p = Process()
p.executableURL = URL(fileURLWithPath: "/usr/bin/tiffutil")
p.arguments = [
  "-cathidpicheck", tmp.appendingPathComponent("hoo-bg.png").path, tmp.appendingPathComponent("hoo-bg@2x.png").path,
  "-out", dir.appendingPathComponent("background.tiff").path,
]
try! p.run()
p.waitUntilExit()
print("만들어진 파일: scripts/dmg/background.tiff")
