"""Tests for scripts/leak-scan.py (stdlib unittest: python3 -m unittest discover -s scripts/tests).

Every unsafe sample is assembled at run time from pieces and written to a temp folder, so no
real-looking secret, address or word sits in this file and push protection stays quiet.
Tests that need tesseract, 7z or an image library are skipped locally and fail when CI is set.
"""

from __future__ import annotations

import hashlib
import importlib.util
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "leak-scan.py"
IN_CI = bool(os.environ.get("CI") or os.environ.get("GITHUB_ACTIONS"))

WORD = "zorb" + "widget"  # the private word list entry
FAKES = {
    "secret": "key = " + "AKIA" + "QWERTYUIOP" + "ASDFGH",
    "private-key": "-----BEGIN " + "RSA PRIVATE" + " KEY-----",
    "email": "mail " + "joe.smith" + "@" + "acme-corp" + ".io",
    "home-linux": "dir " + "/ho" + "me/" + "zed42" + "/notes",
    "home-windows": "dir " + "C:" + "\\Us" + "ers\\" + "zed42" + "\\notes",
    "tailnet-host": "host " + "box7" + ".tailz9" + ".ts" + ".net",
    "private-address": "addr " + "192." + "168." + "77.12",
}
GUID = "3f2b8c1e-9d4a-" + "4e7b-a1c5-6b8d2f0e7a94"
TOKEN = "Kq7" + "Zp2Xm9" + "Rt4Vw8Lb3Nc6"  # a made-up 21-character secret value


def load_scanner():
    spec = importlib.util.spec_from_file_location("leak_scan_under_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


RUNNER = "dir " + "C:" + "\\Us" + "ers\\" + "runner" + "admin" + "\\work"


def clean_env(**extra: str) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k not in ("CI", "LEAK_SCAN_PRIVATE_OWNERS")}
    env = {k: v for k, v in env.items() if not k.startswith("GITHUB_")}
    env.update(extra)
    return env


def need(case: unittest.TestCase, ok: bool, what: str) -> None:
    """Skip locally when a tool is missing; fail in CI, where it is installed."""
    if not ok:
        if IN_CI:
            case.fail(f"{what} is required in CI and was not found")
        case.skipTest(f"{what} not installed")


def chunk(kind: bytes, body: bytes) -> bytes:
    return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))


def png(text_chunk: bytes | None = None) -> bytes:
    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    idat = zlib.compress(b"\x00\xff\xff\xff")
    out = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
    if text_chunk is not None:
        out += chunk(b"tEXt", text_chunk)
    return out + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def jpeg(with_exif: bool) -> bytes:
    out = b"\xff\xd8"
    if with_exif:
        body = b"Exif\x00\x00" + b"MM\x00\x2a\x00\x00\x00\x08\x00\x00"
        out += b"\xff\xe1" + struct.pack(">H", len(body) + 2) + body
    return out + b"\xff\xd9"


# Installed in CI by the fonts-dejavu-core package; named explicitly so no default font is needed.
FONT_FILE = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def text_image(path: Path, text: str, blank: bool = False) -> bool:
    """A picture of *text*, black on white. False when no drawing tool is installed."""
    try:
        from PIL import Image, ImageDraw, ImageFont

        img = Image.new("RGB", (900, 160), "white")
        if not blank:
            try:
                font = ImageFont.truetype(FONT_FILE, 72)
            except OSError:
                try:
                    font = ImageFont.load_default(size=72)
                except TypeError:
                    font = ImageFont.load_default()
            ImageDraw.Draw(img).text((20, 30), text, fill="black", font=font)
        img.save(path)
        return True
    except ImportError:
        pass
    tool = shutil.which("magick") or shutil.which("convert")
    if not tool:
        return False
    cmd = [tool, "-size", "900x160", "xc:white"]
    if not blank:
        if Path(FONT_FILE).exists():
            cmd += ["-font", FONT_FILE]
        cmd += ["-pointsize", "72", "-fill", "black", "-annotate", "+20+100", text]
    if subprocess.run([*cmd, str(path)], capture_output=True, check=False).returncode != 0:
        return False
    # ImageMagick writes date and software text chunks into every PNG, which the scanner
    # rightly reports as metadata; drop them so the picture tests judge the pixels only.
    strip_png_text(path)
    return True


