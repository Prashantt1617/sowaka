# Compares each shot in <new> with the same name in <base>: share of pixels that differ by more than a little.
import sys, os
from PIL import Image, ImageChops
base, new = sys.argv[1], sys.argv[2]
rows = []
for f in sorted(os.listdir(new)):
    if not f.endswith('.png'): continue
    b = os.path.join(base, f)
    if not os.path.exists(b): rows.append((f, None, 'new')); continue
    A, B = Image.open(b).convert('RGB'), Image.open(os.path.join(new, f)).convert('RGB')
    if A.size != B.size: rows.append((f, None, 'size %s -> %s' % (A.size, B.size))); continue
    d = ImageChops.difference(A, B).convert('L').point(lambda v: 255 if v > 24 else 0)
    n = sum(1 for v in d.getdata() if v)
    rows.append((f, 100.0 * n / (A.size[0] * A.size[1]), ''))
same = [r for r in rows if r[1] is not None and r[1] < 0.02]
print('%d shots, %d unchanged' % (len(rows), len(same)))
for f, p, note in rows:
    if p is None: print('  %-52s %s' % (f, note))
    elif p >= 0.02: print('  %-52s %.2f%%' % (f, p))
