#!/usr/bin/env python3
"""bvoice: Bangla / English / Hindi multi-character voice-over from a text script, using Gemini TTS.

  bvoice setkey                 save your Gemini API key (typed hidden)
  bvoice characters             list characters and their voices
  bvoice make story.txt         make one WAV per line + full.wav
  bvoice audition Puck Leda     hear the same Bangla line in several voices

Script format, one line per dialogue:
  রহিম: আম্মু, ভাত দাও! <laugh>
  আম্মু (রাগী গলায়): আগে হাত ধুয়ে আয়।
  # lines starting with # are ignored
"""
import argparse
import base64
import getpass
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
import wave
from pathlib import Path

API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
HERE = Path(__file__).resolve().parent
KEY_FILE = Path.home() / ".config" / "bangla-voice" / "key"
LINE_RE = re.compile(r"^\s*([^:：()]+?)\s*(?:\(([^)]*)\))?\s*[:：]\s*(.+?)\s*$")
AUDITION_TEXT = "আরে, তুমি এখানে! আমি তো তোমাকেই সারাদিন খুঁজছিলাম।"


def die(msg):
    sys.exit("সমস্যা: " + msg)


def get_key():
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key and KEY_FILE.exists():
        key = KEY_FILE.read_text().strip()
    if not key:
        die("API key নেই। আগে চালাও:  bvoice setkey")
    return key