def strip_png_text(path: Path) -> None:
    """Rewrite a PNG with only its image chunks (no tEXt, iTXt, zTXt, tIME or eXIf)."""
    data = path.read_bytes()
    keep = {b"IHDR", b"PLTE", b"tRNS", b"IDAT", b"IEND"}
    out, i = [data[:8]], 8
    while i + 8 <= len(data):
        length = int.from_bytes(data[i : i + 4], "big")
        end = i + 12 + length
        if data[i + 4 : i + 8] in keep:
            out.append(data[i:end])
        i = end
    path.write_bytes(b"".join(out))


class Base(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="leakscan-"))
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)
        self.allow = self.tmp / "allow.txt"
        self.allow.write_text("")
        self.words = self.tmp / "words.txt"
        self.words.write_text(f"# test list\n{WORD}\n")

    def scan(self, *args: str, env: dict[str, str] | None = None, cwd: Path | None = None):
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), "--allowlist", str(self.allow), *args],
            capture_output=True,
            text=True,
            env=env or clean_env(),
            cwd=cwd,
            check=False,
        )
        return proc, proc.stdout + proc.stderr

    def repo(self, files: dict[str, str | bytes], message: str = "add files") -> Path:
        repo = self.tmp / "repo"
        repo.mkdir(exist_ok=True)
        env = clean_env(GIT_AUTHOR_NAME="t", GIT_COMMITTER_NAME="t")
        env.update(GIT_AUTHOR_EMAIL="t@users.noreply.github.com")
        env.update(GIT_COMMITTER_EMAIL="t@users.noreply.github.com")
        self.git_env = env

        def git(*a: str) -> str:
            return subprocess.run(
                ["git", *a], cwd=repo, env=env, capture_output=True, text=True, check=True
            ).stdout.strip()

        if not (repo / ".git").exists():
            git("init", "-q")
        for name, content in files.items():
            target = repo / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if isinstance(content, bytes):
                target.write_bytes(content)
            else:
                target.write_text(content)
        git("add", "-A")
        git("commit", "-q", "-m", message)
        return repo

    def tree(self, files: dict[str, str | bytes], *extra: str):
        repo = self.repo(files)
        return self.scan(*extra, "tree", "--ref", "HEAD", cwd=repo)


class GeneratedClasses(Base):
    def test_clean_sample_passes(self) -> None:
        proc, out = self.tree({"a.txt": "nothing to see here\n"})
        self.assertEqual(proc.returncode, 0, out)

    def test_each_class_blocks_without_printing_the_value(self) -> None:
        for name, line in FAKES.items():
            with self.subTest(name):
                shutil.rmtree(self.tmp / "repo", ignore_errors=True)
                proc, out = self.tree({"notes.txt": line + "\n"})
                self.assertEqual(proc.returncode, 1, out)
                value = line.split(" ", 1)[-1].split("= ")[-1]
                self.assertNotIn(value, out)

    def test_diff_scans_commit_message_and_pr_text(self) -> None:
        repo = self.repo({"a.txt": "one\n"})
        base = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=repo, capture_output=True, text=True
        ).stdout.strip()
        self.repo({"b.txt": "two\n"}, message="note " + FAKES["email"])
        head = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=repo, capture_output=True, text=True
        ).stdout.strip()
        proc, out = self.scan("diff", "--base", base, "--head", head, cwd=repo)
        self.assertEqual(proc.returncode, 1, out)
        self.assertNotIn("acme-corp", out)
        env = clean_env(PR_TITLE="fine", PR_BODY=FAKES["tailnet-host"])
        self.repo({"c.txt": "three\n"})
        proc, out = self.scan(
            "diff", "--base", head, "--head", "HEAD", "--title-env", "PR_TITLE",
            "--body-env", "PR_BODY", env=env, cwd=repo,
        )  # fmt: skip
        self.assertEqual(proc.returncode, 1, out)
        self.assertNotIn("tailz9", out)


class Assignments(Base):
    def hits(self, line: str) -> int:
        proc, out = self.tree({"n.txt": line + "\n"})
        self.assertNotIn(TOKEN, out)
        shutil.rmtree(self.tmp / "repo", ignore_errors=True)
        return proc.returncode

    def test_secret_before_an_ampersand_is_found(self) -> None:
        self.assertEqual(self.hits(f"client_secret={TOKEN}&grant_type=x"), 1)
        self.assertEqual(self.hits(f"refresh_token={TOKEN}&client_id=x"), 1)

    def test_quoted_value_with_ampersand_and_equals_is_found(self) -> None:
        self.assertEqual(self.hits(f'password="{TOKEN}&x=1"'), 1)

    def test_short_first_part_of_a_query_string_passes(self) -> None:
        self.assertEqual(self.hits("desktoken=set&x=1"), 0)

    def test_secret_in_a_later_part_is_found(self) -> None:
        self.assertEqual(self.hits(f"?access_token=short1&client_secret={TOKEN}"), 1)
        self.assertEqual(self.hits(f"password=Ab1&{TOKEN}"), 1)


