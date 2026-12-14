"""Copy the assistant's system prompt into the Cloudflare Worker, so both use the same text.

    python -m backend.export_prompt
"""
import json
from pathlib import Path

from .assistant import SYSTEM

OUT = Path(__file__).resolve().parent.parent / "edge" / "src" / "prompt.js"

if __name__ == "__main__":
    OUT.write_text("// Generated from backend/assistant.py SYSTEM: python -m backend.export_prompt\n"
                   f"export const SYSTEM = {json.dumps(SYSTEM)};\n")
    print(f"wrote {OUT}")