def set_key():
    key = getpass.getpass("Gemini API key paste করে Enter দাও (দেখা যাবে না): ").strip()
    if not key:
        die("কিছু লেখা হয়নি।")
    KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(KEY_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(key + "\n")
    os.chmod(KEY_FILE, 0o600)
    print("Key save হয়েছে:", KEY_FILE)


def load_config(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def detect_lang(text):
    if re.search(r"[ঀ-৿]", text):
        return "bn"
    # U+0964/0965 (danda) are shared with Bangla, so they don't count as Hindi
    if re.search(r"[ऀ-ॣ०-ॿ]", text):
        return "hi"
    return "en"


def parse_script(text, characters, languages):
    lookup = {}
    for name, c in characters.items():
        for alias in [name, *c.get("aliases", [])]:
            lookup[alias.casefold()] = c
    lines, errors = [], []
    for no, raw in enumerate(text.splitlines(), 1):
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        m = LINE_RE.match(raw)
        if not m:
            errors.append(f"লাইন {no}: 'নাম: কথা' format এ নেই")
            continue
        name, direction, speech = m.group(1), m.group(2), m.group(3)
        char = lookup.get(name.casefold())
        if char is None:
            errors.append(f"লাইন {no}: '{name}' নামে কোনো character নেই")
            continue
        lang = detect_lang(speech)
        # "style" is the Bangla delivery; other languages use traits + that language's accent
        base = ([char.get("style")] if lang == "bn"
                else [char.get("traits"), languages.get(lang)])
        style = ", ".join(s for s in (*base, direction) if s)
        lines.append({"line": no, "speaker": name, "voice": char["voice"], "lang": lang,
                      "style": style, "text": speech})
    if errors:
        die("\n  " + "\n  ".join(errors) + "\n(characters দেখতে: bvoice characters)")
    if not lines:
        die("script এ কোনো dialogue নেই।")
    return lines


def build_body(model, voice, style, text):
    content = {"type": "text", "text": text}
    if style:
        content["annotations"] = [{"type": "speech_metadata", "style": style}]
    return {
        "model": model,
        "input": [{"type": "user_input", "content": [content]}],
        "response_format": {"type": "audio"},
        "generation_config": {"speech_config": [{"voice": voice}]},
    }


def extract_audio(reply):
    found = [c["data"]
             for step in reply.get("steps", []) if step.get("type") == "model_output"
             for c in step.get("content", []) if c.get("type") == "audio" and c.get("data")]
    if not found:
        die("API থেকে audio আসেনি: " + json.dumps(reply, ensure_ascii=False)[:600])
    return base64.b64decode(found[-1])


def synthesize(key, body, retries=4):
    req = urllib.request.Request(
        API_URL, data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": key})
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                return extract_audio(json.load(r))
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:600]
            daily = e.code == 429 and "per day" in detail
            if e.code in (429, 500, 502, 503, 504) and attempt < retries and not daily:
                wait = 20 * (attempt + 1)
                print(f"  API busy/limit ({e.code}), {wait}s অপেক্ষা...", flush=True)
                time.sleep(wait)
                continue
            hint = ("\nFree limit শেষ হয়ে থাকলে পরে আবার একই command দাও, "
                    "অথবা --model gemini-3.8-flash-lite-tts দিয়ে চেষ্টা করো; "
                    "আগের লাইনগুলো আর বানাতে হবে না।") if e.code == 429 else ""
            die(f"API error {e.code}: {detail}{hint}")
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt < retries:
                time.sleep(5)
                continue
            die(f"internet/API তে পৌঁছানো যাচ্ছে না: {e}")


def cached(key, body, cache_dir, force=False):
    digest = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:24]
    path = cache_dir / (digest + ".wav")
    if path.exists() and not force:
        return path, False
    audio = synthesize(key(), body)
    cache_dir.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part")
    tmp.write_bytes(audio)
    tmp.replace(path)
    return path, True


def read_wav(path):
    with wave.open(str(path), "rb") as w:
        fmt = (w.getnchannels(), w.getsampwidth(), w.getframerate())
        return fmt, w.readframes(w.getnframes())


def write_wav(path, fmt, frames):
    with wave.open(str(path), "wb") as w:
        w.setnchannels(fmt[0])
        w.setsampwidth(fmt[1])
        w.setframerate(fmt[2])
        w.writeframes(frames)


def list_voices(key):
    """Your own cloned (replicated) and designed (prompted) voices."""
    base = API_URL.rsplit("/", 1)[0] + "/voices"
    for kind in ("replicated", "prompted"):
        req = urllib.request.Request(f"{base}?type={kind}", headers={"x-goog-api-key": key})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                reply = json.load(r)
        except urllib.error.HTTPError as e:
            die(f"API error {e.code}: {e.read().decode('utf-8', 'replace')[:600]}")
        voices = reply.get("voices", [])
        print(f"{kind}: {len(voices)}")
        for v in voices:
            print("  ", v.get("id"), "|", v.get("display_name", ""), "|", v.get("expire_time", ""))
        if not voices and reply:
            print("   reply fields:", ", ".join(reply))


def make(args, cfg):
    script = Path(args.script)
    if not script.exists():
        die(f"file পাওয়া যায়নি: {script}")
    lines = parse_script(script.read_text(encoding="utf-8-sig"), cfg["characters"],
                         cfg.get("languages", {}))
    out = Path(args.out) if args.out else script.with_name(script.stem + "_voice")
    out.mkdir(parents=True, exist_ok=True)
    model = args.model or cfg["model"]

    full, fmt, clock, timing = bytearray(), None, 0.0, []
    for i, ln in enumerate(lines, 1):
        body = build_body(model, ln["voice"], ln["style"], ln["text"])
        src, new = cached(get_key, body, out / ".cache", force=i in (args.redo or []))
        this_fmt, frames = read_wav(src)
        if fmt is None:
            fmt = this_fmt
        elif this_fmt != fmt:
            die(f"audio format মিলছে না (লাইন {ln['line']})")
        frame_size = fmt[0] * fmt[1]
        if i > 1:
            gap = int(args.pause * fmt[2])
            full += bytes(gap * frame_size)
            clock += gap / fmt[2]
        dur = len(frames) / frame_size / fmt[2]
        safe = re.sub(r"[^\wऀ-ॿঀ-৿-]+", "_", ln["speaker"])
        name = f"{i:03d}_{safe}.wav"
        # drop an older file for this slot if the speaker changed
        for old in out.glob(f"{i:03d}_*.wav"):
            old.unlink()
        write_wav(out / name, fmt, frames)
        timing.append({"n": i, "file": name, "speaker": ln["speaker"], "text": ln["text"],
                       "start": round(clock, 3), "end": round(clock + dur, 3)})
        full += frames
        clock += dur
        print(f"[{i}/{len(lines)}] {ln['speaker']} ({ln['voice']}, {ln['lang']}) "
              f"{dur:.1f}s {'নতুন' if new else 'আগেরটা'}", flush=True)

    write_wav(out / "full.wav", fmt, bytes(full))
    (out / "timing.json").write_text(
        json.dumps(timing, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nহয়ে গেছে: {out / 'full.wav'}  ({clock:.1f}s)")


def audition(args, cfg):
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for voice in args.voices:
        body = build_body(args.model or cfg["model"], voice, args.style, args.text)
        src, _ = cached(get_key, body, out / ".cache")
        (out / f"{voice}.wav").write_bytes(src.read_bytes())
        print("বানানো হলো:", out / f"{voice}.wav")


def main(argv=None):
    p = argparse.ArgumentParser(prog="bvoice", description="Bangla character voice-over (Gemini TTS)")
    p.add_argument("--config", default=HERE / "characters.json")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("setkey", help="save the API key")
    sub.add_parser("characters", help="list characters")
    sub.add_parser("myvoices", help="list your cloned/designed voices")
    m = sub.add_parser("make", help="script file -> voice")
    m.add_argument("script")
    m.add_argument("-o", "--out")
    m.add_argument("--pause", type=float, default=0.35, help="seconds between lines")
    m.add_argument("--redo", type=int, nargs="+", help="line numbers (001 = 1) to generate again")
    m.add_argument("--model")
    a = sub.add_parser("audition", help="compare voices")
    a.add_argument("voices", nargs="+")
    a.add_argument("--text", default=AUDITION_TEXT)
    a.add_argument("--style", default="")
    a.add_argument("-o", "--out", default="voice_audition")
    a.add_argument("--model")
    args = p.parse_args(argv)

    if args.cmd == "setkey":
        return set_key()
    if args.cmd == "myvoices":
        return list_voices(get_key())
    cfg = load_config(args.config)
    if args.cmd == "characters":
        for name, c in cfg["characters"].items():
            print(f"{name:12} {c['voice']:10} {' / '.join(c.get('aliases', []))}")
    elif args.cmd == "make":
        make(args, cfg)
    else:
        audition(args, cfg)


if __name__ == "__main__":
    main()
