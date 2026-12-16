"""Record where each downloaded file came from, inside the file itself.

gallery-dl's built-in Python postprocessor calls ``tag`` after every finished
download. The page URL goes into XMP ``dc:source`` (plus EXIF ``UserComment``
for images and the QuickTime comment for MP4/MOV). The Parties sources use
stable pages only. Other extractors can include a public direct media URL in
XMP relation. The same addresses are written to the freedesktop
``user.xdg.origin.url`` / ``user.xdg.referrer.url`` extended attributes that
browsers set and file managers such as Dolphin show as "Downloaded From".

Tagging is best effort: a missing exiftool or an unsupported format never
fails a download. The module defines no extractor classes, so gallery-dl's
``module-sources`` scan ignores it.
"""
import atexit
import importlib.util
import json
import os
import select
import shutil
import stat
import subprocess
import tempfile
import time
from urllib.parse import urlsplit

EXIF_EXTENSIONS = {"jpg", "jpeg", "png", "webp", "tif", "tiff", "heic", "heif", "avif"}
QUICKTIME_EXTENSIONS = {"mp4", "m4v", "mov", "m4a"}
WRITABLE_EXTENSIONS = EXIF_EXTENSIONS | QUICKTIME_EXTENSIONS | {"gif"}
EXIFTOOL_FALLBACKS = ("/usr/bin/vendor_perl/exiftool",)
# Rewriting a large MP4 copies the whole file; never let a stuck tool stall a run.
COMMAND_TIMEOUT_SECONDS = 600

_exiftool = None
_exiftool_missing = False


def _party_metadata():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "party_metadata.py")
    spec = importlib.util.spec_from_file_location("vidbee_party_metadata", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


party = _party_metadata()


def _http_url(value):
    if not isinstance(value, str):
        return None
    value = value.strip()
    if value.startswith(("https://", "http://")) and "\n" not in value and "\r" not in value:
        return value
    return None


def page_url(kwdict):
    """Prefer a per-post URL; fall back to the URL the extractor was given."""
    for key in ("vb_page_url", "post_url"):
        url = _http_url(kwdict.get(key))
        if url:
            return url
    return _http_url(getattr(kwdict.get("_extr"), "url", None))


def media_url(kwdict):
    return _http_url(kwdict.get("_url"))


def _resolve_exiftool():
    override = os.environ.get("VIDBEE_EXIFTOOL", "").strip()
    if override:
        return override if os.access(override, os.X_OK) else None
    found = shutil.which("exiftool")
    if found:
        return found
    for candidate in EXIFTOOL_FALLBACKS:
        if os.access(candidate, os.X_OK):
            return candidate
    return None


class _ExifTool:
    """One long-lived exiftool process instead of a Perl start per file."""

    def __init__(self, executable):
        self.sequence = 0
        self.process = subprocess.Popen(
            [executable, "-stay_open", "True", "-@", "-"], bufsize=0,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)

    def run(self, args):
        """Run one command; ``-q`` hides a bare {ready}, so commands are numbered."""
        if self.process.poll() is not None:
            return False
        self.sequence += 1
        marker = b"{ready%d}" % self.sequence
        output = b""
        deadline = time.monotonic() + COMMAND_TIMEOUT_SECONDS
        descriptor = self.process.stdout.fileno()
        try:
            self.process.stdin.write(("\n".join(args) + f"\n-execute{self.sequence}\n").encode("utf-8"))
            while marker not in output:
                remaining = deadline - time.monotonic()
                if remaining <= 0 or not select.select([descriptor], [], [], remaining)[0]:
                    self.process.kill()
                    return False
                chunk = os.read(descriptor, 4096)
                if not chunk:
                    return False
                output = output[-64:] + chunk
            return True
        except OSError:
            return False

    def close(self):
        if self.process.poll() is not None:
            return
        try:
            self.process.stdin.write(b"-stay_open\nFalse\n")
            self.process.stdin.close()
            self.process.wait(timeout=10)
        except (OSError, subprocess.TimeoutExpired):
            self.process.kill()


def _tool():
    global _exiftool, _exiftool_missing
    if _exiftool is None and not _exiftool_missing:
        executable = _resolve_exiftool()
        if executable is None:
            _exiftool_missing = True
        else:
            try:
                _exiftool = _ExifTool(executable)
                atexit.register(_exiftool.close)
            except OSError:
                _exiftool_missing = True
    return _exiftool


def exiftool_args(path, page, media):
    """Build one exiftool command that embeds the source URLs into ``path``."""
    extension = os.path.splitext(path)[1][1:].lower()
    if extension not in WRITABLE_EXTENSIONS or "\n" in path or "\r" in path:
        return None
    source = page or media
    args = ["-q", "-q", "-m", "-P", "-overwrite_original", "-api", "LargeFileSupport=1",
            f"-XMP-dc:Source={source}"]
    if media and media != source:
        args.append(f"-XMP-dc:Relation={media}")
    if extension in EXIF_EXTENSIONS:
        args.append(f"-EXIF:UserComment={source}")
    if extension in QUICKTIME_EXTENSIONS:
        args.append(f"-ItemList:Comment={source}")
    args.append(path)
    return args


def write_xattrs(path, page, media):
    if not hasattr(os, "setxattr"):
        return
    referrer = page if page and page != media else None
    for name, value in (("user.xdg.origin.url", media or page), ("user.xdg.referrer.url", referrer)):
        if value:
            try:
                os.setxattr(path, name, value.encode("utf-8"))
            except OSError:
                return


def tag_file(path, page, media=None):
    """Embed ``page``/``media`` in the file at ``path``; never raises."""
    page, media = _http_url(page), _http_url(media)
    if media and (urlsplit(media).query or urlsplit(media).username):
        media = None
    if not (page or media) or not os.path.isfile(path):
        return
    args = exiftool_args(path, page, media)
    tool = _tool() if args else None
    if tool is not None:
        tool.run(args)
    write_xattrs(path, page, media)


def verify_source(path, page, *, create_sidecar=True):
    """Read back embedded fields or use a non-destructive source sidecar."""
    extension = os.path.splitext(path)[1][1:].lower()
    if extension not in WRITABLE_EXTENSIONS:
        target = path + ".source.json"
        source = {"source": page}
        try:
            if create_sidecar:
                try:
                    with open(target, "x", encoding="utf-8") as output:
                        json.dump(source, output, ensure_ascii=False)
                        output.write("\n")
                except FileExistsError:
                    pass
            before = os.lstat(target)
            if not stat.S_ISREG(before.st_mode) or before.st_size > 4096:
                return "failed"
            flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
            descriptor = os.open(target, flags)
            try:
                current = os.fstat(descriptor)
                if not stat.S_ISREG(current.st_mode) or not os.path.samestat(before, current):
                    return "failed"
                raw = os.read(descriptor, 4097)
                return "sidecar" if len(raw) <= 4096 and json.loads(raw) == source else "failed"
            finally:
                os.close(descriptor)
        except (ValueError, OSError, RecursionError):
            return "failed"
    tool = _resolve_exiftool()
    if not tool:
        return "failed"
    result = subprocess.run([tool, "-j", "-G1", "-XMP-dc:Source", "-EXIF:UserComment", "-ItemList:Comment",
                             os.path.abspath(path)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, timeout=COMMAND_TIMEOUT_SECONDS)
    if result.returncode:
        return "failed"
    fields = json.loads(result.stdout)[0]
    if extension in EXIF_EXTENSIONS:
        return "exif" if fields.get("ExifIFD:UserComment") == page else "failed"
    if extension in QUICKTIME_EXTENSIONS and fields.get("ItemList:Comment") == page:
        return "quicktime"
    return "xmp" if fields.get("XMP-dc:Source") == page else "failed"


def remux_source(path, page):
    """Handle fragmented MP4s which ExifTool cannot safely rewrite in place.

    Remux a private sibling, then check the media packets of every stream.
    Leave the original untouched on an unsupported track, drift or failure.
    """
    executable = shutil.which("ffmpeg")
    if not executable or not _resolve_exiftool() or not path.lower().endswith(".mp4"):
        return "failed"
    initial = os.stat(path, follow_symlinks=False)
    if os.path.islink(path) or not os.path.isfile(path) or initial.st_nlink != 1:
        return "failed"

    def run(source, *options):
        return subprocess.run([executable, "-nostdin", "-loglevel", "error", "-i", source,
                               "-map", "0", "-c", "copy", *options], check=True,
                              stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              timeout=COMMAND_TIMEOUT_SECONDS).stdout

    def packets(source):
        return run(source, "-f", "streamhash", "-hash", "sha256", "-")

    with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.abspath(path))) as directory:
        output = os.path.join(directory, "tagged.mp4")
        run(path, "-map_metadata", "0", "-movflags", "+faststart", output)
        tag_file(output, page)
        if verify_source(output, page) != "quicktime":
            return "failed"
        original = packets(path)
        if not original or original != packets(output):
            return "failed"
        current = os.stat(path, follow_symlinks=False)
        if (not os.path.samestat(initial, current) or current.st_size != initial.st_size or
                current.st_ctime_ns != initial.st_ctime_ns or current.st_mtime_ns != initial.st_mtime_ns):
            return "failed"
        os.chmod(output, initial.st_mode & 0o777)
        os.utime(output, ns=(initial.st_atime_ns, initial.st_mtime_ns))
        os.replace(output, path)
        return "quicktime"


