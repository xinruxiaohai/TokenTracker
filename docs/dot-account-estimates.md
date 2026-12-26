# Local dot estimates and display timezone
The dashboard's **dot** tile, unattributed device supplement, and separate daily trend
share one explicitly requested account snapshot. They never insert a provider row,
a device, a model, a cost or a synthetic hourly bucket into the real ledger.
On a completed UTC day, after confirming the local records belong to the account
used by this read, the display-only estimate is max(0, official - local). It is
not measured Dot usage: other clients and counting differences can contribute.
Missing/invalid/unconfirmed local data or an incomplete UTC day displays only the
account total as a snapshot ceiling, independent of the estimated-consumption sum.
No account total means no comparison. No estimate is uploaded or saved.
The global web-dashboard display-timezone preference defaults to the system.
It uses an IANA zone, including DST; local usage is regrouped from UTC timestamps.
UTC account buckets cannot be split into local days or hours. The separate daily
Dot view shows whole UTC buckets that overlap the selected display-zone dates
and their corresponding local start/end times. It is not a local-calendar-day total.
Native tray summaries and other non-WebView hosts require their own integration
with the preference before an application-wide native rollout.
