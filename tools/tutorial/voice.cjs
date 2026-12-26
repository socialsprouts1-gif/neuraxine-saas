/* Write the voiceover text out as files somebody can paste into a
 * text-to-speech tool, one per scene.
 *
 *   node voice.cjs
 *
 * Per scene rather than one long read, because each scene has a slot on
 * the timeline and the clip has to fit it. Nine short clips can each be
 * re-done on their own; one twenty-line take has to be re-done whole,
 * and it drifts out of sync with the picture by the end.
 */

const fs = require("fs");
const path = require("path");
const { SCENES, DURATION } = require("./script.js");

const LANGS = [
  ["en", "English"],
  ["hi", "Hinglish"],
];

const out = path.join(__dirname, "voice");
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const words = (s) => s.trim().split(/\s+/).length;
const stem = (scene, index) => `${String(index + 1).padStart(2, "0")}-${scene.id}`;

fs.rmSync(out, { recursive: true, force: true });

for (const [code, name] of LANGS) {
  const dir = path.join(out, code);
  fs.mkdirSync(dir, { recursive: true });

  const whole = [];
  const rows = [];

  SCENES.forEach((scene, index) => {
    const line = scene[code].vo.trim();
    const seconds = scene.end - scene.start;
    fs.writeFileSync(path.join(dir, `${stem(scene, index)}.txt`), line + "\n");
    whole.push(line);
    rows.push(
      `| \`${stem(scene, index)}.mp3\` | ${mmss(scene.start)} | **${seconds}s** | ${words(line)} | ${Math.round((words(line) / seconds) * 60)} |`
    );
  });

  // The same words again as one file, for anybody who would rather read
  // it in a single take. Less precise, and easier.
  fs.writeFileSync(path.join(dir, `${code}-all.txt`), whole.join("\n\n") + "\n");

  fs.writeFileSync(
    path.join(dir, "README.md"),
    [
      `# ${name} voiceover`,
      "",
      `Nine clips, ${mmss(DURATION)} of film. Generate each \`.txt\` in this`,
      "folder as its own audio file and name it after the text file.",
      "",
      "| Save as | Starts at | Must fit in | Words | Pace needed |",
      "| --- | --- | --- | --- | --- |",
      ...rows,
      "",
      "A clip a little under its slot is fine — the gap falls where the",
      "scene changes anyway. A clip **over** its slot runs into the next",
      "scene, so slow or re-generate that one rather than letting it spill.",
      "",
      "mp3, m4a or wav all work. Send the folder back as it is.",
      "",
      `Or record \`${code}-all.txt\` in one take and send that single file`,
      "instead — it is quicker and the sync is looser.",
      "",
    ].join("\n")
  );
}

console.log(`wrote ${out}`);
