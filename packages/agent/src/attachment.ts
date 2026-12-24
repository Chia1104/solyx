/**
 * What a message may carry beside its text, and the reading of a file that says whether it may.
 * It imports nothing from pi or Node, so the renderer refuses a file before sending it, and the
 * host again as it arrives, on the same rules.
 */

import * as z from "zod";

/** The most files one message carries. */
export const MAX_ATTACHMENTS = 5;

/** The largest file a message carries, before an image is scaled to fit its model. */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/**
 * The most text a file carries inside its message, since the model reads all of it with every
 * request; a longer file's text the agent reads a part at a time with `read_attachment`.
 */
export const MAX_TEXT_ATTACHMENT_BYTES = 100 * 1024;

/**
 * The most pixels an image may hold, since scaling it decodes every pixel first: a few megabytes
 * of PNG can declare billions of them.
 */
export const MAX_IMAGE_PIXELS = 50_000_000;

/** The images a message carries to its model, told apart by their first bytes rather than their names. */
export const AttachmentImageType = {
  Png: "image/png",
  Jpeg: "image/jpeg",
  Gif: "image/gif",
  Webp: "image/webp",
} as const;

export type AttachmentImageType =
  (typeof AttachmentImageType)[keyof typeof AttachmentImageType];

export const AttachmentKind = {
  Image: "image",
  Text: "text",
  /** A PDF, which the host reads the text of. */
  Pdf: "pdf",
} as const;

export type AttachmentKind =
  (typeof AttachmentKind)[keyof typeof AttachmentKind];

/** A file a user message carried, as the thread lists it. */
export const attachmentViewSchema = z.object({
  name: z.string(),
  /**
   * Where the conversation's folder keeps the text the agent reads of it, a text file's own or a
   * PDF's; an image is kept only as its message carries it.
   */
  path: z.string().optional(),
  /** The type the app read from its bytes. */
  mimeType: z.string(),
  /** Bytes as attached, before an image was scaled to fit the model. */
  size: z.number(),
});

export type AttachmentView = z.infer<typeof attachmentViewSchema>;

/** What a message shows of itself in the thread, beside its text and images: the files it carried. */
export const messageDetailsSchema = z.object({
  attachments: z.array(attachmentViewSchema),
});

export type MessageDetails = z.infer<typeof messageDetailsSchema>;

export const PDF_TYPE = "application/pdf";

/** Where the host keeps a file a message carried, in its conversation's folder, and nowhere else. */
export const ATTACHMENT_PATH = /^attachments\/\d+\/[^/\\.][^/\\]*$/;

/** A file read for a message: an image the model sees, text it reads, or a PDF whose text it reads. */
export type ReadAttachment = {
  name: string;
  size: number;
} & (
  | {
      kind: typeof AttachmentKind.Image;
      mimeType: AttachmentImageType;
      data: Uint8Array;
    }
  | { kind: typeof AttachmentKind.Text; mimeType: string; text: string }
  | {
      kind: typeof AttachmentKind.Pdf;
      mimeType: typeof PDF_TYPE;
      data: Uint8Array;
    }
);

/** Why a file cannot ride with a message. */
export const AttachmentRefusal = {
  TooLarge: "too-large",
  /** Neither an image the model takes, a PDF nor text. */
  Unsupported: "unsupported",
  /** An image of more pixels than it is safe to decode. */
  TooManyPixels: "too-many-pixels",
  /** A private key or a certificate, which would be kept with the conversation and its backups. */
  Secret: "secret",
} as const;

export type AttachmentRefusal =
  (typeof AttachmentRefusal)[keyof typeof AttachmentRefusal];

const REFUSAL_TEXT: Record<AttachmentRefusal, string> = {
  [AttachmentRefusal.TooLarge]: `is larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`,
  [AttachmentRefusal.Unsupported]:
    "is neither a PNG, JPEG, GIF or WebP image, a PDF nor text",
  [AttachmentRefusal.TooManyPixels]: `holds more than ${MAX_IMAGE_PIXELS / 1_000_000} million pixels`,
  [AttachmentRefusal.Secret]: "holds a private key or a certificate",
};

export class AttachmentRefused extends Error {
  readonly file: string;
  readonly reason: AttachmentRefusal;

  constructor(file: string, reason: AttachmentRefusal) {
    super(`${file} ${REFUSAL_TEXT[reason]}, so it cannot be attached`);
    this.name = "AttachmentRefused";
    this.file = file;
    this.reason = reason;
  }
}

const startsWith = (bytes: Uint8Array, signature: readonly number[]) =>
  signature.every((byte, at) => bytes[at] === byte);

const IMAGE_SIGNATURES: readonly [
  AttachmentImageType,
  (bytes: Uint8Array) => boolean,
][] = [
  [
    AttachmentImageType.Png,
    (bytes) =>
      startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  ],
  [AttachmentImageType.Jpeg, (bytes) => startsWith(bytes, [0xff, 0xd8, 0xff])],
  [
    AttachmentImageType.Gif,
    (bytes) => startsWith(bytes, [0x47, 0x49, 0x46, 0x38]),
  ],
  [
    AttachmentImageType.Webp,
    (bytes) =>
      startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
      startsWith(bytes.subarray(8), [0x57, 0x45, 0x42, 0x50]),
  ],
];

const view = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

// JPEG's start-of-frame markers, which carry its size; the others in their range do not.
const JPEG_FRAMES = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function jpegSize(bytes: Uint8Array) {
  const data = view(bytes);

  // Segments follow the start of image, each a marker and, but for a few, its length.
  for (let at = 2; at + 9 < bytes.byteLength;) {
    if (bytes[at] !== 0xff) return undefined;

    const marker = bytes[at + 1];

    if (marker === 0xff) {
      at += 1;
    } else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2;
    } else if (JPEG_FRAMES.has(marker)) {
      return {
        height: data.getUint16(at + 5),
        width: data.getUint16(at + 7),
      };
    } else {
      at += 2 + data.getUint16(at + 2);
    }
  }

  return undefined;
}

