#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT_DIR/artifacts/build-week/video-draft"
NARRATION="$ROOT_DIR/docs/build-week/video-narration-draft.txt"
AUDIO="$OUT_DIR/narration.aiff"
OUTPUT="$OUT_DIR/project-catchup-first-cut.mp4"

mkdir -p "$OUT_DIR"

say -v Daniel -r 178 -f "$NARRATION" -o "$AUDIO"

ffmpeg -y -hide_banner -loglevel error \
  -loop 1 -t 36 -i "$ROOT_DIR/docs/build-week/screenshots/01-decision-brief-dark.jpg" \
  -loop 1 -t 8 -i "$ROOT_DIR/docs/build-week/screenshots/04-decision-brief-light.jpg" \
  -loop 1 -t 25 -i "$ROOT_DIR/docs/build-week/screenshots/01-decision-brief-dark.jpg" \
  -loop 1 -t 32 -i "$ROOT_DIR/docs/build-week/screenshots/02-reply-and-approval-dark.jpg" \
  -loop 1 -t 10 -i "$ROOT_DIR/docs/build-week/screenshots/05-mobile-action-preview-dark.jpg" \
  -loop 1 -t 44.667 -i "$ROOT_DIR/docs/build-week/screenshots/03-zero-effect-receipt-dark.jpg" \
  -i "$AUDIO" \
  -filter_complex "\
    [0:v]scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2:color=0x111114,setsar=1,setpts=PTS-STARTPTS[v0];\
    [1:v]scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2:color=0x111114,setsar=1,setpts=PTS-STARTPTS[v1];\
    [2:v]scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2:color=0x111114,setsar=1,setpts=PTS-STARTPTS[v2];\
    [3:v]scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2:color=0x111114,setsar=1,setpts=PTS-STARTPTS[v3];\
    [4:v]scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2:color=0x111114,setsar=1,setpts=PTS-STARTPTS[v4];\
    [5:v]scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2:color=0x111114,setsar=1,setpts=PTS-STARTPTS[v5];\
    [v0][v1][v2][v3][v4][v5]concat=n=6:v=1:a=0,fps=30,scale=in_range=full:out_range=tv,format=yuv420p,setparams=range=limited[video]" \
  -map "[video]" -map 6:a:0 \
  -t 155.667 \
  -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p \
  -c:a aac -b:a 192k \
  -movflags +faststart \
  "$OUTPUT"

ffprobe -v error \
  -show_entries stream=index,codec_name,duration,width,height,r_frame_rate \
  -show_entries format=duration,size \
  -of json \
  "$OUTPUT"
