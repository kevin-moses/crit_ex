"""Vine and mesh patterns for the tray walls. Pure numpy, so it runs without Blender.

A wall panel is a flat w x h mm window (u across, v up the print). A design grows stems
and leaves in it. `panel()` rasterises them as they are, with no smoothing or reshaping,
and returns the openings left between them as closed (u, v) loops.
"""
from math import atan2, cos, hypot, pi, radians, sin

import numpy as np

GRID = 0.2        # raster pitch
PAD = 1.0         # solid margin rasterised around the window
MIN_HOLE = 1.0    # mm^2. Smaller openings cannot be cut cleanly and stay solid.
SKIN = 0.05       # openings are traced this far off the solid, so two never share an edge
PX = 0.87         # mm per display pixel in the Creeper port, so its 3 px kill distance is 2.6 mm


class Vine:
    """A forest of nodes. Every node but a root has a parent below it in the list."""

    def __init__(self, w, h, blocked):
        self.w, self.h, self.blocked = w, h, blocked
        self.xy, self.parent, self.chain, self.phase = [], [], [], []
        self.extra = []       # joins that are not parent links: (x0, y0, x1, y1)

    def free(self, x, y, pad=0.0):
        return not any(u0-pad < x < u1+pad and v0-pad < y < v1+pad for u0, u1, v0, v1 in self.blocked)

    def add(self, x, y, parent=-1, phase=0):
        self.xy.append((x, y)); self.parent.append(parent); self.phase.append(phase)
        self.chain.append(self.chain[parent] + 1 if parent >= 0 else 0)
        return len(self.xy) - 1

    def root(self, x, y):
        """Roots that land in a keep-out sit on top of it instead."""
        for u0, u1, v0, v1 in self.blocked:
            if u0 < x < u1 and v0 < y < v1:
                y = v1
        return self.add(x, y)

    def kin(self, node, depth=4):
        out = set()
        while node >= 0 and len(out) < depth:
            out.add(node); node = self.parent[node]
        return out

    def segments(self, stem):
        """Stems thicken with the number of tips they carry, as on the display."""
        n = len(self.xy)
        tips = np.zeros(n)
        for i in reversed(range(n)):      # children always follow their parent
            tips[i] = max(tips[i], 1)
            if self.parent[i] >= 0:
                tips[self.parent[i]] += tips[i]
        width = lambda i: min(stem[1], stem[0] + 0.2 * (tips[i]-1) ** 0.5)
        out = [(*self.xy[p], *self.xy[i], width(i)) for i, p in enumerate(self.parent) if p >= 0]
        return out + [(*join, stem[0]) for join in self.extra]


def scatter(vine, rng, density, keep=lambda x, y: True, top=0.0, edge=1.0):
    count = int(vine.w * vine.h / density)
    points = np.column_stack([rng.uniform(edge, vine.w-edge, count), rng.uniform(edge, vine.h-edge+top, count)])
    return points[[vine.free(x, y, edge) and keep(x, y) for x, y in points]]


