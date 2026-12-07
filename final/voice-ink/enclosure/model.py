"""Regenerate the millimetre-scale STLs with Blender in background mode."""
import sys
from math import cos, sin, pi
from pathlib import Path

import bpy
import bmesh

OUT = Path(__file__).resolve().parent
sys.path.insert(0, str(OUT))
import vines  # noqa: E402

W, H = 126, 78
DEPTH, FACE, WALL = 42, 2.4, 2.4
# Body of the four-leg tactile button. Its square socket adds 0.3 mm for a printed hole.
BUTTON_BODY = 10.0
POSTS = [(x, y) for x in (6, W - 6) for y in (6, H - 6)]
# Waveshare 2.9-inch carrier board. Its four 2.0 mm holes sit 2.5 mm in from each edge.
DISPLAY = (89.5, 38.0)
DISPLAY_HOLE = 2.5
DISPLAY_PEG = 1.5
DISPLAY_LAND = 1.3           # PCB above the face. The glass is 1.05 mm thick.

# USB bay. The Feather ESP32-S2 and the PowerBoost 1000C are both 22.86 mm wide, with the
# USB connector centred on the short edge and 2.5 mm holes 2.54 mm in from that corner.
# Either board mounts component side down, so a Feather's soldered header pins point up.
BAY_Y = 22.5                 # centreline of the port and of either board
BOARD_X = WALL + 0.4         # the board's USB edge
STANDOFF = 6.7               # component side above the floor. The tallest part hangs 5.6 mm.
PORT = (14, 9)               # fits a USB-C or a micro-USB plug overmold
PORT_Z = WALL + STANDOFF - 1.6         # connector centre: half a shell below the board
HOLE_INSET, HOLE_SPAN = 2.54, 17.78    # USB-end holes, 2.5 mm, on both boards
TAIL_INSET, TAIL_SPAN = 48.26, 19.11   # the Feather's tail holes, 2.2 mm
# Peg for the 2.5 mm USB-end holes. A printed 2.1 mm peg fits the Feather and is too wide for
# the PowerBoost's holes. The PowerBoost trays use the 1.8 mm peg that fits the Feather's
# 2.2 mm tail holes.
USB_PEG = {'feather': 2.1, 'powerboost': 1.8}

# Open walls. Corners, a bottom band and a top rim stay solid around each lattice panel.
# Every design in vines.DESIGNS becomes its own tray-<design>.stl.
CORNER, BAND, RIM = 11, 5, 3
PORT_FRAME = 2.4
SEEDS = {'front': 11, 'back': 23, 'left': 37, 'right': 53}


def rounded_box(x, y, z, w, h, depth, radius):
    ring = []
    for i, (cx, cy) in enumerate(((w-radius, h-radius), (radius, h-radius),
                                  (radius, radius), (w-radius, radius))):
        for j in range(13):
            a = (i + j/12) * pi/2
            ring.append((x+cx+radius*cos(a), y+cy+radius*sin(a)))
    n = len(ring)
    vertices = [(px, py, level) for level in (z, z+depth) for px, py in ring]
    faces = [tuple(reversed(range(n))), tuple(range(n, 2*n))]
    faces.extend((i, (i+1)%n, n+(i+1)%n, n+i) for i in range(n))
    mesh = bpy.data.meshes.new('rounded prism')
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new('part', mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def pin(x, y, z, diameter, h):
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=diameter/2, depth=h,
                                        location=(x, y, z+h/2))
    return bpy.context.object


def boolean(part, tool, op='DIFFERENCE', shells=False):
    modifier = part.modifiers.new('feature', 'BOOLEAN')
    modifier.operation = op
    modifier.object = tool
    modifier.solver = 'EXACT'
    modifier.use_self = shells      # a cutter made of many separate prisms
    bpy.context.view_layer.objects.active = part
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    bpy.data.objects.remove(tool, do_unlink=True)


def pad(part, x, y, w, h, top):
    boolean(part, rounded_box(x, y, WALL-0.2, w, h, top-WALL+0.2, 0.6), 'UNION')


