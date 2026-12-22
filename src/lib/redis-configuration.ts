import "server-only";

type RedisConfiguration =
  | { status: "ready"; url: string; token: string }
  | { status: "missing" }
  | { status: "invalid"; reason: string };

function readConfiguredValue(value: string | undefined) {
  const normalized = value?.trim();
  return normalized || null;
}

export function resolveRedisConfiguration(): RedisConfiguration {
  const upstashUrl = readConfiguredValue(process.env.UPSTASH_REDIS_REST_URL);
  const upstashToken = readConfiguredValue(process.env.UPSTASH_REDIS_REST_TOKEN);
  const kvUrl = readConfiguredValue(process.env.KV_REST_API_URL);
  const kvToken = readConfiguredValue(process.env.KV_REST_API_TOKEN);

  const upstashPartial = Boolean(upstashUrl) !== Boolean(upstashToken);
  const kvPartial = Boolean(kvUrl) !== Boolean(kvToken);
  const bothFamiliesConfigured = Boolean(
    upstashUrl && upstashToken && kvUrl && kvToken,
  );
  if (upstashPartial || kvPartial || bothFamiliesConfigured) {
    return { status: "invalid", reason: "redis_configuration_incomplete" };
  }

  if (upstashUrl && upstashToken) {
    return { status: "ready", url: upstashUrl, token: upstashToken };
  }
  if (kvUrl && kvToken) {
    return { status: "ready", url: kvUrl, token: kvToken };
  }
  return { status: "missing" };
}
