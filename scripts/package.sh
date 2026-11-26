#!/bin/zsh
# 배포용 dmg 만들기 → dist/Hoo-<버전>-<arch>.dmg (열면 앱 아이콘 → Applications 로 끌어 놓기)
#   ./scripts/package.sh
# build-app.sh --build 로 앱을 만들고(ad-hoc 서명·유출 검사 포함) dmg 로 싼다.
#
# Finder 꾸미기 함정(다른 프로젝트에서 실측):
#  - Finder 를 탭으로 쓰면 디스크 창이 기존 창의 탭으로 열려 큰 창 크기가 저장된다 → 새 Finder 창을 따로 만든다.
#  - 보기를 아이콘으로 바꾼 직후 옵션을 바꾸면 무시된다 → delay 1. 옵션은 새로 만든 창의 icon view options 에.
#  - 배경은 POSIX file … as alias 로만 저장된다(.background 폴더 file 참조는 거부).
#  - Finder 가 .DS_Store 를 늦게 쓴다 → 닫기 전 delay 2, 닫은 뒤 sleep 3 + sync 후 detach.
#  - 같은 이름 볼륨이 붙어 있으면 엉뚱한 창을 꾸민다 → 있으면 중단.
set -euo pipefail
cd "$(dirname "$0")/.."

APP_NAME=Hoo
ARCH=arm64
VERSION=$(node -p "require('./package.json').version")
APP="dist/$APP_NAME-darwin-$ARCH/$APP_NAME.app"
OUT="dist/$APP_NAME-$VERSION-$ARCH.dmg"
VOL="$APP_NAME"

./build-app.sh --build
[[ "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$APP/Contents/Info.plist")" == "$VERSION" ]] || { echo "앱 버전이 package.json 과 다릅니다" >&2; exit 1; }
[[ -d "/Volumes/$VOL" ]] && { echo "/Volumes/$VOL 이 이미 열려 있습니다. 꺼낸 뒤 다시 하세요." >&2; exit 1; }

# ⚠️ 작업 이미지는 홈 밖(/private/tmp)에서 만든다 — Finder가 배경 그림 alias에 '그 이미지가 있던 경로'를 적어
#    .DS_Store에 홈 경로·사용자명이 남았다(공개 배포물, 실측). 아래에서 한 번 더 검사한다
WORK="/private/tmp/hoo-dmg-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$WORK/src/.background"
ditto "$APP" "$WORK/src/$APP_NAME.app"
ln -s /Applications "$WORK/src/Applications"
cp scripts/dmg/background.tiff "$WORK/src/.background/background.tiff"
hdiutil create -quiet -srcfolder "$WORK/src" -volname "$VOL" -fs HFS+ -format UDRW -ov "$WORK/rw.dmg"
hdiutil attach -quiet -readwrite -noverify -noautoopen "$WORK/rw.dmg"
# 볼륨 아이콘 = 앱 아이콘
cp "$APP/Contents/Resources/electron.icns" "/Volumes/$VOL/.VolumeIcon.icns" && SetFile -a C "/Volumes/$VOL"
osascript <<OSA
tell application "Finder"
  set w to make new Finder window to disk "$VOL"
  set current view of w to icon view
  delay 1
  set toolbar visible of w to false
  set statusbar visible of w to false
  set opts to icon view options of w
  set arrangement of opts to not arranged
  set icon size of opts to 112
  set text size of opts to 13
  set background picture of opts to (POSIX file "/Volumes/$VOL/.background/background.tiff") as alias
  set position of item "$APP_NAME.app" of disk "$VOL" to {170, 200}
  set position of item "Applications" of disk "$VOL" to {470, 200}
  set bounds of w to {200, 120, 840, 548}
  delay 2
  close w
end tell
OSA
sleep 3
sync
hdiutil detach -quiet "/Volumes/$VOL" || hdiutil detach -quiet -force "/Volumes/$VOL"
[[ -e "$OUT" ]] && mv "$OUT" "$HOME/.Trash/$(basename "$OUT" .dmg)-old-$(date +%s).dmg"
hdiutil convert -quiet "$WORK/rw.dmg" -format UDZO -imagekey zlib-level=9 -o "$OUT"
hdiutil verify -quiet "$OUT"
# 유출 검사: 완성된 dmg의 메타데이터·앱 코드에 홈 경로·사용자명이 있으면 중단
CHK="/private/tmp/hoo-dmg-check-$$"; mkdir -p "$CHK"
hdiutil attach -quiet -nobrowse -noautoopen -readonly -mountpoint "$CHK" "$OUT"
LEAK=$(grep -rlaF -e "$HOME" -e "$(whoami)" "$CHK/.DS_Store" "$CHK/.background" "$CHK/Hoo.app/Contents/Resources/app" 2>/dev/null | grep -v /node_modules/ || true)
hdiutil detach -quiet "$CHK" || hdiutil detach -quiet -force "$CHK"; rmdir "$CHK" 2>/dev/null || true
[[ -n "$LEAK" ]] && { echo "❌ dmg에 홈 경로·사용자명이 남았습니다:"; echo "$LEAK"; exit 1; }
echo "   dmg 유출 검사 통과 ✓"
mv "$WORK" "$HOME/.Trash/hoo-dmg-work-$(date +%s)"  # 지우지 않고 휴지통으로

echo "만들어진 파일: $OUT"
