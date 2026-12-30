import { icon } from "./ui.js";

const limit = 20_000;
const formats = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"];
const extensions = { "audio/webm": "webm", "video/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a" };

function microphoneError(error) {
  switch (error.name) {
    case "NotAllowedError": return "Разрешите доступ к микрофону в браузере или введите вопрос вручную.";
    case "NotFoundError": return "Микрофон не найден. Подключите его или введите вопрос вручную.";
    case "NotReadableError": return "Микрофон недоступен. Проверьте, может ли браузер его использовать.";
    default: return "Не удалось начать запись. Вопрос можно ввести вручную.";
  }
}

export function bindVoiceQuestion(button, status, ctx, onText) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    button.disabled = true;
    status.textContent = "В этом браузере запись недоступна. Вопрос можно ввести вручную.";
    return;
  }

  let stream;
  let recorder;
  let timeout;
  const { signal } = ctx;

  function setButton(label, { disabled = false, recording = false } = {}) {
    button.disabled = disabled;
    button.setAttribute("aria-pressed", String(recording));
    button.innerHTML = icon(recording ? "stop" : "mic", 18) + " " + label;
  }

  function releaseMicrophone(capture = stream) {
    if (capture === stream) {
      window.clearTimeout(timeout);
      stream = undefined;
    }
    capture?.getTracks().forEach((track) => track.stop());
  }

  function stopRecording() {
    if (recorder?.state !== "recording") return;
    if (!signal.aborted) {
      setButton("Распознаём…", { disabled: true });
      status.textContent = "Распознаём речь…";
    }
    recorder.stop();
    releaseMicrophone();
  }

  signal.addEventListener("abort", () => {
    stopRecording();
    releaseMicrophone();
  }, { once: true });

  button.onclick = async () => {
    if (recorder?.state === "recording") {
      stopRecording();
      return;
    }
    setButton("Подключаем…", { disabled: true });
    status.textContent = "Подключаем микрофон…";

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (signal.aborted) {
        releaseMicrophone();
        return;
      }

      const capture = stream;
      const mimeType = formats.find((type) => MediaRecorder.isTypeSupported?.(type));
      recorder = new MediaRecorder(capture, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000 });
      const current = recorder;
      const chunks = [];
      let failed = false;
      current.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      current.onerror = () => {
        failed = true;
        releaseMicrophone(capture);
        if (!signal.aborted) {
          setButton("Голосом");
          status.textContent = "Не удалось записать вопрос. Попробуйте ещё раз.";
        }
      };
      current.onstop = async () => {
        releaseMicrophone(capture);
        if (signal.aborted || failed) return;
        setButton("Распознаём…", { disabled: true });
        status.textContent = "Распознаём речь…";
        const type = current.mimeType || chunks[0]?.type || "";
        const extension = extensions[type.split(";", 1)[0]] || "audio";
        const audio = new Blob(chunks, { type });
        const body = new FormData();
        body.set("audio", audio, "question." + extension);
        try {
          const { text } = await ctx.request("/ai/transcribe", { method: "POST", body });
          if (!signal.aborted) {
            onText(text);
            status.textContent = "Проверьте текст и нажмите «Найти в материалах».";
          }
        } catch (error) {
          if (!signal.aborted) status.textContent = error.message;
        } finally {
          if (!signal.aborted) setButton("Голосом");
        }
      };
      current.start();
      setButton("Остановить запись", { recording: true });
      status.textContent = "Говорите. Запись остановится через 20 секунд.";
      timeout = window.setTimeout(stopRecording, limit);
    } catch (error) {
      releaseMicrophone();
      if (!signal.aborted) {
        setButton("Голосом");
        status.textContent = microphoneError(error);
      }
    }
  };
}