function webpSize(bytes: Uint8Array) {
  const data = view(bytes);

  switch (ascii(bytes, 12, 4)) {
    case "VP8 ":
      return {
        width: data.getUint16(26, true) & 0x3fff,
        height: data.getUint16(28, true) & 0x3fff,
      };
    case "VP8L": {
      const bits = data.getUint32(21, true);

      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >>> 14) & 0x3fff) + 1,
      };
    }

    case "VP8X":
      // Two 24-bit fields, the last ending at the header's thirtieth byte.
      return {
        width: (data.getUint16(24, true) | (bytes[26] << 16)) + 1,
        height: (data.getUint16(27, true) | (bytes[29] << 16)) + 1,
      };
    default:
      return undefined;
  }
}

/** An image's size as its header declares it, read before anything decodes it. */
export function imageSize(
  bytes: Uint8Array,
  type: AttachmentImageType
): { width: number; height: number } | undefined {
  // Each header's size sits within its first 30 bytes; JPEG's is found by walking its segments.
  if (bytes.byteLength < 30) return undefined;

  const data = view(bytes);

  switch (type) {
    case AttachmentImageType.Png:
      return { width: data.getUint32(16), height: data.getUint32(20) };
    case AttachmentImageType.Gif:
      return {
        width: data.getUint16(6, true),
        height: data.getUint16(8, true),
      };
    case AttachmentImageType.Jpeg:
      return jpegSize(bytes);
    case AttachmentImageType.Webp:
      return webpSize(bytes);
  }
}

// PEM's armour, OpenSSH's and PuTTY's keys; a binary key or certificate never reads as text.
const SECRET =
  /-----BEGIN [A-Z0-9 ]*(?:PRIVATE KEY|CERTIFICATE)-----|PuTTY-User-Key-File-/;

const TEXT_TYPES = new Map([
  ["csv", "text/csv"],
  ["tsv", "text/tab-separated-values"],
  ["md", "text/markdown"],
  ["markdown", "text/markdown"],
  ["json", "application/json"],
]);

// What a path, a shell or the attachment's tag would read as more than a name.
const UNSAFE = '"<>\\/:*?|';

// A PDF's header may follow up to a kilobyte of anything.
const PDF_HEADER = "%PDF-";

const PDF_HEADER_WITHIN = 1024;

const isPdf = (bytes: Uint8Array) =>
  new TextDecoder("latin1")
    .decode(bytes.subarray(0, PDF_HEADER_WITHIN))
    .includes(PDF_HEADER);

/** Text in UTF-8 without a NUL, or `undefined`. */
function textOf(bytes: Uint8Array) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);

    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}

/**
 * A file's name as the conversation's folder keeps it and the model reads it: a name alone, with
 * nothing a path, a shell or the tag around it would read as more.
 */
export function attachmentName(name: string) {
  const cleaned = [...name.normalize("NFC")]
    .map((character) =>
      character < " " || character === "\u007f" || UNSAFE.includes(character)
        ? "_"
        : character
    )
    .join("")
    .replace(/^[.\s]+/, "")
    .trim()
    .slice(0, 120);

  return cleaned || "attachment";
}

/** Reads a file for a message, or throws `AttachmentRefused` with why it cannot ride with one. */
export function readAttachment(
  name: string,
  bytes: Uint8Array
): ReadAttachment {
  const kept = attachmentName(name);

  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentRefused(kept, AttachmentRefusal.TooLarge);
  }

  const image = IMAGE_SIGNATURES.find(([, matches]) => matches(bytes));

  if (image) {
    const size = imageSize(bytes, image[0]);

    if (!size) throw new AttachmentRefused(kept, AttachmentRefusal.Unsupported);

    if (size.width * size.height > MAX_IMAGE_PIXELS) {
      throw new AttachmentRefused(kept, AttachmentRefusal.TooManyPixels);
    }

    return {
      kind: AttachmentKind.Image,
      name: kept,
      size: bytes.byteLength,
      mimeType: image[0],
      data: bytes,
    };
  }

  if (isPdf(bytes)) {
    return {
      kind: AttachmentKind.Pdf,
      name: kept,
      size: bytes.byteLength,
      mimeType: PDF_TYPE,
      data: bytes,
    };
  }

  const text = textOf(bytes);

  if (text === undefined) {
    throw new AttachmentRefused(kept, AttachmentRefusal.Unsupported);
  }

  if (SECRET.test(text)) {
    throw new AttachmentRefused(kept, AttachmentRefusal.Secret);
  }

  const extension = kept.includes(".")
    ? kept.slice(kept.lastIndexOf(".") + 1).toLowerCase()
    : "";

  return {
    kind: AttachmentKind.Text,
    name: kept,
    size: bytes.byteLength,
    mimeType: TEXT_TYPES.get(extension) ?? "text/plain",
    text,
  };
}

// Some fonts map CJK characters to their radicals' code points (⽑ for 毛), which read the same but
// match nothing a search or a quote holds.
const RADICALS = /[\u2e80-\u2fdf]/g;

/** A PDF's text as a message and `read_attachment` give it: each page under its number. */
export function pdfText(pages: readonly string[]) {
  return pages
    .map(
      (page, at) =>
        `[page ${at + 1}]\n${page.replace(RADICALS, (radical) => radical.normalize("NFKC")).trim()}`
    )
    .join("\n\n");
}
