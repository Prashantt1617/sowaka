"""Two screenshots side by side, to look at together: the app's on the left, the page's on the right.
   /opt/anaconda3/bin/python grow-web/dev/side.py app.png web.png out.png"""
import sys
from PIL import Image

a, b = Image.open(sys.argv[1]).convert('RGB'), Image.open(sys.argv[2]).convert('RGB')
h = max(a.height, b.height)
out = Image.new('RGB', (a.width + b.width + 24, h), (255, 0, 255))
out.paste(a, (0, 0))
out.paste(b, (a.width + 24, 0))
# Kept under what one look can take in.
if out.height > 3400:
    out = out.crop((0, 0, out.width, 3400))
out.save(sys.argv[3])
