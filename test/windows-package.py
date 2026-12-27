"""Check the native Windows installer and its staging directory."""
from pathlib import Path
import struct
import sys


def pe(path):
    with path.open('rb') as binary:
        assert binary.read(2) == b'MZ', path
        binary.seek(60)
        headers = struct.unpack('<I', binary.read(4))[0]
        binary.seek(headers)
        assert binary.read(4) == b'PE\0\0', path
        machine = struct.unpack('<H', binary.read(2))[0]
        binary.seek(headers + 24 + 68)
        subsystem = struct.unpack('<H', binary.read(2))[0]
        return machine, subsystem


app = Path(sys.argv[1])
setup = Path(sys.argv[2])
assert pe(setup)[1] == 2, 'Setup must run as a GUI program'
with setup.open('rb') as installer:
    assert b'NullsoftInst' in installer.read(2 * 1024 * 1024), 'Missing NSIS installer header'
assert pe(app / 'Svara.exe') == (0x8664, 2), 'The app must be an x64 GUI executable'
assert pe(app / 'MicrosoftEdgeWebview2Setup.exe')[1] == 2
for tool in ('node', 'ffmpeg', 'ffprobe'):
    assert pe(app / 'resources' / 'bin' / f'{tool}.exe')[0] == 0x8664, tool

for relative in (
    'resources/server/main.mjs', 'resources/dist/index.html', 'resources/dist/app.css',
    'notices/Node-LICENSE.txt', 'notices/FFmpeg-LICENSE.txt', 'notices/FFmpeg-README.txt',
    'notices/WebView2-LICENSE.txt', 'WebView2Loader.dll',
):
    assert (app / relative).stat().st_size > 0, relative

for path in app.rglob('*'):
    assert not path.name.endswith(('.cmd', '.bat', '.sqlite', '.env')), path
import os
assert (app / 'resources' / 'dist' / 'app.js').exists() == bool(os.getenv("SVARA_CLOUD_URL"))
print('Windows GUI installer, runtime, desktop payload, and notices verified')
