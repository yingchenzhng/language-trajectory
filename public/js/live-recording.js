
const API = ['localhost', '127.0.0.1'].includes(window.location.hostname)
  ? 'http://127.0.0.1:5002'
  : 'https://language-trajectory.onrender.com';
const SAMPLE_RATE = 16000;
const CHUNK_SECONDS = 5;

export async function checkBackend() {
  const response = await fetch(`${API}/api/live/health`);

  if (!response.ok) {
    throw new Error('Speech recognition backend unavailable');
  }

  return response.json();
}

async function recognizeChunk(samples, offset, secondary = 'zh') {
  const response = await fetch(
    `${API}/api/live/transcribe?offset=${offset}&secondary=${encodeURIComponent(secondary)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream'
      },
      body: samples.buffer
    }
  );

  if (!response.ok) {
    throw new Error(`Recognition failed: ${response.status}`);
  }

  const result = await response.json();

  const words = (result.words || [])
    .filter(word =>
      word.text &&
      [secondary, 'en', 'mixed'].includes(word.language) &&
      Number.isFinite(word.start) &&
      Number.isFinite(word.end)
    )
    .map(word => ({
      text: word.text,
      lang: word.language,
      t0: word.start,
      t1: word.end,
      confidence: word.confidence
    }));

  return {
    words,
    speechRegions: result.speech_regions || [],
    speech: result.speech,
    duration: samples.length / SAMPLE_RATE
  };
}

async function resampleAudio(samples, sourceRate) {
  if (sourceRate === SAMPLE_RATE) {
    return samples;
  }

  const length = Math.max(
    1,
    Math.round(samples.length * SAMPLE_RATE / sourceRate)
  );

  const offline = new OfflineAudioContext(
    1,
    length,
    SAMPLE_RATE
  );

  const buffer = offline.createBuffer(
    1,
    samples.length,
    sourceRate
  );

  buffer.copyToChannel(samples, 0);

  const source = offline.createBufferSource();

  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();

  const rendered = await offline.startRendering();

  return rendered.getChannelData(0).slice();
}

export async function transcribeAudio(
  blob,
  onProgress = () => {},
  secondary = 'zh'
) {
  await checkBackend();

  const context = new AudioContext();

  let decoded;

  try {
    decoded = await context.decodeAudioData(
      await blob.arrayBuffer()
    );
  } finally {
    await context.close();
  }

  const offline = new OfflineAudioContext(
    1,
    Math.ceil(decoded.duration * SAMPLE_RATE),
    SAMPLE_RATE
  );

  const source = offline.createBufferSource();

  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();

  const rendered = await offline.startRendering();
  const samples = rendered.getChannelData(0);

  const chunkSize = SAMPLE_RATE * 8;

  const words = [];
  const speechRegions = [];

  for (let i = 0; i < samples.length; i += chunkSize) {
    const chunk = samples.slice(i, i + chunkSize);
    const offset = i / SAMPLE_RATE;

    const result = await recognizeChunk(chunk, offset, secondary);

    words.push(...result.words);
    speechRegions.push(...result.speechRegions);

    onProgress(
      Math.min(1, (i + chunkSize) / samples.length)
    );
  }

  return {
    words,
    speechRegions,
    duration: decoded.duration
  };
}

export async function startLiveRecording({
  onWords = () => {},
  onStatus = () => {},
  onLevel = () => {},
  onError = () => {},
  initialSpeaker = 'A',
  secondary = 'zh',
  inputMode = 'default',
  deviceId = '',
  deviceIdB = '',
  onChannelLevels = () => {}
} = {}) {
  await checkBackend();

  const dual = inputMode === 'dual';
  const stereo = inputMode === 'external' || dual;
  const channels = stereo ? 2 : 1;

  if (dual && (!deviceId || !deviceIdB || deviceId === deviceIdB)) {
    throw new Error('Select two different microphones.');
  }

  const streams = [];
  let context;

  async function openMic(id, count) {
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(id ? { deviceId: { exact: id } } : {}),
        channelCount: { exact: count },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    });
    streams.push(mic);
    return mic;
  }

  let source;
  let stream;
  let destination;

  try {
    const first = await openMic(
      deviceId, dual ? 1 : channels
    );

    const second = dual
      ? await openMic(deviceIdB, 1)
      : null;

    context = new AudioContext();
    await context.resume();

    if (dual) {
      const merger = context.createChannelMerger(2);

      const a = context.createMediaStreamSource(first);
      const b = context.createMediaStreamSource(second);

      a.connect(merger, 0, 0);
      b.connect(merger, 0, 1);

      destination = context.createMediaStreamDestination();
      merger.connect(destination);

      source = merger;
      stream = destination.stream;
    } else {
      source = context.createMediaStreamSource(first);
      stream = first;
    }
  } catch (error) {
    streams.forEach(s =>
      s.getTracks().forEach(t => t.stop())
    );
    if (context) await context.close();
    throw error;
  }

  const processor = context.createScriptProcessor(
    4096,
    channels,
    1
  );

  const mute = context.createGain();

  mute.gain.value = 0;

  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);

  let active = true;
  let speaker = initialSpeaker;

  let pending = Array.from(
    { length: channels }, () => []
  );

  let pendingLength = 0;
  let firstChannel = dual ? 0 : null;

  let offset = 0;
  let queue = Promise.resolve();
  let stopPromise = null;

  const allWords = [];
  const allSpeechRegions = [];

  const recordedChunks = [];

  let recorder = null;
  let recordingFinished = Promise.resolve(null);

  if (typeof MediaRecorder !== 'undefined') {
    try {
      recorder = new MediaRecorder(stream);

      recordingFinished = new Promise(resolve => {
        recorder.ondataavailable = event => {
          if (event.data.size) {
            recordedChunks.push(event.data);
          }
        };

        recorder.onstop = () => {
          resolve(
            new Blob(recordedChunks, {
              type: recorder.mimeType || 'audio/webm'
            })
          );
        };
      });

      recorder.start(1000);
    } catch {
      recorder = null;
      recordingFinished = Promise.resolve(null);
    }
  }

  function rmsOf(samples) {
    let energy = 0;
    for (const x of samples) energy += x * x;
    return Math.sqrt(energy / Math.max(1, samples.length));
  }

  function flush() {
    if (!pendingLength) return;

    const length = pendingLength;
    const chunkOffset = offset;
    const chunkSpeaker = speaker;

    const merged = pending.map(parts => {
      const output = new Float32Array(length);
      let cursor = 0;

      for (const part of parts) {
        output.set(part, cursor);
        cursor += part.length;
      }

      return output;
    });

    offset += length / context.sampleRate;

    pending = Array.from(
      { length: channels }, () => []
    );

    pendingLength = 0;

    queue = queue.then(async () => {
      try {
        onStatus('Recognizing speech…');

        const results = [];

        for (let ch = 0; ch < channels; ch++) {
          if (rmsOf(merged[ch]) < 0.002) continue;

          const samples = await resampleAudio(
            merged[ch],
            context.sampleRate
          );

          const result = await recognizeChunk(
            samples,
            chunkOffset,
            secondary
          );

          results.push({ ch, ...result });
        }

        if (stereo && firstChannel === null) {
          const candidates = results
            .filter(result => result.words.length)
            .sort((a, b) =>
              a.words[0].t0 - b.words[0].t0 ||
              a.ch - b.ch
            );

          if (candidates.length) {
            firstChannel = candidates[0].ch;
          }
        }

        const words = [];
        const regions = [];

        for (const result of results) {
          const spk = stereo
            ? result.ch === firstChannel ? 'A' : 'B'
            : chunkSpeaker;

          words.push(...result.words.map(word => ({
            ...word,
            spk
          })));

          regions.push(...result.speechRegions.map(region => ({
            ...region,
            spk
          })));
        }

        words.sort((a, b) => a.t0 - b.t0);

        allWords.push(...words);
        allSpeechRegions.push(...regions);

        if (words.length) {
          onWords(words, {
            offset: chunkOffset,
            duration: length / context.sampleRate,
            speechRegions: regions
          });
        }

        onStatus(active
          ? 'Listening…'
          : 'Finishing recording…');

      } catch (error) {
        onError(error);
      }
    });
  }

  processor.onaudioprocess = event => {
    if (!active) return;

    const levels = [];

    for (let ch = 0; ch < channels; ch++) {
      const input = event.inputBuffer
        .getChannelData(ch).slice();

      pending[ch].push(input);
      levels.push(rmsOf(input));
    }

    pendingLength += event.inputBuffer.length;

    onLevel(Math.max(...levels));

    if (stereo) {
      onChannelLevels(levels, firstChannel);
    }

    if (pendingLength >= context.sampleRate * CHUNK_SECONDS) {
      flush();
    }
  };

  onStatus('Listening…');

  return {
    setSpeaker(nextSpeaker) {
      if (!active) return;

      if (
        nextSpeaker !== 'A' &&
        nextSpeaker !== 'B'
      ) {
        return;
      }

      if (nextSpeaker === speaker) return;

      flush();

      speaker = nextSpeaker;
    },

    getWords() {
      return [...allWords];
    },

    getDuration() {
      return offset + pendingLength / context.sampleRate;
    },

    stop() {
      if (stopPromise) return stopPromise;

      stopPromise = (async () => {
        active = false;

        processor.onaudioprocess = null;

        flush();

        if (recorder && recorder.state !== 'inactive') {
          recorder.stop();
        }

        source.disconnect();
        processor.disconnect();
        mute.disconnect();

        stream.getTracks().forEach(track => track.stop());
        streams.forEach(s =>
          s.getTracks().forEach(track => track.stop())
        );

        const audioBlob = await recordingFinished;

        await queue;
        await context.close();

        onStatus('Recording complete');

        return {
          words: [...allWords],
          speechRegions: [...allSpeechRegions],
          duration: offset,
          audioBlob
        };
      })();

      return stopPromise;
    }
  };
}

export function recognitionToTurns(words) {
  const turns = [];

  let current = null;

  const sorted = [...words].sort(
    (a, b) => a.t0 - b.t0
  );

  for (const word of sorted) {
    const speaker = word.spk || 'A';

    const gap = current
      ? word.t0 - current.t1
      : 0;

    if (
      !current ||
      current.spk !== speaker ||
      gap > 2
    ) {
      current = {
        spk: speaker,
        t0: word.t0,
        t1: word.t1,
        text: '',
        recognizedWords: []
      };

      turns.push(current);
    }

    current.recognizedWords.push(word);

    current.t1 = Math.max(
      current.t1,
      word.t1
    );

    current.text = current.recognizedWords
      .map(w => w.text)
      .join(' ');
  }

  for (const turn of turns) {
    turn.recognizedText = turn.text;
    turn.recognizedStart = turn.t0;
    turn.recognizedEnd = turn.t1;
  }

  return turns;
}
