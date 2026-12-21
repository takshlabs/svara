#!/bin/bash
# Run from trial-mac.sh with TMPDIR set to the scratch cache.
set -euo pipefail
cd "${TMPDIR:?}"
archive=ffmpeg-9.0.2.tar.xz
url=https://ffmpeg.org/releases/$archive
hash=8c3850283eb25fa026482078a04051e0be17347b09ef81a0849bec15a96e002e
if [[ ! -s $archive ]]; then
  curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 "$url" -o "$archive.$$"
  mv "$archive.$$" "$archive"
fi
printf '%s  %s\n' "$hash" "$archive" | shasum -a 256 -c -
output=${1:?Provide destination}
flags=(--disable-autodetect --enable-zlib --disable-network --disable-doc --disable-debug
  --disable-ffplay --disable-everything --enable-ffmpeg --enable-ffprobe
  --enable-protocol=file,pipe --enable-demuxer=aac,aiff,flac,mov,mp3,ogg,wav,wv,asf,ape,caf,pcm_s16le
  --enable-parser=aac,aac_latm,flac,mpegaudio,opus,vorbis,mjpeg,png,ac3
  '--enable-decoder=pcm*,adpcm*,aac*,alac,flac,mp1*,mp2*,mp3*,opus,vorbis,wavpack,wma*,ape,ac3,eac3,mjpeg,png,webp'
  --enable-encoder=aac,pcm_f32le,pcm_s16le,mjpeg --enable-muxer=ipod,mov,mp4,image2,null,pcm_f32le,wav
  --enable-filter=aresample,aformat,asplit,ebur128,scale,format,trim,atrim,null,anull)
cache="$TMPDIR/taal-ffmpeg-$(printf '%s\n' "$hash" "${flags[@]}" | shasum -a 256 | cut -c1-16)"
if [[ ! -d $cache ]]; then
  work=$(mktemp -d "$TMPDIR/taal-build.XXXXXXXX")
  trap 'rm -rf "$work"' EXIT
  tar -xf "$archive" -C "$work" --strip-components=1
  (
    cd "$work"
    export PATH=/usr/bin:/bin MACOSX_DEPLOYMENT_TARGET=14.0
    ./configure "${flags[@]}" > configure.log
    make -j8 ffmpeg ffprobe > make.log
    mkdir result
    cp ffmpeg ffprobe COPYING.LGPLv2.1 result/
    mv result "$cache"
  )
fi
mkdir -p "$output/MacOS" "$output/Resources/Notices"
cp "$cache/ffmpeg" "$cache/ffprobe" "$output/MacOS/"
notices="$output/Resources/Notices"
cp "$archive" "$notices/"
cp "$cache/COPYING.LGPLv2.1" "$notices/FFmpeg-LGPL.txt"
printf 'FFmpeg and ffprobe, copyright the FFmpeg developers, LGPL 2.1 or later.\nUnmodified source included: %s\nOn Apple Silicon, extract the archive and run:\nexport MACOSX_DEPLOYMENT_TARGET=14.0\n./configure ' "$url" > "$notices/FFmpeg-build.txt"
printf '%q ' "${flags[@]}" >> "$notices/FFmpeg-build.txt"
printf '\nmake ffmpeg ffprobe\n' >> "$notices/FFmpeg-build.txt"