class WordList(Base):
    def test_hit_gives_a_count_only(self) -> None:
        name = "folder-" + WORD
        proc, out = self.tree(
            {"deep/dir/file.txt": "first\nsecond " + WORD + "\n"},
            "--denylist-bundle", str(self.words),
        )  # fmt: skip
        self.assertEqual(proc.returncode, 1, out)
        for secret in (WORD, "file.txt", "deep", "second", name):
            self.assertNotIn(secret, out)
        self.assertNotRegex(out, r":2:")
        self.assertIn("withheld", out)

    def test_word_in_a_path_is_never_printed_in_any_line(self) -> None:
        proc, out = self.tree(
            {"deep/" + WORD + "/file.txt": "first\nline " + FAKES["tailnet-host"] + "\n"},
            "--denylist-bundle", str(self.words),
        )  # fmt: skip
        self.assertEqual(proc.returncode, 1, out)
        for secret in (WORD, "deep", "file.txt", ":2:"):
            self.assertNotIn(secret, out)
        self.assertIn("<path withheld>", out)

    def test_word_found_by_ocr_is_private(self) -> None:
        mod = load_scanner()
        scanner = mod.Scanner(mod.Config(deny=[mod.DenyEntry(1, WORD, "")]))
        hits = scanner.scan_text("pic.png", "x\n" + WORD, is_patch=False, ocr=True)
        self.assertEqual([h.cls for h in hits], ["media-text"])
        self.assertTrue(mod.is_private_hit(hits[0]))

    def test_locations_only_locally(self) -> None:
        repo = self.repo({"file.txt": "first\nsecond " + WORD + "\n"})
        args = ("--denylist-bundle", str(self.words), "--show-denylist-locations")
        proc, out = self.scan(*args, "tree", "--ref", "HEAD", cwd=repo)
        self.assertEqual(proc.returncode, 1, out)
        self.assertIn("file.txt:2", out)
        self.assertNotIn(WORD, out)
        proc, out = self.scan(*args, "tree", "--ref", "HEAD", env=clean_env(CI="true"), cwd=repo)
        self.assertEqual(proc.returncode, 2, out)
        self.assertNotIn("file.txt", out)

    def test_missing_list_with_require_exits_2(self) -> None:
        proc, out = self.tree({"a.txt": "ok\n"}, "--require")
        self.assertEqual(proc.returncode, 2, out)
        proc, out = self.tree({"b.txt": "ok\n"})
        self.assertEqual(proc.returncode, 0, out)

    def test_bad_hash_exits_2(self) -> None:
        proc, out = self.tree(
            {"a.txt": "ok\n"}, "--denylist-bundle", str(self.words), "--denylist-sha256", "0" * 64
        )
        self.assertEqual(proc.returncode, 2, out)
        good = hashlib.sha256(self.words.read_bytes()).hexdigest()
        proc, out = self.tree(
            {"b.txt": "ok\n"}, "--denylist-bundle", str(self.words), "--denylist-sha256", good
        )
        self.assertEqual(proc.returncode, 0, out)

    def test_secret_without_hash_exits_2(self) -> None:
        import base64

        env = clean_env(WORDS_B64=base64.b64encode(self.words.read_bytes()).decode())
        repo = self.repo({"a.txt": "ok\n"})
        proc, out = self.scan("--denylist-b64-env", "WORDS_B64", "tree", "--ref", "HEAD", env=env, cwd=repo)
        self.assertEqual(proc.returncode, 2, out)


