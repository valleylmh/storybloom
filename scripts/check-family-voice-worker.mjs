// Run with node --import tsx scripts/check-family-voice-worker.mjs <Wrangler dry-run worker.js>.
// All outbound calls are handled locally, including Supabase Auth, storage and MiMo.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

const require = createRequire(import.meta.url);
const { encodeFamilyVoicePcm16Wav, FAMILY_VOICE_CONSENT_VERSION, FAMILY_VOICE_TARGET_MODEL } = require("../src/lib/family-voice.ts");
const { uploadFamilyVoiceSample } = require("../src/lib/repositories/family-character-voice-repository.ts");
const { Miniflare } = createRequire(require.resolve("wrangler"))("miniflare");
const origin = "https://studio.example.test";
const owner = randomUUID(), other = randomUUID(), id = randomUUID();
const character = { user_id: owner, id, profile_id: randomUUID(), kind: "person" };
const path = owner + "/" + id + "/sample-new.wav";
const route = "/api/family/characters/" + id + "/voice";
const files = new Map();
let row, syntheses = 0;
const sample = encodeFamilyVoicePcm16Wav([new Float32Array(16000 * 12)], 16000);
// Synthetic tone for the simulated provider response. No personal recording.
const mp3 = execFileSync("ffmpeg", [
  "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1",
  "-ar", "24000", "-f", "mp3", "pipe:1",
]);
const enrollment = {
  sampleAudioPath: path, sampleDurationSeconds: 12,
  consentVersion: FAMILY_VOICE_CONSENT_VERSION, consentConfirmed: true,
};

async function outboundService(req) {
  const { hostname, pathname, searchParams } = new URL(req.url);
  if (hostname === "api.xiaomimimo.com") {
    const body = await req.json();
    assert.equal(body.model, FAMILY_VOICE_TARGET_MODEL);
    assert.ok(body.audio.voice === "data:audio/wav;base64," + Buffer.from(await sample.arrayBuffer()).toString("base64"));
    syntheses++;
    return Response.json({ choices: [{ finish_reason: "stop", message: { audio: { data: mp3.toString("base64") } } }] });
  }
  assert.equal(hostname, "db.example.test");
  if (pathname === "/auth/v1/user") {
    return Response.json({ id: req.headers.get("authorization") === "Bearer owner" ? owner : other });
  }
  const bucket = "/storage/v1/object/family-voice-samples";
  if (pathname === bucket + "/" + path) return new Response(files.get(path), { headers: { "content-type": "audio/wav" } });
  if (pathname === bucket && req.method === "DELETE") {
    for (const key of (await req.json()).prefixes) files.delete(key);
    return Response.json([]);
  }
  const matches = obj => obj && [...searchParams].every(([k, v]) =>
    !v.startsWith("eq.") || obj[k] === v.slice(3));
  if (pathname === "/rest/v1/account_voice_deletion_locks") return Response.json([]);
  if (pathname === "/rest/v1/family_characters") return Response.json(matches(character) ? [character] : []);
  assert.equal(pathname, "/rest/v1/family_character_voices");
  if (req.method === "GET") return Response.json(matches(row) ? [row] : []);
  if (req.method !== "POST") assert.ok(matches(row));
  if (req.method === "DELETE") row = undefined;
  else row = { ...row, ...await req.json(), updated_at: new Date().toISOString() };
  const result = { family_character_id: id };
  return Response.json(req.headers.get("accept")?.includes("object") ? result : [result]);
}

