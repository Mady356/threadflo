# Organic Facebook and Instagram discovery

This is documentation research only. No organic adapter, follower list, scraping routine, private-message reader, content publication or new tracking infrastructure was built.

| Potential evidence | Additional value | Permission/access and limitations |
| --- | --- | --- |
| Instagram professional-account insights | Account reach/views, aggregate engagement and audience growth beyond paid campaigns | Instagram/Unified/Facebook login-specific insights permissions; authorized professional accounts only |
| Instagram media/posts/reels insights | Compare editorial topics/creative forms, saves/shares/views/reach where currently supported | Owned media, account/media metrics and period compatibility; no personal accounts |
| Facebook Page/post insights | Content/account trends outside ad spend | Page token, ANALYZE task, `read_insights` and `pages_read_engagement`; metric deprecations need revalidation |
| Product links/tags/captions on owned media | Candidate associations to products or launches | Native references where exposed; no automatic product merge or attribution claim |
| Existing-post/media IDs shared with ad creatives | Detect content reused in boosted/paid creative | Paid and organic totals may overlap; cannot deduplicate unique people by adding counts |

The [Instagram insights guide](https://developers.facebook.com/documentation/instagram-platform/insights) provides account and media insights. Facebook/Unified Login uses `instagram_basic` and `instagram_manage_insights`; Instagram Login uses `instagram_business_basic` and `instagram_business_manage_insights`. Facebook Login has additional Page access requirements and some Business Manager-role paths require ad permissions; those broad paths would need a separate security decision. Standard/advanced access depends on whether the accounts are owned/managed or third-party accounts. User metrics are retained up to 90 days; some metrics need at least 100 followers. Empty data can mean unavailable rather than zero. Some media totals include promoted engagement, while other metrics report only the original surface.

The [Facebook Page insights reference](https://developers.facebook.com/docs/graph-api/reference/insights/) documents a Page token with ANALYZE, `read_insights` and `pages_read_engagement`, limited history/query windows and aggregate demographic thresholds. It also warns about all-version metric deprecations in June 2026. Older organic-impressions/reach metric names must not be promised without current per-metric verification. Paid-plus-organic unique totals do not necessarily equal total unique reach; paid/organic overlap cannot identify individual people.

Meaningful future value is plausible: identify editorial reach/engagement trends, distinguish content creation from paid distribution, and measure how frequently owned assets are reused in advertising. It does not independently explain revenue or provide marginal marketing return. A later discovery spike should choose the smallest read scope for the selected login route, verify current account/media metrics and history in an authorized test, and obtain a separate approved scope before building an adapter.

No official per-request price was established in reviewed organic documentation. Budget for consent/review, business verification where needed, token lifecycle, metric migrations, collection/storage and source-specific report interpretation. Additional permission maintenance and API rate limits are real operating constraints even without an established per-call price. The current paid-ad adapter rejects these extra permissions because no implemented paid dataset needs them.
