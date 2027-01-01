import { cursorSchema } from "@chia1104/motoko-wire";
import type { StreamItem } from "@chia1104/motoko-wire";
import { asyncIteratorObject, oc, type } from "@orpc/contract";
import * as z from "zod";

import {
  ATTACHMENT_PATH,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
} from "@solyx/agent/attachment";
import { agentModelPickSchema } from "@solyx/agent/providers";
import { agentSessionSetupSchema, approvalModeSchema } from "@solyx/agent/wire";
import type { AgentSession, TakenBackMessage } from "@solyx/agent/wire";
import { timeZoneSchema } from "@solyx/core/schedule";

import { MAX_COMMENT_LENGTH, agentScreenSchema } from "../agent.ts";
import type { AgentUpdate, FileText } from "../agent.ts";
import { localeSchema } from "../settings.ts";

import { deviceOc } from "./access.ts";
import { changesContract } from "./changes.ts";

const idSchema = z.string().min(1);

const textSchema = z.string().trim().min(1).max(20_000);

/** A file a message of a conversation carried, by where its conversation's folder keeps its text. */
const keptFileSchema = z.object({
  id: idSchema,
  path: z.string().regex(ATTACHMENT_PATH),
});

export const agentContract = {
  /** Most recently active first. */
  sessions: deviceOc.output(type<AgentSession[]>()),
  /** Starts on what the user picked before its first message. */
  createSession: deviceOc
    .input(agentSessionSetupSchema)
    .output(type<AgentSession>()),
  /** Stops its run first, if one is going. */
  deleteSession: deviceOc.input(idSchema).output(type<void>()),
  /**
   * The conversation's events after `from`, or from its start, then as they happen, each with the
   * cursor a reader passes back to carry on after it.
   */
  follow: deviceOc
    .input(z.object({ id: idSchema, from: cursorSchema.nullable() }))
    .output(asyncIteratorObject(type<StreamItem>())),
  /**
   * Starts a run, or has the one going on read the message once its calls under way end, and
   * resolves with the id `withdraw` takes it back by until then; its progress arrives through `follow`.
   * `locale` is the app's language, which the agent replies in, and `timeZone` the user's own
   * clock, which the agent is told the time on. Each file in `attachments` is read again as it
   * arrives, as `readAttachment` reads it, so a file the renderer let through may still be refused.
   */
  send: deviceOc
    .input(
      z.object({
        id: idSchema,
        text: textSchema,
        attachments: z
          .array(z.file().max(MAX_ATTACHMENT_BYTES))
          .max(MAX_ATTACHMENTS),
        screen: agentScreenSchema.nullable(),
        locale: localeSchema,
        timeZone: timeZoneSchema,
      })
    )
    .output(type<string>()),
  /** Takes back a message still waiting to be read; `null` once the agent has it. */
  withdraw: deviceOc
    .input(z.object({ id: idSchema, submissionId: idSchema }))
    .output(type<TakenBackMessage | null>()),
  /**
   * The text a message of the conversation carried as a file, a text file's own or what was read
   * of a PDF, as its message's details name its place, for the thread to preview; `null` once the
   * conversation's folder no longer keeps it, as when a command removed it.
   */
  attachmentText: deviceOc
    .input(keptFileSchema)
    .output(type<FileText | null>()),
  /** The text `send` would read of a file, a PDF's among them, for the composer to preview. */
  fileText: deviceOc
    .input(z.file().max(MAX_ATTACHMENT_BYTES))
    .output(type<FileText>()),
  /** Stops the run, and takes back the messages still waiting to be read, oldest first. */
  abort: deviceOc.input(idSchema).output(type<TakenBackMessage[]>()),
  /**
   * Starts a run on the conversation as it stands, without a new message, as after a run that
   * ended without an answer. A device's asks before every call, as its messages do.
   */
  continue: deviceOc.input(idSchema).output(type<void>()),
  /**
   * Summarizes the conversation's older messages, guided by `instructions`, and resolves once the
   * summary is under way; the conversation's events show it go. Stopping the conversation stops it.
   */
  compact: deviceOc
    .input(z.object({ id: idSchema, instructions: textSchema.nullable() }))
    .output(type<void>()),
  /** How many tokens the conversation's next request holds, as the model's provider would count them roughly. */
  contextTokens: deviceOc.input(idSchema).output(type<number>()),
  /** Answers a call waiting for the user to allow it; the agent reads `comment` where they decline it. */
  approve: oc
    .input(
      z.object({
        id: idSchema,
        toolCallId: idSchema,
        approved: z.boolean(),
        comment: z.string().trim().min(1).max(MAX_COMMENT_LENGTH).optional(),
      })
    )
    .output(type<void>()),
  /** Sets whether the conversation's tool calls ask first, from its next call on. */
  setApprovalMode: oc
    .input(z.object({ id: idSchema, mode: approvalModeSchema }))
    .output(type<void>()),
  /** Sets the model the conversation runs on from its next run; `null` parts follow the default. */
  setModel: deviceOc
    .input(z.object({ id: idSchema, pick: agentModelPickSchema }))
    .output(type<void>()),
  /**
   * Whether the conversations' store failed, after which none of them is read or written until
   * the app starts again.
   */
  storeFailed: deviceOc.output(type<boolean>()),
  /** Yields what happens in every conversation that changes what a window shows elsewhere, whichever window or task started it. */
  events: deviceOc.output(asyncIteratorObject(type<AgentUpdate>())),
  /** The conversations' store failed, which `storeFailed` tells from then on. */
  storeFailures: changesContract,
};
