import { test } from "node:test";
import assert from "node:assert/strict";
import { FplHttpError, FplUpdatingError } from "../../src/lib/fplApi.ts";
import {
  GENERIC_LIVE_ERROR,
  codeFromResponse,
  liveErrorCode,
  liveFailureBody,
  plainLiveError,
  shortLiveError,
} from "../../src/lib/liveErrors.ts";
import { upstreamFailure } from "../../src/lib/fplApi.ts";
import { staleness } from "../../src/lib/staleness.ts";

test("FplHttpError carries the status and keeps the old message format", () => {
  const e = new FplHttpError("/entry/1/picks/", 403);
  assert.equal(e.status, 403);
  assert.equal(e.message, "FPL /entry/1/picks/ -> 403");
  assert.ok(e instanceof Error);
});

test("the route code comes from the failure", () => {
  assert.equal(liveErrorCode(new FplHttpError("/entry/1/event/3/picks/", 403)), "fpl_refused");
  assert.equal(liveErrorCode(new FplHttpError("/bootstrap-static/", 429)), "fpl_refused");
  assert.equal(liveErrorCode(new FplHttpError("/entry/1/event/3/picks/", 404)), "no_picks");
  assert.equal(liveErrorCode(new FplHttpError("/entry/1/history/", 404)), "fpl_down");
  assert.equal(liveErrorCode(new FplHttpError("/event/3/live/", 500)), "fpl_down");
  assert.equal(liveErrorCode(new TypeError("fetch failed")), "fpl_down");
  assert.equal(liveErrorCode(new FplUpdatingError("/x/")), "fpl_updating");
});

test("liveFailureBody adds the code and leaves status and message alone", () => {
  const err = new FplHttpError("/entry/1/event/3/picks/", 403);
  const out = liveFailureBody(err, upstreamFailure(err));
  assert.equal(out.status, 502);
  assert.equal(out.body.code, "fpl_refused");
  assert.equal(out.body.error, err.message);
  // the helper used by the league routes is untouched
  assert.equal("code" in upstreamFailure(err).body, false);
});

test("the client reads the code, or guesses from the status", () => {
  assert.equal(codeFromResponse(503, { code: "no_snapshot" }), "no_snapshot");
  assert.equal(codeFromResponse(502, null), "fpl_down");
  assert.equal(codeFromResponse(429, {}), "fpl_refused");
  assert.equal(codeFromResponse(400, { error: "x" }), null);
  assert.equal(codeFromResponse(502, { code: "made_up" }), "fpl_down");
});

test("plain messages never show paths, arrows or status codes", () => {
  for (const code of ["fpl_refused", "no_picks", "fpl_down", "no_snapshot", "fpl_updating", "wat", null, undefined]) {
    for (const text of [plainLiveError(code), shortLiveError(code)]) {
      assert.doesNotMatch(text, /\/entry|->|\b[45]\d\d\b|HTTP|FPL \//);
    }
  }
  assert.equal(plainLiveError("wat"), GENERIC_LIVE_ERROR);
  assert.equal(shortLiveError("wat"), "");
  assert.match(plainLiveError("no_picks"), /no picks/i);
});

test("the staleness line gives the reason in words and never prints a raw error", () => {
  const base = { lastOkMs: 1_000_000, nowMs: 1_000_000, active: true, online: true };
  assert.match(staleness({ ...base, error: "fpl_refused" }).text, /^Live data unavailable \(FPL is busy\), /);
  const raw = staleness({ ...base, error: "FPL /entry/1/picks/ -> 403" }).text;
  assert.doesNotMatch(raw, /entry|->/);
  assert.match(raw, /^Live data unavailable, /);
});
