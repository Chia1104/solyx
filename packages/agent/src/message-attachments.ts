import type { Image } from "@chia1104/motoko-core";
import type {
  ImageLimits,
  ImageProcessor,
} from "@earendil-works/pi-durable/tools";

import { AttachmentKind, MAX_TEXT_ATTACHMENT_BYTES } from "./attachment.ts";
import type { MessageDetails, ReadAttachment } from "./attachment.ts";
import { attachmentsText } from "./transcript.ts";
import type { MessageAttachment } from "./transcript.ts";

/**
 * A file a message carries, where the host keeps it in the conversation's folder. A PDF comes as
 * the text the host read of it, with how many pages it has.
 */
export type AgentAttachment = Exclude<
  ReadAttachment,
  { kind: typeof AttachmentKind.Pdf }
> & {
  /** Where the conversation's folder keeps its text; an image's one copy rides in its message. */
  path?: string;
  pages?: number;
};

/** What the model a message goes to takes of images. */
export interface ImageTaker {
  /** The model's name, which a refusal gives. */
  name: string;
  images: boolean;
  limits: ImageLimits;
  maxPerMessage?: number;
}

const encoder = new TextEncoder();

/** Text short enough to carry inside its message, or else how long it is, for `read_attachment`. */
const carriedText = (text: string) =>
  encoder.encode(text).byteLength <= MAX_TEXT_ATTACHMENT_BYTES
    ? { text }
    : { characters: text.length };

/**
 * A message's files as the model takes them. An image is refused for a model that reads none,
 * rather than handed it as a placeholder the user would take for the image.
 */
export async function messageAttachments(
  attachments: readonly AgentAttachment[],
  model: ImageTaker,
  processor: ImageProcessor | undefined
): Promise<MessageAttachment[]> {
  const images = attachments.filter(
    (attachment) => attachment.kind === AttachmentKind.Image
  ).length;

  if (images > 0 && !model.images) {
    throw new Error(
      `${model.name} cannot read images, so pick a model that can before attaching one`
    );
  }

  const most = model.maxPerMessage;

  if (most !== undefined && images > most) {
    throw new Error(`${model.name} reads at most ${most} images a message`);
  }

  const carried: MessageAttachment[] = [];

  // One image at a time, since each decodes every pixel it holds before it is scaled.
  for (const attachment of attachments) {
    const { name, path, mimeType, size } = attachment;

    if (attachment.kind === AttachmentKind.Text) {
      carried.push({
        kind: attachment.kind,
        name,
        path,
        mimeType,
        size,
        pages: attachment.pages,
        ...carriedText(attachment.text),
      });

      continue;
    }

    const prepared = await processor?.prepare(
      attachment.data,
      mimeType,
      model.limits
    );

    if (!prepared) {
      throw new Error(`${attachment.name} could not be read as an image`);
    }

    carried.push({
      kind: attachment.kind,
      name,
      mimeType,
      size,
      image: {
        type: "image",
        data: prepared.data,
        mimeType: prepared.mimeType,
      },
    });
  }

  return carried;
}

/** What the model reads after a message's own text, each part under a tag that says what it is. */
export const messageContext = (
  context: string,
  attachments: readonly MessageAttachment[]
) =>
  Object.entries({
    app_context: context,
    attachments: attachmentsText(attachments),
  })
    .filter(([, text]) => text !== "")
    .map(([tag, text]) => `<${tag}>\n${text}\n</${tag}>`)
    .join("\n");

/** The files a message lists in its thread. */
export const messageDetails = (
  attachments: readonly MessageAttachment[]
): MessageDetails => ({
  attachments: attachments.map(({ name, mimeType, size, path }) => ({
    name,
    mimeType,
    size,
    ...(path !== undefined && { path }),
  })),
});

/** The images that ride in the message itself. */
export const messageImages = (
  attachments: readonly MessageAttachment[]
): Image[] =>
  attachments.flatMap((attachment) =>
    attachment.kind === AttachmentKind.Image
      ? [
          // SAFETY: the host's image processor encodes only the types models take.
          {
            mimeType: attachment.image.mimeType as Image["mimeType"],
            data: attachment.image.data,
          },
        ]
      : []
  );
