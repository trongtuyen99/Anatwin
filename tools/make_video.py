"""Assemble the demo video from an edit list (tools/video_edit.json).

Each entry is either a title card or a clip with in/out points and an
optional caption. Clips that do not exist yet render as a placeholder card,
so the cut can be previewed before every shot is recorded.

    uv run python tools/make_video.py                    # -> media/anatwin-demo.mp4
    uv run python tools/make_video.py --edit tools/video_edit.json --out media/x.mp4

Output: 1920x1080, 30 fps, H.264 + AAC. Clips keep their own audio (voice,
spoken answers); clips without audio get silence.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
W, H, FPS = 1920, 1080, 30
FONT = "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf"
BG = "0x05070A"
CYAN = "0x22D3EE"
FADE = 0.25


def run(args: list[str]):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *args], check=True)


def has_audio(path: Path) -> bool:
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True).stdout
    return bool(out.strip())


def text_file(tmp: Path, name: str, text: str) -> str:
    p = tmp / name
    p.write_text(text)
    return str(p).replace(":", r"\:")


def card(tmp: Path, i: int, title: str, sub: str, dur: float, out: Path):
    t = text_file(tmp, f"t{i}.txt", title)
    s = text_file(tmp, f"s{i}.txt", sub)
    vf = (f"drawtext=fontfile={FONT_BOLD}:textfile={t}:fontsize=84:fontcolor={CYAN}:x=(w-text_w)/2:y=h/2-110,"
          f"drawtext=fontfile={FONT}:textfile={s}:fontsize=40:fontcolor=0xE6EDF3:x=(w-text_w)/2:y=h/2+10:line_spacing=14,"
          f"fade=t=in:st=0:d={FADE},fade=t=out:st={dur - FADE}:d={FADE}")
    run(["-f", "lavfi", "-i", f"color=c={BG}:s={W}x{H}:r={FPS}:d={dur}", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
         "-vf", vf, "-t", str(dur), "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-shortest", str(out)])


def clip(tmp: Path, i: int, src: Path, t_in: float, t_out: float, caption: str | None, speed: float, out: Path,
         crop: list[int] | None = None):
    dur = (t_out - t_in) / speed
    vf = [f"setpts=(PTS-STARTPTS)/{speed}"]
    if crop:  # x, y, w, h in source pixels: zoom into the 3D view for small screens
        vf.append(f"crop={crop[2]}:{crop[3]}:{crop[0]}:{crop[1]}")
    vf += [f"scale={W}:{H}:force_original_aspect_ratio=decrease:flags=lanczos",
          f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color={BG}", f"fps={FPS}"]
    if caption:
        c = text_file(tmp, f"c{i}.txt", caption)
        vf.append(f"drawtext=fontfile={FONT_BOLD}:textfile={c}:fontsize=46:fontcolor=white:x=(w-text_w)/2:y=h-150:"
                  f"box=1:boxcolor=0x05070A@0.78:boxborderw=22")
    vf.append(f"fade=t=in:st=0:d={FADE},fade=t=out:st={dur - FADE}:d={FADE}")
    inputs = ["-ss", str(t_in), "-to", str(t_out), "-i", str(src)]
    if has_audio(src):
        af = f"atempo={speed},aresample=48000,afade=t=in:st=0:d={FADE},afade=t=out:st={dur - FADE}:d={FADE}"
        maps = ["-map", "0:v", "-map", "0:a", "-af", af]
    else:
        inputs += ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
        maps = ["-map", "0:v", "-map", "1:a"]
    run([*inputs, "-vf", ",".join(vf), *maps, "-t", f"{dur:.3f}", "-c:v", "libx264", "-crf", "18", "-preset", "slow",
         "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-ac", "2", str(out)])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--edit", type=Path, default=ROOT / "tools/video_edit.json")
    ap.add_argument("--out", type=Path, default=ROOT / "media/anatwin-demo.mp4")
    args = ap.parse_args()
    edit = json.loads(args.edit.read_text())
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d)
        parts, total, missing = [], 0.0, []
        for i, e in enumerate(edit):
            out = tmp / f"part{i:02d}.mp4"
            if "card" in e:
                card(tmp, i, e["card"], e.get("sub", ""), e.get("dur", 3), out)
                total += e.get("dur", 3)
            else:
                src = ROOT / e["src"]
                dur = (e["out"] - e["in"]) / e.get("speed", 1)
                if not src.exists():
                    missing.append(e["src"])
                    card(tmp, i, "[ " + e.get("placeholder", e["src"]) + " ]", e.get("caption", ""), dur, out)
                else:
                    clip(tmp, i, src, e["in"], e["out"], e.get("caption"), e.get("speed", 1), out, e.get("crop"))
                total += dur
            parts.append(out)
        lst = tmp / "list.txt"
        lst.write_text("".join(f"file '{p}'\n" for p in parts))
        args.out.parent.mkdir(parents=True, exist_ok=True)
        run(["-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", "-movflags", "+faststart", str(args.out)])
    print(f"{args.out}: {total:.1f} s, {len(parts)} parts")
    for m in missing:
        print(f"  placeholder (not recorded yet): {m}")


if __name__ == "__main__":
    main()
