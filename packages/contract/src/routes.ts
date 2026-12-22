// Every route of the API. apps/api implements them; nothing else is served under /v1.
import { createRoute, z } from "@hono/zod-openapi";
import {
  ApiKey, Ask, AskEvent, Chat, ChatDetail, ContextRequest, CreateApiKey, CreatedApiKey, CreatedMachineClient, CreatedRecording, CreatedWebhook, CreateMachineClient, CreateRecording, CreateWebhook, Dictation, DictationAudioUrl, MachineClient, PutDictation, ReportFailure, ErrorBody, FinalTranscript, LiveAck, LiveBatch, Match, Me, Meeting, MeetingDetail, NameSpeaker, Notes, Page,
  ReaderProfiles, Recording, SearchHit, StreamEvent, Transcript, Track, TrackUrl, UpdateMeeting, MoveRecording, PutShare, Share, Shared, WebhookEndpoint,
} from "./schemas";
import type { Scope } from "./scopes";

const json = <T extends z.ZodTypeAny>(schema: T, description: string) => ({ content: { "application/json": { schema } }, description });
const errors = { 401: json(ErrorBody, "Missing or invalid token"), 403: json(ErrorBody, "Token lacks a required scope") };
const notFound = { 404: json(ErrorBody, "Not found in this workspace") };
const body = <T extends z.ZodTypeAny>(schema: T) => ({ body: { content: { "application/json": { schema } }, required: true } });
const id = z.object({ id: z.string().uuid() });
/** Scopes a route requires, read by the API's auth middleware. */
const needs = (...scopes: Scope[]) => ({ security: [{ oauth2: scopes }], "x-scopes": scopes, "x-upload": false });
/** A route a recorder sends a recording on: the scopes above, or an upload token for the recording in the path. */
const sends = (...scopes: Scope[]) => ({ ...needs(...scopes), "x-upload": true });

export const getMe = createRoute({
  method: "get", path: "/v1/me", operationId: "getMe", tags: ["identity"],
  summary: "Who the token is", description: "An upload token may ask too, to check it works.", ...sends(),
  responses: { 200: json(Me, "The token's subject, workspace and scopes"), ...errors },
});

export const listMeetings = createRoute({
  method: "get", path: "/v1/meetings", operationId: "listMeetings", tags: ["meetings"],
  summary: "Meetings of the workspace, newest first", ...needs("meetings:read"),
  request: {
    query: z.object({
      limit: z.coerce.number().int().min(1).max(200).default(50),
      cursor: z.string().optional().openapi({ description: "`next` from the previous page" }),
      from: z.string().datetime({ offset: true }).optional().openapi({ description: "Meetings starting at or after" }),
      to: z.string().datetime({ offset: true }).optional().openapi({ description: "Meetings starting before" }),
    }),
  },
  responses: { 200: json(Page(Meeting), "A page of meetings"), ...errors },
});

export const search = createRoute({
  method: "get", path: "/v1/search", operationId: "search", tags: ["meetings"],
  summary: "Find what was said or noted, and meetings by title or by who was in them",
  description: "Full-text search over the workspace's meeting notes, transcripts (live and final), meeting titles and attendees, best match first: titles, then notes, then transcript lines, then attendees. Words match in any language, without case or accents (\"reuniao\" finds \"reunião\"), and from their start when they have 4 letters or more (\"preço\" finds \"preços\"). A transcript (or a recording's notes) matches when it has every word; within it, each line (or part of the notes) with any of them is a hit, those with all of them first. Hits are lines and parts, not meetings: several can come from one meeting.",
  ...needs("meetings:read", "transcripts:read"),
  request: {
    query: z.object({
      q: z.string().trim().min(1).max(500).openapi({ description: 'Words to find. "Quoted words" match as a phrase, -word excludes, `or` between words matches either', example: "publishing real-time" }),
      limit: z.coerce.number().int().min(1).max(100).default(20),
      cursor: z.string().optional().openapi({ description: "`next` from the previous page" }),
      from: z.string().datetime({ offset: true }).optional().openapi({ description: "Only meetings starting at or after" }),
      to: z.string().datetime({ offset: true }).optional().openapi({ description: "Only meetings starting before" }),
      meeting_id: z.string().uuid().optional().openapi({ description: "Only within this meeting" }),
    }),
  },
  responses: { 200: json(Page(SearchHit), "A page of hits, best first"), ...errors },
});

