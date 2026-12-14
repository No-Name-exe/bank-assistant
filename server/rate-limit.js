export function createRateLimiter({ perMinute, dailyLimit }) {
  const hits = new Map();
  const dayKey = () => new Date().toISOString().slice(0, 10);
  let currentDay = dayKey();
  let dailyCount = 0;

  function rollDay() {
    const today = dayKey();
    if (today !== currentDay) {
      currentDay = today;
      dailyCount = 0;
    }
  }

  return {
    allow(ip) {
      const now = Date.now();
      const recent = (hits.get(ip) || []).filter((time) => now - time < 60_000);
      if (perMinute > 0 && recent.length >= perMinute) {
        hits.set(ip, recent);
        return {
          ok: false,
          code: "rate_limited",
          message: "Слишком много запросов. Попробуйте через минуту.",
        };
      }
      recent.push(now);
      hits.set(ip, recent);

      if (hits.size > 5000) {
        for (const [key, times] of hits) {
          if (!times.length || now - times[times.length - 1] > 60_000) hits.delete(key);
        }
      }
      return { ok: true };
    },
    takeDaily() {
      rollDay();
      if (dailyLimit > 0 && dailyCount >= dailyLimit) {
        return {
          ok: false,
          code: "rate_limited",
          message: "Дневной лимит запросов исчерпан. Попробуйте позже.",
        };
      }
      dailyCount += 1;
      return { ok: true };
    },
  };
}