class Media(Base):
    def run_media(self, name: str, data: bytes, *extra: str):
        path = self.tmp / name
        path.write_bytes(data)
        return self.scan("media", "--ocr", "off", *extra, str(path))

    def test_png_with_metadata_blocks_and_clean_png_passes(self) -> None:
        proc, out = self.run_media("a.png", png(b"Comment\x00" + b"hello"))
        self.assertEqual(proc.returncode, 1, out)
        proc, out = self.run_media("b.png", png())
        self.assertEqual(proc.returncode, 0, out)

    def test_jpeg_with_exif_blocks_and_clean_jpeg_passes(self) -> None:
        proc, out = self.run_media("a.jpg", jpeg(True))
        self.assertEqual(proc.returncode, 1, out)
        proc, out = self.run_media("b.jpg", jpeg(False))
        self.assertEqual(proc.returncode, 0, out)

    def test_text_in_a_picture(self) -> None:
        need(self, shutil.which("tesseract") is not None, "tesseract")
        pic = self.tmp / "text.png"
        need(self, text_image(pic, WORD.upper()), "Pillow or ImageMagick")
        proc, out = self.scan("--denylist-bundle", str(self.words), "media", "--ocr", "require", str(pic))
        self.assertEqual(proc.returncode, 1, out)
        self.assertIn("withheld", out)  # blocked by the word OCR read, not by metadata
        self.assertNotIn("media-metadata", out)
        self.assertNotIn(WORD, out.lower())
        blank = self.tmp / "blank.png"
        text_image(blank, "", blank=True)
        proc, out = self.scan("--denylist-bundle", str(self.words), "media", "--ocr", "require", str(blank))
        self.assertEqual(proc.returncode, 0, out)

    def test_text_in_the_second_frame_of_an_animated_webp(self) -> None:
        need(self, shutil.which("tesseract") is not None, "tesseract")
        need(self, shutil.which("img2webp") is not None and shutil.which("anim_dump") is not None, "webp tools")
        first, second = self.tmp / "f1.png", self.tmp / "f2.png"
        need(self, text_image(first, "", blank=True) and text_image(second, WORD.upper()), "Pillow or ImageMagick")
        clip = self.tmp / "clip.webp"
        done = subprocess.run(
            ["img2webp", "-lossless", "-d", "200", str(first), "-d", "200", str(second), "-o", str(clip)],
            capture_output=True, check=False,
        )  # fmt: skip
        self.assertEqual(done.returncode, 0, done.stderr)
        proc, out = self.scan("--denylist-bundle", str(self.words), "media", "--ocr", "require", str(clip))
        self.assertEqual(proc.returncode, 1, out)


