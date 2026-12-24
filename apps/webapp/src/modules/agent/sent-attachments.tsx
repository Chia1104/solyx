import { useMemo, useState } from "react";

import type { StoredImage } from "@chia1104/motoko-wire";
import { Tooltip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "react-aria-components";
import { useTranslation } from "react-i18next";

import { AttachmentKind, PDF_TYPE } from "@solyx/agent/attachment";
import type { AttachmentView } from "@solyx/agent/attachment";

import { orpc } from "../../app/rpc.ts";

import {
  AttachmentPreview,
  FileMedia,
  ImagePreview,
  PreviewQuery,
  TextPreview,
  useFileDescription,
} from "./attachment-preview.tsx";

const TOOLTIP_DELAY = 300;

/** What a sent file is, from the type its message names. */
const sentKind = (mimeType: string): AttachmentKind => {
  if (mimeType === PDF_TYPE) return AttachmentKind.Pdf;

  return mimeType.startsWith("image/")
    ? AttachmentKind.Image
    : AttachmentKind.Text;
};

/**
 * A sent image as its message keeps it, scaled for the model, which is the one copy kept of it;
 * none where the message holds it only by reference.
 */
function useImageBlob(image: StoredImage | undefined) {
  return useMemo(
    () =>
      image && "data" in image
        ? new Blob(
            [Uint8Array.from(atob(image.data), (char) => char.charCodeAt(0))],
            { type: image.mimeType }
          )
        : undefined,
    [image]
  );
}

function FileGone() {
  const { t } = useTranslation();

  return <p className="text-sm text-muted">{t("agent.attachments.gone")}</p>;
}

// Read only once the preview opens, since a long file's text is kept apart from its message.
function SentTextPreview({
  sessionId,
  path,
  pdf,
}: {
  sessionId: string;
  path: string;
  pdf: boolean;
}) {
  const query = useQuery(
    orpc.agent.attachmentText.queryOptions({
      input: { id: sessionId, path },
      // What a message carried never changes.
      staleTime: Number.POSITIVE_INFINITY,
    })
  );

  return (
    <PreviewQuery query={query}>
      {(text) => (text ? <TextPreview {...text} pdf={pdf} /> : <FileGone />)}
    </PreviewQuery>
  );
}

/**
 * One file a sent message carried, as its picture alone: resting the pointer on it names it, and
 * pressing it opens it.
 */
function SentFile({
  sessionId,
  attachment,
  image,
}: {
  sessionId: string;
  attachment: AttachmentView;
  /** The message's image this file became, where it is an image. */
  image: StoredImage | undefined;
}) {
  const { t } = useTranslation();
  const describe = useFileDescription();
  const [previewing, setPreviewing] = useState(false);
  const blob = useImageBlob(image);

  const kind = sentKind(attachment.mimeType);
  const description = describe(attachment.mimeType, attachment.size);

  let preview;

  if (kind === AttachmentKind.Image) {
    preview = <ImagePreview blob={blob} name={attachment.name} />;
  } else if (attachment.path === undefined) {
    preview = <FileGone />;
  } else {
    preview = (
      <SentTextPreview
        sessionId={sessionId}
        path={attachment.path}
        pdf={kind === AttachmentKind.Pdf}
      />
    );
  }

  return (
    <li>
      <Tooltip delay={TOOLTIP_DELAY}>
        <Button
          aria-label={t("agent.attachments.preview", {
            name: attachment.name,
          })}
          className="flex size-12 cursor-pointer items-center justify-center overflow-hidden sheet text-muted outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent"
          onPress={() => setPreviewing(true)}>
          <FileMedia kind={kind} blob={blob} />
        </Button>
        <Tooltip.Content className="flex max-w-64 flex-col">
          <span className="truncate font-medium">{attachment.name}</span>
          <span className="text-muted">{description}</span>
        </Tooltip.Content>
      </Tooltip>
      <AttachmentPreview
        name={attachment.name}
        description={description}
        isOpen={previewing}
        onClose={() => setPreviewing(false)}>
        {preview}
      </AttachmentPreview>
    </li>
  );
}

/**
 * The files a sent message carried, as their pictures above its text. Its images are its image
 * files, in their order.
 */
export function SentAttachments({
  sessionId,
  attachments,
  images,
}: {
  sessionId: string;
  attachments: readonly AttachmentView[];
  images: readonly StoredImage[];
}) {
  const { t } = useTranslation();
  let imageAt = 0;

  return (
    <ul
      aria-label={t("agent.context.attachments")}
      className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
      {attachments.map((attachment, index) => (
        <SentFile
          // A message's files never change, so where each stands among them names it.
          key={index}
          sessionId={sessionId}
          attachment={attachment}
          image={
            sentKind(attachment.mimeType) === AttachmentKind.Image
              ? images[imageAt++]
              : undefined
          }
        />
      ))}
    </ul>
  );
}
