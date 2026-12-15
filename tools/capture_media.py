"""Record README screenshots, the hero GIF and demo clips from the running app.

Drives the dev server (window.anatwin is only exposed in dev builds) in headless
Chrome on the GPU, and records with the DevTools screencast, so the footage is
the real renderer output at 1920x1080.

    cd app && npm run dev            # in another terminal
    uv run --with playwright python tools/capture_media.py --out media

Outputs: media/shots/*.png, media/clips/*.mp4, media/hero.gif.
On a hybrid-graphics laptop the NVIDIA GPU is selected with PRIME offload.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import os
import shutil
import subprocess
from pathlib import Path

from playwright.async_api import Page, async_playwright

URL = "http://localhost:5173/"
W, H = 1920, 1080
GPU_ENV = {**os.environ, "__NV_PRIME_RENDER_OFFLOAD": "1", "__GLX_VENDOR_LIBRARY_NAME": "nvidia",
           "__EGL_VENDOR_LIBRARY_FILENAMES": "/usr/share/glvnd/egl_vendor.d/10_nvidia.json"}
GPU_ARGS = ["--use-gl=angle", "--use-angle=gl-egl", "--enable-gpu", "--ignore-gpu-blocklist"]


class Recorder:
    """DevTools screencast -> timestamped JPEG frames -> constant-rate MP4."""

    def __init__(self, page: Page, tmp: Path):
        self.page, self.tmp, self.frames, self.cdp = page, tmp, [], None

    async def start(self):
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.tmp.mkdir(parents=True)
        self.frames = []
        self.cdp = await self.page.context.new_cdp_session(self.page)

        async def on_frame(ev):
            n = len(self.frames)
            (self.tmp / f"{n:05d}.jpg").write_bytes(base64.b64decode(ev["data"]))
            self.frames.append(ev["metadata"]["timestamp"])
            await self.cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]})

        self.cdp.on("Page.screencastFrame", lambda ev: asyncio.ensure_future(on_frame(ev)))
        await self.cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 92, "maxWidth": W, "maxHeight": H})

    async def stop(self, out: Path, fps: int = 30):
        await self.cdp.send("Page.stopScreencast")
        await asyncio.sleep(0.3)
        ts = self.frames
        lst = self.tmp / "frames.txt"
        with lst.open("w") as f:
            for i in range(len(ts)):
                dur = (ts[i + 1] - ts[i]) if i + 1 < len(ts) else 1 / fps
                f.write(f"file '{i:05d}.jpg'\nduration {max(dur, 0.001):.4f}\n")
            f.write(f"file '{len(ts) - 1:05d}.jpg'\n")
        out.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(lst),
                        "-vf", f"fps={fps},scale={W}:{H}:flags=lanczos,format=yuv420p", "-c:v", "libx264",
                        "-preset", "slow", "-crf", "18", "-movflags", "+faststart", str(out)], check=True)
        span = ts[-1] - ts[0] if len(ts) > 1 else 0
        print(f"  {out.name}: {len(ts)} frames over {span:.1f} s ({len(ts) / max(span, 1e-3):.0f} fps captured)")


async def js(page: Page, code: str):
    return await page.evaluate(code)


async def open_case(page: Page):
    await page.goto(URL)
    await page.wait_for_load_state("networkidle")
    await page.mouse.move(W - 5, H // 2)  # keep the pointer off the model (no hover card)
    await page.click("text=Open demo case")
    await page.wait_for_selector(".drop.gone", timeout=60000)


async def spin(page: Page, on: bool, speed: float = 0.6):
    await js(page, f"(()=>{{const c=window.anatwin.viewer.controls; c.autoRotate={str(on).lower()}; c.autoRotateSpeed={speed};}})()")


async def wait_idle_buttons(page: Page):
    await page.wait_for_function("[...document.querySelectorAll('button')].every(b=>b.textContent!=='Searching…')", timeout=60000)


async def scene_reveal(page: Page, rec: Recorder | None, out: Path):
    if rec:
        await rec.start()
    await open_case(page)
    await asyncio.sleep(4.6)
    await spin(page, True, 0.8)
    await asyncio.sleep(5)
    await spin(page, False)
    if rec:
        await rec.stop(out / "clips/01-reveal.mp4")


async def scene_explode(page: Page, rec: Recorder | None, out: Path, shots: Path):
    if rec:
        await rec.start()
    await page.click("text=Explode (X)")
    await asyncio.sleep(3.6)
    await spin(page, True, 0.5)
    await asyncio.sleep(2)
    await page.screenshot(path=str(shots / "explode.png"))
    await js(page, "window.anatwin.viewer.isolate('hepatic_veins')")
    await asyncio.sleep(2.5)
    await js(page, "window.anatwin.viewer.isolate(null)")
    await spin(page, False)
    await page.click("text=Assemble")
    await asyncio.sleep(2.2)
    if rec:
        await rec.stop(out / "clips/02-explode.mp4")


async def scene_resection(page: Page, rec: Recorder | None, out: Path, shots: Path):
    if rec:
        await rec.start()
    await page.click("text=Start resection")
    await asyncio.sleep(1)
    await wait_idle_buttons(page)
    await asyncio.sleep(2.5)  # flat cut: ~56 % remains
    await page.click("text=Curved surface")
    await page.click("text=Suggest cut")
    await asyncio.sleep(0.5)
    await wait_idle_buttons(page)
    await asyncio.sleep(2.5)
    await page.screenshot(path=str(shots / "resection.png"))
    await page.click("text=Commit cut")
    await page.wait_for_selector("text=Edit cut again", timeout=30000)
    await asyncio.sleep(1.2)
    await spin(page, True, 0.5)
    await asyncio.sleep(3)
    await page.screenshot(path=str(shots / "resection-commit.png"))
    await spin(page, False)
    if rec:
        await rec.stop(out / "clips/03-resection.mp4")
    await page.click("text=Edit cut again")
    await page.click("text=Stop resection")
    await asyncio.sleep(1)


async def scene_needle(page: Page, rec: Recorder | None, out: Path, shots: Path):
    if rec:
        await rec.start()
    await page.click("text=Place ablation needle")
    await page.wait_for_function("!document.querySelector('.panel.right .card:last-child').innerText.includes('– mm')", timeout=60000)
    await asyncio.sleep(3)
    await page.screenshot(path=str(shots / "needle.png"))
    sel = ".panel.right .card:last-child select"
    await page.select_option(sel, "s")  # too small: the uncovered margin blinks red
    await asyncio.sleep(3)
    await page.select_option(sel, "m")
    await asyncio.sleep(2)
    if rec:
        await rec.stop(out / "clips/04-needle.mp4")
    await page.click("text=Remove needle")
    await asyncio.sleep(1)


async def scene_slices(page: Page, rec: Recorder | None, out: Path, shots: Path):
    if rec:
        await rec.start()
    await page.click("#quad-btn")
    await page.wait_for_function("document.querySelector('.mpr-status').textContent!=='Loading CT…'", timeout=60000)
    await asyncio.sleep(1.5)
    # jump the three slices to the tumor and mark it in 3D (what a click on the tumor does)
    await js(page, "window.anatwin.viewer.focus(['liver'])")
    await asyncio.sleep(1.5)
    await js(page, """(()=>{const a=window.anatwin; const s=a.viewer; const t=[74.4,35.5,-156.9];
      a.mpr.goTo(t); s.setMarker(t);})()""")
    await asyncio.sleep(3)
    await page.mouse.move(W - 5, H - 5)
    await page.screenshot(path=str(shots / "slices.png"))
    await asyncio.sleep(1)
    if rec:
        await rec.stop(out / "clips/05-slices.mp4")
    await page.keyboard.press("Escape")
    await page.click("#quad-btn")
    await js(page, "window.anatwin.viewer.resetCamera()")
    await asyncio.sleep(1.5)


async def scene_assistant(page: Page, rec: Recorder | None, out: Path, shots: Path):
    if rec:
        await rec.start()
    for text, wait in [("Hide the ribs and focus on the hepatic veins", 3.5), ("How much of my liver will be left?", 4.5)]:
        await page.click(".voice-input")
        await page.keyboard.type(text, delay=35)
        await page.keyboard.press("Enter")
        await asyncio.sleep(wait)
    await page.mouse.move(W - 5, H - 5)
    await page.screenshot(path=str(shots / "assistant.png"))
    if rec:
        await rec.stop(out / "clips/06-assistant.mp4")


async def hero_gif(page: Page, rec: Recorder, out: Path):
    """Reveal sweep, orbit, explode and assemble: ~12 s GIF for the top of the README."""
    await page.goto(URL)
    await page.wait_for_load_state("networkidle")
    await page.mouse.move(W - 5, H // 2)
    await rec.start()
    await page.click("text=Open demo case")
    await page.wait_for_selector(".drop.gone", timeout=60000)
    await asyncio.sleep(4.4)
    await spin(page, True, 5)
    await asyncio.sleep(2.5)
    await page.click("text=Explode (X)")
    await asyncio.sleep(3.6)
    await page.click("text=Assemble")
    await asyncio.sleep(2)
    await spin(page, False)
    mp4 = out / "clips/hero-src.mp4"
    await rec.stop(mp4)
    # crop away the side panels: the GIF shows the model only
    vf = "crop=1120:840:400:130,fps=12,scale=720:-1:flags=lanczos"
    pal = out / "palette.png"
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(mp4), "-vf", f"{vf},palettegen=max_colors=160:stats_mode=diff", str(pal)], check=True)
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(mp4), "-i", str(pal), "-lavfi",
                    f"{vf}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle", str(out / "hero.gif")], check=True)
    print(f"  hero.gif: {(out / 'hero.gif').stat().st_size / 1e6:.1f} MB")


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=Path("media"))
    ap.add_argument("--what", choices=["all", "shots", "clips", "gif"], default="all")
    args = ap.parse_args()
    out, shots = args.out, args.out / "shots"
    shots.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as p:
        b = await p.chromium.launch(headless=True, executable_path="/usr/bin/google-chrome", args=GPU_ARGS, env=GPU_ENV)
        ctx = await b.new_context(viewport={"width": W, "height": H}, device_scale_factor=1)
        page = await ctx.new_page()
        record = args.what in ("all", "clips")
        rec = Recorder(page, out / "frames") if record else None
        if args.what in ("all", "gif"):
            await hero_gif(page, Recorder(page, out / "frames"), out)
        if args.what != "gif":
            await scene_reveal(page, rec, out)
            await page.screenshot(path=str(shots / "overview.png"))
            await scene_explode(page, rec, out, shots)
            await scene_resection(page, rec, out, shots)
            await scene_needle(page, rec, out, shots)
            await scene_slices(page, rec, out, shots)
            await scene_assistant(page, rec, out, shots)
        await b.close()
    shutil.rmtree(out / "frames", ignore_errors=True)


if __name__ == "__main__":
    asyncio.run(main())
