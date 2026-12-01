"""Sample the reference Python looks on a colour grid for the TypeScript port's tests.

Usage: python reference/make_fixture.py tests/fixtures/reference.json
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import fuji_sim  # noqa: E402

# A 7x7x7 grid (includes black, white and the primaries) plus skin, sky and foliage tones.
steps = [i / 6 for i in range(7)]
points = [(r, g, b) for b in steps for g in steps for r in steps]
points += [(0.87, 0.67, 0.55), (0.72, 0.53, 0.42), (0.45, 0.66, 0.89), (0.3, 0.5, 0.25), (0.5, 0.5, 0.5)]

fixture = {}
for key, look in fuji_sim.LOOKS.items():
    transform = fuji_sim.make_look(look)
    fixture[key] = [[*p, *transform(*p)] for p in points]

Path(sys.argv[1]).write_text(json.dumps(fixture))
print(f"{sys.argv[1]}: {len(fuji_sim.LOOKS)} looks x {len(points)} points")
