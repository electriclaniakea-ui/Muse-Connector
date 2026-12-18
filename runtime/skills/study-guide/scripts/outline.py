from pathlib import Path
import sys

template = Path(__file__).resolve().parents[1] / "templates" / "outline.md"
title = " ".join(sys.argv[1:]) or "复习提纲"
print(template.read_text(encoding="utf-8-sig").replace("复习提纲", title, 1))
