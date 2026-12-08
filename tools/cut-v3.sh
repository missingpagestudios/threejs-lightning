#!/usr/bin/env bash
# v2 cut: Grokbot pacing (cut on the strike, leave halfway through the fade),
# one continuous audio track with thunder samples on the strike frames.
# Usage: SFX_A=close.wav SFX_B=rumble.wav SFX_C=close2.wav tools/cut-v2.sh out.mp4
set -euo pipefail
SEG=${SEG:-/tmp/seg}; CAP=${CAP:-/tmp/cap}; OUT=${1:-/tmp/seg/final-v2cut.mp4}
F=/usr/share/fonts/opentype/inter/Inter-Bold.otf; FM=/usr/share/fonts/opentype/inter/Inter-Medium.otf
W=$SEG/work2; rm -rf $W; mkdir -p $W
V=(-an -c:v libx264 -crf 17 -pix_fmt yuv420p -r 30)
label() { echo "drawbox=x=60:y=60:w=iw*0.56:h=150:color=black@0.82:t=fill,drawtext=fontfile=$F:text='$1':x=84:y=78:fontsize=72:fontcolor=0x9fd0ff,drawtext=fontfile=$F:text='$2':x=170:y=80:fontsize=46:fontcolor=white,drawtext=fontfile=$FM:text='$3':x=172:y=140:fontsize=40:fontcolor=0xc8d4e6"; }
slow() { echo "drawtext=fontfile=$FM:text='$1 speed':x=w-tw-60:y=80:fontsize=40:fontcolor=white@0.9"; }
# vseg name src start dur speedup filter
vseg() { ffmpeg -y -loglevel error -ss $3 -i $2 -t $(python3 -c "print($4*$5)") -filter_complex "[0:v]setpts=PTS/$5,scale=1920:1080,$6[v]" -map "[v]" -t $4 "${V[@]}" $W/$1.mp4; }
vseg 00-cold /mnt/project-files/games/om/lightning/ingame-r216/lightning-ingame-15s.mp4 1.95 2.2 1 "drawtext=fontfile=$F:text='Real-time lightning in three.js':x=(w-tw)/2:y=h-150:fontsize=58:fontcolor=white:shadowcolor=black@0.8:shadowx=3:shadowy=3"
ffmpeg -y -loglevel error -ss 0.23 -t 2.4 -i $CAP/raw-opus.mp4 -ss 0.17 -t 2.4 -i $CAP/raw-fable.mp4 -ss 0.03 -t 2.4 -i $CAP/raw-neon.mp4 -t 2.4 -i $CAP/raw-gpt.mp4 -filter_complex "\
[0:v]drawtext=fontfile=$F:text='Claude Opus 5.5':x=24:y=h-60:fontsize=44:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=12[a];\
[1:v]drawtext=fontfile=$F:text='Claude Fable 5.2':x=24:y=h-60:fontsize=44:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=12[b];\
[2:v]drawtext=fontfile=$F:text='Gemini 4 Neon':x=24:y=h-60:fontsize=44:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=12[c];\
[3:v]drawtext=fontfile=$F:text='GPT-6.1 Sol':x=24:y=h-60:fontsize=44:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=12[d];\
[a][b][c][d]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0,drawtext=fontfile=$F:text='Same prompt. First try. No fixes.':x=(w-tw)/2:y=40:fontsize=54:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=16[v]" -map "[v]" -t 2.4 "${V[@]}" $W/01-grid.mp4
vseg 02-L1 $SEG/L1.mp4 0.54 1.6 1 "$(slow 0.5x),$(label 1 'BOLT' 'fractal channel, forks, 3-5 return strokes')"
vseg 03-L2 $SEG/L2.mp4 0.54 1.2 1 "$(slow 0.5x),$(label 2 'SKY FLASH' 'the bolt is a light: shadows, lit clouds, bright air')"
ffmpeg -y -loglevel error -ss 0.54 -i $SEG/L2.mp4 -ss 0.54 -i $SEG/L3.mp4 -filter_complex "[0:v]setpts=PTS/1.5,crop=960:1080:480:0[a];[1:v]setpts=PTS/1.5,crop=960:1080:480:0[b];[a][b]hstack,drawbox=x=958:y=0:w=4:h=ih:color=white@0.8:t=fill,drawtext=fontfile=$F:text='glow off':x=360:y=h-110:fontsize=44:fontcolor=white,drawtext=fontfile=$F:text='glow on':x=1330:y=h-110:fontsize=44:fontcolor=white,$(slow 0.75x),$(label 3 'GLOW' 'HDR bloom on the white-hot core only')[v]" -map "[v]" -t 1.0 "${V[@]}" $W/04-L3.mp4
vseg 05-L4 $SEG/L4.mp4 0.54 2.4 1 "$(slow 0.5x),$(label 4 'SPARKS' '650 sparks, gravity, bounce, cooling color')"
vseg 06-L5 $SEG/L5.mp4 0.22 2.8 1 "$(label 5 'ROAD CRACK' 'procedural crack, white-hot to scorch')"
vseg 07-L6 $SEG/L6.mp4 0.54 1.0 1.5 "$(slow 0.75x),$(label 6 'WET ROAD' 'mirrored bolt drawn only under the road')"
vseg 08-L7 $SEG/L7.mp4 0.22 1.8 1 "$(label 7 'THUNDER' 'lands distance / 343 m/s after the flash')"
vseg 09-payoff /mnt/project-files/games/om/lightning/ingame-r216/lightning-ingame-15s.mp4 10.95 2.6 1 "drawtext=fontfile=$F:text='in game\: ORDER\: MIDNIGHT':x=w-tw-60:y=h-90:fontsize=46:fontcolor=white@0.85:shadowcolor=black@0.8:shadowx=3:shadowy=3"
ls $W/*.mp4 | sed 's/^/file /' > $W/list.txt
ffmpeg -y -loglevel error -f concat -safe 0 -i $W/list.txt -c copy $W/video.mp4
# segment start times on the final timeline
T=0; declare -A START
for f in $W/0*.mp4; do n=$(basename $f .mp4); START[$n]=$T; T=$(python3 -c "print($T+$(ffprobe -v error -show_entries format=duration -of csv=p=0 $f))"); done
TOT=$T
ms() { python3 -c "print(int(($1)*1000))"; }
A=${SFX_A:?}; B=${SFX_B:?}; C=${SFX_C:-$SFX_A}
# rain bed (generated) + thunder on the strike frames, rumbles ring over the cuts
ffmpeg -y -loglevel error -f lavfi -t $TOT -i "anoisesrc=color=pink:amplitude=0.25:sample_rate=48000" -i $A -i $C -i $B -i $A -filter_complex "\
[0:a]highpass=f=1500,lowpass=f=9000,volume=0.6,aformat=channel_layouts=stereo[rain];\
[1:a]adelay=$(ms ${START[00-cold]}+0.27)|$(ms ${START[00-cold]}+0.27),aformat=channel_layouts=stereo[t1];\
[2:a]adelay=$(ms ${START[08-L7]}+0.24)|$(ms ${START[08-L7]}+0.24),volume=0.9,aformat=channel_layouts=stereo[t2];\
[3:a]adelay=$(ms ${START[09-payoff]}+0.9)|$(ms ${START[09-payoff]}+0.9),volume=0.45,lowpass=f=1200,aformat=channel_layouts=stereo[t3];\
[4:a]adelay=$(ms ${START[09-payoff]}+0.28)|$(ms ${START[09-payoff]}+0.28),afade=t=out:st=$(python3 -c "print(${START[09-payoff]}+2.0)"):d=0.6,aformat=channel_layouts=stereo[t4];\
[rain][t1][t2][t3][t4]amix=inputs=5:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=14,aresample=48000[a]" -map "[a]" -c:a pcm_s16le $W/audio.wav
ffmpeg -y -loglevel error -i $W/video.mp4 -i $W/audio.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -shortest $OUT
echo "total $TOT"; for k in "${!START[@]}"; do echo "$k ${START[$k]}"; done | sort
