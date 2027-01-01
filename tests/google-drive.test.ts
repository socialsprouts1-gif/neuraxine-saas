import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  FOLDER_TYPE,
  baseName,
  driveConfigFrom,
  driveContentUrl,
  driveFileRole,
  driveFolderId,
  folderListUrl,
  toDriveFiles,
} from "../src/lib/google-drive.ts";
import { photoPlan, videoProblem } from "../src/lib/assistant-media.ts";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";

test("the connection is only on when all three values are set", () => {
  assert.equal(driveConfigFrom({}), null);
  assert.equal(driveConfigFrom({ GOOGLE_DRIVE_CLIENT_ID: "a", GOOGLE_DRIVE_API_KEY: "b" }), null);
  assert.deepEqual(
    driveConfigFrom({ GOOGLE_DRIVE_CLIENT_ID: " a ", GOOGLE_DRIVE_API_KEY: "b", GOOGLE_DRIVE_APP_ID: "123" }),
    { clientId: "a", apiKey: "b", appId: "123" }
  );
});

test("each picked file goes where it belongs", () => {
  assert.equal(driveFileRole(FOLDER_TYPE), "folder");
  assert.equal(driveFileRole("image/heic"), "photo");
  assert.equal(driveFileRole("video/mp4"), "video");
  assert.equal(driveFileRole("application/pdf"), "document");
  assert.equal(driveFileRole("application/vnd.google-apps.document"), "document");
  assert.equal(driveFileRole("text/plain"), "document");
  assert.equal(driveFileRole("application/zip"), "unsupported");
});

test("Google files are read through their text export, other files downloaded", () => {
  assert.equal(
    driveContentUrl({ id: ID, mimeType: "application/vnd.google-apps.document" }),
    `https://www.googleapis.com/drive/v3/files/${ID}/export?mimeType=text%2Fplain`
  );
  assert.equal(
    driveContentUrl({ id: ID, mimeType: "application/vnd.google-apps.spreadsheet" }),
    `https://www.googleapis.com/drive/v3/files/${ID}/export?mimeType=text%2Fcsv`
  );
  assert.equal(
    driveContentUrl({ id: ID, mimeType: "image/jpeg" }),
    `https://www.googleapis.com/drive/v3/files/${ID}?alt=media&supportsAllDrives=true`
  );
});

test("a folder link gives its id, and listing it cannot be turned into another query", () => {
  assert.equal(driveFolderId(`https://drive.google.com/drive/folders/${ID}?usp=sharing`), ID);
  assert.equal(driveFolderId(`https://drive.google.com/drive/u/0/folders/${ID}`), ID);
  assert.equal(driveFolderId(`https://drive.google.com/file/d/${ID}/view`), null);
  assert.equal(driveFolderId("https://example.com/folders/abc"), null);
  const url = new URL(folderListUrl("abc' or 'x"));
  assert.equal(url.searchParams.get("q"), "'abcorx' in parents and trashed = false");
});

test("Drive's file list is read safely", () => {
  assert.deepEqual(toDriveFiles(null), []);
  assert.deepEqual(
    toDriveFiles({ files: [{ id: "a", name: "Front.jpg", mimeType: "image/jpeg", size: "2048" }, { name: "no id" }] }),
    [{ id: "a", name: "Front.jpg", mimeType: "image/jpeg", size: 2048 }]
  );
  assert.equal(baseName("IMG_2201.jpeg"), "IMG_2201");
  assert.equal(baseName("Price list"), "Price list");
});

test("photos are shrunk or converted instead of refused; unplayable videos are explained", () => {
  assert.equal(photoPlan("image/jpeg", 2_000_000), "keep");
  assert.equal(photoPlan("image/jpeg", 9_000_000), "convert");
  assert.equal(photoPlan("image/webp", 300_000), "convert");
  assert.equal(photoPlan("image/heic", 300_000), "convert");
  assert.equal(videoProblem("a.mp4", "video/mp4", 5_000_000), null);
  assert.match(videoProblem("a.mov", "video/quicktime", 5_000_000) ?? "", /iPhone \.mov/);
  assert.match(videoProblem("b.mp4", "video/mp4", 30_000_000) ?? "", /over 16 MB/);
});