def colonize(vine, rng, attractors, *, step, kill, reach, phase=0, lean=None, gap=None,
             graft=False, jitter=0.9, inset=0.8):
    """Open space colonization: each attractor pulls its nearest node, then dies when reached."""
    w, h = vine.w, vine.h
    rim = set()
    grafted = set()
    for _ in range(400):
        if not len(attractors):
            break
        nodes = np.array(vine.xy)
        delta = attractors[:, None, :] - nodes[None, :, :]
        dist = np.hypot(delta[..., 0], delta[..., 1])
        ok = dist < reach
        if lean is not None:
            # A climber only answers attractors above it, and stops at the rim.
            ok &= delta[..., 1] > 0.4 * dist
            ok[:, list(rim)] = False
        dist = np.where(ok, dist, np.inf)
        nearest = dist.argmin(axis=1)
        pull = {}
        for a in np.flatnonzero(np.isfinite(dist.min(axis=1))):
            n = nearest[a]
            pull[n] = pull.get(n, 0) + delta[a, n] / dist[a, n]
        added = []
        for n, (px, py) in pull.items():
            size = hypot(px, py) or 1
            dx, dy = px/size + (rng.random()-0.5)*jitter, py/size + (rng.random()-0.5)*jitter
            angle = atan2(dx, dy)
            if lean is not None:
                angle = float(np.clip(angle, -lean, lean))
            x, y = vine.xy[n][0] + step*sin(angle), vine.xy[n][1] + step*cos(angle)
            if not inset < x < w-inset or y < inset or not vine.free(x, y, inset):
                continue
            if lean is None and y > h-inset:
                continue
            every = np.array(vine.xy)
            away = np.hypot(every[:, 0]-x, every[:, 1]-y)
            if gap is None:
                # The display rule: one node per pixel.
                if away.min() < 0.5 * step:
                    continue
            else:
                family = vine.kin(n)
                crowd = [q for q in np.flatnonzero(away < gap) if not vine.kin(q) & family]
                if crowd:
                    # Graft onto the vine in the way, once, if it sits above within the lean limit.
                    q = min(crowd, key=lambda q: hypot(vine.xy[q][0]-vine.xy[n][0], vine.xy[q][1]-vine.xy[n][1]))
                    qx, qy = vine.xy[q][0]-vine.xy[n][0], vine.xy[q][1]-vine.xy[n][1]
                    if graft and n not in grafted and qy > cos(lean) * hypot(qx, qy) and not vine.kin(q, 12) & vine.kin(n, 12):
                        grafted.add(n)
                        vine.extra.append((*vine.xy[n], *vine.xy[q]))
                    continue
                if away.min() < 0.75 * step:
                    continue
            node = vine.add(x, min(y, h) if lean is not None else y, n, phase)
            if lean is not None and y >= h:
                rim.add(node)
            added.append((x, y))
        if not added:
            break
        added = np.array(added)
        gone = np.hypot(attractors[:, None, 0]-added[None, :, 0], attractors[:, None, 1]-added[None, :, 1]) < kill
        attractors = attractors[~gone.any(axis=1)]
    return rim


def close(vine, rng, attractors, *, step, kill, reach, jitter=0.6, patience=40):
    """Closed venation (Runions et al. 2005): an attractor pulls every node in its relative
    neighbourhood and dies only when all of them arrive, so veins meet and close into cells."""
    w, h = vine.w, vine.h
    age = np.zeros(len(attractors), int)
    for _ in range(400):
        if not len(attractors):
            break
        nodes = np.array(vine.xy)
        pull, done = {}, np.zeros(len(attractors), bool)
        for i, a in enumerate(attractors):
            dist = np.hypot(nodes[:, 0]-a[0], nodes[:, 1]-a[1])
            near = np.flatnonzero(dist < reach)
            if not len(near):
                continue
            near = near[np.argsort(dist[near])[:24]]
            d = dist[near]
            c = nodes[near]
            between = np.hypot(c[:, None, 0]-c[None, :, 0], c[:, None, 1]-c[None, :, 1])
            shadowed = ((d[:, None] < d[None, :]) & (between < d[None, :])).any(axis=0)
            around = near[~shadowed]
            age[i] += 1
            arrived = around[dist[around] < kill]
            if len(arrived) == len(around) or age[i] > patience:
                done[i] = True
                if len(arrived) > 1:
                    vine.extra += [(*vine.xy[v], float(a[0]), float(a[1])) for v in arrived]
                continue
            for v in around:
                if dist[v] >= kill:
                    pull[v] = pull.get(v, 0) + (a - nodes[v]) / dist[v]
        grew = False
        for n, (px, py) in pull.items():
            size = hypot(px, py) or 1
            dx, dy = px/size + (rng.random()-0.5)*jitter, py/size + (rng.random()-0.5)*jitter
            size = hypot(dx, dy) or 1
            x, y = vine.xy[n][0] + step*dx/size, vine.xy[n][1] + step*dy/size
            # Veins may run into the frame, where they fuse with it.
            if not -0.5 < x < w+0.5 or not -0.5 < y < h+0.5 or not vine.free(x, y, -0.3):
                continue
            every = np.array(vine.xy)
            if np.hypot(every[:, 0]-x, every[:, 1]-y).min() < 0.5 * step:
                continue
            vine.add(x, y, n)
            grew = True
        attractors, age = attractors[~done], age[~done]
        if not grew and not done.any():
            break


