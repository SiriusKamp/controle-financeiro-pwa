from pathlib import Path
from PIL import Image, ImageDraw
target = Path(__file__).resolve().parents[1] / 'dist' / 'icons'
target.mkdir(exist_ok=True)
for size in (192, 512):
    image=Image.new('RGB',(size,size),'#0f766e')
    draw=ImageDraw.Draw(image)
    def box(coords, color, radius=0):
        coords=[int(n*size) for n in coords]
        if radius: draw.rounded_rectangle(coords,radius=int(radius*size),fill=color)
        else: draw.rectangle(coords,fill=color)
    box((.23,.25,.77,.75),'#ffffff',.09)
    box((.31,.49,.40,.66),'#0f766e',.02)
    box((.46,.39,.55,.66),'#0f766e',.02)
    box((.61,.32,.70,.66),'#0f766e',.02)
    image.save(target / f'icon-{size}.png')