export const getMeeting = createRoute({
  method: "get", path: "/v1/meetings/{id}", operationId: "getMeeting", tags: ["meetings"],
  summary: "A meeting with its recordings", ...needs("meetings:read"),
  request: { params: id },
  responses: { 200: json(MeetingDetail, "The meeting"), ...errors, ...notFound },
});

export const meetingContext = createRoute({
  method: "post", path: "/v1/meetings/context", operationId: "meetingContext", tags: ["recorder"],
  summary: "What a call that just started could be", description: "The recorder asks this when a meeting app takes the microphone. Meetings with the same call link near that time come first, then the caller's meetings at that time.",
  ...needs("meetings:read"),
  request: body(ContextRequest),
  responses: { 200: json(z.object({ matches: z.array(Match) }), "Candidate meetings, best first"), ...errors },
});

export const createRecording = createRoute({
  method: "post", path: "/v1/recordings", operationId: "createRecording", tags: ["recorder"],
  summary: "Start a recording", description: "Idempotent by `id`. Without `meeting_id`, a meeting is created from the call's link, app and title. With `upload`, also a token for a desktop app to send it (asked again, a fresh one).",
  ...needs("meetings:write"),
  request: body(CreateRecording),
  responses: { 200: json(CreatedRecording, "The recording"), ...errors, ...notFound },
});

export const getRecording = createRoute({
  method: "get", path: "/v1/recordings/{id}", operationId: "getRecording", tags: ["recordings"],
  summary: "A recording", description: "An upload token reads its own recording.", ...sends("meetings:read"),
  request: { params: id },
  responses: { 200: json(Recording, "The recording"), ...errors, ...notFound },
});

export const appendLive = createRoute({
  method: "post", path: "/v1/recordings/{id}/live", operationId: "appendLive", tags: ["recorder"],
  summary: "Append live transcript segments", description: "A batch past what is held is not stored: the answer tells the recorder where to resend from. After the final transcript, batches are ignored.",
  ...sends("meetings:write"),
  request: { params: id, ...body(LiveBatch) },
  responses: { 200: json(LiveAck, "How many segments are held"), ...errors, ...notFound },
});

export const putTranscript = createRoute({
  method: "put", path: "/v1/recordings/{id}/transcript", operationId: "putTranscript", tags: ["recorder"],
  summary: "Deliver the final transcript", description: "Replaces the live draft and ends the recording.",
  ...sends("meetings:write"),
  request: { params: id, ...body(FinalTranscript) },
  responses: { 200: json(Transcript, "The stored transcript"), ...errors, ...notFound },
});

export const getTranscript = createRoute({
  method: "get", path: "/v1/recordings/{id}/transcript", operationId: "getTranscript", tags: ["recordings"],
  summary: "A recording's transcript (live or final)", ...needs("transcripts:read"),
  request: { params: id },
  responses: { 200: json(Transcript, "The transcript"), ...errors, ...notFound },
});

export const nameSpeaker = createRoute({
  method: "patch", path: "/v1/recordings/{id}/transcript/speakers", operationId: "nameSpeaker", tags: ["recordings"],
  summary: "Name a voice of the transcript, by hand", description: "Sets `source: user`; a final transcript delivered again keeps it. A label no segment has is not found.",
  ...needs("meetings:write"),
  request: { params: id, ...body(NameSpeaker) },
  responses: { 200: json(Transcript, "The transcript"), ...errors, ...notFound },
});

export const getNotes = createRoute({
  method: "get", path: "/v1/recordings/{id}/notes", operationId: "getNotes", tags: ["recordings"],
  summary: "A recording's notes: summary, action items, topics",
  description: "Written by a language model from the final transcript, which also names voices it can tell from what was said (`source: llm`). Not found until they are ready (event `notes.ready`), nor when the server has no language model configured.",
  ...needs("transcripts:read"),
  request: { params: id },
  responses: { 200: json(Notes, "The notes"), ...errors, ...notFound },
});

const trackParams = z.object({ id: z.string().uuid(), kind: z.enum(["mix", "mic_hq"]) });
const audio = { "audio/mp4": { schema: z.string().openapi({ format: "binary" }) }, "audio/ogg": { schema: z.string().openapi({ format: "binary" }) }, "audio/flac": { schema: z.string().openapi({ format: "binary" }) } };