def leaf_beside(vine, node, side, reach):
    """The display rule: a leaf sits `reach` to one side of its stem node."""
    x, y = vine.xy[node]
    px, py = vine.xy[vine.parent[node]]
    return x, y, atan2(x-px, y-py) + side*pi/2, 2*reach


# ---- designs. Each returns (segments, leaves) for one panel. ----

def climber(w, h, rng, blocked):
    """Vines root on the bottom band and only climb, so the wall prints without supports."""
    vine = Vine(w, h, blocked)
    count = max(2, round(w / 13))
    for i in range(count):
        vine.root((i + 0.5 + rng.uniform(-0.25, 0.25)) * w / count, 0)
    lean = radians(50)
    rim = colonize(vine, rng, scatter(vine, rng, 4.5, top=2.5), step=1.2, kill=3.3, reach=10,
                   lean=lean, gap=3.0, graft=True)
    leaves, nodes = [], np.array(vine.xy)
    parents = set(vine.parent)
    for i in range(len(vine.xy)):
        if i in rim or vine.parent[i] < 0:
            continue
        x, y = vine.xy[i]
        px, py = vine.xy[vine.parent[i]]
        if i not in parents:
            # Tie a loose tip into the rim or a neighbouring vine above it, or end it in a leaf.
            d = nodes - (x, y)
            dist = np.hypot(d[:, 0], d[:, 1])
            ok = (dist < 5.5) & (d[:, 1] > cos(lean) * dist)
            ok[list(vine.kin(i, len(nodes)))] = False
            if h - y < 4:
                vine.extra.append((x, y, x, h))
            elif ok.any():
                vine.extra.append((x, y, *vine.xy[np.where(ok, dist, np.inf).argmin()]))
            else:
                leaves.append((x, y, atan2(x-px, y-py), 5.2))
        elif vine.chain[i] % 5 == 3:
            side = 1 if vine.chain[i] % 10 == 3 else -1
            leaves.append((x, y, atan2(x-px, y-py) + side*radians(48), 5.2))
    return vine.segments((1.5, 2.6)), leaves


def creeper(w, h, rng, blocked):
    """The display's Creeper, rule for rule, at 0.87 mm per pixel."""
    vine = Vine(w, h, blocked)
    for x, y in ((0, 0), (w, 0), (0, h), (w, h), (w/2, 0), (w/2, h)):
        vine.root(x, y)
    edge = lambda x, y: min(x, w-x, y, h-y)
    spec = dict(step=2.5*PX, kill=3*PX, inset=PX)
    frame = scatter(vine, rng, 40*PX*PX, lambda x, y: edge(x, y) <= 16*PX)
    colonize(vine, rng, frame, reach=20*PX, phase=0, **spec)
    nodes = np.array(vine.xy)
    clear = lambda x, y: np.hypot(nodes[:, 0]-x, nodes[:, 1]-y).min() >= 3*PX
    colonize(vine, rng, scatter(vine, rng, 22*PX*PX, clear), reach=24*PX, phase=1, **spec)
    leaves, buds = [], []
    for i in range(len(vine.xy)):
        if vine.parent[i] >= 0 and vine.chain[i] % 2 == 0:
            side = 1 if vine.chain[i] % 4 == 0 else -1
            x, y, angle, length = leaf_beside(vine, i, side, 3*PX)
            if vine.phase[i]:
                leaves.append((x, y, angle, length))
            else:
                # A bud is the display's 3 px plus sign, a dot beside the stem. On the display it
                # floats one pixel clear. Here it sits 2 px out so it stays attached.
                bx, by = x + 2*PX*sin(angle), y + 2*PX*cos(angle)
                buds.append((bx, by, bx, by, 3*PX))
    return vine.segments((1.2, 2*PX)) + buds, leaves


