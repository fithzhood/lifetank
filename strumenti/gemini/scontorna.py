"""Scontorna un'immagine di Gemini su fondo viola pieno e la riquadra a 512 px.

    python scontorna.py ingresso.png uscita.png
"""
import sys
import numpy as np
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
im = np.asarray(Image.open(src).convert('RGB')).astype(float)
edge = np.concatenate([im[:8].reshape(-1, 3), im[-8:].reshape(-1, 3),
                       im[:, :8].reshape(-1, 3), im[:, -8:].reshape(-1, 3)])
K = np.median(edge, axis=0)


def purple(c):
    return c[..., 2] - np.maximum(c[..., 0], c[..., 1])


pK, p = purple(K), purple(im)
a = np.clip((pK - p) / (pK - 18.0), 0, 1)
a = np.clip((a - 0.06) / 0.94, 0, 1)            # il rumore del fondo resta a zero
# toglie il viola dai bordi semitrasparenti: C = a F + (1 - a) K
F = np.where(a[..., None] > 0.02, (im - (1 - a[..., None]) * K) / np.maximum(a[..., None], 1e-3), 0)
out = Image.fromarray(np.dstack([np.clip(F, 0, 255), a * 255]).astype(np.uint8), 'RGBA')
bb = out.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox()
cx, cy = (bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2
side = max(bb[2] - bb[0], bb[3] - bb[1]) * 1.06
box = tuple(int(round(v)) for v in (cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2))
sq = Image.new('RGBA', (box[2] - box[0], box[3] - box[1]), (0, 0, 0, 0))
sq.alpha_composite(out.crop(box))
sq.resize((512, 512), Image.LANCZOS).save(dst)
print('fondo', K, 'riquadro', bb)
