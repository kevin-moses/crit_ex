"""Write the viewer's data: model.json for the shared parts and designs/<name>.json per wall design.

Run from the project directory:
blender --background --factory-startup --python-exit-code 1 --python enclosure/viewer/export.py
"""
import base64
import json
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import model  # noqa: E402
import vines  # noqa: E402

SCALE = 0.002   # mm per unit of the 16-bit vertex coordinates


def pack(part):
    bm = bmesh.new()
    bm.from_mesh(part.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    pos = np.array([v.co[:] for v in bm.verts])
    idx = np.array([[v.index for v in f.verts] for f in bm.faces])
    bm.free()
    assert pos.min() >= 0 and pos.max() / SCALE < 65535 and len(pos) < 65536, (pos.min(), pos.max(), len(pos))
    text = lambda a: base64.b64encode(a.tobytes()).decode()
    return {'pos': text(np.round(pos / SCALE).astype('<u2')), 'idx': text(idx.astype('<u2')), 'tris': len(idx)}


def write(path, data):
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(data, separators=(',', ':')))


bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()
summary = []
for design in vines.DESIGNS:
    part, report = model.vine_tray(design)
    mesh = pack(part)
    write(HERE / 'designs' / f'{design}.json', {'mesh': mesh, 'panels': report})
    window = sum(p['w'] * p['h'] for p in report.values())
    opened = sum(p['open'] * p['w'] * p['h'] for p in report.values())
    summary.append({
        'id': design, 'tris': mesh['tris'], 'open': opened / window,
        'openings': sum(len(p['holes']) for p in report.values()),
        'unsupported': sum(p['unsupported_mm2'] for p in report.values()) / (window - opened),
        'hanging': max(p['hanging_mm'] for p in report.values()),
    })
    bpy.data.objects.remove(part, do_unlink=True)
write(HERE / 'model.json', {
    'scale': SCALE,
    'size': {'w': model.W, 'h': model.H, 'depth': model.DEPTH, 'face': model.FACE},
    'bay': {'x': model.BOARD_X, 'y': model.BAY_Y, 'deck': model.WALL + model.STANDOFF, 'portZ': model.PORT_Z, 'port': model.PORT},
    'frame': {'corner': model.CORNER, 'band': model.BAND},
    'solid': pack(model.tray()), 'face': pack(model.lid()),
    'designs': summary,
})
print('wrote', json.dumps(summary))
