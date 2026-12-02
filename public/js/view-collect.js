
import { $, esc, toast } from './ui.js';
import { parseTranscript } from './transcript.js';
import { saveConversation, saveAudio } from './store.js';
import { setCurrent, newId } from './app.js';
import { mountEditor } from './view-review.js';
import {
  checkBackend,
  transcribeAudio,
  recognitionToTurns
} from './live-recording.js';

const EXAMPLE = `[0:00] A: 你好，今天 how are you?
[0:03] B: 还不错啊，just a bit tired，昨天 stay up 太晚了。
[0:08] A: Really？你 stay up 做什么 ~ 看球赛吗？
[0:13] B: 哈哈 not really，我在 finish 一个 project，deadline 快到了。`;

let mode = 'new';

export const requestEdit = () => {
  mode = 'edit';
};

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = (seconds % 60).toFixed(2).padStart(5, '0');
  return `${m}:${s}`;
}

export async function show(root) {
  if (mode === 'edit') {
    mode = 'new';

    const done = await mountEditor(
      root,
      takeImportNotes(),
      { onNew: () => show(root) }
    );

    show.cleanup = done;
    return;
  }

  let audioBlob = null;
  let rec = null;
  let chunks = [];
  let stream = null;
  let audioURL = '';
  let recognizedTurns = [];
  let generatedTranscript = '';
  let recognitionData = null;
  let busy = false;
  let disposed = false;

  root.innerHTML = `
    <div class="wrap narrow">
      <p class="eyebrow">Collect</p>
      <h2>New conversation</h2>

      <p class="lede">
        A two-person conversation, mixing Chinese
        and English as they naturally do.
        Record or upload audio to generate
        a bilingual transcript.
      </p>

      <div class="field">
        <label for="c-title">Title</label>
        <input id="c-title" type="text"
          placeholder="e.g. Dinner, 14 March"
          maxlength="80">
      </div>

      <div class="field">
        <label for="c-note">
          Note <span class="opt">optional</span>
        </label>
        <input id="c-note" type="text"
          placeholder="Setting, relationship, anything worth remembering"
          maxlength="200">
      </div>

      <label class="check">
        <input id="c-consent" type="checkbox">
        <span>
          Both speakers agreed to be recorded,
          and to the conversation being analysed
          and shown in an exhibition.
        </span>
      </label>

      <div id="c-rest" class="locked">

        <h3>1 · Recording</h3>

        <p class="hint">
          Record a conversation or upload an audio file.
          Chinese and English are automatically recognized
          by the local speech recognition backend.
        </p>

        <div class="row-s">
          <label class="btn ghost" for="c-audio">
            Choose audio file
          </label>

          <input id="c-audio" type="file"
            accept="audio/*" hidden>

          <button id="c-rec" class="btn ghost"
            type="button">Record</button>

          <button id="c-transcribe" class="btn ghost"
            type="button" disabled>Transcribe</button>

          <span id="c-recmsg" class="hint"></span>
        </div>

        <audio id="c-player" controls hidden></audio>

        <h3>2 · Transcript</h3>

        <p class="hint">
          The transcript is generated automatically.
          Review the text and assign Speaker A or B
          in the transcript editor.
        </p>

        <textarea id="c-text" rows="9"
          spellcheck="false"
          placeholder="[0:00] A: 你好，how are you?">
        </textarea>

        <div class="row-s">
          <label class="btn ghost" for="c-file">
            Import file
          </label>

          <input id="c-file" type="file"
            accept=".txt,.srt,.vtt,.csv,.json,text/*,application/json"
            hidden>

          <button id="c-ex" class="link"
            type="button">Insert example</button>
        </div>

        <div class="actions">
          <button id="c-go" class="btn" type="button">
            Create and edit transcript
          </button>
          <span id="c-msg" class="hint"></span>
        </div>

      </div>
    </div>`;

  const rest = $('#c-rest', root);
  const consent = $('#c-consent', root);
  const msg = $('#c-msg', root);
  const recBtn = $('#c-rec', root);
  const recMsg = $('#c-recmsg', root);
  const transcribeBtn = $('#c-transcribe', root);
  const goBtn = $('#c-go', root);
  const textArea = $('#c-text', root);
  const audioInput = $('#c-audio', root);

  textArea.value = '';

  const sync = () => {
    rest.classList.toggle('locked', !consent.checked);
  };

  consent.addEventListener('change', sync);
  sync();

  function setBusy(value) {
    busy = value;
    recBtn.disabled = value;
    transcribeBtn.disabled = value || !audioBlob;
    goBtn.disabled = value;
    audioInput.disabled = value;
    textArea.readOnly = value;
    $('#c-file', root).disabled = value;
    $('#c-ex', root).disabled = value;
  }

  function clearRecognition() {
    recognizedTurns = [];
    generatedTranscript = '';
    recognitionData = null;
  }

  function setAudio(blob) {
    audioBlob = blob;
    clearRecognition();
    textArea.value = '';

    if (audioURL) {
      URL.revokeObjectURL(audioURL);
    }

    audioURL = URL.createObjectURL(blob);

    const player = $('#c-player', root);
    player.src = audioURL;
    player.hidden = false;

    transcribeBtn.disabled = false;
  }

  async function recognize() {
    if (!audioBlob || busy || disposed) return;

    if (!consent.checked) {
      recMsg.textContent = 'Please confirm consent first.';
      return;
    }

    setBusy(true);
    recMsg.textContent = 'Connecting to recognition backend…';

    try {
      await checkBackend();

      const result = await transcribeAudio(
        audioBlob,
        progress => {
          if (!disposed) {
            recMsg.textContent =
              `Transcribing… ${Math.round(progress * 100)}%`;
          }
        }
      );

      if (disposed) return;

      recognitionData = result;
      recognizedTurns = recognitionToTurns(result.words);

      generatedTranscript = recognizedTurns.map(turn =>
        `[${formatTime(turn.t0)}] ${turn.spk}: ${turn.text}`
      ).join('\n');

      textArea.value = generatedTranscript;

      if (!result.words.length) {
        recMsg.textContent = 'No speech detected.';
        return;
      }

      recMsg.textContent =
        `${result.words.length} words recognized.`;

      msg.textContent =
        'Review the transcript and assign speakers in the next step.';

    } catch (error) {
      if (!disposed) {
        recMsg.textContent =
          'Recognition failed: ' + error.message;
      }
    } finally {
      if (!disposed) setBusy(false);
    }
  }

  audioInput.addEventListener('change', async e => {
    const file = e.target.files[0];

    if (!file || busy || !consent.checked) return;
    if (rec && rec.state === 'recording') return;

    setAudio(file);

    if (!$('#c-title', root).value) {
      $('#c-title', root).value =
        file.name.replace(/\.[^.]+$/, '');
    }

    await recognize();
  });

  transcribeBtn.addEventListener('click', recognize);

  $('#c-file', root).addEventListener('change', async e => {
    const file = e.target.files[0];

    if (!file || busy) return;

    clearRecognition();
    textArea.value = await file.text();

    if (!$('#c-title', root).value) {
      $('#c-title', root).value =
        file.name.replace(/\.[^.]+$/, '');
    }
  });

  $('#c-ex', root).addEventListener('click', () => {
    clearRecognition();
    textArea.value = EXAMPLE;
  });

  recBtn.addEventListener('click', async () => {
    if (busy || disposed) return;

    if (rec && rec.state === 'recording') {
      recBtn.disabled = true;
      rec.stop();
      return;
    }

    if (!consent.checked) {
      recMsg.textContent = 'Please confirm consent first.';
      return;
    }

    recBtn.disabled = true;

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true
      });

      if (disposed) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      chunks = [];
      rec = new MediaRecorder(stream);

      rec.ondataavailable = e => {
        if (e.data.size) chunks.push(e.data);
      };

      rec.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());

        if (disposed) return;

        const blob = new Blob(chunks, {
          type: rec.mimeType || 'audio/webm'
        });

        setAudio(blob);

        recBtn.textContent = 'Record again';
        recMsg.textContent = 'Recording complete.';

        await recognize();
      };

      rec.start();

      recBtn.textContent = 'Stop';
      recBtn.disabled = false;
      transcribeBtn.disabled = true;
      audioInput.disabled = true;
      goBtn.disabled = true;

      recMsg.textContent = 'Recording…';

    } catch (error) {
      if (stream) {
        stream.getTracks().forEach(t => t.stop());
      }

      recMsg.textContent =
        'Microphone unavailable: ' + error.message;

      setBusy(false);
    }
  });

  goBtn.addEventListener('click', async () => {
    if (busy || disposed) return;

    if (!consent.checked) {
      msg.textContent = 'Please confirm consent first.';
      return;
    }

    const useRecognition =
      recognizedTurns.length > 0 &&
      textArea.value.trim() === generatedTranscript.trim();

    const parsed = useRecognition
      ? { turns: recognizedTurns, notes: [] }
      : parseTranscript(textArea.value);

    const turns = parsed.turns.length
      ? parsed.turns
      : [
          { spk: 'A', t0: 0, t1: NaN, text: '' },
          { spk: 'B', t0: NaN, t1: NaN, text: '' }
        ];

    const now = Date.now();
    const id = newId();

    const conv = {
      id,
      title: $('#c-title', root).value.trim()
        || 'Untitled conversation',
      note: $('#c-note', root).value.trim(),
      created: now,
      updated: now,
      consent: true,
      speakers: ['A', 'B'],
      turns,
      hasAudio: !!audioBlob,
      recognition: useRecognition ? recognitionData : null
    };

    setBusy(true);

    try {
      await saveConversation(conv);

      if (audioBlob) {
        await saveAudio(id, audioBlob);
      }

    } catch (error) {
      msg.textContent = 'Could not save: ' + error.message;
      setBusy(false);
      return;
    }

    if (disposed) return;

    setCurrent(id);

    if (parsed.notes.length) {
      sessionStorageNote(parsed.notes);
    }

    toast(
      parsed.turns.length
        ? `${turns.length} turns imported`
        : 'Empty conversation created'
    );

    show.cleanup?.();

    mode = 'edit';
    show(root);
  });

  show.cleanup = () => {
    disposed = true;

    if (rec && rec.state === 'recording') {
      rec.stop();
    }

    if (stream) {
      stream.getTracks().forEach(t => t.stop());
    }

    if (audioURL) {
      URL.revokeObjectURL(audioURL);
    }
  };
}

let pending = [];

function sessionStorageNote(n) {
  pending = n;
}

export const takeImportNotes = () => {
  const n = pending;
  pending = [];
  return n;
};