export const getShare = createRoute({
  method: "get", path: "/v1/recordings/{id}/share", operationId: "getShare", tags: ["sharing"],
  summary: "A recording's link, when it has one", ...needs("meetings:share"),
  description: "Only for who recorded it. Not found when it isn't shared. Reading the link is sharing too: whoever has it can read the notes.",
  request: { params: id },
  responses: { 200: json(Share, "The link"), ...errors, ...notFound },
});

export const putShare = createRoute({
  method: "put", path: "/v1/recordings/{id}/share", operationId: "putShare", tags: ["sharing"],
  summary: "Share a recording's notes by link", ...needs("meetings:share"),
  description: "Only who recorded it, once the call ended; until its notes are ready, the link says they are coming. Anyone with the link reads the notes, and the transcript when asked for, without an account; never the audio. Called again, it keeps the same link and changes what it shows.",
  request: { params: id, ...body(PutShare) },
  responses: { 200: json(Share, "The link"), ...errors, ...notFound, 409: json(ErrorBody, "The call is going on, or it has no notes") },
});

export const deleteShare = createRoute({
  method: "delete", path: "/v1/recordings/{id}/share", operationId: "deleteShare", tags: ["sharing"],
  summary: "Turn a recording's link off", description: "It stops working at once. Shared again, the recording gets another link.", ...needs("meetings:share"),
  request: { params: id },
  responses: { 204: { description: "Off" }, ...errors, ...notFound },
});

export const getShared = createRoute({
  method: "get", path: "/v1/shared/{token}", operationId: "getShared", tags: ["sharing"],
  summary: "What a link shows", description: "Public: the link is the permission.", "x-public": true,
  request: { params: z.object({ token: z.string().regex(/^[\w-]{20,64}$/) }) },
  responses: { 200: json(Shared, "The shared notes"), 400: json(ErrorBody, "Not a link's token"), 404: json(ErrorBody, "No such link, or it was turned off"), 409: json(ErrorBody, "not_ready: the notes are being written; ask again in a while") },
});

export const putTrack = createRoute({
  method: "put", path: "/v1/recordings/{id}/tracks/{kind}", operationId: "putTrack", tags: ["recorder"],
  summary: "Upload an audio track", description: "`mix`: both channels for playback (AAC). `mic_hq`: the recorder's own microphone at 48 kHz (Opus or FLAC).",
  ...sends("meetings:write"),
  request: { params: trackParams, body: { content: audio, required: true } },
  responses: { 200: json(Track, "The stored track"), 415: json(ErrorBody, "Unsupported audio type"), ...errors, ...notFound },
});

export const getTrack = createRoute({
  method: "get", path: "/v1/recordings/{id}/tracks/{kind}", operationId: "getTrack", tags: ["recordings"],
  summary: "Download an audio track", description: "Redirects to a short-lived URL, or serves the bytes.",
  ...needs("audio:read"),
  request: { params: trackParams },
  responses: { 200: { content: audio, description: "The audio" }, 302: { description: "Short-lived download URL" }, ...errors, ...notFound },
});

export const getTrackUrl = createRoute({
  method: "get", path: "/v1/recordings/{id}/tracks/{kind}/url", operationId: "getTrackUrl", tags: ["recordings"],
  summary: "A short-lived URL for a track", description: "For players that can't send a token (an <audio> element).",
  ...needs("audio:read"),
  request: { params: trackParams },
  responses: { 200: json(TrackUrl, "The URL"), ...errors, ...notFound },
});

export const stopRecording = createRoute({
  method: "post", path: "/v1/recordings/{id}/stop", operationId: "stopRecording", tags: ["recordings"],
  summary: "Ask the recorder to stop", description: "The recorder reads it in its next live batch answer (`stop: true`). An upload token may ask it for its own recording.",
  ...sends("meetings:write"),
  request: { params: id },
  responses: { 200: json(Recording, "The recording"), ...errors, ...notFound },
});

export const stream = createRoute({
  method: "get", path: "/v1/stream", operationId: "stream", tags: ["realtime"],
  summary: "Server-Sent Events of the workspace",
  description: "Each `data:` line is a StreamEvent (`event:` is its type). Filter to one recording with `recording_id`. After a reconnect, read the current state (e.g. the transcript) again, then keep streaming.",
  ...needs("meetings:read"),
  request: { query: z.object({ recording_id: z.string().uuid().optional() }) },
  responses: { 200: { content: { "text/event-stream": { schema: StreamEvent } }, description: "The event stream" }, ...errors },
});

