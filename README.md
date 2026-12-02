# Language Trajectory

A research and exhibition tool for bilingual (Mandarin–English) code-switching in two-person conversations.
Each conversation becomes a 3D trajectory, and all conversations together become a map where distance means similarity.

## Run it on your computer (macOS)

1. Install Node.js (version 18 or newer) from https://nodejs.org if `node -v` shows nothing.
2. Open Terminal, go into this folder, then run:

```
npm install
npm start
```

3. Open http://localhost:3000 in your browser. Stop the server with Control+C.

`npm install` only downloads three.js (the 3D library). Everything else is plain JavaScript.
Port 3000 busy? Use `PORT=3100 npm start`.

> 中文快速说明：安装 Node.js，打开终端进入这个文件夹，运行 `npm install`，再运行 `npm start`，然后用浏览器打开 http://localhost:3000 。

## Pages

| Page | What it does |
|---|---|
| Library | One sheet of icons, one per conversation: the 100 CS-Dialogue recordings and any you add. Hover for details, click to open. |
| Collect | Add a conversation (consent, optional audio, transcript) and correct its transcript (speaker, words, times). |
| Trajectory | The 3D / 2D picture of one conversation, with a moments list (switches, repetitions, follows, pauses). |
| Space | A 3D map of all conversations. One point is one conversation; the axes mean nothing, only distance does. |
| Mapping | Controls for how a conversation is drawn, with a live preview. |

Your own conversations and audio are stored in this browser only (IndexedDB). Nothing is uploaded.

## How the Space map is made

1. Each conversation is described by 28 measures (language share, code-switch types, interaction, rhythm). See `public/js/embed-features.js`.
2. Skewed measures go on a log scale, then every measure is standardised and clipped at ±3 SD.
3. Links join each conversation to its 5 most similar conversations in this 28-measure space.
4. Positions come from a force layout of that similarity network (similar conversations pulled together, all others pushed apart). Clusters are dense regions found on a UMAP of the same measures.
5. Quality is reported on the page: how many of a conversation's 5 nearest neighbours in the 28-measure space are also its nearest on the map, compared with a plain linear projection and with chance.

The icon of a point: colour = topic (or cluster / any measure), dot size = share of fully English sentences, faint halo = intra-sentential switches per 100 words, outline thickness = language distance between the two speakers. Sizes use the rank among the 100 conversations.

Rebuild the map after changing the features or the data:

```
node scripts/build-corpus-embedding.mjs
```

## Replacing the recordings

The corpus is `public/corpus/cs-dialogue-utterances.json`: `{ convs: [{ id, speakers, topic, u: [[speaker 0|1, start, end, text], ...] }] }`.
To use other data, produce the same shape (one entry per conversation, utterances with real start and end times), then rebuild the map with the command above. New conversations added in the Library are placed against this corpus automatically.

## Data and licence

CS-Dialogue (BAAI), 100 two-person Mandarin–English conversations, CC BY-NC-SA 4.0: non-commercial use with credit.
https://huggingface.co/datasets/BAAI/CS-Dialogue
`scripts/parse_cs_dialogue.py <TextGrid folder> <Information_Index.txt> <out.json>` converts the original TextGrid files.

## Checks

```
npm test
node test/pipeline.mjs
node test/embed.mjs
```

## Folders

```
server.js        tiny static server (no framework)
public/          the web app (index.html, css/, js/, corpus/)
scripts/         corpus parsing and map building
test/            automatic checks
```
