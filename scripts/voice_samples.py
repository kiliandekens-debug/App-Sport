"""One sample per French voice (Piper and Kokoro), for .github/workflows/voice-samples.yml.

Each sample says the watch's alerts, with a short silence between them, as an MP3 in out/.
A voice that fails is skipped and noted in out/errors.txt.
"""
import glob
import json
import os
import subprocess

PHRASES = ["Trop lent, accélère.", "Trop rapide, ralentis.", "Effort trois sur six. Tiens ton allure."]
OUT = "out"
os.makedirs(OUT, exist_ok=True)
errors = []


def to_mp3(wavs, name):
    """wavs joined with 0.7 s of silence, then MP3."""
    lst = os.path.join(OUT, f"{name}.txt.list")
    sil = os.path.join(OUT, "silence.wav")
    if not os.path.exists(sil):
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", "0.7", sil], check=True)
    with open(lst, "w") as f:
        for i, w in enumerate(wavs):
            if i:
                f.write(f"file '{os.path.abspath(sil)}'\n")
            f.write(f"file '{os.path.abspath(w)}'\n")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", lst,
                    "-ar", "24000", "-ac", "1", "-b:a", "96k", os.path.join(OUT, f"{name}.mp3")], check=True)
    os.remove(lst)


# Piper: each model, and each speaker of the multi-speaker ones.
for model in sorted(glob.glob("voices/*.onnx")):
    base = os.path.basename(model)[:-5]
    with open(model + ".json") as f:
        cfg = json.load(f)
    speakers = cfg.get("speaker_id_map") or {"": None}
    for sname, sid in speakers.items():
        name = f"piper_{base}" + (f"_{sname}" if sname else "")
        try:
            wavs = []
            for i, text in enumerate(PHRASES):
                w = os.path.join(OUT, f"{name}_{i}.wav")
                cmd = ["piper", "--model", model, "--output_file", w]
                if sid is not None:
                    cmd += ["--speaker", str(sid)]
                subprocess.run(cmd, input=text.encode(), check=True, capture_output=True)
                wavs.append(w)
            to_mp3(wavs, name)
            print("ok", name)
        except Exception as e:  # noqa: BLE001
            errors.append(f"{name}: {e}")

# Kokoro: its French voice.
try:
    import numpy as np
    import soundfile as sf
    from kokoro import KPipeline

    pipe = KPipeline(lang_code="f")
    for voice in ["ff_siwis"]:
        for speed in (1.0, 1.1):
            name = f"kokoro_{voice}" + ("" if speed == 1.0 else "_rapide")
            wavs = []
            for i, text in enumerate(PHRASES):
                audio = np.concatenate([np.asarray(a) for _, _, a in pipe(text, voice=voice, speed=speed)])
                w = os.path.join(OUT, f"{name}_{i}.wav")
                sf.write(w, audio, 24000)
                wavs.append(w)
            to_mp3(wavs, name)
            print("ok", name)
except Exception as e:  # noqa: BLE001
    errors.append(f"kokoro: {e}")

with open(os.path.join(OUT, "errors.txt"), "w") as f:
    f.write("\n".join(errors))
print("\n".join(errors) or "no error")
