// Mock bilingual conversation (Mandarin / English), two speakers, about 4–5 minutes.
// This stands in for the real pipeline (recording -> transcript with word timestamps).
// Output format = what a real transcriber + manual review will produce later:
//   { meta: {id, title, speakers}, tokens: [{ spk, turn, t0, t1, text }] }
//
// Markers inside the text:  ~  = short pause (0.8 s),  ~~ = long pause (1.8 s)
// A negative gap means the speaker starts before the previous turn ends (overlap).

const SCRIPT = [
  ['A', 0, '嗨，你到了吗？我在门口等你好久了。'],
  ['B', 0.6, 'Yeah sorry, I just got off the train. 路上有点堵。'],
  ['A', 0.5, '没事没事。那我们今天要把 presentation 的 outline 定下来，对吧？'],
  ['B', 0.8, 'Right. Um, so I was thinking we start with the research question.'],
  ['A', 0.4, '对，研究问题。我觉得第一页就应该讲清楚我们为什么做这个。'],
  ['B', 1.1, 'Why we do this ~ like, the motivation?'],
  ['A', 0.3, '对，motivation。就是为什么双语者说话的时候会切换语言。'],
  ['B', 0.9, 'Okay. And I think, 呃, we need an example. Something real.'],
  ['A', 0.5, '比如你昨天跟我说的那句，我今天 super 累，你自己都没发现你切换了。'],
  ['B', -0.4, 'Ha, true. 我真的没发现。'],
  ['A', 0.6, '所以这就是重点啊，切换不是故意的，它是自然发生的。'],
  ['B', 1.4, 'Natural. Yeah. It just happens when the word comes to you first.'],
  ['A', 0.5, '对对对，哪个词先出来就用哪个词。'],
  ['B', 0.7, 'So the switch is ~ about access, not about, you know, ability.'],
  ['A', 0.9, 'Access，嗯，这个说法好。可以写在第二页。'],
  ['B', 0.3, "I'll write it down. 第二页 access。"],
  ['A', 1.0, '然后数据部分，我们是不是要录很多对话？'],
  ['B', 0.6, 'A lot, yeah. 但是 we also need consent from everyone.'],
  ['A', 0.5, '参与者同意，这个我来负责。你负责 transcription。'],
  ['B', 0.8, 'Transcription is the painful part. 中英文混在一起，software 经常搞错。'],
  ['A', 0.4, '对，它会把英文听成中文字，很好笑。'],
  ['B', 0.5, 'Hilarious, and also terrible for the data.'],
  ['A', 1.2, '所以我们要 manually 校对每一句。'],
  ['B', 0.4, 'Manually. Okay. 我们分一下，你校对前半，我校对后半。'],
  ['A', 0.7, '好，可以。'],
  ['B', 0.5, '~~ 对了，visual 那部分你想好了吗？'],
  ['A', 0.9, '想了一点。我想把每个人的话变成一条线，然后看两条线怎么靠近。'],
  ['B', 0.6, 'Two lines that move closer and further apart. Like a trajectory.'],
  ['A', 0.3, 'Trajectory，对，就是 trajectory。语言不是混合，是移动。'],
  ['B', 1.0, 'Movement. 我喜欢这个。Not mixing, but moving.'],
  ['A', 0.4, '对，不是 mixing，是 moving。'],
  ['B', 0.8, 'And when I switch to English, does your line follow me?'],
  ['A', 0.6, '有时候会，有时候不会。看我当时有没有注意到。'],
  ['B', 1.3, '有时候会。That\'s interesting, because 我自己也不确定。'],
  ['A', 0.5, '我们可以 measure 这个，就是 follow 的概率。'],
  ['B', 0.7, 'Follow rate. 好，写下来。'],
  ['A', 1.5, '还有 pause。停顿也是数据。'],
  ['B', 0.5, 'Silence counts too. 沉默也算。'],
  ['A', 0.6, '~~ 嗯，那 deadline 是什么时候？'],
  ['B', 0.6, '下周五。Next Friday, so we don\'t have much time.'],
  ['A', 0.5, '下周五，OK。那今天先到这里？'],
  ['B', 0.7, "Let's go get coffee. 我请客。"],
  ['A', 0.3, 'Deal. 我要 iced latte。'],
  ['B', 0.4, 'Of course you do.'],
];

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PUNCT = /^[\s，。？！、；：,.?!;:'"“”‘’…—-]+$/;

export function makeTranscript(seed = 7) {
  const rnd = mulberry32(seed);
  const seg = new Intl.Segmenter('zh', { granularity: 'word' });
  const speed = { A: 1.22, B: 1.14 };
  const tokens = [];
  let lastEnd = 0;

  SCRIPT.forEach(([spk, gap, text], turn) => {
    let t = turn === 0 ? 0.4 : lastEnd + gap;
    const parts = text.split(/(~~|~)/);
    for (const part of parts) {
      if (part === '~') { t += 0.8; continue; }
      if (part === '~~') { t += 1.8; continue; }
      for (const s of seg.segment(part)) {
        const w = s.segment.trim();
        if (!w) continue;
        if (PUNCT.test(w)) { t += 0.16 + rnd() * 0.14; continue; }
        const isZh = /[一-鿿]/.test(w);
        const base = isZh ? 0.08 + 0.17 * [...w].length : 0.12 + 0.065 * w.length;
        const dur = base * speed[spk] * (0.85 + rnd() * 0.35);
        tokens.push({ spk, turn, t0: +t.toFixed(3), t1: +(t + dur).toFixed(3), text: w });
        t += dur + 0.04 + rnd() * 0.09;
      }
    }
    lastEnd = tokens[tokens.length - 1].t1;
  });

  return {
    meta: { id: 'Conversation 001', title: 'Mock conversation', speakers: ['A', 'B'] },
    tokens,
  };
}
