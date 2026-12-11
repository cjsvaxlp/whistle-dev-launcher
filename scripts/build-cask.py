"""Generate a Homebrew Cask for a tagged macOS release."""
import argparse
import hashlib
import re
from pathlib import Path
from urllib.parse import quote

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("repository", help="GitHub owner/repository")
parser.add_argument("tag")
parser.add_argument("dmg", type=Path)
args = parser.parse_args()

if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", args.repository):
    parser.error("expected a GitHub owner/repository")
version = re.fullmatch(r"v?(\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?)", args.tag)
if not version:
    parser.error("expected a version tag such as v3.0.0")
if not re.fullmatch(r"Cybercafe-[A-Za-z0-9.-]+-macOS-arm64\.dmg", args.dmg.name):
    parser.error("expected an Apple Silicon DMG from the macOS build")

with args.dmg.open("rb") as dmg:
    checksum = hashlib.sha256()
    for chunk in iter(lambda: dmg.read(1024 * 1024), b""):
        checksum.update(chunk)

homepage = f"https://github.com/{args.repository}"
url = f"{homepage}/releases/download/{quote(args.tag, safe='')}/{args.dmg.name}"
print(f'''cask "cybercafe" do
  version "{version[1]}"
  sha256 "{checksum.hexdigest()}"

  url "{url}"
  name "Cybercafe"
  desc "Local development and proxy management assistant"
  homepage "{homepage}"

  depends_on arch: :arm64
  depends_on macos: :big_sur

  app "Cybercafe.app"
end''')
