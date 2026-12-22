import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_ACCEPT,
  attachmentKey,
  classifyAttachment,
  validateAttachments,
} from "./attachments";

function makeFile(name: string, type: string, bytes = 10): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

const MB = 1024 * 1024;

describe("attachmentKey", () => {
  it("is stable per File object and distinct for equivalent files", () => {
    const first = makeFile("a.png", "image/png");
    const second = makeFile("a.png", "image/png");

    expect(attachmentKey(first)).toBe(attachmentKey(first));
    expect(attachmentKey(first)).not.toBe(attachmentKey(second));
  });
});

describe("classifyAttachment", () => {
  it("classifies images by MIME", () => {
    expect(classifyAttachment(makeFile("a.png", "image/png"))).toBe("image");
    expect(classifyAttachment(makeFile("a.jpg", "image/jpeg"))).toBe("image");
  });

  it("classifies PDF by MIME or extension", () => {
    expect(classifyAttachment(makeFile("a.pdf", "application/pdf"))).toBe("pdf");
    // Some browsers report an empty type for PDFs — fall back to extension.
    expect(classifyAttachment(makeFile("a.pdf", ""))).toBe("pdf");
  });

  it("classifies text/code, including code files with empty/wrong MIME", () => {
    expect(classifyAttachment(makeFile("a.txt", "text/plain"))).toBe("text");
    expect(classifyAttachment(makeFile("a.json", "application/json"))).toBe("text");
    // .ts reports video/mp2t in some browsers; extension wins.
    expect(classifyAttachment(makeFile("a.ts", "video/mp2t"))).toBe("text");
    expect(classifyAttachment(makeFile("main.rs", ""))).toBe("text");
    expect(classifyAttachment(makeFile("notebook.ipynb", ""))).toBe("text");
    // Windows/Excel tags .csv as application/vnd.ms-excel — extension wins.
    expect(classifyAttachment(makeFile("data.csv", "application/vnd.ms-excel"))).toBe("text");
  });

  it("classifies office, archives, and every other type", () => {
    const pptx = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    expect(classifyAttachment(makeFile("deck.pptx", pptx))).toBe("office");
    expect(classifyAttachment(makeFile("deck.pptx", ""))).toBe("office");
    expect(classifyAttachment(makeFile("a.xls", "application/vnd.ms-excel"))).toBe("office");
    expect(classifyAttachment(makeFile("a.zip", "application/zip"))).toBe("archive");
    expect(classifyAttachment(makeFile("a.zip", ""))).toBe("archive");
    expect(classifyAttachment(makeFile("a.bin", "application/octet-stream"))).toBe("file");
    expect(classifyAttachment(makeFile("a.mp4", "video/mp4"))).toBe("file");
    expect(classifyAttachment(makeFile("a.mov", "video/quicktime"))).toBe("file");
  });
});

describe("validateAttachments", () => {
  it("accepts supported files", () => {
    const files = [makeFile("a.png", "image/png"), makeFile("a.pdf", "application/pdf")];
    const { accepted, errors } = validateAttachments(files);
    expect(accepted).toHaveLength(2);
    expect(errors).toHaveLength(0);
  });

  it("has no type limit: a video is accepted", () => {
    const clip = makeFile("a.mp4", "video/mp4");
    const { accepted, errors } = validateAttachments([clip]);
    expect(accepted).toEqual([clip]);
    expect(errors).toHaveLength(0);
  });

  it("has no size limit: a 200 MB image is accepted", () => {
    const bigImage = makeFile("huge.png", "image/png", 200 * MB);
    const { accepted, errors } = validateAttachments([bigImage]);
    expect(accepted).toEqual([bigImage]);
    expect(errors).toHaveLength(0);
  });

  it("accepts a mixed batch whole", () => {
    const ok = makeFile("a.png", "image/png");
    const clip = makeFile("a.mp4", "video/mp4");
    const bigPdf = makeFile("big.pdf", "application/pdf", 200 * MB);
    const { accepted, errors } = validateAttachments([ok, clip, bigPdf]);
    expect(accepted).toEqual([ok, clip, bigPdf]);
    expect(errors).toHaveLength(0);
  });

  it("any file type attaches: the pickers offer every file and reject none", () => {
    // November behaviour stays (infra#806): no type limits. An empty `accept`
    // is what makes the OS chooser list every file; validation then lets each
    // one through, whatever its MIME type or extension.
    expect(ATTACHMENT_ACCEPT).toBe("");
    const odd = [
      makeFile("plan.dwg", "application/acad"),
      makeFile("disk.iso", "application/x-iso9660-image"),
      makeFile("notes", ""),
      makeFile("dump.sql", ""),
      makeFile("ring.wav", "audio/wav"),
      makeFile("clip.webm", "video/webm"),
      makeFile("font.woff2", "font/woff2"),
      makeFile("app.apk", "application/vnd.android.package-archive"),
      makeFile("db.sqlite", "application/vnd.sqlite3"),
      makeFile("model.bin", "application/octet-stream"),
    ];
    const { accepted, errors } = validateAttachments(odd);
    expect(accepted).toEqual(odd);
    expect(errors).toEqual([]);
  });
});
