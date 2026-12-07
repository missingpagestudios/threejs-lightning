#!/usr/bin/env bash
# Builds the ~25 s showcase cut from the rendered segments in $SEG (default /tmp/seg).
set -euo pipefail
SEG=${SEG:-/tmp/seg}; CAP=${CAP:-/tmp/cap}; OUT=${1:-/tmp/seg/final.mp4}
F=/usr/share/fonts/opentype/inter/Inter-Bold.otf; FM=/usr/share/fonts/opentype/inter/Inter-Medium.otf
W=$SEG/work; mkdir -p $W
enc=(-c:v libx264 -crf 17 -pix_fmt yuv420p -r 30 -c:a aac -b:a 192k -ar 48000 -ac 2)
label() { # num title sub
  echo "drawbox=x=60:y=60:w=iw*0.56:h=150:color=black@0.55:t=fill,drawtext=fontfile=$F:text='$1':x=84:y=78:fontsize=72:fontcolor=0x9fd0ff,drawtext=fontfile=$F:text='$2':x=170:y=80:fontsize=46:fontcolor=white,drawtext=fontfile=$FM:text='$3':x=172:y=140:fontsize=40:fontcolor=0xc8d4e6"
}
slow() { echo "drawtext=fontfile=$FM:text='0.5x speed':x=w-tw-60:y=80:fontsize=30:fontcolor=white@0.75"; }
seg() { # name video start dur audio filter
  ffmpeg -y -loglevel error -ss $3 -t $4 -i $2 -ss $3 -t $4 -i $5 -filter_complex "[0:v]scale=1920:1080,$6[v]" -map "[v]" -map 1:a "${enc[@]}" -shortest $W/$1.mp4
}
seg 00-cold $SEG/cold.mp4 0.25 1.5 $SEG/cold.wav "drawtext=fontfile=$F:text='Real-time lightning in three.js':x=(w-tw)/2:y=h-150:fontsize=58:fontcolor=white:shadowcolor=black@0.8:shadowx=3:shadowy=3"
# 2x2 of each model's first try
ffmpeg -y -loglevel error -ss 0.33 -t 1.9 -i $CAP/raw-opus.mp4 -ss 0.27 -t 1.9 -i $CAP/raw-fable.mp4 -ss 0.13 -t 1.9 -i $CAP/raw-neon.mp4 -t 1.9 -i $CAP/raw-gpt.mp4 -t 1.9 -i $SEG/rain.wav -filter_complex "\
[0:v]drawtext=fontfile=$F:text='Claude Opus 5.5':x=24:y=h-60:fontsize=44:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=12[a];\
[1:v]drawtext=fontfile=$F:text='Claude Fable 5.2':x=24:y=h-60:fontsize=44:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=12[b];\
[2:v]drawtext=fontfile=$F:text='Gemini 4 Neon':x=24:y=h-60:fontsize=44:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=12[c];\
[3:v]drawtext=fontfile=$F:text='GPT-6.1 Sol':x=24:y=h-60:fontsize=44:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=12[d];\
[a][b][c][d]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0,drawtext=fontfile=$F:text='Same prompt. First try. No fixes.':x=(w-tw)/2:y=40:fontsize=54:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=16[v]" \
  -map "[v]" -map 4:a "${enc[@]}" -shortest $W/01-grid.mp4
seg 02-L1 $SEG/L1.mp4 0.45 2.3 $SEG/rain.wav "$(slow),$(label 1 'BOLT' 'fractal channel, forks, 3-5 return strokes')"
seg 03-L2 $SEG/L2.mp4 0.45 2.3 $SEG/rain.wav "$(slow),$(label 2 'SKY FLASH' 'the bolt is a light: shadows, lit clouds, bright air')"
ffmpeg -y -loglevel error -ss 0.45 -t 2.3 -i $SEG/L2.mp4 -ss 0.45 -t 2.3 -i $SEG/L3.mp4 -t 2.3 -i $SEG/rain.wav -filter_complex "[0:v]crop=960:1080:480:0[a];[1:v]crop=960:1080:480:0[b];[a][b]hstack,drawbox=x=958:y=0:w=4:h=ih:color=white@0.8:t=fill,drawtext=fontfile=$F:text='glow off':x=360:y=h-110:fontsize=44:fontcolor=white,drawtext=fontfile=$F:text='glow on':x=1330:y=h-110:fontsize=44:fontcolor=white,$(slow),$(label 3 'GLOW' 'HDR bloom on the white-hot core only')[v]" -map "[v]" -map 2:a "${enc[@]}" -shortest $W/04-L3.mp4
seg 05-L4 $SEG/L4.mp4 0.45 2.3 $SEG/rain.wav "$(slow),$(label 4 'SPARKS' '650 sparks, gravity, bounce, cooling color')"
seg 06-L5 $SEG/L5.mp4 0.2 3.0 $SEG/rain.wav "$(label 5 'ROAD CRACK' 'procedural crack, white-hot to scorch')"
seg 07-L6 $SEG/L6.mp4 0.45 2.3 $SEG/rain.wav "$(slow),$(label 6 'WET ROAD' 'mirrored bolt drawn only under the road')"
ffmpeg -y -loglevel error -ss 0.2 -t 2.2 -i $SEG/L7.mp4 -ss 0.2 -t 2.2 -i $SEG/L7.wav -filter_complex "[1:a]asplit[a1][a2];[a1]showwaves=s=1920x220:mode=cline:colors=0x9fd0ff:scale=sqrt,format=rgba,colorchannelmixer=aa=0.85[wv];[0:v]scale=1920:1080[bg];[bg][wv]overlay=0:H-260,$(label 7 'THUNDER' 'lands distance / 343 m/s after the flash')[v]" -map "[v]" -map "[a2]" "${enc[@]}" -shortest $W/08-L7.mp4
seg 09-payoff $SEG/payoff.mp4 0.4 1.6 $SEG/payoff.wav "drawtext=fontfile=$FM:text='made for ORDER\: MIDNIGHT':x=w-tw-60:y=h-90:fontsize=46:fontcolor=white@0.8"
ls $W/*.mp4 | sed 's/^/file /' > $W/list.txt
ffmpeg -y -loglevel error -f concat -safe 0 -i $W/list.txt -c copy $OUT
ffprobe -v error -show_entries format=duration -of csv=p=0 $OUT
