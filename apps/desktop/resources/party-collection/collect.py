"""One opt-in Parties collection. Read a trusted job on stdin and emit JSON lines.

The parent selects the linked account, output root and local downloader binaries.
No profile discovery, login prompts, config inheritance or recursive follow jobs.
The caller owns retention. Raw downloader output never goes to an application log.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time

HERE = Path(__file__).resolve().parent
MODULES = HERE.parent / "gallery-dl-extractors"


def module(name, source):
    spec = importlib.util.spec_from_file_location(name, source)
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


writer = module("source_metadata", MODULES / "source_metadata.py")
metadata = writer.party
ROUTES = {
    "instagram": ("posts", "highlights", "tagged", "followers", "following", "comments"),
    "facebook": ("photos", "albums", "reels"),
    "vsco": ("gallery",),
    "tiktok": ("posts",),
}
RESTRICTIONS = {
    "challenge": r"captcha|challenge_required|checkpoint|confirm your identity",
    "rate": r"too many requests|\b429\b|rate.?limit|please wait|slow down|feedback_required",
    "forbidden": r"\b403\b|access denied|forbidden",
    "private": r"private (?:profile|account)|profile is private",
    "session": r"authentication|login required|log.?in to|sign.?in|login_required|failed to .*cookies",
    "missing": r"not found|\b404\b|does not exist|unavailable|no .* found",
    "connection": r"network is unreachable|timed out|connection error|failed to resolve",
    "incomplete": r"missing media|incomplete|unable to|failed to|could not|skipping item|\[error\]|error:",
}
STOP_REASONS = {"challenge", "rate", "forbidden", "private", "session"}


def emit(event):
    print(json.dumps(event, ensure_ascii=True, separators=(",", ":")), flush=True)


def reason(text):
    return next((name for name, pattern in RESTRICTIONS.items() if re.search(pattern, text, re.I)), None)


def route(site, handle, listing):
    if (listing not in ROUTES.get(site, ()) or not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,159}", handle)
            or handle in (".", "..")):
        raise ValueError("invalid selection")
    if site == "instagram":
        return f"https://www.instagram.com/{handle}/{listing}/"
    if site == "facebook":
        suffix = "photos_albums" if listing == "albums" else listing
        return f"https://www.facebook.com/{handle}/{suffix}"
    if site == "vsco":
        return f"https://vsco.co/{handle}/gallery"
    return f"https://www.tiktok.com/@{handle}"


def stamp(info):
    return f"1:{info.st_dev}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}:{info.st_ctime_ns}"


def verify(path, directory, post):
    """Never rewrite a skipped download unless it belongs to this isolated job."""
    if not metadata.stable_page(post):
        raise ValueError("invalid source")
    if (not path.is_absolute() or path.parent != directory or path.resolve() != path
            or not re.fullmatch(r"[a-zA-Z0-9_-]{1,256}\.[a-zA-Z0-9]{1,10}", path.name)):
        raise ValueError("unexpected path")
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or before.st_size < 1 or before.st_nlink != 1:
        raise ValueError("not a private file")
    page = post["page"]
    file = str(path)
    embedded = writer.verify_source(file, page)
    if embedded == "failed":
        writer.tag_file(file, page)
        embedded = writer.verify_source(file, page)
    if embedded == "failed":
        embedded = writer.remux_source(file, page)
    if embedded == "failed":
        raise ValueError("unverified source")
    post["embedding"] = embedded
    with path.open("rb") as stream:
        first = stamp(os.fstat(stream.fileno()))
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if stamp(path.lstat()) != first:
        raise ValueError("changed file")
    return {"type": "member", "metadata": post, "path": file, "stamp": first,
            "sha256": digest, "bytes": path.stat().st_size, "savedAt": int(time.time() * 1000)}


def prepare_video(job):
    """Finish a single ordinary video locally. Its library hash is deferred."""
    post = job["post"]
    if not metadata.stable_page(post) or post["site"] not in ("facebook", "tiktok"):
        return "failed"
    path = Path(job["path"])
    if not path.is_absolute() or path.resolve() != path or not path.suffix:
        return "failed"
    original = path.lstat()
    if (not stat.S_ISREG(original.st_mode) or original.st_nlink != 1 or original.st_size < 1
            or stamp(original) != job["stamp"]):
        return "failed"
    page = post["page"]
    current = writer.verify_source(str(path), page, create_sidecar=False)
    if current != "failed" or not job["fresh"]:
        return current
    if path.suffix[1:].lower() not in writer.WRITABLE_EXTENSIONS:
        return writer.verify_source(str(path), page)
    # Only publish a verified copy. A failed writer or changed path must
    # leave the downloader's successful result intact.
    with tempfile.TemporaryDirectory(dir=path.parent) as directory:
        temporary = Path(directory) / ("video" + path.suffix)
        shutil.copy2(path, temporary, follow_symlinks=False)
        if temporary.is_symlink() or stamp(path.lstat()) != job["stamp"]:
            return "failed"
        writer.tag_file(str(temporary), page)
        method = writer.verify_source(str(temporary), page)
        if method == "failed":
            method = writer.remux_source(str(temporary), page)
        if method in ("quicktime", "xmp") and stamp(path.lstat()) == job["stamp"]:
            os.replace(temporary, path)
            return method
    return "failed"


def auth(job):
    # Only the desktop/CLI owner can supply this configuration.
    if job.get("browser"):
        return ["--cookies-from-browser", job["browser"]]
    if job.get("cookies"):
        return ["--cookies", job["cookies"]]
    return []


def gallery_args(job, folder, url, is_list):
    site = job["site"]
    options = [job["gallery"], "--config-ignore", "--no-input", "--cache-file", ":memory:",
               "-R", "0", "--http-timeout", "40",
               "-o", "extractor.module-sources=" + json.dumps([str(MODULES), None]),
               "-o", "extractor.instagram.audio=false", "-o", "extractor.instagram.previews=false",
               "-o", "extractor.facebook.author-followups=false", "-o", "extractor.facebook.loop=false",
               "-o", "extractor.facebook.fallback-retries=0", *auth(job)]
    if site == "facebook":
        options += ["--sleep-request", "1"]
    if is_list:
        # DataJob without --resolve-json outputs queued users, never opens them.
        options += ["--dump-json"]
    else:
        hook = {"event": "after,skip", "name": "python", "function": str(MODULES / "party_metadata.py") + ":capture"}
        pattern = {"instagram": "{post_id}_{media_id}", "tiktok": "{id}_{num}"}.get(site, "{id}")
        options += ["-D", str(folder), "-f", pattern + ".{extension}", "-o",
                    "extractor.postprocessors=" + json.dumps([hook])]
        if job.get("sample"):
            options += ["--range", "1"]
    return [*options, url]


def reels_args(job, folder, url):
    return [job["video"], "--ignore-config", "--no-cache-dir", "--no-warnings", "--no-progress",
            "--no-simulate", "--no-overwrites", "--no-write-info-json", "--no-write-thumbnail",
            "--retries", "0", "--extractor-retries", "0", "--fragment-retries", "0", "--socket-timeout", "40",
            "--sleep-requests", "1", *auth(job), "-P", str(folder), "-o", "%(id)s.%(ext)s",
            "--print", "after_move:%(.{id,filepath,description,timestamp,comment_count,uploader_id,tags})j",
            *(["--playlist-items", "1"] if job.get("sample") else []), url]


def run(job, send=emit):
    site, listing, handle = job["site"], job["listing"], job["handle"]
    url = route(site, handle, listing)
    parent = Path(job["destination"])
    if not parent.is_absolute() or parent.resolve() != parent:
        raise ValueError("unsafe collection location")
    parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if os.name == "posix" and (parent.stat().st_uid != os.getuid() or parent.stat().st_mode & 0o077):
        raise ValueError("private collection directory required")
    folder = parent / site
    folder.mkdir(mode=0o700, exist_ok=True)
    if (folder.resolve() != folder or (os.name == "posix" and
            (folder.stat().st_uid != os.getuid() or folder.stat().st_mode & 0o077))):
        raise ValueError("unsafe media location")
    if listing == "comments":
        if not job["posts"]:
            return {"type": "end", "status": "unavailable", "reason": "no_results", "count": 0}
        comments, gaps, total = 0, [], 0

        def observe(event):
            nonlocal comments, total
            if event["type"] == "comments":
                total += 1
                if event["status"] != "observed":
                    gaps.append(event["reason"] or "incomplete")
            elif event["type"] == "comment":
                comments += 1
            send(event)

        # Extended permalinks are valid saved sources, but the optional
        # reader accepts only standard shortcodes. Keep the exact key for
        # its coverage record and never turn a prefix into another request.
        posts = job["posts"]
        if not isinstance(posts, list) or not all(
                isinstance(post, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,192}", post) for post in posts):
            raise ValueError("invalid selection")
        selected = []
        for post in dict.fromkeys(posts):
            if len(post) <= 11:
                selected.append(post)
            else:
                observe({"type": "comments", "post": post, "status": "unavailable",
                         "reason": "web_comments_unavailable", "count": 0})
        blocked = None
        if selected:
            reader = module("instagram_comments", HERE / "instagram_comments.py")
            try:
                blocked = reader.read_comments(selected, job.get("browser"), observe)
            except ValueError as error:
                if str(error) != "invalid_browser_spec":
                    raise
                blocked = "session_unavailable"
        failure = blocked or (gaps[0] if gaps else None)
        status = "observed" if not failure else "partial" if comments or total > len(gaps) else "unavailable"
        return {"type": "end", "status": status, "reason": failure, "count": comments}
    is_list = listing in ("followers", "following")
    reels = site == "facebook" and listing == "reels"
    args = reels_args(job, folder, url) if reels else gallery_args(job, folder, url, is_list)
    flags = set()
    count = 0
    process = subprocess.Popen(args, cwd=parent, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, env={**os.environ, "PYTHONUNBUFFERED": "1"})

    def errors():
        for line in process.stderr:
            flag = reason(line.decode(errors="replace"))
            if flag:
                flags.add(flag)
                if flag in STOP_REASONS and process.poll() is None:
                    # A gallery can continue after an individual extraction
                    # error. End this listing at the first access restriction.
                    try:
                        process.terminate()
                    except ProcessLookupError:
                        pass

    thread = threading.Thread(target=errors, daemon=True)
    thread.start()
    try:
        if is_list:
            payload = process.stdout.read(64 * 1024 * 1024 + 1)
            if len(payload) > 64 * 1024 * 1024:
                process.terminate()
                flags.add("incomplete")
                records = []
            else:
                records = json.loads(payload or b"[]")
            if not isinstance(records, list):
                flags.add("incomplete")
                records = []
            seen = set()
            for record in records:
                if not isinstance(record, list) or len(record) < 2:
                    flags.add("incomplete")
                    continue
                if record[0] == -1:
                    failure = reason(str(record[1:])) or "incomplete"
                    flags.add(failure)
                    if failure in STOP_REASONS:
                        break
                    continue
                if record[0] != 6 or len(record) < 3 or not isinstance(record[2], dict):
                    flags.add("incomplete")
                    continue
                raw = record[2]
                who = metadata.person(raw.get("username"), raw.get("id") or raw.get("pk"))
                key = who["native"] or who["handle"]
                if not key:
                    flags.add("incomplete")
                    continue
                if key not in seen:
                    seen.add(key)
                    send({"type": "follow", "account": who})
                    count += 1
        else:
            for raw in process.stdout:
                line = raw.decode(errors="replace")
                if not reels and not line.startswith(metadata.PREFIX):
                    continue
                try:
                    if reels:
                        result = json.loads(line)
                        if not isinstance(result, dict):
                            raise ValueError("invalid video record")
                        result.update(category=site, type="reel", date=result.get("timestamp"),
                                      user_id=result.get("uploader_id"))
                        post = metadata.collect(result)
                        path = result["filepath"]
                    else:
                        result = json.loads(line[len(metadata.PREFIX):])
                        post = result["metadata"]
                        path = result["path"]
                    if not post or post["site"] != site:
                        raise ValueError("unknown source")
                    event = verify(Path(path), folder, post)
                    send(event)
                    count += 1
                except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
                    flags.add("verification")
    except (ValueError, KeyError, TypeError, IndexError):
        flags.add("incomplete")
    finally:
        if not process.stdout.closed:
            process.stdout.close()
        code = process.wait()
        thread.join()
        process.stderr.close()
    if code:
        flags.add("incomplete")
    failure = next((item for item in (*RESTRICTIONS, "verification") if item in flags), None)
    if not count and not failure:
        failure = "no_results"
    status = "unavailable" if not count else "partial" if failure or job.get("sample") else "observed"
    return {"type": "end", "status": status, "reason": failure, "count": count}


if __name__ == "__main__":
    os.umask(0o077)
    try:
        request = json.loads(sys.stdin.buffer.readline(1024 * 1024))
        if sys.argv[1:] == ["--publication"]:
            emit({"embedding": prepare_video(request)})
        else:
            emit(run(request))
    except Exception:
        emit({"type": "end", "status": "unavailable", "reason": "reader"})
        sys.exit(1)