class Bundle(Base):
    def dist(self, files: dict[str, bytes]) -> Path:
        root = self.tmp / "dist"
        for name, data in files.items():
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_bytes(data)
        return root

    def test_clean_dist_passes(self) -> None:
        root = self.dist({"index.html": b"<p>hello</p>", "a.js": b"var a=1;"})
        proc, out = self.scan("bundle", "--dist", str(root), "--ocr", "off")
        self.assertEqual(proc.returncode, 0, out)

    def test_planted_marker_in_dist_blocks(self) -> None:
        root = self.dist({"index.html": b"<p>ok</p>", "app/a.js": FAKES["private-address"].encode()})
        proc, out = self.scan("bundle", "--dist", str(root), "--ocr", "off")
        self.assertEqual(proc.returncode, 1, out)
        self.assertNotIn("77.12", out)

    def test_word_list_hit_in_dist_gives_a_count_only(self) -> None:
        root = self.dist({"app/a.js": ("var x='" + WORD + "';").encode()})
        proc, out = self.scan("--denylist-bundle", str(self.words), "bundle", "--dist", str(root), "--ocr", "off")
        self.assertEqual(proc.returncode, 1, out)
        self.assertNotIn("a.js", out)
        self.assertNotIn(WORD, out)

    def test_guid_in_a_dist_file_blocks(self) -> None:
        root = self.dist({"app/a.js": ("var id='" + GUID + "';").encode()})
        proc, out = self.scan("bundle", "--dist", str(root), "--ocr", "off")
        self.assertEqual(proc.returncode, 1, out)
        self.assertIn("cloud-id", out)
        self.assertNotIn(GUID, out)

    def stub_7z(self, body: str) -> dict[str, str]:
        """A fake 7z on PATH. $OUT is the folder given by -o."""
        bin_dir = self.tmp / "stubbin"
        bin_dir.mkdir(exist_ok=True)
        stub = bin_dir / "7z"
        stub.write_text('#!/bin/sh\nfor a in "$@"; do case "$a" in -o*) OUT="${a#-o}";; esac; done\n' + body + "\n")
        stub.chmod(0o755)
        return clean_env(PATH=str(bin_dir))

    def test_failed_or_empty_unpack_exits_2_only_when_required(self) -> None:
        root = self.dist({"index.html": b"<p>ok</p>"})
        exe = self.tmp / "setup.exe"
        exe.write_bytes(b"MZ\0\0")
        for name, body in (("nonzero", "exit 2"), ("no files", "exit 0")):
            env = self.stub_7z(body)
            with self.subTest(name):
                args = ("bundle", "--dist", str(root), "--exe", str(exe), "--ocr", "off")
                proc, out = self.scan(*args, "--require-7z", env=env)
                self.assertEqual(proc.returncode, 2, out)
                proc, out = self.scan(*args, env=env)
                self.assertEqual(proc.returncode, 0, out)
                self.assertIn("notice:", out)

    def test_unpack_notice_does_not_print_a_word_list_name(self) -> None:
        root = self.dist({"index.html": b"<p>ok</p>"})
        exe = self.tmp / (WORD + ".exe")
        exe.write_bytes(b"MZ\0\0")
        proc, out = self.scan(
            "--denylist-bundle", str(self.words), "bundle", "--dist", str(root), "--exe", str(exe),
            "--ocr", "off", env=self.stub_7z("exit 2"),
        )  # fmt: skip
        self.assertEqual(proc.returncode, 0, out)
        self.assertNotIn(WORD, out)

    def test_working_unpack_is_scanned(self) -> None:
        root = self.dist({"index.html": b"<p>ok</p>"})
        exe = self.tmp / "setup.exe"
        exe.write_bytes(b"MZ\0\0")
        env = self.stub_7z('echo "' + FAKES["private-address"] + '" > "$OUT/inner.txt"')
        proc, out = self.scan("bundle", "--dist", str(root), "--exe", str(exe), "--require-7z", "--ocr", "off", env=env)
        self.assertEqual(proc.returncode, 1, out)

    def test_missing_or_empty_dist_exits_2(self) -> None:
        exe = self.tmp / "setup.exe"
        exe.write_bytes(b"MZ" + b"\0" * 40)
        proc, out = self.scan("bundle", "--dist", str(self.tmp / "nope"), "--exe", str(exe))
        self.assertEqual(proc.returncode, 2, out)
        (self.tmp / "empty").mkdir()
        proc, out = self.scan("bundle", "--dist", str(self.tmp / "empty"), "--exe", str(exe))
        self.assertEqual(proc.returncode, 2, out)
        proc, out = self.scan("bundle", "--exe", str(exe))  # no --dist at all
        self.assertEqual(proc.returncode, 2, out)

    def test_exe_strings_ascii_and_utf16(self) -> None:
        root = self.dist({"index.html": b"<p>ok</p>"})
        value = FAKES["email"].split(" ", 1)[1]
        for name, blob in (("ascii.exe", value.encode()), ("wide.exe", value.encode("utf-16-le"))):
            with self.subTest(name):
                exe = self.tmp / name
                exe.write_bytes(b"MZ\0\0" + b"\x01" * 20 + blob + b"\0\0\x01\x01")
                proc, out = self.scan("bundle", "--dist", str(root), "--exe", str(exe), "--ocr", "off")
                self.assertEqual(proc.returncode, 1, out)
                self.assertNotIn("acme-corp", out)

    def test_runner_build_path_ok_in_exe_only(self) -> None:
        root = self.dist({"index.html": b"<p>ok</p>"})
        exe = self.tmp / "setup.exe"
        exe.write_bytes(b"MZ\0\0" + RUNNER.encode() + b"\0")
        proc, out = self.scan("bundle", "--dist", str(root), "--exe", str(exe), "--ocr", "off")
        self.assertEqual(proc.returncode, 0, out)
        bad = self.dist({"a.js": RUNNER.encode()})
        proc, out = self.scan("bundle", "--dist", str(bad), "--ocr", "off")
        self.assertEqual(proc.returncode, 1, out)

    def test_unpacked_installer_contents(self) -> None:
        need(self, any(shutil.which(x) for x in ("7z", "7zz", "7za")), "7z")
        root = self.dist({"index.html": b"<p>ok</p>"})
        exe = self.tmp / "setup.exe"  # 7z opens an archive whatever its suffix
        with zipfile.ZipFile(exe, "w") as z:
            z.writestr("inner/app.js", FAKES["private-address"])
        proc, out = self.scan("bundle", "--dist", str(root), "--exe", str(exe), "--ocr", "off")
        self.assertEqual(proc.returncode, 1, out)
        self.assertNotIn("77.12", out)

    def test_require_7z_exits_2_when_missing(self) -> None:
        root = self.dist({"index.html": b"<p>ok</p>"})
        exe = self.tmp / "setup.exe"
        exe.write_bytes(b"MZ\0\0")
        env = clean_env(PATH=str(self.tmp / "emptybin"))
        proc, out = self.scan("bundle", "--dist", str(root), "--exe", str(exe), "--require-7z", "--ocr", "off", env=env)
        self.assertEqual(proc.returncode, 2, out)


if __name__ == "__main__":
    unittest.main()