def port():
    """Rounded slot through the left wall, built along z and then laid along x."""
    w, h = PORT
    tool = rounded_box(BAY_Y-w/2, PORT_Z-h/2, -1, w, h, WALL+2, 2)
    for vertex in tool.data.vertices:
        vertex.co = (vertex.co.z, vertex.co.x, vertex.co.y)
    return tool


def tray(board='feather'):
    part = rounded_box(0, 0, 0, W, H, DEPTH, 6)
    boolean(part, rounded_box(WALL, WALL, WALL, W-2*WALL, H-2*WALL, DEPTH, 3.6))
    # Two standoffs with pegs take the USB-end holes of either board. Each narrows to the
    # hole's 3.2 mm pad at the top, clear of the parts around it.
    deck = WALL + STANDOFF
    for y in (BAY_Y - HOLE_SPAN/2, BAY_Y + HOLE_SPAN/2):
        pad(part, WALL-0.2, y-2.5, BOARD_X+HOLE_INSET+2.5-WALL+0.2, 5, deck-2)
        boolean(part, pin(BOARD_X+HOLE_INSET, y, deck-2.2, 3.4, 2.2), 'UNION')
        boolean(part, pin(BOARD_X+HOLE_INSET, y, deck-0.2, USB_PEG[board], 1.6+1.0+0.2), 'UNION')
    # Two more take the Feather's tail holes. A PowerBoost ends 12 mm short of them and has
    # no holes at its tail, so its tray leaves them out.
    if board == 'feather':
        for y in (BAY_Y - TAIL_SPAN/2, BAY_Y + TAIL_SPAN/2):
            x = BOARD_X + TAIL_INSET
            boolean(part, pin(x, y, WALL-0.2, 5, STANDOFF-3.2+0.2), 'UNION')
            boolean(part, pin(x, y, deck-3.4, 2.8, 3.4), 'UNION')
            boolean(part, pin(x, y, deck-0.2, 1.8, 1.6+1.0+0.2), 'UNION')
    boolean(part, port())
    # Battery corner stops leave the lead end open.
    for x in (15, 64):
        for y in (35, 73):
            pad(part, x, y, 11, 1.6, 5.4)
    pad(part, 12.5, 47, 1.6, 15, 5.4)
    for x, y in POSTS:
        boolean(part, pin(x, y, WALL-0.2, 8, DEPTH-WALL), 'UNION')
        boolean(part, pin(x, y, DEPTH-9, 2.6, 10))
    return part


def panels():
    """Each lattice window: name, size, solid keep-outs, and its (u, v, t) placement."""
    long, short, tall = W - 2*CORNER, H - 2*CORNER, DEPTH - BAND - RIM
    w, h = PORT
    # The solid frame around the port also backs the standoff that joins the wall beside it.
    across = max(w/2 + PORT_FRAME, HOLE_SPAN/2 + 3.1)
    boss = (-2, BAY_Y + across - CORNER, -2, PORT_Z + h/2 + PORT_FRAME - BAND)
    return [
        ('front', long, tall, (), lambda u, v, t: (CORNER+u, t, BAND+v)),
        ('back', long, tall, (), lambda u, v, t: (CORNER+u, H-t, BAND+v)),
        ('left', short, tall, (boss,), lambda u, v, t: (t, CORNER+u, BAND+v)),
        ('right', short, tall, (), lambda u, v, t: (W-t, CORNER+u, BAND+v)),
    ]


