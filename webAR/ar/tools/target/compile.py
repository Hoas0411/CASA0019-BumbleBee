#!/usr/bin/env python3
"""Compile a photo of the printed park into a MindAR image target (.mind).

    python3 tools/target/compile.py <rectified-top-view.png>[,<another.png>,...] <out.mind> [timeout_seconds] [--raw]

Every image is converted with tools/target/grey.py (red channel, contrast-stretched) before compiling, because the app applies the
same conversion to the live camera frames; --raw compiles the images as they are (for experiments only).

Several images (comma separated, all rectified to the same 1000 x 1037 frame) become one multi-target file: the app accepts
a match against any of them and treats them as the same print (different light, sheen or processing of the same surface).

Needs `npm ci` (for node_modules/mind-ar) and Playwright with Chromium (`pip install playwright && playwright install chromium`).
The compiler runs inside headless Chromium because MindAR's feature extractor uses TensorFlow.js; it takes a few minutes
with software rendering. Afterwards run `node tools/make-target-data.mjs <out.mind>` to embed it (see tools/target/README.md).
"""
import base64, functools, http.server, os, shutil, socketserver, sys, tempfile, threading, time
from pathlib import Path
from playwright.sync_api import sync_playwright

raw = '--raw' in sys.argv
argv = [a for a in sys.argv if a != '--raw']
if len(argv) < 3:
    sys.exit(__doc__)
sys.argv = argv
root = Path(__file__).resolve().parents[2]
images, out = [Path(p).resolve() for p in sys.argv[1].split(',')], Path(sys.argv[2])
limit = int(sys.argv[3]) if len(sys.argv) > 3 else 900
library = root / 'node_modules' / 'mind-ar' / 'dist' / 'mindar-image.prod.js'
missing = [p for p in images + [library] if not p.exists()]
if missing:
    sys.exit(f'missing input: {missing[0]}')

work = Path(tempfile.mkdtemp(prefix='bumblebee-target-'))
for chunk in library.parent.glob('*.js'):        # mindar-image.prod.js imports its controller and UI chunks
    shutil.copy(chunk, work / chunk.name)
shutil.copy(Path(__file__).with_name('compile.html'), work / 'compile.html')
sys.path.insert(0, str(Path(__file__).resolve().parent))
for index, image in enumerate(images):
    if raw:
        shutil.copy(image, work / f'target{index}.png')
    else:
        import cv2
        from grey import red_stretch
        cv2.imwrite(str(work / f'target{index}.png'), red_stretch(cv2.imread(str(image))))

socketserver.TCPServer.allow_reuse_address = True
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
httpd = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(work)))
threading.Thread(target=httpd.serve_forever, daemon=True).start()
try:
    with sync_playwright() as p:
        launch = dict(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        if os.environ.get('CHROME_PATH'):                 # use an installed Chrome instead of Playwright's own Chromium: CHROME_PATH=/usr/bin/google-chrome
            launch['executable_path'] = os.environ['CHROME_PATH']
        browser = p.chromium.launch(**launch)
        page = browser.new_page()
        page.on('pageerror', lambda e: print('page error:', e, flush=True))
        page.on('requestfailed', lambda r: print('request failed:', r.url, flush=True))
        page.goto(f'http://127.0.0.1:{httpd.server_address[1]}/compile.html?img=' + ','.join(f'target{i}.png' for i in range(len(images))) + '')
        started = time.time()
        while time.time() - started < limit and not page.evaluate('window.done'):
            time.sleep(5)
            print(f't={int(time.time() - started)} s  progress={page.evaluate("window.progress")}', flush=True)
        if not page.evaluate('window.done'):
            sys.exit('timed out before the compiler finished; raise the timeout')
        out.write_bytes(base64.b64decode(page.evaluate('window.mindB64')))
        print(f'wrote {out} ({out.stat().st_size} bytes, {page.evaluate("window.ms") / 1000:.0f} s)')
        browser.close()
finally:
    httpd.shutdown(); shutil.rmtree(work, ignore_errors=True)