def tangle(w, h, rng, blocked):
    """Three bare creepers grown through one another. Each ignores the other two."""
    segments = []
    for layer in range(3):
        vine = Vine(w, h, blocked)
        count = max(2, round(w / 26))
        for i in range(count):
            x = (i + rng.uniform(0.15, 0.85)) * w / count
            vine.root(x, 0 if (i + layer) % 2 else h)
        vine.root(0, rng.uniform(4, h-4)); vine.root(w, rng.uniform(4, h-4))
        colonize(vine, rng, scatter(vine, rng, 9), step=1.4, kill=3.6, reach=14, jitter=1.3)
        segments += vine.segments((1.2, 2.0))
    return segments, []


def net(w, h, rng, blocked):
    """Veins from the bottom band, and half as many from the rim, that meet and close into cells."""
    vine = Vine(w, h, blocked)
    count = max(2, round(w / 10))
    for i in range(count):
        vine.root((i + 0.5 + rng.uniform(-0.3, 0.3)) * w / count, 0)
    for i in range(count // 2):
        vine.root((i + 0.5 + rng.uniform(-0.3, 0.3)) * 2 * w / count, h)
    close(vine, rng, scatter(vine, rng, 15, edge=0), step=1.2, kill=1.5, reach=12)
    return vine.segments((1.3, 2.2)), []


def web(w, h, rng, blocked, density=8, stem=(1.1, 1.6)):
    """A finer closed mesh rooted on all four edges of the window."""
    vine = Vine(w, h, blocked)
    across = round(w / 8)
    for i in range(across):
        x = (i + rng.uniform(0.2, 0.8)) * w / across
        vine.root(x, 0); vine.root(w - x, h)
    for i in range(3):
        y = (i + rng.uniform(0.2, 0.8)) * h / 3
        vine.root(0, y); vine.root(w, h - y)
    close(vine, rng, scatter(vine, rng, density, edge=0), step=1.0, kill=1.3, reach=9, jitter=0.9)
    return vine.segments(stem), []


def thicket(w, h, rng, blocked):
    """Two coarse webs grown through each other. Neither knows the other is there."""
    return sum((web(w, h, rng, blocked, density=13, stem=(1.1, 1.5))[0] for _ in range(2)), []), []


def trellis(w, h, rng, blocked):
    """Pairs of climbers lean left and right from each root and weave through each other."""
    vine = Vine(w, h, blocked)
    step, low, high = 1.2, radians(18), radians(48)
    shoots = []
    count = max(2, round(w / 11))
    for i in range(count):
        root = vine.root((i + 0.5 + rng.uniform(-0.3, 0.3)) * w / count, 0)
        shoots += [(root, side * rng.uniform(radians(25), radians(42))) for side in (1, -1)]
    leaves = []
    while shoots:
        node, heading = shoots.pop()
        while vine.xy[node][1] < h:
            heading += rng.normal(0, radians(7))
            side = 1 if heading > 0 else -1
            heading = side * float(np.clip(abs(heading), low, high))
            x, y = vine.xy[node][0] + step*sin(heading), vine.xy[node][1] + step*cos(heading)
            if not 0.8 < x < w-0.8 or not vine.free(x, y, 0.8):
                heading = -heading          # turn back at a wall edge or the port frame
                x = vine.xy[node][0] + step*sin(heading)
                if not vine.free(x, y, 0.8):
                    break
            node = vine.add(x, min(y, h), node)
            if rng.random() < 0.02 and len(vine.xy) < 4000:
                shoots.append((node, -heading))
            if vine.chain[node] % 12 == 4:
                leaves.append((x, y, heading + (1 if vine.chain[node] % 24 == 4 else -1)*radians(48), 4.6))
    return vine.segments((1.4, 2.0)), leaves


DESIGNS = {
    'climber': climber, 'trellis': trellis, 'creeper': creeper, 'tangle': tangle,
    'net': net, 'web': web, 'thicket': thicket,
}


# ---- stems and leaves to openings ----

def field(w, h, segments, leaves, blocked=()):
    """Signed distance to the solid: negative in vine or frame, positive in an opening."""
    us = np.arange(-PAD, w+PAD+GRID/2, GRID)
    vs = np.arange(-PAD, h+PAD+GRID/2, GRID)
    u, v = np.meshgrid(us, vs)
    f = np.minimum(np.minimum(u, w-u), np.minimum(v, h-v))
    for u0, u1, v0, v1 in blocked:
        f = np.minimum(f, np.maximum(np.maximum(u0-u, u-u1), np.maximum(v0-v, v-v1)))

    def window(x0, y0, x1, y1, r):
        i0, i1 = np.searchsorted(us, [min(x0, x1)-r, max(x0, x1)+r])
        j0, j1 = np.searchsorted(vs, [min(y0, y1)-r, max(y0, y1)+r])
        return slice(j0, j1), slice(i0, i1)

    for x0, y0, x1, y1, width in segments:
        box = window(x0, y0, x1, y1, width/2 + 1)
        du, dv = u[box]-x0, v[box]-y0
        sx, sy = x1-x0, y1-y0
        t = np.clip((du*sx + dv*sy) / (sx*sx + sy*sy or 1), 0, 1)
        f[box] = np.minimum(f[box], np.hypot(du-t*sx, dv-t*sy) - width/2)
    for x, y, angle, length in leaves:
        # A leaf is the plain lens between two arcs, base on the stem. Nothing reshapes it.
        half = 0.29 * length
        radius = (length*length/4 + half*half) / (2*half)
        ax, ay = sin(angle), cos(angle)
        mx, my = x + ax*length/2, y + ay*length/2
        box = window(x, y, x+ax*length, y+ay*length, half + 1)
        lens = [np.hypot(u[box]-(mx+s*ay*(radius-half)), v[box]-(my-s*ax*(radius-half))) - radius for s in (1, -1)]
        f[box] = np.minimum(f[box], np.maximum(*lens))
    return us, vs, f


def contours(us, vs, f):
    """Marching squares at f = 0. Returns closed loops of (u, v)."""
    inside = f > 0
    case = inside[:-1, :-1] + 2*inside[:-1, 1:] + 4*inside[1:, 1:] + 8*inside[1:, :-1]
    links = {}

    def cross(kind, i, j):
        # 'h' joins (i, j)-(i+1, j); 'v' joins (i, j)-(i, j+1).
        a, b = f[j, i], f[j, i+1] if kind == 'h' else f[j+1, i]
        t = a / (a - b)
        return (us[i] + t*GRID, vs[j]) if kind == 'h' else (us[i], vs[j] + t*GRID)

    table = {1: 'lb', 2: 'br', 3: 'lr', 4: 'rt', 6: 'bt', 7: 'lt', 8: 'tl',
             9: 'bt', 11: 'rt', 12: 'lr', 13: 'br', 14: 'lb'}
    points = {}
    for j, i in zip(*np.nonzero((case > 0) & (case < 15))):
        edges = {'b': ('h', i, j), 't': ('h', i, j+1), 'l': ('v', i, j), 'r': ('v', i+1, j)}
        c = case[j, i]
        if c in (5, 10):
            joined = f[j:j+2, i:i+2].mean() > 0
            pairs = ('lt', 'br') if (c == 5) == joined else ('lb', 'rt')
        else:
            pairs = (table[c],)
        for a, b in pairs:
            ea, eb = edges[a], edges[b]
            links.setdefault(ea, []).append(eb)
            links.setdefault(eb, []).append(ea)
            points[ea] = cross(*ea); points[eb] = cross(*eb)
    loops, seen = [], set()
    for start in links:
        if start in seen:
            continue
        loop, prev, at = [], None, start
        while at not in seen:
            seen.add(at); loop.append(points[at])
            a, b = links[at]
            prev, at = at, (b if a == prev else a)
        loops.append(np.array(loop))
    return loops


def area(loop):
    x, y = loop[:, 0], loop[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1)))