def vine_tray(design, board='feather'):
    part = tray(board)
    report = {}
    for name, w, h, blocked, place in panels():
        holes, stats, _ = vines.panel(design, w, h, SEEDS[name], blocked)
        report[name] = {**stats, 'w': w, 'h': h, 'holes': [loop.round(2).tolist() for loop in holes]}
        bm = bmesh.new()
        for loop in holes:
            rings = [[bm.verts.new(place(u, v, t)) for u, v in loop] for t in (-0.6, WALL+0.6)]
            for ring in rings:
                bm.faces.new(ring)
            n = len(loop)
            for i in range(n):
                bm.faces.new((rings[0][i], rings[0][(i+1) % n], rings[1][(i+1) % n], rings[1][i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.triangulate(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(name)
        bm.to_mesh(mesh)
        bm.free()
        tool = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(tool)
        boolean(part, tool, shells=True)
        print(design, name, len(holes), 'openings', {k: round(v, 3) for k, v in stats.items()})
    return part, report


def lid():
    part = rounded_box(0, 0, 0, W, H, FACE, 6)
    # Face-down print. The window frames the glass without touching it.
    boolean(part, rounded_box(11.8, 19.8, -1, 81, 38.4, FACE+2, 1))
    # The carrier is centred on the window. Each corner hole drops onto a peg, and the land
    # under it carries the bare PCB corner beside the ribbon notch, clear of the glass.
    x0, y0 = 52.3 - DISPLAY[0]/2, 39 - DISPLAY[1]/2
    for x in (x0 + DISPLAY_HOLE, x0 + DISPLAY[0] - DISPLAY_HOLE):
        for y, land_y in ((y0 + DISPLAY_HOLE, y0), (y0 + DISPLAY[1] - DISPLAY_HOLE, y0 + DISPLAY[1] - 7)):
            pad(part, x-1.6, land_y, 3.2, 7, FACE+DISPLAY_LAND)
            boolean(part, pin(x, y, FACE+DISPLAY_LAND-0.2, DISPLAY_PEG, 1.6+1.0+0.2), 'UNION')
    side = BUTTON_BODY + 0.3
    boolean(part, rounded_box(111-side/2, 39-side/2, -1, side, side, FACE+2, 0.3))
    for dx, dy in ((0, 0), (2.8, 0), (-2.8, 0), (0, 2.8), (0, -2.8)):
        boolean(part, pin(109+dx, 59+dy, -1, 1.8, FACE+2))
    for x, y in POSTS:
        boolean(part, pin(x, y, -1, 3.4, FACE+2))
    return part


def export(part, name):
    bm = bmesh.new()
    bm.from_mesh(part.data)
    # Boolean cuts leave zero-area slivers. Slicers flag them as errors.
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-4, edges=bm.edges)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    # The exact boolean can drop one sliver triangle. Close such three-edge holes as they are.
    open_edges = [edge for edge in bm.edges if edge.is_boundary]
    if open_edges:
        bmesh.ops.holes_fill(bm, edges=open_edges, sides=3)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    assert all(face.calc_area() > 1e-7 for face in bm.faces), f'{name} has zero-area faces'
    bm.to_mesh(part.data)
    assert all(edge.is_manifold for edge in bm.edges), name
    assert bm.calc_volume(signed=True) > 0
    # One connected body: no vine may be left floating.
    bm.verts.ensure_lookup_table()
    seen, stack = set(), [bm.verts[0]]
    while stack:
        vertex = stack.pop()
        if vertex not in seen:
            seen.add(vertex)
            stack.extend(edge.other_vert(vertex) for edge in vertex.link_edges)
    assert len(seen) == len(bm.verts), f'{name} has loose pieces'
    bm.free()
    bpy.ops.object.select_all(action='DESELECT')
    part.select_set(True)
    bpy.context.view_layer.objects.active = part
    bpy.ops.wm.stl_export(filepath=str(OUT / (name+'.stl')), export_selected_objects=True)


if __name__ == '__main__':
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    export(tray(), 'tray')
    export(lid(), 'face')
    for design in vines.DESIGNS:
        export(vine_tray(design)[0], 'tray-' + design)
    # The same trays for a PowerBoost 1000C at the port.
    (OUT / 'powerboost').mkdir(exist_ok=True)
    export(tray('powerboost'), 'powerboost/tray')
    for design in vines.DESIGNS:
        export(vine_tray(design, 'powerboost')[0], 'powerboost/tray-' + design)
