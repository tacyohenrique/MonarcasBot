"""Worker local de transcrição, adaptado da rotina antiga MonarcasBot.
Nenhum download de modelo, API externa ou persistência de transcrições.
"""
import json
from pathlib import Path
import sys
import wave
import numpy as np
from faster_whisper import WhisperModel

def main():
    entrada, modelo, limite = sys.argv[1], Path(sys.argv[2]), int(sys.argv[3])
    if not modelo.is_dir():
        raise ValueError("Local model directory required")
    with wave.open(entrada, "rb") as audio:
        if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 16000):
            raise ValueError("Expected 16 kHz mono PCM")
        frames = audio.getnframes()
        if frames > limite * 16000:
            print("null")
            return
        samples = np.frombuffer(audio.readframes(frames), dtype="<i2").astype(np.float32) / 32768
    whisper = WhisperModel(str(modelo), device="cpu", compute_type="int8",
                           cpu_threads=4, local_files_only=True)
    segments, _ = whisper.transcribe(samples, task="transcribe", beam_size=3,
                                     vad_filter=True, condition_on_previous_text=False)
    print(json.dumps([{"start": s.start, "text": s.text.strip()}
                      for s in segments if s.text.strip()], ensure_ascii=False))

if __name__ == "__main__":
    main()
