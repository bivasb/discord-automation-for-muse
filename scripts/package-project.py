#!/usr/bin/env python3
"""Create a clean source archive without profiles, test output, or dependencies."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
destination = root / 'dist' / 'muse-discord-comms.zip'
destination.parent.mkdir(exist_ok=True)
excluded = {'.git', 'dist', 'node_modules', '__pycache__', 'test-results', '.DS_Store'}
with ZipFile(destination, 'w', ZIP_DEFLATED) as archive:
    for path in sorted(root.rglob('*')):
        relative = path.relative_to(root)
        if path.is_file() and not any(part in excluded for part in relative.parts):
            archive.write(path, Path(root.name) / relative)
print(destination)
