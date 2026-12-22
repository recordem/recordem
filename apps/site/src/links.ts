// Addresses, and the code the page shows. The code is the same in every language.
export const SITE = "https://recordem.dev";
export const GITHUB = "https://github.com/recordem/recordem";
/** The newest .dmg itself, under a fixed name (recorder-release.yml): nobody has to find their way around GitHub. */
export const DOWNLOAD = `${GITHUB}/releases/latest/download/Recordem.dmg`;
export const DOCS = `${GITHUB}#readme`;
export const LICENSES = `${GITHUB}/blob/main/LICENSING.md`;
export const APP = "https://app.recordem.dev";
export const OPENAPI = "https://api.recordem.dev/v1/openapi.json";
export const inRepo = (path: string) => `${GITHUB}/tree/main/${path}`;

export const BACKEND = `import { createClient, verifyWebhook } from "@recordem/sdk";

const recordem = createClient({
  baseUrl: "https://api.recordem.dev",
  token: process.env.RECORDEM_API_KEY,
});

// An interview is about to start: create its recording,
// and hand the desktop app a token good for that one only.
const rec = await recordem.recordings.create({
  id: crypto.randomUUID(),
  started_at: new Date().toISOString(),
  ref: "interview_123",
  upload: true,
});

// Later, a webhook: the transcript is in, each line with its speaker.
const event = await verifyWebhook(secret, body, signature);
if (event.type === "recording.uploaded") {
  const t = await recordem.recordings.getTranscript(event.recording_id);
}`;

export const DESKTOP = `import sdk from "@recordem/desktop-sdk";

await sdk.init({
  apiUrl: "https://api.recordem.dev",
  dataDir: app.getPath("userData"),
});

// Meet, Zoom or Webex started, in the browser or the app.
sdk.addEventListener("meeting-detected", async ({ window }) => {
  const { uploadToken } = await yourBackend.createRecording();
  await sdk.startRecording({ windowId: window.id, uploadToken });
});

sdk.addEventListener("realtime-event", ({ event, data }) => {
  if (event === "transcript.data") console.log(\`\${data.name}: \${data.text}\`);
});`;

export const AGENT = `# Any MCP client (Claude, ChatGPT, your editor): add it, sign in
https://mcp.recordem.dev/mcp

# Or the command line
npm i -g @recordem/cli
recordem login --server https://api.recordem.dev
recordem search "pricing decision"
recordem notes 4f1c2e9a-…`;

export const SELF_HOST = `git clone https://github.com/recordem/recordem
cd recordem
docker compose up -d && bun install
bun run db:migrate && bun run dev`;