const config = JSON.parse(readFileSync("cloudflare/studio/production.jsonc", "utf8"));
function runtime(enabled) {
  return new Miniflare({
    modules: [{ type: "ESModule", path: "worker.js", contents: readFileSync(process.argv[2], "utf8") }],
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    outboundService,
    bindings: {
      STUDIO_MODE: "production", NEXT_PUBLIC_APP_URL: origin,
      NEXT_PUBLIC_FAMILY_VOICE_CLONING_ENABLED: String(enabled), MIMO_API_KEY: "fixture",
      NEXT_PUBLIC_SUPABASE_URL: "https://db.example.test", SUPABASE_SERVICE_ROLE_KEY: "fixture",
    },
  });
}
let mf = runtime(true);
async function call(method, expected, body, user = "owner", url = route, requestOrigin = origin) {
  const res = await mf.dispatchFetch(origin + url, {
    method, body: body && JSON.stringify(body),
    headers: { Origin: requestOrigin, "Content-Type": "application/json", ...(user && { Authorization: "Bearer " + user }) },
  });
  const data = await res.json().catch(() => ({}));
  assert.equal(res.status, expected, method + " " + url + " " + res.status + " " + (data.error ?? ""));
  if (expected === 200) assert.match(res.headers.get("cache-control"), /no-store/);
  return data;
}
try {
  for (const method of ["GET", "POST", "DELETE"]) await call(method, 401, undefined, "");
  await call("PATCH", 405);
  await call("POST", 403, enrollment, "owner", route, "https://other.example.test");
  assert.equal((await call("GET", 200)).status, "absent");
  await call("POST", 400, { ...enrollment, consentConfirmed: false });
  await call("POST", 400, { ...enrollment, consentVersion: "old" });
  assert.equal(row, undefined);
  await uploadFamilyVoiceSample({ storage: { from: () => ({
    upload(key, blob) { files.set(key, blob); return { error: null }; },
  }) } }, path, sample);
  assert.equal((await call("POST", 200, enrollment)).status, "ready");
  assert.equal(row.consent_version, FAMILY_VOICE_CONSENT_VERSION);
  assert.equal((await call("GET", 200)).status, "ready");
  assert.equal((await call("GET", 200, undefined, "other")).status, "absent");
  assert.equal((await call("DELETE", 200, undefined, "other")).status, "absent");
  const voice = { familyCharacterId: id, familyVoiceRevision: row.consent_confirmed_at };
  const speak = { ...voice, text: "小松鼠回家了。", mode: "zh" };
  const verify = { ...voice, verifyVoiceOnly: true };
  const audio = (payload, status, user = "owner") => call("POST", status, payload, user, "/api/audio");
  await audio(speak, 409, "other");
  await audio({ ...speak, familyVoiceRevision: "stale" }, 409);
  assert.equal((await audio(verify, 200)).valid, true);
  assert.equal(syntheses, 0);
  const result = await audio(speak, 200);
  assert.equal(result.voice, "family-voice");
  assert.equal(result.audioUrl, "data:audio/mpeg;base64," + mp3.toString("base64"));
  const pcm = execFileSync("ffmpeg", [
    "-v", "error", "-xerror", "-i", "pipe:0", "-f", "s16le", "pipe:1",
  ], { input: Buffer.from(result.audioUrl.split(",")[1], "base64") });
  assert.ok(pcm.length >= 48000 && pcm.some(byte => byte !== 0));
  assert.equal(syntheses, 1);
  assert.equal((await call("DELETE", 200)).status, "deleted");
  assert.equal(files.size, 0);
  assert.equal(row, undefined);
  assert.equal((await call("GET", 200)).status, "absent");
  await audio(verify, 409);
  await audio(speak, 409);
  assert.equal(syntheses, 1);
  // Revocation must still work when operators disable new enrollments.
  files.set(path, sample);
  await call("POST", 200, enrollment);
  await mf.dispose();
  mf = runtime(false);
  await call("POST", 404, enrollment);
  await audio({ ...speak, familyVoiceRevision: row.consent_confirmed_at }, 404);
  assert.equal((await call("DELETE", 200)).status, "deleted");
  assert.equal(files.size, 0);
  assert.equal(syntheses, 1);
  console.log("Family voice lifecycle passed in workerd.");
} finally {
  await mf.dispose();
}