def simplify(loop, eps=0.02):
    """Douglas-Peucker on a closed loop, split at its two extreme points."""
    far = int(np.hypot(*(loop - loop[0]).T).argmax())

    def run(points):
        keep = np.zeros(len(points), bool)
        keep[[0, -1]] = True
        stack = [(0, len(points)-1)]
        while stack:
            a, b = stack.pop()
            if b - a < 2:
                continue
            p, q = points[a], points[b]
            d = q - p
            off = np.abs(d[0]*(points[a+1:b, 1]-p[1]) - d[1]*(points[a+1:b, 0]-p[0])) / (np.hypot(*d) or 1)
            k = int(off.argmax())
            if off[k] > eps:
                keep[a+1+k] = True
                stack += [(a, a+1+k), (a+1+k, b)]
        return points[keep]

    return np.vstack([run(loop[:far+1])[:-1], run(np.vstack([loop[far:], loop[:1]]))[:-1]])


def inside(point, loop):
    x, y = point
    x0, y0 = loop[:, 0], loop[:, 1]
    x1, y1 = np.roll(x0, -1), np.roll(y0, -1)
    hit = ((y0 > y) != (y1 > y)) & (x < x0 + (y-y0) * (x1-x0) / np.where(y1 == y0, 1, y1-y0))
    return hit.sum() % 2 == 1