export const updateMeeting = createRoute({
  method: "patch", path: "/v1/meetings/{id}", operationId: "updateMeeting", tags: ["meetings"],
  summary: "Change a meeting (its title)", ...needs("meetings:write"),
  request: { params: id, ...body(UpdateMeeting) },
  responses: { 200: json(Meeting, "The meeting"), ...errors, ...notFound },
});

export const moveRecording = createRoute({
  method: "post", path: "/v1/recordings/{id}/move", operationId: "moveRecording", tags: ["recordings"],
  summary: "Move a recording to another meeting, or to one of its own",
  description: "For a recording linked to the wrong meeting. The meeting it leaves is removed when nothing else is in it.",
  ...needs("meetings:write"),
  request: { params: id, ...body(MoveRecording) },
  responses: { 200: json(Recording, "The recording, in its new meeting"), ...errors, ...notFound },
});

const deleted = { 204: { description: "Deleted, with its transcript and audio" } };

export const deleteRecording = createRoute({
  method: "delete", path: "/v1/recordings/{id}", operationId: "deleteRecording", tags: ["recordings"],
  summary: "Delete a recording", description: "Only who recorded it. Its transcript and audio go with it; a meeting left empty is removed too.",
  ...needs("meetings:write"),
  request: { params: id },
  responses: { ...deleted, ...errors, ...notFound },
});

export const deleteMeeting = createRoute({
  method: "delete", path: "/v1/meetings/{id}", operationId: "deleteMeeting", tags: ["meetings"],
  summary: "Delete a meeting", description: "With all its recordings, transcripts and audio. Only when every recording in it is yours.",
  ...needs("meetings:write"),
  request: { params: id },
  responses: { ...deleted, ...errors, ...notFound },
});

export const createWebhook = createRoute({
  method: "post", path: "/v1/webhooks", operationId: "createWebhook", tags: ["webhooks"],
  summary: "Send the workspace's events to a URL", description: "The same events as /v1/stream, POSTed one by one, signed, retried with backoff for 3 days.",
  ...needs("webhooks:manage"),
  request: body(CreateWebhook),
  responses: { 201: json(CreatedWebhook, "The endpoint, with its signing secret (shown once)"), ...errors },
});

export const listWebhooks = createRoute({
  method: "get", path: "/v1/webhooks", operationId: "listWebhooks", tags: ["webhooks"],
  summary: "The workspace's webhook endpoints", ...needs("webhooks:manage"),
  responses: { 200: json(z.object({ items: z.array(WebhookEndpoint) }), "The endpoints"), ...errors },
});

export const deleteWebhook = createRoute({
  method: "delete", path: "/v1/webhooks/{id}", operationId: "deleteWebhook", tags: ["webhooks"],
  summary: "Stop sending to an endpoint", ...needs("webhooks:manage"),
  request: { params: id },
  responses: { 204: { description: "Removed" }, ...errors, ...notFound },
});

export const readerProfiles = createRoute({
  method: "get", path: "/v1/recorder/profiles", operationId: "readerProfiles", tags: ["recorder"],
  summary: "How to read each call app", description: "Public, no token: a recorder needs it before any recording exists. Answers 304 to a matching If-None-Match.",
  "x-scopes": [], "x-upload": false, "x-public": true,
  responses: { 200: json(ReaderProfiles, "The profiles"), 304: { description: "Unchanged since the ETag sent" } },
});

export const putReaderDump = createRoute({
  method: "put", path: "/v1/recordings/{id}/reader-dumps/{name}", operationId: "putReaderDump", tags: ["recorder"],
  summary: "Send what the call app's window looked like when its reader broke",
  description: "Sent only when the person allows it: the last good snapshot of the call's stage and the one that broke (`<t_ms>-good.json.gz`, `<t_ms>-bad.json.gz`), so the reader profile can be fixed. Gzipped JSON, 4 MB at most, 6 per recording.",
  ...sends("meetings:write"),
  request: {
    params: z.object({ id: z.string().uuid(), name: z.string().regex(/^[0-9]{1,9}-(good|bad)\.json\.gz$/) }),
    body: { content: { "application/gzip": { schema: z.string().openapi({ format: "binary" }) } }, required: true },
  },
  responses: { 204: { description: "Kept" }, 413: json(ErrorBody, "Too large, or too many for this recording"), ...errors, ...notFound },
});

