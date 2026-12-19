/* Print the narration script, straight out of the timeline, so the words
 * somebody records can never drift from the film they are recorded for.
 *   node narration.cjs > narration.md
 */
const { SCENES, DURATION } = require("./script.js");

const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const words = (s) => s.trim().split(/\s+/).length;

const out = [];
out.push("# Neura Chat — 3 minute tour: narration script");
out.push("");
out.push("Generated from `tools/tutorial/script.js`. Do not edit by hand —");
out.push("change the timeline and run `node narration.cjs > narration.md`.");
out.push("");
out.push(`Total run time **${mmss(DURATION)}**. Read at a normal speaking pace;`);
out.push("each scene's words are written to fit the seconds it is on screen.");
out.push("Leave a short breath between scenes.");
out.push("");

for (const lang of [["en", "English"], ["hi", "Hinglish"]]) {
  out.push(`## ${lang[1]}`);
  out.push("");
  out.push("| From | To | Scene | Words | Line |");
  out.push("| --- | --- | --- | --- | --- |");
  for (const scene of SCENES) {
    const copy = scene[lang[0]];
    out.push(
      `| ${mmss(scene.start)} | ${mmss(scene.end)} | ${scene.chapter} | ${words(copy.vo)} | ${copy.vo.replace(/\|/g, "\\|")} |`
    );
  }
  out.push("");
  out.push("### Plain text, for reading aloud");
  out.push("");
  for (const scene of SCENES) {
    out.push(`**${mmss(scene.start)} — ${scene.chapter}**`);
    out.push("");
    out.push(scene[lang[0]].vo);
    out.push("");
  }
}

console.log(out.join("\n"));
