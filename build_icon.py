#!/usr/bin/env python3
"""Generate 1:1 Apple Porcelain AppIcon matching AURA 素白医美.app exact pixel bounds."""

import math
import shutil
import subprocess
from pathlib import Path

RSVG_BIN = "/Users/ovo/.local/bin/rsvg-convert"
APP_PATH = Path("/Users/ovo/Desktop/AURA 懒人发圈台.app")
MED_PATH = Path("/Users/ovo/Desktop/AURA 素白医美.app")
ICNS_PATH = APP_PATH / "Contents/Resources/AppIcon.icns"
PREVIEW_PNG = Path("/Users/ovo/Desktop/ANT/aura-moments-autopilot/icon-preview.png")
WORK_DIR = Path("/tmp/aura_autopilot_iconset")

ICONSET_SPECS = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]


def squircle_path(cx: float, cy: float, half_size: float, n: float = 5.35, steps: int = 280) -> str:
    pts = []
    exp = 2.0 / n
    for i in range(steps):
        t = 2.0 * math.pi * i / steps
        ct = math.cos(t)
        st = math.sin(t)
        x = cx + half_size * (1 if ct >= 0 else -1) * (abs(ct) ** exp)
        y = cy + half_size * (1 if st >= 0 else -1) * (abs(st) ** exp)
        cmd = "M" if i == 0 else "L"
        pts.append(f"{cmd}{x:.2f},{y:.2f}")
    pts.append("Z")
    return " ".join(pts)


def build_svg() -> str:
    # Standard macOS Big Sur+ 824/1024 visual size (100..924 -> 50..462 in 512px)
    # Matching AURA 素白医美.app opaque_bbox=(50,50,462,462)
    card_path = squircle_path(512, 512, 412, n=5.35)
    inner_path = squircle_path(512, 512, 409.5, n=5.35)

    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="porcelainBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="55%" stop-color="#FBFBFD"/>
      <stop offset="100%" stop-color="#F2F2F6"/>
    </linearGradient>
    <linearGradient id="topHighlight" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.95"/>
      <stop offset="35%" stop-color="#FFFFFF" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </linearGradient>
    <filter id="cardShadow" x="-18%" y="-18%" width="136%" height="136%">
      <feDropShadow dx="0" dy="9" stdDeviation="12" flood-color="#000000" flood-opacity="0.13"/>
      <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000000" flood-opacity="0.06"/>
    </filter>
    <path id="squircleShape" d="{card_path}"/>
    <path id="squircleInner" d="{inner_path}"/>
    <!-- Clean moat knockout at top-right shoulder for the single Apple Blue focus dot -->
    <mask id="dotKnockout">
      <rect x="0" y="0" width="1024" height="1024" fill="#FFFFFF"/>
      <circle cx="674" cy="366" r="46" fill="#000000"/>
    </mask>
  </defs>

  <use href="#squircleShape" fill="url(#porcelainBg)" filter="url(#cardShadow)"/>
  <use href="#squircleShape" fill="none" stroke="#D5D5DC" stroke-width="2" stroke-opacity="0.9"/>
  <use href="#squircleInner" fill="none" stroke="url(#topHighlight)" stroke-width="2.5"/>

  <g id="glyph">
    <!-- Top viewfinder bar in Titanium Gray #86868B -->
    <line x1="468" y1="318" x2="556" y2="318" stroke="#86868B" stroke-width="18" stroke-linecap="round"/>

    <!-- Minimalist camera/frame silhouette in Apple Ink #1D1D1F -->
    <g mask="url(#dotKnockout)">
      <rect x="344" y="366" width="336" height="292" rx="62"
            fill="#FFFFFF" stroke="#1D1D1F" stroke-width="28"
            stroke-linecap="round" stroke-linejoin="round"/>
    </g>

    <!-- Precision lens circle -->
    <circle cx="512" cy="514" r="66" fill="none" stroke="#1D1D1F" stroke-width="24"/>
    <!-- Subtle inner lens reflection arc in Titanium Gray -->
    <path d="M474,492 A44,44 0 0 1 534,474" fill="none" stroke="#86868B" stroke-width="16" stroke-linecap="round"/>

    <!-- Single Apple Blue (#0071E3) focus pearl matching AURA 素白医美 -->
    <circle cx="674" cy="366" r="21" fill="#0071E3"/>
  </g>
</svg>
"""


def main():
    if WORK_DIR.exists():
        shutil.rmtree(WORK_DIR)
    WORK_DIR.mkdir(parents=True)

    svg_path = WORK_DIR / "icon.svg"
    svg_path.write_text(build_svg(), encoding="utf-8")

    # Render 1024 PNG
    subprocess.run([RSVG_BIN, "-w", "1024", "-h", "1024", str(svg_path), "-o", str(PREVIEW_PNG)], check=True)

    # Render all iconset sizes
    iconset = WORK_DIR / "AppIcon.iconset"
    iconset.mkdir()
    cache = {}
    for fname, px in ICONSET_SPECS:
        if px not in cache:
            p = iconset / f"_tmp_{px}.png"
            subprocess.run([RSVG_BIN, "-w", str(px), "-h", str(px), str(svg_path), "-o", str(p)], check=True)
            cache[px] = p
        shutil.copyfile(cache[px], iconset / fname)
    for p in cache.values():
        p.unlink(missing_ok=True)

    ICNS_PATH.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(ICNS_PATH)], check=True)

    # Clear previous Finder custom icon first, then apply fresh 824-padded icon via NSWorkspace
    swift_apply = f"""
import AppKit
NSWorkspace.shared.setIcon(nil, forFile: "{APP_PATH}", options: [])
let icon = NSImage(contentsOfFile: "{PREVIEW_PNG}")!
let ok = NSWorkspace.shared.setIcon(icon, forFile: "{APP_PATH}", options: [])
print("setIcon ok:", ok)

func dump(_ src: String, _ dst: String) {{
  let img = NSWorkspace.shared.icon(forFile: src)
  let sz = NSSize(width: 512, height: 512)
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 512, pixelsHigh: 512, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  img.draw(in: NSRect(origin: .zero, size: sz))
  NSGraphicsContext.restoreGraphicsState()
  try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: dst))
}}
dump("{APP_PATH}", "/tmp/verified_app_icon_v3.png")
dump("{MED_PATH}", "/tmp/verified_med_icon_v3.png")
"""
    subprocess.run(["swift", "-e", swift_apply], check=True)
    subprocess.run(["touch", str(APP_PATH)], check=True)
    subprocess.run([
        "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
        "-f", str(APP_PATH)
    ], check=False)
    subprocess.run(["killall", "Finder"], check=False)
    shutil.rmtree(WORK_DIR, ignore_errors=True)
    print("Done")


if __name__ == "__main__":
    main()