export const reportFailure = createRoute({
  method: "post", path: "/v1/recordings/{id}/failure", operationId: "reportFailure", tags: ["recorder"],
  summary: "The recorder gave up on a recording", description: "Kept on the recording and sent as recording.failed. Reported again, the last one wins; once the recording was uploaded, ignored.",
  ...sends("meetings:write"),
  request: { params: id, ...body(ReportFailure) },
  responses: { 200: json(Recording, "The recording"), ...errors, ...notFound },
});

// Machine credentials: what a backend uses instead of a person's token. Only a workspace's owners and admins, signed
// in themselves (not with a machine credential), manage them.
const admin = { 403: json(ErrorBody, "Token lacks credentials:manage, or isn't a person who is an owner or admin of the workspace") };

export const listApiKeys = createRoute({
  method: "get", path: "/v1/api-keys", operationId: "listApiKeys", tags: ["credentials"],
  summary: "The workspace's API keys", ...needs("credentials:manage"),
  responses: { 200: json(z.object({ items: z.array(ApiKey) }), "Keys, newest first, revoked ones included"), ...errors, ...admin },
});

export const createApiKey = createRoute({
  method: "post", path: "/v1/api-keys", operationId: "createApiKey", tags: ["credentials"],
  summary: "Create an API key", description: "A long-lived Bearer token for a backend, in this workspace, with these scopes. The key is shown once.",
  ...needs("credentials:manage"),
  request: body(CreateApiKey),
  responses: { 201: json(CreatedApiKey, "The key, shown once"), ...errors, ...admin },
});

export const revokeApiKey = createRoute({
  method: "delete", path: "/v1/api-keys/{id}", operationId: "revokeApiKey", tags: ["credentials"],
  summary: "Revoke an API key", description: "Refused everywhere within a minute (the api keeps a verified key for up to 60 s).",
  ...needs("credentials:manage"),
  request: { params: z.object({ id: z.string() }) },
  responses: { 204: { description: "Revoked" }, ...errors, ...notFound, ...admin },
});

export const listMachineClients = createRoute({
  method: "get", path: "/v1/machine-clients", operationId: "listMachineClients", tags: ["credentials"],
  summary: "The workspace's OAuth client_credentials clients", ...needs("credentials:manage"),
  responses: { 200: json(z.object({ items: z.array(MachineClient) }), "Clients, newest first"), ...errors, ...admin },
});

export const createMachineClient = createRoute({
  method: "post", path: "/v1/machine-clients", operationId: "createMachineClient", tags: ["credentials"],
  summary: "Create an OAuth client_credentials client", description: "For a backend that prefers short-lived tokens: it trades its id and secret for a 1 h access token at the token endpoint. The secret is shown once.",
  ...needs("credentials:manage"),
  request: body(CreateMachineClient),
  responses: { 201: json(CreatedMachineClient, "The client, with its secret shown once"), ...errors, ...admin },
});

export const deleteMachineClient = createRoute({
  method: "delete", path: "/v1/machine-clients/{id}", operationId: "deleteMachineClient", tags: ["credentials"],
  summary: "Delete a client_credentials client", description: "It gets no new tokens; ones already issued last until they expire (1 h).",
  ...needs("credentials:manage"),
  request: { params: z.object({ id: z.string() }) },
  responses: { 204: { description: "Deleted" }, ...errors, ...notFound, ...admin },
});

// --- Dictations: what someone said to be typed in any app (the Mac app sends them). Only their owner sees them; they use
// the scopes of meetings, so a recorder or an agent already signed in reaches them without asking again.

const dictationAudio = { ...audio, "audio/wav": { schema: z.string().openapi({ format: "binary" }) } };

export const listDictations = createRoute({
  method: "get", path: "/v1/dictations", operationId: "listDictations", tags: ["dictations"],
  summary: "Your dictations, newest first",
  description: "Only the caller's own. With `q`, only those whose text has every word (matched as in `search`; \"quoted words\" as a phrase, -word excludes).",
  ...needs("meetings:read", "transcripts:read"),
  request: {
    query: z.object({
      q: z.string().trim().min(1).max(500).optional().openapi({ description: "Words the text must have", example: "importer" }),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      cursor: z.string().optional().openapi({ description: "`next` from the previous page" }),
      from: z.string().datetime({ offset: true }).optional().openapi({ description: "Dictated at or after" }),
      to: z.string().datetime({ offset: true }).optional().openapi({ description: "Dictated before" }),
    }),
  },
  responses: { 200: json(Page(Dictation), "A page of dictations"), ...errors },
});

