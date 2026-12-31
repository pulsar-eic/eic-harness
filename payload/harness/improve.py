"""Report only event positions and categories from an explicit sanitized export."""
import io
import json
from pathlib import Path
import runpy
import sys

EXTRACTOR = Path(__file__).parent / "vendor/self-improve/extract_session_failures.py"


def main():
    if len(sys.argv) != 1 or sys.stdin.isatty():
        sys.exit("Uso: harness/run improve < sessione-anonimizzata.jsonl")
    data = sys.stdin.buffer.read(4_194_305)
    if not data.strip() or len(data) > 4_194_304:
        sys.exit("Serve un estratto JSONL non vuoto di massimo 4 MiB.")
    try:
        # The upstream function opens a path. Supply only the in-memory stream.
        stream = io.StringIO(data.decode("utf-8"))
        plugin = runpy.run_path(str(EXTRACTOR), init_globals={"open": lambda _: stream})
        plugin["CORRECTION_SIGNALS"].extend([
            "non intendevo", "hai sbagliato", "non è quello", "ti avevo chiesto",
            "non era questo", "fermati", "non dovevi",
        ])
        result = plugin["extract"]("stdin")
        events = [{"line": e["line"] + 1, "kind": e["kind"]} for e in result["events"]]
    except (ValueError, KeyError, TypeError, AttributeError, IndexError, RecursionError):
        sys.exit("Estratto Claude JSONL non valido.")
    print(json.dumps({"total": len(events), "events": events}))


if __name__ == "__main__":
    main()