def tag_asset(data, path, *, existing=False):
    """Keep optional evidence independent of download success."""
    try:
        metadata = party.collect(data)
        if metadata is None:
            if party.site_of(data) in ("instagram", "facebook", "vsco", "tiktok"):
                party.report(data, path, {"embedding": "failed", "reason": "unresolved"})
            elif not existing:
                tag_file(path, page_url(data), media_url(data))
            return
        if not party.stable_page(metadata):
            party.report(data, path, {"embedding": "failed", "reason": "unresolved"})
            return
        page = metadata["page"]
        try:
            if not existing:
                tag_file(path, page)
            metadata["embedding"] = verify_source(path, page, create_sidecar=not existing)
            if not existing and metadata["embedding"] == "failed":
                metadata["embedding"] = remux_source(path, page)
        except (OSError, subprocess.SubprocessError, ValueError, IndexError, KeyError, TypeError):
            metadata["embedding"] = "failed"
        party.report(data, path, metadata)
    except (KeyError, OSError, ValueError, TypeError, AttributeError):
        # A newer or incomplete extractor record must not abort the executor.
        return


def tag(kwdict):
    """gallery-dl ``python`` postprocessor entry point for the ``after`` event."""
    path = kwdict.get("_path")  # a PathfmtProxy; str() gives the final path
    if path is not None:
        tag_asset(kwdict, str(path))


def inspect_saved(kwdict):
    """Read a reused member's source without changing the existing file."""
    path = kwdict.get("_path")
    if path is not None and party.site_of(kwdict) in ("instagram", "facebook", "vsco", "tiktok"):
        tag_asset(kwdict, str(path), existing=True)