export const putDictation = createRoute({
  method: "put", path: "/v1/dictations/{id}", operationId: "putDictation", tags: ["dictations", "recorder"],
  summary: "Keep a dictation", description: "The Mac app picks the id, so sending it again changes nothing new. Only its owner can send it again.",
  ...needs("meetings:write"),
  request: { params: id, ...body(PutDictation) },
  responses: { 200: json(Dictation, "The dictation"), ...errors },
});

export const getDictation = createRoute({
  method: "get", path: "/v1/dictations/{id}", operationId: "getDictation", tags: ["dictations"],
  summary: "A dictation", ...needs("meetings:read", "transcripts:read"),
  request: { params: id },
  responses: { 200: json(Dictation, "The dictation"), ...errors, ...notFound },
});

export const putDictationAudio = createRoute({
  method: "put", path: "/v1/dictations/{id}/audio", operationId: "putDictationAudio", tags: ["dictations", "recorder"],
  summary: "Upload a dictation's audio", description: "After the dictation itself. Sending it again replaces it.",
  ...needs("meetings:write"),
  request: { params: id, body: { content: dictationAudio, required: true } },
  responses: { 200: json(Dictation, "The dictation"), 415: json(ErrorBody, "Unsupported audio type"), ...errors, ...notFound },
});

export const getDictationAudioUrl = createRoute({
  method: "get", path: "/v1/dictations/{id}/audio/url", operationId: "getDictationAudioUrl", tags: ["dictations"],
  summary: "A short-lived URL for a dictation's audio", description: "For players that can't send a token (an <audio> element). 404 when only the text was sent.",
  ...needs("audio:read"),
  request: { params: id },
  responses: { 200: json(DictationAudioUrl, "The URL"), ...errors, ...notFound },
});

export const deleteDictation = createRoute({
  method: "delete", path: "/v1/dictations/{id}", operationId: "deleteDictation", tags: ["dictations"],
  summary: "Delete a dictation", description: "With its audio.",
  ...needs("meetings:write"),
  request: { params: id },
  responses: { 204: { description: "Deleted, with its audio" }, ...errors, ...notFound },
});

export const listChats = createRoute({
  method: "get", path: "/v1/chats", operationId: "listChats", tags: ["chats"],
  summary: "Your conversations with your meetings, the last one asked first",
  description: "Only the caller's own. Without `meeting_id`, the ones about every meeting; with it, the ones about that one.",
  ...needs("meetings:read", "transcripts:read"),
  request: {
    query: z.object({
      meeting_id: z.string().uuid().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(20),
      cursor: z.string().optional().openapi({ description: "`next` from the previous page" }),
    }),
  },
  responses: { 200: json(Page(Chat), "A page of conversations"), ...errors },
});

export const getChat = createRoute({
  method: "get", path: "/v1/chats/{id}", operationId: "getChat", tags: ["chats"],
  summary: "A conversation, with its questions and answers", ...needs("meetings:read", "transcripts:read"),
  request: { params: id },
  responses: { 200: json(ChatDetail, "The conversation"), ...errors, ...notFound },
});

export const deleteChat = createRoute({
  method: "delete", path: "/v1/chats/{id}", operationId: "deleteChat", tags: ["chats"],
  summary: "Delete a conversation", ...needs("meetings:write"),
  request: { params: id },
  responses: { 204: { description: "Deleted" }, ...errors, ...notFound },
});

export const ask = createRoute({
  method: "post", path: "/v1/ask", operationId: "ask", tags: ["chats"],
  summary: "Ask your meetings something",
  description: "A language model searches and reads the workspace's calls and answers, citing the lines it relied on. The answer comes as server-sent events; it is finished and kept (getChat) even if the caller goes away. For people, not machine credentials.",
  ...needs("meetings:read", "transcripts:read", "meetings:write"),
  request: body(Ask),
  responses: {
    200: { content: { "text/event-stream": { schema: AskEvent } }, description: "Events, until `end`" },
    409: json(ErrorBody, "The conversation's last question is still being answered"),
    429: json(ErrorBody, "Too many questions in the last hour"),
    503: json(ErrorBody, "This server has no language model"),
    ...errors, ...notFound,
  },
});
