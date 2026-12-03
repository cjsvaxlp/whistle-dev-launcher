"""Reject packaged Mach-O executables requiring a newer OS than advertised."""
import argparse
import re
import subprocess
import sys


def version(value):
    if not re.fullmatch(r"\d+(?:\.\d+){0,2}", value):
        raise ValueError("Invalid macOS deployment version: " + value)
    parts = tuple(map(int, value.split(".")))
    return parts + (0,) * (3 - len(parts))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--minimum", required=True)
    parser.add_argument("binaries", nargs="+")
    args = parser.parse_args()
    expected = version(args.minimum)
    for binary in args.binaries:
        result = subprocess.run(["/usr/bin/otool", "-l", binary], check=True,
                                capture_output=True, text=True)
        targets = re.findall(r"\bminos\s+(\d+(?:\.\d+){0,2})", result.stdout)
        targets += re.findall(r"cmd LC_VERSION_MIN_MACOSX\s+cmdsize \d+\s+version (\d+(?:\.\d+){0,2})", result.stdout)
        if not targets:
            raise ValueError("Missing macOS deployment metadata: " + binary)
        for target in targets:
            if version(target) > expected:
                raise ValueError(f"{binary}: minimum macOS {target} exceeds package target {args.minimum}; rebuild with the correct deployment target")
        print(f"macOS deployment verified: {binary} ({', '.join(targets)})")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, subprocess.CalledProcessError, OSError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
