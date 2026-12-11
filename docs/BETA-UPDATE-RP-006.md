# RefPro 0.18.0-rc.5 – RP-006

- Time-aware result status using Europe/Berlin, estimated duration, and real per-source result errors only.
- Shared result priorities beginning up to six hours before a known kickoff. Target cadence: hourly during play, 30 minutes near/after expected end, for at most three hours afterwards. Existing competition-level cache, quotas, pauses and retry backoff remain in force. Older incomplete results retain the previous retry path.
- Result import uses the existing official competition results adapter and preserves the report URL. Direct individual game-report extraction is not part of this release; the upstream adapter has no verified report endpoint.
- No database migration or production changes. Live game test required; cadence is a target, not a guarantee under free-plan quotas.