def unsupported(vs, f):
    """Mask of solid that nothing below could carry at a 60 degree overhang or as a bridge."""
    solid = f < 0
    held = np.zeros_like(solid)
    held[vs <= 0] = True
    for j in np.flatnonzero(vs > 0):
        below = held[j-1]
        spread = below.copy()
        for k in (1, 2):
            spread[k:] |= below[:-k]; spread[:-k] |= below[k:]
        row = solid[j] & spread
        # A solid run carried at both ends is a bridge.
        edges = np.flatnonzero(np.diff(np.concatenate([[0], solid[j].astype(int), [0]])))
        for a, b in zip(edges[::2], edges[1::2]):
            carried = np.flatnonzero(row[a:b])
            if len(carried):
                row[a+carried[0]:a+carried[-1]+1] = True
        held[j] = row
    return solid & ~held


def tallest(mask):
    """Height in rows of the tallest connected patch of a mask."""
    seen = np.zeros_like(mask)
    best = 0
    for start in zip(*np.nonzero(mask)):
        if seen[start]:
            continue
        seen[start] = True
        stack, low, high = [start], start[0], start[0]
        while stack:
            j, i = stack.pop()
            low, high = min(low, j), max(high, j)
            for y in range(max(j-1, 0), min(j+2, mask.shape[0])):
                for x in range(max(i-1, 0), min(i+2, mask.shape[1])):
                    if mask[y, x] and not seen[y, x]:
                        seen[y, x] = True
                        stack.append((y, x))
        best = max(best, high - low + 1)
    return best


def panel(design, w, h, seed, blocked=()):
    """Openings for one wall panel, with the figures worth reporting."""
    segments, leaves = DESIGNS[design](w, h, np.random.default_rng(seed), blocked)
    us, vs, f = field(w, h, segments, leaves, blocked)
    loops = [loop for loop in contours(us, vs, f - SKIN) if abs(area(loop)) >= MIN_HOLE]
    # A loop inside another is a loose island of solid. The outer opening swallows it.
    holes = [simplify(a) for a in loops if not any(a is not b and inside(a[0], b) for b in loops)]
    hanging = unsupported(vs, f)
    stats = {
        'segments': len(segments), 'leaves': len(leaves),
        'open': sum(abs(area(loop)) for loop in holes) / (w * h),
        'unsupported_mm2': float(hanging.sum()) * GRID * GRID,
        'hanging_mm': tallest(hanging) * GRID,
    }
    return holes, stats, (us, vs, f)
